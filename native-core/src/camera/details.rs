use super::{CameraReport, Identity, SUCCESS, Session, Storage, word};
use crate::Result;
use chrono::{DateTime, Utc};
use regex::Regex;
use std::{collections::HashMap, thread, time::Duration};

const APERTURE: u32 = 0xd101;
const BATTERY: u32 = 0xd111;
const CLOCK: u32 = 0xd113;
const OWNER: u32 = 0xd115;
const SHOTS: u32 = 0xd11b;
const STORAGE: u32 = 0xd11e;
const QUALITY: u32 = 0xd120;
const SD_QUALITY: u32 = 0xd122;
const NICKNAME: u32 = 0xd125;
const UTC_CLOCK: u32 = 0xd17c;
const LENS_STATUS: u32 = 0xd1a8;
const SERIAL: u32 = 0xd1af;
const LENS_NAME: u32 = 0xd1d8;
type Properties = HashMap<u32, Vec<u8>>;

fn number(values: &Properties, code: u32, width: usize) -> Option<u32> {
    word(values.get(&code)?, 0, width)
        .ok()
        .map(|value| value as u32)
}

fn clean_text(data: &[u8]) -> String {
    let source = String::from_utf8_lossy(data.split(|&byte| byte == 0).next().unwrap_or_default());
    let cleaned = Regex::new(r"[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]")
        .unwrap()
        .replace_all(&source, " ");
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn text(values: &Properties, code: u32) -> Option<String> {
    values.get(&code).map(|value| clean_text(value))
}

fn aperture(code: u32) -> Option<f64> {
    const VALUES: &[(u32, f64)] = &[
        (8, 1.),
        (11, 1.1),
        (12, 1.2),
        (13, 1.2),
        (16, 1.4),
        (19, 1.6),
        (20, 1.8),
        (21, 1.8),
        (24, 2.),
        (27, 2.2),
        (28, 2.5),
        (29, 2.5),
        (32, 2.8),
        (35, 3.2),
        (36, 3.5),
        (37, 3.5),
        (40, 4.),
        (43, 4.5),
        (44, 4.5),
        (45, 5.),
        (48, 5.6),
        (51, 6.3),
        (52, 6.7),
        (53, 7.1),
        (56, 8.),
        (59, 9.),
        (60, 9.5),
        (61, 10.),
        (64, 11.),
        (67, 13.),
        (68, 13.),
        (69, 14.),
        (72, 16.),
        (75, 18.),
        (76, 19.),
        (77, 20.),
        (80, 22.),
        (83, 25.),
        (84, 27.),
        (85, 29.),
        (88, 32.),
        (91, 36.),
        (92, 38.),
        (93, 40.),
        (96, 45.),
        (99, 51.),
        (100, 54.),
        (101, 57.),
        (104, 64.),
        (107, 72.),
        (108, 76.),
        (109, 81.),
        (112, 91.),
    ];
    VALUES
        .iter()
        .find(|(key, _)| *key == code)
        .map(|&(_, value)| value)
}

fn parse_events(data: &[u8], values: &mut Properties, apertures: &mut Vec<u32>) {
    let mut offset = 0;
    while offset + 8 <= data.len() {
        let length = word(data, offset, 4).unwrap() as usize;
        let kind = word(data, offset + 4, 4).unwrap() as u32;
        if kind == 0 || length < 8 || length > data.len() - offset {
            break;
        }
        if length >= 12 {
            let code = word(data, offset + 8, 4).unwrap() as u32;
            let payload = &data[offset + 12..offset + length];
            if kind == 0xc189
                && matches!(
                    code,
                    APERTURE
                        | BATTERY
                        | CLOCK
                        | OWNER
                        | SHOTS
                        | STORAGE
                        | QUALITY
                        | SD_QUALITY
                        | NICKNAME
                        | UTC_CLOCK
                        | LENS_STATUS
                        | SERIAL
                        | LENS_NAME
                )
            {
                values.insert(code, payload.to_vec());
            }
            if kind == 0xc18a
                && code == APERTURE
                && payload.len() >= 8
                && word(payload, 0, 4).ok() == Some(3)
            {
                let count = word(payload, 4, 4).unwrap() as usize;
                if count <= (payload.len() - 8) / 4 {
                    *apertures = (0..count)
                        .map(|index| word(payload, 8 + index * 4, 4).unwrap() as u32)
                        .collect();
                }
            }
        }
        offset += length;
    }
}

fn read_events(session: &mut Session, identity: &Identity) -> Result<(Properties, Vec<u32>)> {
    let mut values = Properties::new();
    let mut apertures = Vec::new();
    let supports = |code| identity.operations.contains(&code);
    if !supports(0x9115) || !supports(0x9116) {
        return Ok((values, apertures));
    }
    let remote = supports(0x9114) && session.query(0x9114, &[1])?.code == SUCCESS;
    let mut enabled = false;
    let result = (|| -> Result<()> {
        enabled = session.query(0x9115, &[1])?.code == SUCCESS;
        if enabled {
            for poll in 0..2 {
                if poll == 1 {
                    thread::sleep(Duration::from_millis(75));
                }
                let update = session.query(0x9116, &[])?;
                if update.code == SUCCESS {
                    parse_events(&update.data, &mut values, &mut apertures);
                }
            }
        }
        Ok(())
    })();
    let events_cleanup = if enabled {
        session.query(0x9115, &[0]).map(|_| ())
    } else {
        Ok(())
    };
    let remote_cleanup = if remote {
        session.query(0x9114, &[0]).map(|_| ())
    } else {
        Ok(())
    };
    result?;
    events_cleanup?;
    remote_cleanup?;
    Ok((values, apertures))
}

fn read_storage(
    session: &mut Session,
    identity: &Identity,
    active: Option<u32>,
) -> Result<Storage> {
    let supports = |code: &u16| identity.operations.contains(code);
    let Some(id_operation) = [0x1004, 0x9101].into_iter().find(supports) else {
        return Ok(Storage::default());
    };
    let reply = session.query(id_operation, &[])?;
    if reply.code == 0x2013 {
        return Ok(Storage {
            present: Some(false),
            ..Default::default()
        });
    }
    if reply.code != SUCCESS || reply.data.len() < 4 {
        return Ok(Storage::default());
    }
    let count = word(&reply.data, 0, 4)? as usize;
    if count > (reply.data.len() - 4) / 4 {
        return Ok(Storage::default());
    }
    let mounted: Vec<u32> = (0..count)
        .map(|index| word(&reply.data, 4 + 4 * index, 4).unwrap() as u32)
        .filter(|id| id & 0xffff != 0 && *id != u32::MAX)
        .collect();
    if mounted.is_empty() {
        return Ok(Storage {
            present: Some(false),
            ..Default::default()
        });
    }
    let Some(info_operation) = [0x1005, 0x9102].into_iter().find(supports) else {
        return Ok(Storage::default());
    };
    let preferred = active
        .filter(|id| mounted.contains(id))
        .unwrap_or(mounted[0]);
    let reply = session.query(info_operation, &[preferred])?;
    if reply.code == 0x2013 {
        return Ok(Storage {
            present: Some(false),
            ..Default::default()
        });
    }
    if reply.code != SUCCESS || reply.data.len() < 26 {
        return Ok(Storage::default());
    }
    let data = &reply.data;
    if !matches!(word(data, 0, 2)?, 2 | 4) {
        return Ok(Storage::default());
    }
    let capacity = word(data, 6, 8)?;
    let free = word(data, 14, 8)?;
    let free_images = word(data, 22, 4)? as u32;
    Ok(Storage {
        present: Some(true),
        removable: Some(true),
        read_only: match word(data, 4, 2)? {
            0 => Some(false),
            1 | 2 => Some(true),
            _ => None,
        },
        capacity: (capacity != u64::MAX).then(|| capacity.to_string()),
        free: (free != u64::MAX).then(|| free.to_string()),
        free_images: (free_images != u32::MAX).then_some(free_images),
    })
}

fn image_quality(data: &[u8]) -> Option<String> {
    let count = word(data, 0, 4).ok()? as usize;
    if !matches!(count, 1 | 2) || data.len() < 4 + count * 16 {
        return None;
    }
    let mut formats = Vec::new();
    for index in 0..count {
        let offset = 4 + index * 16;
        if word(data, offset, 4).ok()? != 16 {
            return None;
        }
        let kind = word(data, offset + 4, 4).ok()?;
        let size = word(data, offset + 8, 4).ok()?;
        let compression = word(data, offset + 12, 4).ok()?;
        match kind {
            6 => formats.push(
                if compression == 3 {
                    "C-RAW"
                } else if size == 1 {
                    "M-RAW"
                } else if size == 2 {
                    "S-RAW"
                } else {
                    "RAW"
                }
                .to_string(),
            ),
            1 => {
                let size = match size {
                    0 => "L",
                    1 => "M",
                    2 => "S",
                    5 => "M1",
                    6 => "M2",
                    14 => "S1",
                    15 => "S2",
                    16 => "S3",
                    _ => "",
                };
                let quality = match compression {
                    2 => "Normal",
                    3 => "Fine",
                    _ => "",
                };
                formats.push(
                    ["JPEG", size, quality]
                        .into_iter()
                        .filter(|value| !value.is_empty())
                        .collect::<Vec<_>>()
                        .join(" "),
                );
            }
            _ => return None,
        }
    }
    Some(formats.join(" + "))
}

fn standard(
    session: &mut Session,
    identity: &Identity,
    code: u16,
    width: usize,
) -> Result<Option<u32>> {
    if !identity.operations.contains(&0x1015) || !identity.properties.contains(&code) {
        return Ok(None);
    }
    let response = session.query(0x1015, &[code as u32])?;
    Ok(if response.code == SUCCESS {
        word(&response.data, 0, width)
            .ok()
            .map(|value| value as u32)
    } else {
        None
    })
}

pub(super) fn read_details(
    session: &mut Session,
    identity: &Identity,
    report: &mut CameraReport,
) -> Result<()> {
    let (values, choices) = read_events(session, identity)?;
    let storage = read_storage(session, identity, number(&values, STORAGE, 4))?;
    let battery = standard(session, identity, 0x5001, 1)?;
    let focal = standard(session, identity, 0x5008, 4)?;
    let standard_aperture = standard(session, identity, 0x5007, 2)?;
    let lens_status = number(&values, LENS_STATUS, 2);
    let lens_name = text(&values, LENS_NAME);
    let lens_present = if lens_status == Some(0) {
        Some(false)
    } else if lens_status == Some(1) || lens_name.as_ref().is_some_and(|name| !name.is_empty()) {
        Some(true)
    } else {
        None
    };
    let focal_pattern = Regex::new(r"(?i)(\d+(?:\.\d+)?)\s*(?:[-–]\s*(\d+(?:\.\d+)?))?\s*mm\b")?;
    let focal_spec = lens_name
        .as_ref()
        .and_then(|name| focal_pattern.captures(name));
    let (focal_range, fixed) = match focal_spec {
        Some(spec) if spec.get(2).is_some() => (Some(format!("{}–{}", &spec[1], &spec[2])), None),
        Some(spec) => (None, spec[1].parse::<f64>().ok()),
        None => (None, None),
    };
    let local = number(&values, CLOCK, 4);
    let utc = number(&values, UTC_CLOCK, 4);
    let camera_time = local
        .or(utc)
        .and_then(|time| DateTime::<Utc>::from_timestamp(time as i64, 0))
        .map(|date| {
            format!(
                "{}{}",
                date.format("%Y-%m-%d %H:%M:%S"),
                if local.is_none() { " UTC" } else { "" }
            )
        });
    let apertures: Vec<f64> = choices.into_iter().filter_map(aperture).collect();
    let shots = number(&values, SHOTS, 4).filter(|shots| *shots != u32::MAX);

    if let Some(serial) = text(&values, SERIAL).filter(|value| !value.is_empty()) {
        report.serial = Some(serial);
    }
    report.owner = text(&values, OWNER);
    report.nickname = text(&values, NICKNAME);
    report.battery = battery
        .filter(|&value| value <= 100)
        .map(|value| format!("{value}%"))
        .or_else(|| {
            Some(
                match number(&values, BATTERY, 2)? {
                    0 => "Low",
                    1 => "50%",
                    2 => "100%",
                    4 => "75%",
                    5 => "25%",
                    _ => return None,
                }
                .to_string(),
            )
        });
    report.camera_time = camera_time;
    report.image_quality = values
        .get(&QUALITY)
        .and_then(|value| image_quality(value))
        .or_else(|| {
            values
                .get(&SD_QUALITY)
                .and_then(|value| image_quality(value))
        });
    report.remaining_shots = if storage.present == Some(false) {
        None
    } else {
        shots.or(storage.free_images)
    };
    report.storage = storage;
    report.lens_present = lens_present;
    report.lens_name = lens_name;
    report.focal_length = focal
        .filter(|&value| value > 0)
        .map(|value| value as f64 / 100.);
    report.focal_range = focal_range;
    report.fixed_focal_length = fixed;
    report.aperture = standard_aperture
        .filter(|&value| value > 0)
        .map(|value| value as f64 / 100.)
        .or_else(|| number(&values, APERTURE, 2).and_then(aperture));
    report.max_aperture = apertures.iter().copied().reduce(f64::min);
    report.min_aperture = apertures.iter().copied().reduce(f64::max);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_canon_event_and_image_quality() {
        let payload = [2u32, 16, 6, 0, 4, 16, 1, 0, 3]
            .into_iter()
            .flat_map(u32::to_le_bytes)
            .collect::<Vec<_>>();
        let mut event = Vec::new();
        for value in [12 + payload.len() as u32, 0xc189, QUALITY] {
            event.extend(value.to_le_bytes());
        }
        event.extend(payload);
        let mut properties = Properties::new();
        parse_events(&event, &mut properties, &mut Vec::new());
        assert_eq!(
            image_quality(&properties[&QUALITY]).as_deref(),
            Some("RAW + JPEG L Fine")
        );
    }
}
