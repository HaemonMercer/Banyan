//! Banyan 網頁版（`npm run build:web` 的結果，`STATION_WEB`）放在 `/`：一個 Station 帳號就能用完整的 Banyan。
//!
//! - 沒登入時 `/` 是登入頁（`web/login.html`，`POST /web/login`）。登入產生的是一般的裝置 token（和 Vault API 的
//!   `/api/v1/login` 一樣，控制台的 Devices 看得到、可以撤銷），存在 HttpOnly 的 cookie：網頁版的資料指令
//!   （`backend.ts` 的 `POST api/<指令名>`）與 `<img src="media/…">` 都帶不了 Bearer 標頭。
//! - 登入後的 `index.html` 在最前面插入一小段程式，把同一個 token 寫進 `localStorage["banyan.vault"]`：
//!   網頁版因此是「登入 Vault」＝ Notion 模式（`vault.ts` 的 `vaultLazy()`），日記、頁面、白板、Desk 經 `/api/v1` 同步，
//!   Drawer、範本、樣式、版本歷史、字預測經 `/api/<指令名>` 讀寫使用者的 Banyan 資料夾（`storage::banyan_root`，
//!   就是 `homes/<使用者>/Banyan`，和寫出／讀進、媒體檔是同一個資料夾）。
//! - 資料指令照 `server/src/dispatch.rs`（`#[path]` 引入，和 Docker 版、banyan-vault 一模一樣）。
//! - token 失效（在設定按了 Sign out、管理員撤銷、改了密碼）時 `/api/<指令名>` 回 401，`backend.ts` 重新載入 → 登入頁。
//! - cookie 是 `SameSite=Lax`：別的網站送不出帶 cookie 的 fetch／表單 POST；資料指令另外照 Docker 版檢查內容類型與 `Sec-Fetch-Site`。
//!   `/api/v1`、`/console/` 照舊只認 Bearer（不看 cookie）。

use std::path::{Component, Path, PathBuf};

