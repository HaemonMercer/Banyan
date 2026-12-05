//! Banyan 的網頁伺服器（Docker 版）。
//!
//! 前端是 `npm run build:web` 產生的 dist-web/（`VITE_WEB=1`）：原本用 Tauri `invoke` 呼叫的資料指令，
//! 改成 `POST /api/<指令名>`（`src/shell/backend.ts` 的 `call`），這裡照桌面版的規則讀寫資料夾。
//! 讀寫規則與桌面版共用 `banyan-core` 的 `data`（`core/src/data.rs`），所以資料夾可以直接拿給桌面版打開，反過來也可以。
//!
//! 設定（環境變數）：
//!   BANYAN_DATA      資料夾（預設 /data）
//!   BANYAN_WEB       前端檔案（預設 /app/web）
//!   PORT             埠號（預設 8080）
//!   BANYAN_PASSWORD  有設定就要 HTTP Basic 登入（帳號是 BANYAN_USER，預設 banyan）
//!   BANYAN_MAX_UPLOAD_MB  上傳檔案的大小上限（預設 16384＝16 GB；媒體檔串流寫進磁碟，不佔記憶體）

// `crate::data` 給 dispatch.rs 用（banyan-vault 也用 #[path] 引入 dispatch.rs，它那邊的 `crate::data` 是自己引入的 data.rs）
use banyan_core::data;
mod dispatch;

use dispatch::dispatch;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Path as UrlPath, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use base64::Engine;
use serde_json::Value;
use tower_http::services::{ServeDir, ServeFile};

struct Config {
    root: PathBuf,
    /// 一個請求最多幾個位元組（`BANYAN_MAX_UPLOAD_MB`）
    max: usize,
    /// `Basic <base64>` 的完整標頭值；None 是不用登入
    auth: Option<String>,
}

fn env_or(key: &str, default: &str) -> String {
    std::env::var(key).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| default.to_string())
}

/// `banyan-server healthcheck`：Docker 的 HEALTHCHECK 用（映像裡沒有 curl），伺服器回 200 就是 0。
fn healthcheck() -> ! {
    use std::io::{Read, Write};
    let port = env_or("PORT", "8080");
    let ok = (|| -> std::io::Result<bool> {
        let mut s = std::net::TcpStream::connect(("127.0.0.1", port.parse::<u16>().unwrap_or(8080)))?;
        s.set_read_timeout(Some(std::time::Duration::from_secs(3)))?;
        s.write_all(b"GET /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
        let mut buf = [0u8; 16];
        let n = s.read(&mut buf)?;
        Ok(buf[..n].starts_with(b"HTTP/1.1 200"))
    })()
    .unwrap_or(false);
    std::process::exit(if ok { 0 } else { 1 })
}

#[tokio::main]
async fn main() {
    if std::env::args().nth(1).as_deref() == Some("healthcheck") {
        healthcheck();
    }
    let root = PathBuf::from(env_or("BANYAN_DATA", "/data"));
    let web = PathBuf::from(env_or("BANYAN_WEB", "/app/web"));
    let port: u16 = env_or("PORT", "8080").parse().expect("PORT must be a number");
    let max_mb: usize = env_or("BANYAN_MAX_UPLOAD_MB", "16384").parse().expect("BANYAN_MAX_UPLOAD_MB must be a number");

    std::fs::create_dir_all(&root).unwrap_or_else(|e| panic!("Couldn't use {}: {e}", root.display()));
    // 舊版的資料夾位置搬到新位置（和桌面版啟動時一樣）
    if let Err(e) = data::migrate_layout(&root) {
        eprintln!("Couldn't move old folders: {e}");
    }
    if !web.join("index.html").is_file() {
        eprintln!("Warning: {} has no index.html (run `npm run build:web`)", web.display());
    }

    let auth = std::env::var("BANYAN_PASSWORD").ok().filter(|p| !p.is_empty()).map(|pw| {
        let user = env_or("BANYAN_USER", "banyan");
        format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{user}:{pw}")))
    });
    let cfg = Arc::new(Config { root: root.clone(), max: max_mb * 1024 * 1024, auth });

    let app = Router::new()
        .route("/api/{cmd}", post(api))
        .nest_service("/media", ServeDir::new(root.join(data::MEDIA)))
        .fallback_service(ServeDir::new(&web).fallback(ServeFile::new(web.join("index.html"))))
        .layer(middleware::from_fn_with_state(cfg.clone(), require_login))
        // 健康檢查不用登入（Docker 的 HEALTHCHECK 用）
        .route("/healthz", get(|| async { "ok" }))
        .layer(DefaultBodyLimit::max(max_mb * 1024 * 1024))
        .with_state(cfg.clone());

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap_or_else(|e| panic!("Couldn't listen on {addr}: {e}"));
    println!(
        "Banyan is running on http://localhost:{port} (data: {}, login: {})",
        root.display(),
        if cfg.auth.is_some() { "on" } else { "off" }
    );
    axum::serve(listener, app).with_graceful_shutdown(shutdown()).await.expect("server error");
}

/// Ctrl+C 或 docker stop（SIGTERM）時結束。
async fn shutdown() {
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

/// 有設定密碼時，每個請求都要帶對的 Basic 登入（瀏覽器會自己跳出登入框，之後的 fetch 也會帶著）。
async fn require_login(State(cfg): State<Arc<Config>>, req: Request, next: Next) -> Response {
    let Some(expected) = &cfg.auth else { return next.run(req).await };
    let given = req.headers().get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or("");
    if same(given.as_bytes(), expected.as_bytes()) {
        return next.run(req).await;
    }
    let mut res = (StatusCode::UNAUTHORIZED, "Login required").into_response();
    res.headers_mut()
        .insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Basic realm=\"Banyan\", charset=\"UTF-8\""));
    res
}

