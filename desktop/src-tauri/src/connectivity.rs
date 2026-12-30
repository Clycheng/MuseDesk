use crate::config;
use crate::updater::now_epoch_ms;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::time::{Duration, Instant};

const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_PROBE_BODY_BYTES: u64 = 4 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerHealthProbeResult {
    pub server_url: String,
    pub probe_url: String,
    pub reachable: bool,
    pub status_code: Option<u16>,
    pub latency_ms: u64,
    pub checked_at_ms: i64,
    pub error: Option<String>,
}

/// Builds a strictly validated `<canonical_server_url>/healthz` URL using the same
/// whitelist as workbench navigation (HTTPS public or HTTP loopback only, no credentials).
pub fn build_healthz_url(raw_server_url: &str) -> Result<(String, String), String> {
    let canonical = config::validate_server_url(raw_server_url)?;
    Ok((canonical.clone(), format!("{canonical}/healthz")))
}

/// Probes `<serverUrl>/healthz` with a 5-second timeout, zero redirects, and 4 KiB body cap.
/// Returns `Err` only for invalid/unwhitelisted server URLs; network/HTTP failures return
/// `Ok(ServerHealthProbeResult { reachable: false, .. })` for clean UI rendering.
pub fn probe_server_health(
    raw_server_url: &str,
    app_version: &str,
) -> Result<ServerHealthProbeResult, String> {
    probe_server_health_with_timeout(raw_server_url, app_version, PROBE_TIMEOUT)
}

pub(crate) fn probe_server_health_with_timeout(
    raw_server_url: &str,
    app_version: &str,
    timeout: Duration,
) -> Result<ServerHealthProbeResult, String> {
    let (canonical, probe_url) = build_healthz_url(raw_server_url)?;
    let agent = ureq::AgentBuilder::new()
        .timeout(timeout)
        .redirects(0)
        .build();

    let started = Instant::now();
    let outcome = agent
        .get(&probe_url)
        .set("User-Agent", &format!("MuseDesk-Desktop/{app_version}"))
        .set("Accept", "application/json, text/plain;q=0.8")
        .call();
    let latency_ms = started.elapsed().as_millis() as u64;
    let checked_at_ms = now_epoch_ms();

    match outcome {
        Ok(resp) => {
            let status = resp.status();
            let mut drain = Vec::with_capacity(256);
            let _ = resp
                .into_reader()
                .take(MAX_PROBE_BODY_BYTES)
                .read_to_end(&mut drain);
            let reachable = (200..300).contains(&status);
            Ok(ServerHealthProbeResult {
                server_url: canonical,
                probe_url,
                reachable,
                status_code: Some(status),
                latency_ms,
                checked_at_ms,
                error: if reachable {
                    None
                } else {
                    Some(format!("服务端返回异常状态码 HTTP {status}"))
                },
            })
        }
        Err(ureq::Error::Status(code, resp)) => {
            let mut drain = Vec::with_capacity(256);
            let _ = resp
                .into_reader()
                .take(MAX_PROBE_BODY_BYTES)
                .read_to_end(&mut drain);
            Ok(ServerHealthProbeResult {
                server_url: canonical,
                probe_url,
                reachable: false,
                status_code: Some(code),
                latency_ms,
                checked_at_ms,
                error: Some(format!("服务端健康检查返回 HTTP {code}")),
            })
        }
        Err(ureq::Error::Transport(transport)) => Ok(ServerHealthProbeResult {
            server_url: canonical,
            probe_url,
            reachable: false,
            status_code: None,
            latency_ms,
            checked_at_ms,
            error: Some(format!("无法连接服务端：{}", summarize_transport(&transport))),
        }),
    }
}

fn summarize_transport(transport: &ureq::Transport) -> String {
    match transport.kind() {
        ureq::ErrorKind::Dns => "DNS 解析失败，请检查网络或域名".to_string(),
        ureq::ErrorKind::ConnectionFailed => "连接被拒绝或目标端口未开启".to_string(),
        ureq::ErrorKind::Io => "连接超时或网络中断".to_string(),
        ureq::ErrorKind::ProxyConnect | ureq::ErrorKind::ProxyUnauthorized => {
            "系统代理连接失败".to_string()
        }
        _ => transport
            .message()
            .map(str::to_string)
            .unwrap_or_else(|| transport.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;
    use std::thread;

    fn spawn_one_shot_http(response: &'static str) -> (String, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut req_buf = [0u8; 512];
                let _ = stream.read(&mut req_buf);
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
            }
        });
        (format!("http://127.0.0.1:{}", addr.port()), handle)
    }

    #[test]
    fn rejects_unwhitelisted_server_urls() {
        for bad in [
            "http://example.com",
            "https://user:pass@musedesk.cc",
            "javascript:alert(1)",
            "file:///etc/passwd",
        ] {
            assert!(
                probe_server_health(bad, "0.6.53").is_err(),
                "must reject {bad}"
            );
        }
    }

    #[test]
    fn probes_reachable_200_and_handles_http_503_gracefully() {
        let (ok_url, h1) = spawn_one_shot_http(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}",
        );
        let res = probe_server_health(&ok_url, "0.6.53").unwrap();
        let _ = h1.join();
        assert!(res.reachable);
        assert_eq!(res.status_code, Some(200));
        assert!(res.error.is_none());
        assert_eq!(res.probe_url, format!("{ok_url}/healthz"));

        let (err_url, h2) = spawn_one_shot_http(
            "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 4\r\nConnection: close\r\n\r\ndown",
        );
        let res_err = probe_server_health(&err_url, "0.6.53").unwrap();
        let _ = h2.join();
        assert!(!res_err.reachable);
        assert_eq!(res_err.status_code, Some(503));
        assert!(res_err.error.as_deref().unwrap().contains("503"));
    }

    #[test]
    fn returns_unreachable_result_on_closed_port_or_timeout() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let closed_port = listener.local_addr().unwrap().port();
        drop(listener);

        let res = probe_server_health_with_timeout(
            &format!("http://127.0.0.1:{closed_port}"),
            "0.6.53",
            Duration::from_millis(800),
        )
        .unwrap();
        assert!(!res.reachable);
        assert_eq!(res.status_code, None);
        assert!(res.error.is_some());
    }
}
