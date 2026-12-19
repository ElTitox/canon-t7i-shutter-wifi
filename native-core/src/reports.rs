use crate::{Result, camera::CameraReport};
use chrono::{DateTime, Local, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

const NOT_REPORTED: &str = "Not reported";

fn number(value: u64) -> String {
    let raw = value.to_string();
    let mut result = String::new();
    for (index, digit) in raw.chars().enumerate() {
        if index > 0 && (raw.len() - index) % 3 == 0 {
            result.push(',');
        }
        result.push(digit);
    }
    result
}

fn string(value: Option<&str>) -> String {
    value.unwrap_or(NOT_REPORTED).to_string()
}

fn size(value: Option<&str>) -> String {
    value
        .and_then(|value| value.parse::<u64>().ok())
        .map(|bytes| {
            let hundredths = (u128::from(bytes) + 5_000_000) / 10_000_000;
            format!(
                "{} GB ({} bytes)",
                format!(
                    "{}.{:02}",
                    number((hundredths / 100) as u64),
                    hundredths % 100
                ),
                number(bytes)
            )
        })
        .unwrap_or_else(|| NOT_REPORTED.into())
}

fn units(value: Option<f64>, prefix: &str, suffix: &str) -> String {
    value
        .map(|value| format!("{prefix}{value}{suffix}"))
        .unwrap_or_else(|| NOT_REPORTED.into())
}

#[derive(Debug, Clone, Serialize)]
pub struct Section {
    pub title: String,
    pub fields: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDocument {
    pub version: u8,
    pub model: String,
    pub shutter_count: u32,
    pub checked_at: DateTime<Utc>,
    pub connection: String,
    pub sections: Vec<Section>,
    pub details_complete: bool,
}

pub fn document(
    report: &CameraReport,
    checked_at: DateTime<Utc>,
    include_owner: bool,
) -> ReportDocument {
    let model = if ["rebel t7i", "kiss x9i"]
        .iter()
        .any(|suffix| report.model.to_ascii_lowercase().contains(suffix))
    {
        format!("{} (EOS 800D)", report.model)
    } else {
        report.model.clone()
    };
    let firmware = report
        .firmware
        .split_once('-')
        .filter(|(prefix, rest)| prefix.chars().all(|c| c.is_ascii_digit()) && rest.contains('.'))
        .map(|(_, rest)| rest)
        .unwrap_or(&report.firmware);
    let mut camera = vec![
        ("Serial number".into(), string(report.serial.as_deref())),
        ("Firmware".into(), firmware.to_string()),
    ];
    if include_owner {
        for (label, value) in [
            ("Owner name", &report.owner),
            ("Nickname", &report.nickname),
        ] {
            camera.push((
                label.into(),
                value
                    .as_deref()
                    .map(|value| if value.is_empty() { "Not set" } else { value })
                    .unwrap_or(NOT_REPORTED)
                    .into(),
            ));
        }
    }
    camera.extend([
        ("Battery level".into(), string(report.battery.as_deref())),
        (
            "Camera date and time".into(),
            string(report.camera_time.as_deref()),
        ),
    ]);
    let lens_name = if report.lens_present == Some(false) {
        "No lens attached".into()
    } else if let Some(name) = &report.lens_name {
        name.clone()
    } else if report.lens_present == Some(true) {
        "Attached (model not reported)".into()
    } else {
        NOT_REPORTED.into()
    };
    let mut lens = vec![
        ("Lens".into(), lens_name),
        (
            "Current focal length".into(),
            if report.focal_length.is_some() {
                units(report.focal_length, "", " mm")
            } else {
                units(report.fixed_focal_length, "", " mm (prime lens)")
            },
        ),
    ];
    if let Some(range) = &report.focal_range {
        lens.push(("Lens focal range".into(), format!("{range} mm")));
    }
    lens.extend([
        ("Current aperture".into(), units(report.aperture, "f/", "")),
        (
            "Maximum aperture".into(),
            units(report.max_aperture, "f/", ""),
        ),
        (
            "Minimum aperture".into(),
            units(report.min_aperture, "f/", ""),
        ),
        (
            "Image quality".into(),
            string(report.image_quality.as_deref()),
        ),
    ]);
    let card = &report.storage;
    let storage = vec![
        (
            "Status".into(),
            match card.present {
                Some(true) => "Inserted",
                Some(false) => "Not inserted",
                None => NOT_REPORTED,
            }
            .into(),
        ),
        ("Capacity".into(), size(card.capacity.as_deref())),
        ("Free space".into(), size(card.free.as_deref())),
        (
            "Card access".into(),
            match card.read_only {
                Some(true) => "Read-only",
                Some(false) => "Read/write",
                None => NOT_REPORTED,
            }
            .into(),
        ),
        (
            "Shots remaining".into(),
            report
                .remaining_shots
                .map(|shots| number(shots as u64))
                .unwrap_or_else(|| NOT_REPORTED.into()),
        ),
    ];
    ReportDocument {
        version: 1,
        model,
        shutter_count: report.shutter_count,
        checked_at,
        connection: "Wi-Fi (PTP/IP)".into(),
        sections: vec![
            Section {
                title: "Camera".into(),
                fields: camera,
            },
            Section {
                title: "Lens & image".into(),
                fields: lens,
            },
            Section {
                title: "SD card".into(),
                fields: storage,
            },
        ],
        details_complete: report.details_error.is_none(),
    }
}

pub fn fingerprint(report: &ReportDocument) -> Result<String> {
    Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(report)?)))
}

