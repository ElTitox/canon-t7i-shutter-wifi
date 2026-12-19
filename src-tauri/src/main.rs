#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use canon_shutter_core::{
    camera::{self, CameraReport},
    discovery, history, reports,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use std::{
    fs,
    net::Ipv4Addr,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

type CommandResult<T> = std::result::Result<T, String>;

#[derive(Clone)]
struct Check {
    report: CameraReport,
    checked_at: DateTime<Utc>,
}

struct AppState {
    profile: PathBuf,
    busy: AtomicBool,
    latest: Mutex<Option<Check>>,
    last_saved: Mutex<Option<PathBuf>>,
}

struct BusyGuard<'a>(&'a AtomicBool);
impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Inspection {
    report: CameraReport,
    checked_at: DateTime<Utc>,
    entry: Option<history::Entry>,
    history: Option<Vec<history::Entry>>,
    history_error: Option<String>,
}

fn command_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn existing_check(state: &AppState) -> CommandResult<Check> {
    state
        .latest
        .lock()
        .map_err(command_error)?
        .clone()
        .ok_or_else(|| "Check a camera before exporting.".into())
}

#[tauri::command]
async fn native_discover() -> CommandResult<Vec<discovery::Camera>> {
    tauri::async_runtime::spawn_blocking(|| discovery::discover_cameras(Duration::from_secs(12)))
        .await
        .map_err(command_error)?
        .map_err(command_error)
}

#[tauri::command]
async fn native_inspect(app: AppHandle, host: String) -> CommandResult<Inspection> {
    let ip: Ipv4Addr = host
        .parse()
        .map_err(|_| "Enter a valid camera IPv4 address.".to_string())?;
    tauri::async_runtime::spawn_blocking(move || -> CommandResult<Inspection> {
        let state = app.state::<AppState>();
        if state.busy.swap(true, Ordering::AcqRel) {
            return Err("A camera check is already running.".into());
        }
        let _guard = BusyGuard(&state.busy);
        *state.latest.lock().map_err(command_error)? = None;
        let id = camera::load_client_id(&state.profile.join(".ptpip-client-id"))
            .map_err(command_error)?;
        let report = camera::inspect_camera(ip, id, || {
            let _ = app.emit("camera-pairing", ());
        })
        .map_err(command_error)?;
        let checked_at = Utc::now();
        let mut result = Inspection {
            report: report.clone(),
            checked_at,
            entry: None,
            history: None,
            history_error: None,
        };
        match history::record_check(
            &state.profile.join("camera-history.json"),
            &report,
            checked_at,
        ) {
            Ok((entry, history)) => {
                result.entry = Some(entry);
                result.history = Some(history);
            }
            Err(_) => {
                result.history_error =
                    Some("The camera check succeeded, but local history could not be saved.".into())
            }
        }
        *state.latest.lock().map_err(command_error)? = Some(Check { report, checked_at });
        Ok(result)
    })
    .await
    .map_err(command_error)?
}

#[tauri::command]
fn native_history(state: State<'_, AppState>) -> CommandResult<Vec<history::Entry>> {
    history::read_history(&state.profile.join("camera-history.json")).map_err(command_error)
}

#[tauri::command]
fn native_save_text(app: AppHandle, state: State<'_, AppState>) -> CommandResult<PathBuf> {
    let check = existing_check(&state)?;
    let directory = app.path().download_dir().map_err(command_error)?;
    let document = reports::document(&check.report, check.checked_at, true);
    let path = reports::save_text(&directory, &document).map_err(command_error)?;
    *state.last_saved.lock().map_err(command_error)? = Some(path.clone());
    Ok(path)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PdfData {
    document: reports::ReportDocument,
    fingerprint: String,
}

#[tauri::command]
fn native_pdf_data(state: State<'_, AppState>, include_owner: bool) -> CommandResult<PdfData> {
    let check = existing_check(&state)?;
    let document = reports::document(&check.report, check.checked_at, include_owner);
    let fingerprint = reports::fingerprint(&document).map_err(command_error)?;
    Ok(PdfData {
        document,
        fingerprint,
    })
}

#[tauri::command]
fn native_save_pdf(
    app: AppHandle,
    state: State<'_, AppState>,
    checked_at: DateTime<Utc>,
    bytes: Vec<u8>,
) -> CommandResult<reports::PdfFiles> {
    let check = existing_check(&state)?;
    if checked_at != check.checked_at {
        return Err("The camera check changed while preparing the PDF.".into());
    }
    let directory = app.path().download_dir().map_err(command_error)?;
    let result = reports::save_pdf(&directory, checked_at, &bytes).map_err(command_error)?;
    *state.last_saved.lock().map_err(command_error)? = Some(result.path.clone());
    Ok(result)
}

#[tauri::command]
fn native_show_file(app: AppHandle, state: State<'_, AppState>) -> CommandResult<()> {
    if let Some(path) = &*state.last_saved.lock().map_err(command_error)? {
        app.opener()
            .reveal_item_in_dir(path)
            .map_err(command_error)?;
    }
    Ok(())
}

#[tauri::command]
fn native_project(app: AppHandle) -> CommandResult<()> {
    app.opener()
        .open_url(
            "https://github.com/ElTitox/canon-t7i-shutter-wifi",
            None::<&str>,
        )
        .map_err(command_error)
}

fn migrate_profile(old: &Path, new: &Path) -> std::io::Result<()> {
    fs::create_dir_all(new)?;
    for name in [".ptpip-client-id", "camera-history.json"] {
        let source = old.join(name);
        let destination = new.join(name);
        if source.is_file() && !destination.exists() {
            fs::copy(source, destination)?;
        }
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let profile = app.path().app_data_dir()?;
            let old = app.path().config_dir()?.join("canon-t7i-shutter-wifi");
            migrate_profile(&old, &profile)?;
            app.manage(AppState {
                profile,
                busy: AtomicBool::new(false),
                latest: Mutex::new(None),
                last_saved: Mutex::new(None),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            native_discover,
            native_inspect,
            native_history,
            native_save_text,
            native_pdf_data,
            native_save_pdf,
            native_show_file,
            native_project
        ])
        .run(tauri::generate_context!())
        .expect("error while running Shutter Wi-Fi");
}
