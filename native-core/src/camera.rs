use crate::Result;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    path::Path,
    time::Duration,
};
use uuid::Uuid;

mod details;

const LIMIT: usize = 1024 * 1024;
const SUCCESS: u16 = 0x2001;
const PORT: u16 = 15740;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Storage {
    pub present: Option<bool>,
    pub removable: Option<bool>,
    pub read_only: Option<bool>,
    // Decimal strings preserve all 64-bit storage capacities across JSON.
    pub capacity: Option<String>,
    pub free: Option<String>,
    pub free_images: Option<u32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraReport {
    pub model: String,
    pub firmware: String,
    pub serial: Option<String>,
    pub shutter_count: u32,
    pub owner: Option<String>,
    pub nickname: Option<String>,
    pub battery: Option<String>,
    pub camera_time: Option<String>,
    pub image_quality: Option<String>,
    pub storage: Storage,
    pub remaining_shots: Option<u32>,
    pub lens_present: Option<bool>,
    pub lens_name: Option<String>,
    pub focal_length: Option<f64>,
    pub focal_range: Option<String>,
    pub fixed_focal_length: Option<f64>,
    pub aperture: Option<f64>,
    pub max_aperture: Option<f64>,
    pub min_aperture: Option<f64>,
    pub details_error: Option<String>,
}

#[derive(Debug)]
struct Identity {
    operations: Vec<u16>,
    properties: Vec<u16>,
    model: String,
    firmware: String,
    serial: Option<String>,
}

pub fn load_client_id(path: &Path) -> Result<[u8; 16]> {
    if !path.exists() {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        match OpenOptions::new().write(true).create_new(true).open(path) {
            Ok(mut file) => writeln!(file, "{}", Uuid::new_v4().simple())?,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
    }
    let value = fs::read_to_string(path)?;
    Ok(*Uuid::parse_str(value.trim())?.as_bytes())
}

fn word(data: &[u8], offset: usize, width: usize) -> Result<u64> {
    if width > 8 || offset > data.len() || width > data.len() - offset {
        return Err("Truncated PTP data".into());
    }
    let mut bytes = [0; 8];
    bytes[..width].copy_from_slice(&data[offset..offset + width]);
    Ok(u64::from_le_bytes(bytes))
}

struct Channel(TcpStream);

impl Channel {
    fn connect(address: SocketAddr) -> Result<Self> {
        let stream = TcpStream::connect_timeout(&address, Duration::from_secs(40))?;
        let timeout = Some(Duration::from_secs(40));
        stream.set_read_timeout(timeout)?;
        stream.set_write_timeout(timeout)?;
        Ok(Self(stream))
    }

    fn send(&mut self, kind: u32, body: &[u8]) -> Result<()> {
        let length = u32::try_from(body.len() + 8)?;
        let mut packet = Vec::with_capacity(length as usize);
        packet.extend(length.to_le_bytes());
        packet.extend(kind.to_le_bytes());
        packet.extend(body);
        self.0.write_all(&packet)?;
        Ok(())
    }

    fn receive(&mut self) -> Result<(u32, Vec<u8>)> {
        loop {
            let mut header = [0; 8];
            self.0.read_exact(&mut header)?;
            let length = word(&header, 0, 4)? as usize;
            let kind = word(&header, 4, 4)? as u32;
            if !(8..=LIMIT).contains(&length) {
                return Err("Invalid PTP/IP packet length".into());
            }
            let mut body = vec![0; length - 8];
            self.0.read_exact(&mut body)?;
            if kind == 13 {
                self.send(14, &[])?;
                continue;
            }
            return Ok((kind, body));
        }
    }

    fn operation(
        &mut self,
        code: u16,
        transaction: u32,
        params: &[u32],
        payload: Option<&[u8]>,
    ) -> Result<Response> {
        let mut body = Vec::new();
        body.extend((if payload.is_some() { 2u32 } else { 1u32 }).to_le_bytes());
        body.extend(code.to_le_bytes());
        body.extend(transaction.to_le_bytes());
        for param in params {
            body.extend(param.to_le_bytes());
        }
        self.send(6, &body)?;
        if let Some(payload) = payload {
            let mut start = transaction.to_le_bytes().to_vec();
            start.extend((payload.len() as u64).to_le_bytes());
            self.send(9, &start)?;
            let mut data = transaction.to_le_bytes().to_vec();
            data.extend(payload);
            self.send(12, &data)?;
        }
        let mut data = Vec::new();
        loop {
            let (kind, body) = self.receive()?;
            match kind {
                7 => {
                    if word(&body, 2, 4)? != transaction as u64 {
                        return Err("Response transaction ID did not match the request".into());
                    }
                    return Ok(Response {
                        code: word(&body, 0, 2)? as u16,
                        data,
                    });
                }
                9..=10 | 12 => {
                    if word(&body, 0, 4)? != transaction as u64 {
                        return Err("Data transaction ID did not match the request".into());
                    }
                    if kind != 9 {
                        if data.len() + body.len() - 4 > LIMIT {
                            return Err("PTP/IP response exceeded the size limit".into());
                        }
                        data.extend_from_slice(&body[4..]);
                    }
                }
                _ => return Err(format!("Unexpected PTP/IP packet type ({kind})").into()),
            }
        }
    }
}

struct Response {
    code: u16,
    data: Vec<u8>,
}

impl Response {
    fn require_success(&self, step: &str) -> Result<()> {
        if self.code != SUCCESS {
            return Err(format!("{step} returned 0x{:04X}", self.code).into());
        }
        Ok(())
    }
}

struct Session {
    channel: Channel,
    transaction: u32,
}

impl Session {
    fn run(&mut self, code: u16, params: &[u32], payload: Option<&[u8]>) -> Result<Response> {
        let transaction = self.transaction;
        self.transaction = self
            .transaction
            .checked_add(1)
            .ok_or("PTP transaction overflow")?;
        self.channel.operation(code, transaction, params, payload)
    }

    fn query(&mut self, code: u16, params: &[u32]) -> Result<Response> {
        self.run(code, params, None)
    }
}

struct DeviceInfo<'a> {
    data: &'a [u8],
    offset: usize,
}

impl DeviceInfo<'_> {
    fn string(&mut self) -> Result<String> {
        let length = word(self.data, self.offset, 1)? as usize * 2;
        self.offset += 1;
        let field = self
            .data
            .get(self.offset..self.offset + length)
            .ok_or("Truncated PTP/IP string")?;
        self.offset += length;
        let units: Vec<u16> = field
            .chunks_exact(2)
            .map(|b| u16::from_le_bytes([b[0], b[1]]))
            .take_while(|&b| b != 0)
            .collect();
        Ok(String::from_utf16_lossy(&units))
    }

    fn codes(&mut self) -> Result<Vec<u16>> {
        let length = word(self.data, self.offset, 4)? as usize;
        self.offset += 4;
        if self.offset > self.data.len() || length > (self.data.len() - self.offset) / 2 {
            return Err("Truncated PTP/IP code list".into());
        }
        let mut codes = Vec::with_capacity(length);
        for _ in 0..length {
            codes.push(word(self.data, self.offset, 2)? as u16);
            self.offset += 2;
        }
        Ok(codes)
    }
}

