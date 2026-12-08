// Docker 版（`server/`）與 Banyan Station 共用的伺服器小工具（Station 用 `#[path]` 引入，和 `dispatch.rs` 一樣）。
// 只能用兩邊都有的相依套件：std、axum、tokio。

use axum::http::{HeaderMap, header};

/// 環境變數；沒設或空白就用預設值
pub fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| default.to_string())
}

/// `healthcheck` 子指令：Docker 的 HEALTHCHECK 用（映像裡沒有 curl），本機的伺服器回 200 就是 0。
pub fn healthcheck(port: u16) -> ! {
    use std::io::{Read, Write};
    let ok = (|| -> std::io::Result<bool> {
        let mut s = std::net::TcpStream::connect(("127.0.0.1", port))?;
        s.set_read_timeout(Some(std::time::Duration::from_secs(3)))?;
        s.write_all(b"GET /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
        let mut buf = [0u8; 16];
        let n = s.read(&mut buf)?;
        Ok(buf[..n].starts_with(b"HTTP/1.1 200"))
    })()
    .unwrap_or(false);
    std::process::exit(if ok { 0 } else { 1 })
}

/// Ctrl+C 或 docker stop（SIGTERM）時結束。
pub async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = term => {},
    }
}

/// 比較時間不受內容影響（不讓人一個字一個字猜密碼、token）。
pub fn constant_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// 擋下別的網站送來的請求（CSRF）：瀏覽器會自動帶上登入（Basic、cookie）。
/// - 內容類型只收前端 `backend.ts` 送的 JSON 與原始位元組：HTML 表單送不出這兩種，別的網站用 fetch 送會先 preflight，
///   伺服器不回 CORS 標頭，瀏覽器就不會送出。
/// - 瀏覽器有送 `Sec-Fetch-Site` 時要是同一個網站（`npm run dev:web` 經 Vite 轉送，對瀏覽器來說也是同源）。
pub fn same_site(headers: &HeaderMap) -> Result<(), &'static str> {
    let ct = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    let ct = ct.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if ct != "application/json" && ct != "application/octet-stream" {
        return Err("Unsupported content type");
    }
    match headers.get("sec-fetch-site").and_then(|v| v.to_str().ok()) {
        None | Some("same-origin") | Some("none") => Ok(()),
        Some(_) => Err("Cross-site request"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn cross_site_requests_are_refused() {
        let h = |pairs: &[(&'static str, &'static str)]| {
            let mut m = HeaderMap::new();
            for (k, v) in pairs {
                m.insert(*k, HeaderValue::from_static(*v));
            }
            m
        };
        assert!(same_site(&h(&[("content-type", "application/json")])).is_ok());
        assert!(same_site(&h(&[("content-type", "application/octet-stream"), ("sec-fetch-site", "same-origin")])).is_ok());
        // HTML 表單送得出的類型
        assert!(same_site(&h(&[("content-type", "text/plain")])).is_err());
        assert!(same_site(&h(&[("content-type", "application/x-www-form-urlencoded")])).is_err());
        assert!(same_site(&h(&[])).is_err());
        assert!(same_site(&h(&[("content-type", "application/json"), ("sec-fetch-site", "cross-site")])).is_err());
        assert!(same_site(&h(&[("content-type", "application/json"), ("sec-fetch-site", "same-site")])).is_err());
    }

    #[test]
    fn constant_time_compare() {
        assert!(constant_eq(b"abc", b"abc") && !constant_eq(b"abc", b"abd") && !constant_eq(b"ab", b"abc"));
    }
}
