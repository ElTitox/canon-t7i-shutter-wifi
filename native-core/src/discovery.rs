use crate::Result;
use serde::{Deserialize, Serialize};
use socket2::{Domain, Protocol, Socket, Type};
use std::{
    collections::BTreeMap,
    io::Read,
    net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, UdpSocket},
    thread,
    time::{Duration, Instant},
};
use url::Url;

const MULTICAST: Ipv4Addr = Ipv4Addr::new(239, 255, 255, 250);
const PORT: u16 = 1900;
const SERVICE: &str = "urn:schemas-canon-com:service:ICPO-WFTEOSSystemService:1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Camera {
    pub address: String,
    pub model: String,
}

fn announcement(message: &[u8], address: Ipv4Addr) -> Option<Option<Url>> {
    let source = String::from_utf8_lossy(message);
    let mut lines = source.lines();
    let first = lines.next()?.to_ascii_uppercase();
    if !(first.starts_with("NOTIFY * HTTP/1.")
        || first.starts_with("HTTP/1.1 200")
        || first.starts_with("HTTP/1.0 200"))
    {
        return None;
    }
    let headers: BTreeMap<_, _> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim().to_ascii_lowercase(), value.trim()))
        .collect();
    if headers
        .get("nts")
        .is_some_and(|value| value.eq_ignore_ascii_case("ssdp:byebye"))
    {
        return None;
    }
    let target = headers.get("nt").or_else(|| headers.get("st"));
    let server = headers
        .get("server")
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    if !target.is_some_and(|value| value.eq_ignore_ascii_case(SERVICE))
        && !server.contains("canon device discovery")
    {
        return None;
    }
    let location = headers
        .get("location")
        .and_then(|value| Url::parse(value).ok())
        .filter(|url| {
            url.scheme() == "http"
                && url.host_str() == Some(address.to_string().as_str())
                && url.username().is_empty()
                && url.password().is_none()
        });
    Some(location)
}

fn fetch_model(location: Option<Url>) -> Option<String> {
    let location = location?;
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_millis(1500))
        .redirects(0)
        .build();
    let response = agent.get(location.as_str()).call().ok()?;
    if response.status() != 200 {
        return None;
    }
    let mut xml = String::new();
    response
        .into_reader()
        .take(65_537)
        .read_to_string(&mut xml)
        .ok()?;
    if xml.len() > 65_536 {
        return None;
    }
    let pattern =
        regex::Regex::new(r"(?i)<(?:\w+:)?modelName\b[^>]*>([^<]+)</(?:\w+:)?modelName>").ok()?;
    let model = pattern.captures(&xml)?.get(1)?.as_str().trim();
    let model = model
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&");
    (!model.is_empty()).then(|| model.chars().take(120).collect())
}

fn socket(address: Ipv4Addr, port: u16) -> Result<UdpSocket> {
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    socket.set_reuse_address(true)?;
    socket.bind(&SocketAddrV4::new(address, port).into())?;
    socket.set_nonblocking(true)?;
    Ok(socket.into())
}

pub fn discover_cameras(timeout: Duration) -> Result<Vec<Camera>> {
    let interfaces: Vec<Ipv4Addr> = if_addrs::get_if_addrs()?
        .into_iter()
        .filter_map(|interface| match interface.ip() {
            IpAddr::V4(ip) if !ip.is_loopback() => Some(ip),
            _ => None,
        })
        .collect();
    let mut sockets = Vec::new();
    if let Ok(listener) = socket(Ipv4Addr::UNSPECIFIED, PORT) {
        for address in &interfaces {
            let _ = listener.join_multicast_v4(&MULTICAST, address);
        }
        sockets.push(listener);
    }

    let destination = SocketAddrV4::new(MULTICAST, PORT);
    // The active sockets remain open to receive unicast search responses.
    for address in interfaces {
        if let Ok(active) = socket(address, 0) {
            let options = socket2::SockRef::from(&active);
            let _ = options.set_multicast_if_v4(&address);
            let _ = options.set_multicast_ttl_v4(1);
            for target in [SERVICE, "ssdp:all"] {
                let message = format!(
                    "M-SEARCH * HTTP/1.1\r\nHOST: {MULTICAST}:{PORT}\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: {target}\r\n\r\n"
                );
                let _ = active.send_to(message.as_bytes(), destination);
            }
            sockets.push(active);
        }
    }
    if sockets.is_empty() {
        return Err("Could not open network discovery sockets.".into());
    }

    let mut found = BTreeMap::new();
    let deadline = Instant::now() + timeout;
    let mut buffer = [0; 65536];
    while Instant::now() < deadline {
        for socket in &sockets {
            while let Ok((length, remote)) = socket.recv_from(&mut buffer) {
                if let SocketAddr::V4(remote) = remote {
                    if let Some(location) = announcement(&buffer[..length], *remote.ip()) {
                        let entry = found.entry(*remote.ip()).or_insert(None);
                        if location.is_some() {
                            *entry = location;
                        }
                    }
                }
                if Instant::now() >= deadline {
                    break;
                }
            }
        }
        thread::sleep(Duration::from_millis(35));
    }
    Ok(found
        .into_iter()
        .map(|(address, location)| Camera {
            address: address.to_string(),
            model: fetch_model(location).unwrap_or_else(|| "Canon EOS camera".into()),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_matching_canon_announcements_and_same_sender_location() {
        let sender = Ipv4Addr::new(192, 0, 2, 10);
        let message = format!(
            "NOTIFY * HTTP/1.1\r\nNT: {SERVICE}\r\nNTS: ssdp:alive\r\nLocation: http://{sender}:49152/CameraDevDesc.xml\r\n"
        );
        assert!(announcement(message.as_bytes(), sender).unwrap().is_some());
        assert!(
            announcement(
                message.replace("ssdp:alive", "ssdp:byebye").as_bytes(),
                sender
            )
            .is_none()
        );
        assert!(
            announcement(
                message.replace(SERVICE, "upnp:rootdevice").as_bytes(),
                sender
            )
            .is_none()
        );
        assert!(
            announcement(
                message.replace("192.0.2.10", "192.0.2.11").as_bytes(),
                sender
            )
            .unwrap()
            .is_none()
        );
    }
}
