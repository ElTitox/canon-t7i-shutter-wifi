use crate::{Result, camera::CameraReport};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs, io::Write, path::Path};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: Uuid,
    pub camera_key: Option<String>,
    pub model: String,
    pub checked_at: DateTime<Utc>,
    pub shutter_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<i64>,
}

#[derive(Serialize, Deserialize)]
struct History {
    version: u32,
    entries: Vec<Entry>,
}

pub fn read_history(path: &Path) -> Result<Vec<Entry>> {
    let source = match fs::read_to_string(path) {
        Ok(source) => source,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let document: History = serde_json::from_str(&source)?;
    if document.version != 1 {
        return Err("The local camera history has an unsupported format.".into());
    }
    Ok(with_changes(document.entries))
}

fn with_changes(mut entries: Vec<Entry>) -> Vec<Entry> {
    entries.sort_by_key(|entry| entry.checked_at);
    let mut previous = HashMap::new();
    for entry in &mut entries {
        entry.change = entry.camera_key.as_ref().and_then(|key| {
            previous
                .insert(key.clone(), entry.shutter_count)
                .map(|last| i64::from(entry.shutter_count) - i64::from(last))
        });
    }
    entries.reverse();
    entries
}

pub fn record_check(
    path: &Path,
    report: &CameraReport,
    checked_at: DateTime<Utc>,
) -> Result<(Entry, Vec<Entry>)> {
    let mut entries = read_history(path)?;
    let key = report
        .serial
        .as_ref()
        .map(|serial| {
            serial
                .chars()
                .filter(|c| !c.is_control())
                .collect::<String>()
        })
        .filter(|serial| !serial.trim().is_empty())
        .map(|serial| format!("{:x}", Sha256::digest(serial.trim().as_bytes())));
    let id = Uuid::new_v4();
    entries.push(Entry {
        id,
        camera_key: key,
        model: report.model.clone(),
        checked_at,
        shutter_count: report.shutter_count,
        change: None,
    });
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut temporary = path.to_owned();
    temporary.set_extension(format!("{}.tmp", Uuid::new_v4()));
    let history = History {
        version: 1,
        entries: entries
            .iter()
            .cloned()
            .map(|mut entry| {
                entry.change = None;
                entry
            })
            .collect(),
    };
    let result = (|| -> Result<()> {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        serde_json::to_writer_pretty(&mut file, &history)?;
        file.write_all(b"\n")?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result?;
    entries = with_changes(entries);
    let entry = entries
        .iter()
        .find(|entry| entry.id == id)
        .ok_or("Recorded check missing")?
        .clone();
    Ok((entry, entries))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn computes_changes_for_matching_identified_camera_only() {
        let time = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
        let entry = |camera: Option<&str>, day, count| Entry {
            id: Uuid::new_v4(),
            camera_key: camera.map(str::to_owned),
            model: "Camera".into(),
            checked_at: time + chrono::Duration::days(day),
            shutter_count: count,
            change: None,
        };
        let entries = with_changes(vec![
            entry(Some("a"), 0, 50),
            entry(Some("b"), 1, 4),
            entry(Some("a"), 2, 52),
            entry(None, 3, 10),
        ]);
        assert_eq!(entries[1].change, Some(2));
        assert_eq!(entries[0].change, None);
        assert_eq!(entries[2].change, None);
    }
}