/// 比較時間不受內容影響（不讓人一個字一個字猜密碼）。
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// 擋下別的網站送來的請求（CSRF）：瀏覽器會自動帶上 Basic 登入，沒設密碼時更是誰都能寫。
/// - 內容類型只收前端 `backend.ts` 送的 JSON 與原始位元組：HTML 表單送不出這兩種，別的網站用 fetch 送會先 preflight，
///   伺服器不回 CORS 標頭，瀏覽器就不會送出。
/// - 瀏覽器有送 `Sec-Fetch-Site` 時要是同一個網站（`npm run dev:web` 經 Vite 轉送，對瀏覽器來說也是同源）。
fn same_site(headers: &HeaderMap) -> Result<(), &'static str> {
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

/// `save_media` 的內容串流寫進暫存檔再算雜湊（影片可能好幾 GB，不整個放進記憶體）
async fn save_media_stream(root: PathBuf, ext: String, body: Body, max: usize) -> Result<Value, String> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;
    let tmp = data::incoming_file(&root)?;
    let written = async {
        let mut file = tokio::fs::File::create(&tmp).await.map_err(|e| e.to_string())?;
        let mut stream = body.into_data_stream();
        let mut size = 0usize;
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| e.to_string())?;
            size += chunk.len();
            if size > max {
                return Err(format!("The file is larger than {} MB (BANYAN_MAX_UPLOAD_MB)", max / 1024 / 1024));
            }
            file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        }
        file.flush().await.map_err(|e| e.to_string())
    }
    .await;
    if let Err(e) = written {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(e);
    }
    tokio::task::spawn_blocking(move || data::store_media_file(&root, &tmp, &ext).map(Value::from))
        .await
        .unwrap_or_else(|e| Err(e.to_string()))
}

/// `POST /api/<指令名>`：參數是 JSON（和 Tauri 的 invoke 一樣用 camelCase），`save_media` 是原始位元組。
/// 成功回傳 JSON；失敗是 400 與錯誤訊息文字（前端照 Tauri 的習慣把它當成 reject 的值）。
async fn api(State(cfg): State<Arc<Config>>, UrlPath(cmd): UrlPath<String>, headers: HeaderMap, body: Body) -> Response {
    if let Err(e) = same_site(&headers) {
        return (StatusCode::FORBIDDEN, e).into_response();
    }
    let root = cfg.root.clone();
    let ext = headers.get("x-ext").and_then(|v| v.to_str().ok()).map(str::to_string);
    let result = if cmd == "save_media" {
        Ok(save_media_stream(root, ext.unwrap_or_else(|| "bin".into()), body, cfg.max).await)
    } else {
        match axum::body::to_bytes(body, cfg.max).await {
            Ok(body) => tokio::task::spawn_blocking(move || dispatch(&root, &cmd, ext.as_deref(), &body)).await,
            Err(e) => return (StatusCode::BAD_REQUEST, e.to_string()).into_response(),
        }
    };
    match result {
        Ok(Ok(v)) => {
            let mut res = Response::new(Body::from(v.to_string()));
            res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
            res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            res
        }
        Ok(Err(e)) => (StatusCode::BAD_REQUEST, e).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    fn temp_root(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("banyan-server-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn run(root: &Path, cmd: &str, args: Value) -> Result<Value, String> {
        dispatch(root, cmd, None, args.to_string().as_bytes())
    }

    #[test]
    fn journal_round_trip() {
        let root = temp_root("journal");
        run(&root, "journal_write", json!({ "date": "2026-11-29", "content": "# Hi" })).unwrap();
        assert_eq!(run(&root, "journal_list", json!({})).unwrap(), json!(["2026-11-29"]));
        assert_eq!(run(&root, "journal_read", json!({ "date": "2026-11-29" })).unwrap(), json!("# Hi"));
        assert!(root.join("journals/2026_11_29.md").is_file());
        assert!(run(&root, "journal_read", json!({ "date": "../x" })).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn media_is_named_by_content() {
        let root = temp_root("media");
        let v = dispatch(&root, "save_media", Some("PNG"), b"abc").unwrap();
        assert_eq!(v, json!(format!("media/{}", data::media_name(b"abc", "png"))));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn bad_requests() {
        let root = temp_root("bad");
        assert!(run(&root, "nope", json!({})).unwrap_err().contains("Unknown command"));
        assert!(run(&root, "page_read", json!({})).unwrap_err().contains("name"));
        assert!(same(b"abc", b"abc") && !same(b"abc", b"abd") && !same(b"ab", b"abc"));
    }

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
}