use axum::body::Body;
use axum::extract::{Json, Path as UrlPath, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use tower_http::services::ServeDir;

use crate::app::Shared;
use crate::auth::{self, Session};
use crate::data;
use crate::dispatch::dispatch;
use crate::error::Error;

pub const COOKIE: &str = "station_session";
const LOGIN_HTML: &str = include_str!("../web/login.html");
/// 一般資料指令（不是媒體檔）的大小上限
const MAX_JSON: usize = 256 * 1024 * 1024;

/// 前端的資料夾：`STATION_WEB`（Docker 是 /app/web），沒設時找 `../dist-web`（在 station/ 裡 `cargo run`）。沒有 index.html 就是 None。
pub fn web_dir(env: Option<String>) -> Option<PathBuf> {
    let dir = PathBuf::from(env.filter(|v| !v.trim().is_empty()).unwrap_or_else(|| "../dist-web".into()));
    dir.join("index.html").is_file().then(|| std::fs::canonicalize(&dir).unwrap_or(dir))
}

/* ─── cookie ─── */

/// Cookie 標頭裡的 token
pub fn cookie_token(h: &HeaderMap) -> String {
    for v in h.get_all(header::COOKIE) {
        let Ok(v) = v.to_str() else { continue };
        for pair in v.split(';') {
            if let Some((k, val)) = pair.trim().split_once('=') {
                if k.trim() == COOKIE {
                    return val.trim().to_string();
                }
            }
        }
    }
    String::new()
}

fn https(h: &HeaderMap) -> bool {
    h.get("x-forwarded-proto").and_then(|v| v.to_str().ok()).is_some_and(|p| p.eq_ignore_ascii_case("https"))
}

/// Set-Cookie：token 空的是清掉
pub fn set_cookie(token: &str, secure: bool) -> HeaderValue {
    let age = if token.is_empty() { 0 } else { 400 * 24 * 3600 };
    let s = format!("{COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={age}{}", if secure { "; Secure" } else { "" });
    HeaderValue::from_str(&s).expect("cookie is ascii")
}

async fn session(app: &Shared, h: &HeaderMap) -> Option<(Session, String)> {
    let token = cookie_token(h);
    if token.is_empty() {
        return None;
    }
    let t = token.clone();
    app.db.run(move |c| auth::authenticate(c, &t)).await.ok().map(|s| (s, token))
}

async fn user_root(app: &Shared, user: &str) -> Result<PathBuf, Error> {
    let u = user.to_string();
    app.db.run(move |c| crate::storage::banyan_root(c, &u)).await
}

/// 擋下別的網站送來的請求（和 Docker 版 `server/` 的規則一樣）：只收 JSON 與原始位元組（HTML 表單送不出），
/// 瀏覽器有送 `Sec-Fetch-Site` 時要是同一個網站。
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

fn text(status: StatusCode, msg: impl Into<String>) -> Response {
    let mut res = (status, msg.into()).into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/* ─── 登入 ─── */

/// 顯示工作階段的名稱：舊版的網頁登入存的是整串 User-Agent（「Web — Mozilla/5.0 …」），顯示時換成短的
pub fn session_label(label: &str) -> String {
    match label.strip_prefix("Web — ") {
        Some(ua) if ua.starts_with("Mozilla/") => format!("Web — {}", browser_label(ua)),
        _ => label.to_string(),
    }
}

/// 控制台的工作階段清單用的名稱：從 User-Agent 認出瀏覽器與系統（「Chrome on macOS」），認不出來就是截短的原文
fn browser_label(ua: &str) -> String {
    let browser = [("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"), ("Version/", "Safari")]
        .into_iter()
        .find(|(k, _)| ua.contains(k))
        .map(|(_, n)| n);
    let os = [("Android", "Android"), ("iPhone", "iPhone"), ("iPad", "iPad"), ("Windows", "Windows"), ("Mac OS X", "macOS"), ("CrOS", "ChromeOS"), ("Linux", "Linux")]
        .into_iter()
        .find(|(k, _)| ua.contains(k))
        .map(|(_, n)| n);
    match (browser, os) {
        (Some(b), Some(o)) => format!("{b} on {o}"),
        (Some(b), None) => b.to_string(),
        (None, Some(o)) => format!("Browser on {o}"),
        (None, None) if ua.trim().is_empty() => "Browser".to_string(),
        (None, None) => ua.chars().take(60).collect(),
    }
}

/// `POST /web/login` { user, password, device }：登入、設 cookie（token 不回給頁面）
pub async fn login(State(app): State<Shared>, crate::http::Ip(ip): crate::http::Ip, headers: HeaderMap, Json(b): Json<Value>) -> Response {
    if let Err(e) = same_site(&headers) {
        return text(StatusCode::FORBIDDEN, e);
    }
    if app.limiter.blocked(&ip) {
        return Error::new(StatusCode::TOO_MANY_REQUESTS, "Too many tries. Wait a few minutes.").into_response();
    }
    let user = b["user"].as_str().map(str::to_string);
    let pw = b["password"].as_str().unwrap_or("").to_string();
    let device = b["device"].as_str().unwrap_or("").chars().take(80).collect::<String>();
    let label = format!("Web — {}", browser_label(headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("")));
    let ip2 = ip.clone();
    match app.db.run(move |c| auth::login(c, user.as_deref(), &pw, &device, &label, &ip2)).await {
        Ok((token, user)) => {
            app.limiter.ok(&ip);
            let mut res = Json(json!({ "user": user })).into_response();
            res.headers_mut().insert(header::SET_COOKIE, set_cookie(&token, https(&headers)));
            res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            res
        }
        Err(e) => {
            if e.status == StatusCode::UNAUTHORIZED {
                app.limiter.fail(&ip);
            }
            e.into_response()
        }
    }
}

/// `POST /web/signout`：撤銷 cookie 的 token、清掉 cookie（網頁版在設定按 Sign out 時，`vault.ts` 已經撤銷了 token，這裡只是補清 cookie）
pub async fn signout(State(app): State<Shared>, headers: HeaderMap) -> Response {
    if let Err(e) = same_site(&headers) {
        return text(StatusCode::FORBIDDEN, e);
    }
    let t = cookie_token(&headers);
    if !t.is_empty() {
        let _ = app.db.run(move |c| auth::logout(c, &t)).await;
    }
    let mut res = Json(json!({ "ok": true })).into_response();
    res.headers_mut().insert(header::SET_COOKIE, set_cookie("", https(&headers)));
    res
}

/* ─── 資料指令與媒體檔 ─── */

/// `POST /api/<指令名>`：和 Docker 版一樣（JSON 參數、`save_media` 是原始位元組；失敗是 400＋文字），資料夾是登入者的 Banyan 資料夾
pub async fn api(State(app): State<Shared>, UrlPath(cmd): UrlPath<String>, headers: HeaderMap, body: Body) -> Response {
    if let Err(e) = same_site(&headers) {
        return text(StatusCode::FORBIDDEN, e);
    }
    let Some((s, _)) = session(&app, &headers).await else {
        return text(StatusCode::UNAUTHORIZED, "Sign in first");
    };
    let root = match user_root(&app, &s.user).await {
        Ok(r) => r,
        Err(e) => return text(StatusCode::INTERNAL_SERVER_ERROR, e.msg),
    };
    let ext = headers.get("x-ext").and_then(|v| v.to_str().ok()).map(str::to_string);
    let result = if cmd == "save_media" {
        save_media(root, ext.unwrap_or_else(|| "bin".into()), body, app.max_upload).await
    } else {
        match axum::body::to_bytes(body, MAX_JSON).await {
            Ok(body) => tokio::task::spawn_blocking(move || dispatch(&root, &cmd, ext.as_deref(), &body)).await.unwrap_or_else(|e| Err(e.to_string())),
            Err(e) => Err(e.to_string()),
        }
    };
    match result {
        Ok(v) => {
            let mut res = Response::new(Body::from(v.to_string()));
            res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
            res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            res
        }
        Err(e) => text(StatusCode::BAD_REQUEST, e),
    }
}

/// `save_media` 的內容串流寫進暫存檔再算雜湊（影片可能好幾 GB，不整個放進記憶體）
async fn save_media(root: PathBuf, ext: String, body: Body, max: u64) -> Result<Value, String> {
    let tmp = data::incoming_file(&root)?;
    let written = async {
        let mut f = tokio::fs::File::create(&tmp).await.map_err(|e| e.to_string())?;
        crate::serve::write_body(body, &mut f, max).await.map_err(|e| e.msg)
    }
    .await;
    if let Err(e) = written {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(e);
    }
    tokio::task::spawn_blocking(move || data::store_media_file(&root, &tmp, &ext).map(Value::from)).await.unwrap_or_else(|e| Err(e.to_string()))
}

/// `GET /media/<檔名>`：網頁版的 `media/…` 相對網址（cookie 登入）；和 `/api/v1/media/<檔名>` 是同一個資料夾
pub async fn media(State(app): State<Shared>, UrlPath(name): UrlPath<String>, method: Method, headers: HeaderMap) -> Response {
    let Some((s, _)) = session(&app, &headers).await else {
        return text(StatusCode::UNAUTHORIZED, "Sign in first");
    };
    crate::http::send_media(&app, &s.user, &name, &method, &headers).await.unwrap_or_else(IntoResponse::into_response)
}

/* ─── 頁面 ─── */

/// 路徑 → web 資料夾裡的檔案（擋 `..`、絕對路徑）
pub fn asset_path(web: &Path, url_path: &str) -> Option<PathBuf> {
    let rel = url_path.trim_start_matches('/');
    if rel.is_empty() {
        return None;
    }
    let p = Path::new(rel);
    if !p.components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    let full = web.join(p);
    full.is_file().then_some(full)
}

/// 登入後的 index.html：最前面插入一段把 cookie 的 token 寫進 `localStorage["banyan.vault"]` 的程式
/// （網頁版因此是登入 Vault 的 Notion 模式；換了帳號就換掉，同一個帳號保留 keepAll）。
pub fn inject_session(index: &str, user: &str, token: &str) -> String {
    let s = json!({ "user": user, "token": token }).to_string().replace('<', "\\u003c");
    let script = format!(
        r#"<script>(function(){{var k="banyan.vault",s={s};try{{var c=JSON.parse(localStorage.getItem(k)||"null")||{{}};if(c.token!==s.token||c.on!==true||c.user!==s.user||c.url!==location.origin)localStorage.setItem(k,JSON.stringify({{url:location.origin,user:s.user,token:s.token,on:true,keepAll:c.user===s.user&&c.keepAll===true}}))}}catch(e){{}}}})()</script>"#
    );
    match index.find("<head>") {
        Some(i) => format!("{}{script}{}", &index[..i + 6], &index[i + 6..]),
        None => format!("{script}{index}"),
    }
}

fn html(body: String) -> Response {
    let mut res = Response::new(Body::from(body));
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/// 其他所有 GET：沒有前端就是原本的說明頁；有前端時，登入了給檔案或 index.html，沒登入給登入頁。
pub async fn page(State(app): State<Shared>, req: Request) -> Response {
    let path = req.uri().path().to_string();
    // `/api/…`、`/console/…` 沒有對應的路由：照 API 的格式回 404，不要回網頁
    if path.starts_with("/api/") || path.starts_with("/console/") || path.starts_with("/web/") {
        return crate::error::not_found("not found").into_response();
    }
    if req.method() != Method::GET && req.method() != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let Some(web) = app.web.clone() else {
        return crate::http::landing(State(app), req.headers().clone()).await.into_response();
    };
    // 登入頁也要用的圖示，不用登入
    if path == "/favicon.svg" {
        if let Ok(res) = ServeDir::new(&web).try_call(req).await {
            return res.into_response();
        }
        return StatusCode::NOT_FOUND.into_response();
    }
    let file = asset_path(&web, &path).filter(|p| p.file_name().is_some_and(|n| n != "index.html"));
    let Some((s, token)) = session(&app, req.headers()).await else {
        return if file.is_some() { text(StatusCode::UNAUTHORIZED, "Sign in first") } else { html(LOGIN_HTML.to_string()) };
    };
    if file.is_some() {
        return match ServeDir::new(&web).try_call(req).await {
            Ok(res) => res.into_response(),
            Err(e) => text(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
        };
    }
    // 看起來是檔案（有副檔名）卻不存在：404，其他路徑都是 App 本身
    if path.rsplit('/').next().is_some_and(|last| last.contains('.') && last != "index.html") {
        return StatusCode::NOT_FOUND.into_response();
    }
    match tokio::fs::read_to_string(web.join("index.html")).await {
        Ok(index) => html(inject_session(&index, &s.user, &token)),
        Err(e) => text(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut m = HeaderMap::new();
        for (k, v) in pairs {
            m.append(*k, HeaderValue::from_static(v));
        }
        m
    }

    #[test]
    fn cookies() {
        assert_eq!(cookie_token(&h(&[("cookie", "a=1; station_session=abc ; b=2")])), "abc");
        assert_eq!(cookie_token(&h(&[("cookie", "a=1"), ("cookie", "station_session=x")])), "x");
        assert_eq!(cookie_token(&h(&[("cookie", "xstation_session=abc")])), "");
        assert_eq!(cookie_token(&h(&[])), "");
        let c = set_cookie("t", true);
        let c = c.to_str().unwrap();
        assert!(c.contains("HttpOnly") && c.contains("SameSite=Lax") && c.contains("Secure") && c.starts_with("station_session=t;"));
        assert!(set_cookie("", false).to_str().unwrap().contains("Max-Age=0"));
    }

    #[test]
    fn cross_site_requests_are_refused() {
        assert!(same_site(&h(&[("content-type", "application/json")])).is_ok());
        assert!(same_site(&h(&[("content-type", "application/octet-stream"), ("sec-fetch-site", "same-origin")])).is_ok());
        assert!(same_site(&h(&[("content-type", "text/plain")])).is_err());
        assert!(same_site(&h(&[("content-type", "application/x-www-form-urlencoded")])).is_err());
        assert!(same_site(&h(&[("content-type", "application/json"), ("sec-fetch-site", "cross-site")])).is_err());
    }

    #[test]
    fn assets_stay_inside_the_web_folder() {
        let t = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(t.path().join("assets")).unwrap();
        std::fs::write(t.path().join("assets/a.js"), "x").unwrap();
        std::fs::write(t.path().join("index.html"), "<html><head></head></html>").unwrap();
        assert!(asset_path(t.path(), "/assets/a.js").is_some());
        assert!(asset_path(t.path(), "/").is_none());
        assert!(asset_path(t.path(), "/assets").is_none());
        assert!(asset_path(t.path(), "/../etc/passwd").is_none());
        assert!(asset_path(t.path(), "/assets/../index.html").is_none());
        assert!(asset_path(t.path(), "/nope.js").is_none());
        assert_eq!(web_dir(Some(t.path().display().to_string())), Some(std::fs::canonicalize(t.path()).unwrap()));
        assert_eq!(web_dir(Some(t.path().join("assets").display().to_string())), None);
    }

    #[test]
    fn index_gets_the_session() {
        let out = inject_session("<!doctype html><html><head><title>B</title></head></html>", "ann</script>", "ab12");
        assert!(out.starts_with("<!doctype html><html><head><script>"));
        assert!(out.contains(r#""token":"ab12""#));
        assert!(!out.contains("ann</script>"), "user names can't close the script");
        assert!(out.contains("<title>B</title>"));
    }

    #[test]
    fn commands_write_the_users_folder() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("homes/ann/Banyan");
        let r = dispatch(&root, "drawer_write", None, br#"{"content":"{}"}"#);
        assert!(r.is_ok(), "{r:?}");
        assert!(root.join("drawer/library.json").is_file());
        assert!(dispatch(&root, "nope", None, b"{}").unwrap_err().contains("Unknown command"));
    }

    #[test]
    fn browser_labels() {
        let mac_chrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
        assert_eq!(browser_label(mac_chrome), "Chrome on macOS");
        let win_edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";
        assert_eq!(browser_label(win_edge), "Edge on Windows");
        let iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
        assert_eq!(browser_label(iphone), "Safari on iPhone");
        let android = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";
        assert_eq!(browser_label(android), "Chrome on Android");
        assert_eq!(browser_label("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0"), "Firefox on Linux");
        assert_eq!(browser_label(""), "Browser");
        assert_eq!(browser_label("curl/8.0"), "curl/8.0");
        assert_eq!(session_label(&format!("Web — {mac_chrome}")), "Web — Chrome on macOS");
        assert_eq!(session_label("Console"), "Console");
        assert_eq!(session_label("Web — Chrome on macOS"), "Web — Chrome on macOS");
    }
}