fn identify(data: &[u8]) -> Result<Identity> {
    let mut info = DeviceInfo { data, offset: 8 };
    info.string()?;
    info.offset += 2;
    let operations = info.codes()?;
    info.codes()?;
    let properties = info.codes()?;
    info.codes()?;
    info.codes()?;
    info.string()?;
    let model = info.string()?;
    let firmware = info.string()?;
    let serial = if info.offset < data.len() {
        Some(info.string()?)
    } else {
        None
    };
    Ok(Identity {
        operations,
        properties,
        model,
        firmware,
        serial,
    })
}

// Empirical two-byte decoding from openshuttercounter (MIT, Maxime VISONNEAU).
// Values above 65,535 remain unverified on this monitor protocol.
pub fn decode_canon_counter(data: &[u8]) -> Result<u32> {
    if data.len() != 10 {
        return Err(format!("Expected 10 counter bytes, received {}", data.len()).into());
    }
    let low = data[2..]
        .iter()
        .rev()
        .find(|&&byte| byte != 0)
        .copied()
        .unwrap_or(0);
    Ok(((data[1] as u32) << 8) | low as u32)
}

fn counter_monitor(session: &mut Session) -> Result<u32> {
    let mut open = b"MonOpen\0".to_vec();
    open.extend([0; 28]);
    let mut close = b"MonClose\0".to_vec();
    close.extend([0; 28]);
    let mut read = [0; 86];
    read[..18].copy_from_slice(b"MonReadAndGetData\0");
    for (offset, value) in [
        (18, 3u32),
        (22, 2),
        (26, 2),
        (42, 2),
        (46, 0x1001),
        (62, 2),
        (66, 10),
    ] {
        read[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    session
        .run(0x9052, &[0, 0], Some(&open))?
        .require_success("Opening the counter monitor")?;
    let result = (|| {
        session
            .run(0x9052, &[0, 1], Some(&read))?
            .require_success("Requesting the shutter counter")?;
        let reply = session.query(0x9053, &[0, 0, 1])?;
        reply.require_success("Counter response")?;
        decode_canon_counter(&reply.data)
    })();
    let cleanup = session
        .run(0x9052, &[0, 0], Some(&close))
        .and_then(|reply| reply.require_success("Closing the counter monitor"));
    let count = result?;
    cleanup?;
    Ok(count)
}

pub fn inspect_camera(
    ip: Ipv4Addr,
    client_id: [u8; 16],
    on_pairing: impl FnOnce(),
) -> Result<CameraReport> {
    inspect_at(SocketAddr::from((ip, PORT)), client_id, on_pairing)
}

pub fn inspect_at(
    address: SocketAddr,
    client_id: [u8; 16],
    on_pairing: impl FnOnce(),
) -> Result<CameraReport> {
    let mut commands = Channel::connect(address)?;
    on_pairing();
    let mut init = client_id.to_vec();
    for unit in "T7i Shutter Wi-Fi\0".encode_utf16() {
        init.extend(unit.to_le_bytes());
    }
    init.extend(0x00010000u32.to_le_bytes());
    commands.send(1, &init)?;
    let (kind, response) = commands.receive()?;
    if kind == 5 {
        return Err(format!("Camera refused pairing ({})", word(&response, 0, 4)?).into());
    }
    if kind != 2 || response.len() < 24 {
        return Err("Unexpected pairing response".into());
    }
    let mut events = Channel::connect(address)?;
    events.send(3, &response[..4])?;
    if events.receive()?.0 != 4 {
        return Err("Camera refused the event channel".into());
    }
    let info = commands.operation(0x1001, 0, &[], None)?;
    info.require_success("Device information request")?;
    let identity = identify(&info.data)?;
    let model = identity.model.to_ascii_lowercase();
    let model = model.strip_prefix("canon ").unwrap_or(&model);
    let model = model.strip_prefix("eos ").unwrap_or(model);
    if !matches!(model, "rebel t7i" | "800d" | "kiss x9i") {
        return Err("Camera is not a Rebel T7i, EOS 800D, or Kiss X9i".into());
    }
    commands
        .operation(0x1002, 0, &[1], None)?
        .require_success("Opening the PTP session")?;
    let mut session = Session {
        channel: commands,
        transaction: 1,
    };
    let result = (|| {
        let response = session.query(0x1015, &[0xd1ac])?;
        let shutter_count = if response.code == SUCCESS && response.data.len() == 4 {
            word(&response.data, 0, 4)? as u32
        } else if [0x9052, 0x9053]
            .iter()
            .all(|code| identity.operations.contains(code))
        {
            counter_monitor(&mut session)?
        } else {
            return Err(format!(
                "Camera did not return a shutter count (0x{:04X}; {} bytes)",
                response.code,
                response.data.len()
            )
            .into());
        };
        let mut report = CameraReport {
            model: identity.model.clone(),
            firmware: identity.firmware.clone(),
            serial: identity.serial.clone(),
            shutter_count,
            ..Default::default()
        };
        session
            .channel
            .0
            .set_read_timeout(Some(Duration::from_secs(6)))?;
        if let Err(error) = details::read_details(&mut session, &identity, &mut report) {
            report.details_error = Some(error.to_string());
        }
        Ok(report)
    })();
    // The sockets close on every path, even when the final command cannot be sent.
    let _ = session.query(0x1003, &[]);
    drop(events);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_monitor_and_rejects_truncated_data() {
        assert_eq!(
            decode_canon_counter(&[0, 0x12, 0, 0, 0, 0, 0, 0x34, 0, 0]).unwrap(),
            0x1234
        );
        assert!(decode_canon_counter(&[0; 9]).is_err());
    }
}