pub fn format_text(report: &ReportDocument) -> String {
    let border = "=".repeat(70);
    let divider = "-".repeat(70);
    let mut lines = vec![
        border.clone(),
        format!("  {}", report.model.to_uppercase()),
        format!(
            "  {:23} {}",
            "Shutter count",
            number(report.shutter_count as u64)
        ),
    ];
    for section in &report.sections {
        lines.push(divider.clone());
        lines.push(format!("  {}", section.title.to_uppercase()));
        lines.extend(
            section
                .fields
                .iter()
                .map(|(label, value)| format!("  {label:23} {value}")),
        );
    }
    lines.extend([
        "".into(),
        format!(
            "  {:23} {}",
            "Date checked",
            report.checked_at.with_timezone(&Local).format("%Y-%m-%d")
        ),
        border,
    ]);
    lines.join("\n") + "\n"
}

fn save_files(
    directory: &Path,
    checked_at: DateTime<Utc>,
    files: &[(&str, &[u8])],
) -> Result<Vec<PathBuf>> {
    fs::create_dir_all(directory)?;
    let stem = format!(
        "t7i-report-{}",
        checked_at.with_timezone(&Local).format("%Y-%m-%d_%H%M%S")
    );
    for copy in 1.. {
        let name = if copy == 1 {
            stem.clone()
        } else {
            format!("{stem}-{copy}")
        };
        let mut opened = Vec::new();
        let mut collision = false;
        let result = (|| -> Result<()> {
            for (extension, data) in files {
                let path = directory.join(format!("{name}.{extension}"));
                match OpenOptions::new().write(true).create_new(true).open(&path) {
                    Ok(mut file) => {
                        opened.push(path);
                        file.write_all(data)?;
                        file.sync_all()?;
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                        collision = true;
                        break;
                    }
                    Err(error) => return Err(error.into()),
                }
            }
            Ok(())
        })();
        if result.is_err() || collision {
            for path in &opened {
                let _ = fs::remove_file(path);
            }
            result?;
            continue;
        }
        return Ok(opened);
    }
    unreachable!()
}

pub fn save_text(directory: &Path, report: &ReportDocument) -> Result<PathBuf> {
    Ok(save_files(
        directory,
        report.checked_at,
        &[("txt", format_text(report).as_bytes())],
    )?
    .remove(0))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfFiles {
    pub path: PathBuf,
    pub checksum_path: PathBuf,
    pub checksum: String,
}

pub fn save_pdf(directory: &Path, date: DateTime<Utc>, data: &[u8]) -> Result<PdfFiles> {
    if !data.starts_with(b"%PDF-") || data.len() > 20 * 1024 * 1024 {
        return Err("Invalid PDF data".into());
    }
    let checksum = format!("{:x}", Sha256::digest(data));
    let checksum_text = format!("{checksum}\n");
    let mut files = save_files(
        directory,
        date,
        &[("pdf", data), ("pdf.sha256", checksum_text.as_bytes())],
    )?
    .into_iter();
    Ok(PdfFiles {
        path: files.next().unwrap(),
        checksum_path: files.next().unwrap(),
        checksum,
    })
}
