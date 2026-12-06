//! HTTP 路由：
//!   /api/v1/…        Vault API v1（和 banyan-vault-node 相容，Banyan 的 `vault.ts` 不用改就能用）
//!   /api/v1/fs/…     File Station（任何登入的使用者，依共用資料夾的權限）
//!   /api/v1/admin/…  控制台的管理 API（只有管理員）
//!   /console/        控制台網頁（`console/`，編進執行檔）
//!   /、/api/<指令>、/media/  Banyan 網頁版（`web.rs`）
//! `/api/v1` 的登入一律是 Bearer token（不用 cookie，沒有 CSRF 的問題）；只有網頁版的資料指令與媒體檔看 cookie（`web.rs`）。

use std::collections::HashMap;
use std::convert::Infallible;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::{ConnectInfo, DefaultBodyLimit, FromRequestParts, Json, Path, Query, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::sse::{Event as SseEvent, KeepAlive, Sse};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::routing::{get, post, put};
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio_stream::StreamExt;
use tokio_stream::wrappers::BroadcastStream;
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::app::{station_env, App, Shared, VERSION};
use crate::auth::{self, Session};
use crate::db::{log, now};
use crate::error::{Error, R, bad, conflict, forbidden, internal, not_found};
use crate::hub::Person;
use crate::protocol::{default_search_kinds, is_kind, kinds, pull_skip, valid_media_name};
use crate::serve::{SendOpts, mime_of, send_file, write_body};
use crate::{backup, files, links, storage, sync, tasks};

type Q = Query<HashMap<String, String>>;

fn q<'a>(q: &'a HashMap<String, String>, k: &str) -> &'a str {
    q.get(k).map(String::as_str).unwrap_or("")
}
fn qn(q: &HashMap<String, String>, k: &str, d: i64) -> i64 {
    q.get(k).and_then(|v| v.parse().ok()).unwrap_or(d)
}
fn s(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}

/* ─── 登入的 extractor ─── */

fn bearer(h: &HeaderMap) -> String {
    h.get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")))
        .map(|t| t.trim().to_string())
        .unwrap_or_default()
}

/// 用戶端的 IP；從本機的反向代理來的才看 X-Forwarded-For
fn client_ip(parts: &Parts) -> String {
    let remote = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
    if remote.is_some_and(|ip| ip.is_loopback()) {
        if let Some(f) = parts.headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
            if let Some(first) = f.split(',').next() {
                return first.trim().to_string();
            }
        }
    }
    remote.map(|ip| ip.to_string()).unwrap_or_default()
}

pub struct Auth(pub Session);
pub struct Admin(pub Session);
pub struct Ip(pub String);

impl FromRequestParts<Shared> for Auth {
    type Rejection = Error;
    async fn from_request_parts(parts: &mut Parts, app: &Shared) -> Result<Self, Self::Rejection> {
        let token = bearer(&parts.headers);
        Ok(Auth(app.db.run(move |c| auth::authenticate(c, &token)).await?))
    }
}

impl FromRequestParts<Shared> for Admin {
    type Rejection = Error;
    async fn from_request_parts(parts: &mut Parts, app: &Shared) -> Result<Self, Self::Rejection> {
        let Auth(s) = Auth::from_request_parts(parts, app).await?;
        if !s.admin {
            return Err(forbidden("Only administrators can do this"));
        }
        Ok(Admin(s))
    }
}

impl FromRequestParts<Shared> for Ip {
    type Rejection = Infallible;
    async fn from_request_parts(parts: &mut Parts, _: &Shared) -> Result<Self, Self::Rejection> {
        Ok(Ip(client_ip(parts)))
    }
}

/* ─── 路由 ─── */

pub fn router(app: Shared) -> Router {
    let cors = CorsLayer::new()
        // 只用 Bearer、不用 cookie：任何來源都可以（Banyan 桌面版是 tauri://、網頁版在別的網域）
        .allow_origin(AllowOrigin::mirror_request())
        .allow_methods([Method::GET, Method::HEAD, Method::POST, Method::PUT, Method::PATCH, Method::DELETE, Method::OPTIONS])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE, header::RANGE])
        .expose_headers([header::CONTENT_RANGE, header::CONTENT_LENGTH, header::ACCEPT_RANGES])
        .max_age(Duration::from_secs(86400));

    let vault = Router::new()
        .route("/hello", get(hello))
        .route("/setup", post(setup))
        .route("/login", post(login).delete(logout))
        .route("/me", get(me))
        .route("/me/password", post(change_password))
        .route("/me/devices", get(my_devices))
        .route("/me/devices/{id}", axum::routing::delete(revoke_my_device))
        .route("/sync", get(pull).post(push))
        .route("/index", get(index))
        .route("/conflicts", get(conflicts))
        .route("/conflicts/{cid}", axum::routing::delete(drop_conflict))
        .route("/search", get(search))
        .route("/events", get(events))
        .route("/presence", post(presence))
        .route("/media", get(media_list))
        .route("/media/{name}", get(media_get).head(media_get).put(media_put))
        .route("/media/{name}/link", post(media_link))
        .route("/stream/{token}/{name}", get(stream_get).head(stream_get))
        .route("/fs/shares", get(fs_shares))
        .route("/fs/list", get(fs_list))
        .route("/fs/mkdir", post(fs_mkdir))
        .route("/fs/move", post(fs_move))
        .route("/fs/delete", post(fs_delete))
        .route("/fs/upload", put(fs_upload))
        .route("/fs/link", post(fs_link))
        .route("/fs/raw/{token}", get(fs_raw).head(fs_raw))
        .nest("/admin", admin_routes())
        .route("/{kind}/{id}", get(get_record));

    Router::new()
        .route("/healthz", get(healthz))
        .route("/admin", get(|| async { Redirect::permanent("/console/") }))
        .route("/console", get(|| async { Redirect::permanent("/console/") }))
        .route("/console/", get(console_index))
        .route("/console/{file}", get(console_file))
        .nest("/api/v1", vault)
        // Banyan 網頁版（web.rs）：cookie 登入的資料指令與媒體檔、登入頁；其他路徑都是 App 本身（沒有前端時 `/` 是說明頁）
        .route("/web/login", post(crate::web::login))
        .route("/web/signout", post(crate::web::signout))
        .route("/api/{cmd}", post(crate::web::api))
        .route("/media/{name}", get(crate::web::media).head(crate::web::media))
        .fallback(crate::web::page)
        .layer(middleware::from_fn_with_state(app.clone(), count_requests))
        .layer(cors)
        .layer(DefaultBodyLimit::max(256 * 1024 * 1024))
        .with_state(app)
}

async fn count_requests(State(app): State<Shared>, req: Request, next: Next) -> Response {
    app.monitor.requests.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    next.run(req).await
}

/* ─── 控制台的檔案 ─── */

const CONSOLE_HTML: &str = include_str!("../console/index.html");
const CONSOLE_JS: &str = include_str!("../console/app.js");
const CONSOLE_CSS: &str = include_str!("../console/app.css");

fn no_cache(ct: &'static str, body: &'static str) -> Response {
    ([(header::CONTENT_TYPE, ct), (header::CACHE_CONTROL, "no-cache")], body).into_response()
}

async fn console_index() -> Response {
    no_cache("text/html; charset=utf-8", CONSOLE_HTML)
}

async fn console_file(Path(file): Path<String>) -> Response {
    match file.as_str() {
        "app.js" => no_cache("text/javascript; charset=utf-8", CONSOLE_JS),
        "app.css" => no_cache("text/css; charset=utf-8", CONSOLE_CSS),
        "index.html" => no_cache("text/html; charset=utf-8", CONSOLE_HTML),
        _ => (StatusCode::NOT_FOUND, "not found").into_response(),
    }
}

pub(crate) async fn landing(State(app): State<Shared>, headers: HeaderMap) -> R<Html<String>> {
    let name = app.db.run(|c| Ok(App::server_name(c))).await?;
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("this-address");
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;");
    Ok(Html(format!(
        r#"<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>{n}</title>
<style>body{{font:15px/1.6 system-ui,sans-serif;max-width:560px;margin:12vh auto;padding:0 20px;color:#1d2a22}}code{{background:#eef3ef;padding:2px 6px;border-radius:4px}}.ok{{color:#2f7d4f}}a.btn{{display:inline-block;background:#2f7d4f;color:#fff;padding:8px 16px;border-radius:8px;text-decoration:none}}</style>
<h1>{n}</h1><p class="ok">● Banyan Station {v} is running</p>
<p><a class="btn" href="/console/">Open the console</a></p>
<p>To sync, open <b>Settings → Vault</b> in any Banyan app and enter <code>http://{h}</code>.</p>"#,
        n = esc(&name),
        v = VERSION,
        h = esc(host)
    )))
}

async fn healthz(State(app): State<Shared>) -> R<Json<Value>> {
    app.db.run(|c| Ok(c.query_row("SELECT 1", [], |_| Ok(()))?)).await?;
    Ok(Json(json!({ "ok": true })))
}

/* ─── Vault API：登入 ─── */

async fn hello(State(app): State<Shared>) -> R<Json<Value>> {
    let (name, setup, notice) = app.db.run(|c| Ok((App::server_name(c), auth::user_count(c)? == 0, crate::db::setting(c, "login_notice")?.unwrap_or_default()))).await?;
    Ok(Json(json!({ "app": "banyan-vault", "impl": "banyan-station", "version": VERSION, "kinds": kinds(), "name": name, "setup": setup, "notice": notice, "env": station_env() })))
}

/// 第一次設定（像 NAS 的開機精靈）：還沒有任何使用者時建立第一個管理員
async fn setup(State(app): State<Shared>, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let (user, pw, name) = (s(&b, "user"), s(&b, "password"), s(&b, "server_name"));
    let (token, user) = app
        .db
        .run(move |c| {
            if auth::user_count(c)? > 0 {
                return Err(forbidden("This Station is already set up"));
            }
            auth::create_user(c, &user, &pw, true)?;
            if !name.trim().is_empty() {
                crate::db::set_setting(c, "server_name", name.trim())?;
            }
            log(c, "info", "admin", &user, &ip, "Station set up; first administrator created");
            auth::login(c, Some(&user), &pw, "console", "Console", &ip)
        })
        .await?;
    Ok(Json(json!({ "token": token, "user": user })))
}

async fn login(State(app): State<Shared>, Ip(ip): Ip, headers: HeaderMap, Json(b): Json<Value>) -> R<Json<Value>> {
    if app.limiter.blocked(&ip) {
        return Err(Error::new(StatusCode::TOO_MANY_REQUESTS, "Too many tries. Wait a few minutes."));
    }
    let user = b["user"].as_str().map(str::to_string);
    let (pw, device) = (s(&b, "password"), s(&b, "device"));
    let label = Some(s(&b, "label"))
        .filter(|l| !l.is_empty())
        .unwrap_or_else(|| headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").chars().take(120).collect());
    let ip2 = ip.clone();
    match app.db.run(move |c| auth::login(c, user.as_deref(), &pw, &device, &label, &ip2)).await {
        Ok((token, user)) => {
            app.limiter.ok(&ip);
            Ok(Json(json!({ "token": token, "user": user })))
        }
        Err(e) => {
            if e.status == StatusCode::UNAUTHORIZED {
                app.limiter.fail(&ip);
            }
            Err(e)
        }
    }
}

async fn logout(State(app): State<Shared>, headers: HeaderMap) -> R<Json<Value>> {
    let t = bearer(&headers);
    app.db.run(move |c| auth::logout(c, &t)).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn me(State(app): State<Shared>, Auth(s): Auth) -> R<Json<Value>> {
    let u = s.user.clone();
    let name = app.db.run(move |c| Ok((App::server_name(c), storage::groups_of(c, &u)?))).await?;
    Ok(Json(json!({ "user": s.user, "device": s.device, "admin": s.admin, "server": name.0, "groups": name.1 })))
}

async fn change_password(State(app): State<Shared>, Auth(se): Auth, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let (old, new) = (s(&b, "old"), s(&b, "new"));
    app.db
        .run(move |c| {
            let h: String = c.query_row("SELECT pw_hash FROM users WHERE name = ?1", [&se.user], |r| r.get(0))?;
            if !auth::check_password(&old, &h) {
                return Err(forbidden("Your current password isn't right"));
            }
            auth::set_password(c, &se.user, &new)?;
            log(c, "info", "auth", &se.user, &ip, "Changed their password (all devices signed out)");
            Ok(())
        })
        .await?;
    Ok(Json(json!({ "ok": true })))
}

fn sessions(c: &rusqlite::Connection, user: Option<&str>) -> R<Vec<Value>> {
    let mut st = c.prepare(
        "SELECT substr(hash, 1, 12), user_name, device, label, ip, created_at, last_used FROM tokens WHERE ?1 IS NULL OR user_name = ?1 ORDER BY last_used DESC",
    )?;
    let rows = st
        .query_map(params![user], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?, "user": r.get::<_, String>(1)?, "device": r.get::<_, String>(2)?, "label": crate::web::session_label(&r.get::<_, String>(3)?),
                "ip": r.get::<_, String>(4)?, "created_at": r.get::<_, i64>(5)?, "last_used": r.get::<_, i64>(6)?,
            }))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

async fn my_devices(State(app): State<Shared>, Auth(s): Auth) -> R<Json<Value>> {
    Ok(Json(json!({ "sessions": app.db.run(move |c| sessions(c, Some(&s.user))).await? })))
}

async fn revoke_my_device(State(app): State<Shared>, Auth(s): Auth, Path(id): Path<String>) -> R<Json<Value>> {
    let n = app.db.run(move |c| Ok(c.execute("DELETE FROM tokens WHERE substr(hash, 1, 12) = ?1 AND user_name = ?2", params![id, s.user])?)).await?;
    if n == 0 {
        return Err(not_found("not found"));
    }
    Ok(Json(json!({ "ok": true })))
}

/* ─── Vault API：同步 ─── */

async fn pull(State(app): State<Shared>, Auth(s): Auth, Query(qs): Q) -> R<Json<Value>> {
    let since = qn(&qs, "since", 0);
    let skip: Vec<String> = q(&qs, "skip").split(',').filter(|x| !x.is_empty()).map(str::to_string).collect();
    let with: Vec<String> = q(&qs, "with").split(',').filter(|x| !x.is_empty()).map(str::to_string).collect();
    // 舊的用戶端不認得的種類（`gitnotes`）只給有要的
    let skip = pull_skip(&skip, &with);
    let device = Some(q(&qs, "device").to_string()).filter(|d| !d.is_empty()).unwrap_or(s.device.clone());
    let name = q(&qs, "name").to_string();
    Ok(Json(
        app.db
            .run(move |c| {
                let page = sync::pull(c, &s.user, since, &skip, sync::PAGE)?;
                let synced = if page["more"].as_bool() == Some(false) { page["next"].as_i64() } else { None };
                let _ = sync::touch_device(c, &s.user, &device, &name, synced);
                Ok(page)
            })
            .await?,
    ))
}

async fn push(State(app): State<Shared>, Auth(se): Auth, Json(b): Json<Value>) -> R<Json<Value>> {
    let ops = b["ops"].as_array().cloned().ok_or_else(|| bad("ops must be an array"))?;
    if ops.len() > 2000 {
        return Err(Error::new(StatusCode::PAYLOAD_TOO_LARGE, "Send at most 2000 ops at a time"));
    }
    let device = Some(s(&b, "device")).filter(|d| !d.is_empty()).unwrap_or(se.device.clone());
    let (user, dev) = (se.user.clone(), device.clone());
    let pushed = app.db.run(move |c| sync::push(c, &user, &dev, &ops)).await?;
    if !pushed.kinds.is_empty() {
        app.hub.changed(&se.user, &device, pushed.kinds);
    }
    Ok(Json(json!({ "results": pushed.results })))
}

async fn index(State(app): State<Shared>, Auth(s): Auth, Query(qs): Q) -> R<Json<Value>> {
    let since = qn(&qs, "since", 0);
    let device = Some(q(&qs, "device").to_string()).filter(|d| !d.is_empty()).unwrap_or(s.device.clone());
    let name = q(&qs, "name").to_string();
    Ok(Json(
        app.db
            .run(move |c| {
                let _ = sync::touch_device(c, &s.user, &device, &name, None);
                sync::index(c, &s.user, since, sync::PAGE * 4)
            })
            .await?,
    ))
}

async fn conflicts(State(app): State<Shared>, Auth(s): Auth) -> R<Json<Value>> {
    Ok(Json(json!({ "conflicts": app.db.run(move |c| sync::list_conflicts(c, Some(&s.user))).await? })))
}

async fn drop_conflict(State(app): State<Shared>, Auth(s): Auth, Path(cid): Path<i64>) -> R<Json<Value>> {
    if !app.db.run(move |c| sync::drop_conflict(c, Some(&s.user), cid)).await? {
        return Err(not_found("not found"));
    }
    Ok(Json(json!({ "ok": true })))
}

async fn search(State(app): State<Shared>, Auth(s): Auth, Query(qs): Q) -> R<Json<Value>> {
    let term = q(&qs, "q").to_string();
    let limit = qn(&qs, "limit", 30);
    let kinds: Vec<String> = q(&qs, "kinds").split(',').filter(|k| !k.is_empty()).map(str::to_string).collect();
    // 沒指定種類：不找舊的用戶端不認得的（打不開）
    let kinds = if kinds.is_empty() { default_search_kinds() } else { kinds };
    Ok(Json(json!({ "hits": app.db.run(move |c| sync::search(c, &s.user, &term, limit, &kinds)).await? })))
}

async fn get_record(State(app): State<Shared>, Auth(s): Auth, Path((kind, id)): Path<(String, String)>) -> R<Json<Value>> {
    if !is_kind(&kind) {
        return Err(not_found(format!("unknown kind \"{kind}\"")));
    }
    let r = app.db.run(move |c| sync::get_record(c, &s.user, &kind, &id)).await?;
    Ok(Json(json!({ "id": r["id"], "rev": r["rev"], "deleted": r["deleted"], "data": r["data"] })))
}

/* ─── 即時 ─── */

struct Leave(Shared, u64);
impl Drop for Leave {
    fn drop(&mut self) {
        self.0.hub.leave(self.1);
    }
}

async fn events(State(app): State<Shared>, Auth(s): Auth, Query(qs): Q) -> impl IntoResponse {
    let device = Some(q(&qs, "device").to_string()).filter(|d| !d.is_empty()).unwrap_or(s.device.clone());
    let person = Person { user: s.user.clone(), device, name: q(&qs, "name").into(), doc: q(&qs, "doc").into(), since: 0 };
    let (id, rx) = app.hub.join(person);
    let guard = Leave(app.clone(), id);
    let user = s.user;
    let stream = BroadcastStream::new(rx).filter_map(move |ev| {
        let _keep = &guard;
        match ev {
            Ok(e) if e.user == user => Some(Ok::<_, Infallible>(SseEvent::default().event(e.name).data(e.data.to_string()))),
            _ => None,
        }
    });
    ([("x-accel-buffering", "no")], Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(25)).text("ping")))
}

async fn presence(State(app): State<Shared>, Auth(se): Auth, Json(b): Json<Value>) -> Json<Value> {
    let device = Some(s(&b, "device")).filter(|d| !d.is_empty()).unwrap_or(se.device.clone());
    app.hub.set_doc(&se.user, &device, b["doc"].as_str().unwrap_or(""));
    Json(json!({ "ok": true }))
}

/* ─── 媒體（存在 homes/<使用者>/Banyan/media/，和桌面版的資料夾一樣） ─── */

async fn media_dir(app: &Shared, user: &str) -> R<PathBuf> {
    let u = user.to_string();
    app.db.run(move |c| Ok(storage::banyan_root(c, &u)?.join(crate::data::MEDIA))).await
}

async fn media_list(State(app): State<Shared>, Auth(s): Auth) -> R<Json<Value>> {
    let dir = media_dir(&app, &s.user).await?;
    let mut names: Vec<String> = match std::fs::read_dir(&dir) {
        Ok(rd) => rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| valid_media_name(n)).collect(),
        Err(_) => vec![],
    };
    names.sort();
    Ok(Json(json!({ "names": names })))
}

pub(crate) async fn send_media(app: &Shared, user: &str, name: &str, method: &Method, headers: &HeaderMap) -> R<Response> {
    if !valid_media_name(name) {
        return Err(bad("bad file name"));
    }
    let path = media_dir(app, user).await?.join(name);
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    send_file(&path, SendOpts { range, head: method == Method::HEAD, mime: mime_of(name), download: None, cache: "private, max-age=31536000, immutable" }).await
}

async fn media_get(State(app): State<Shared>, Auth(s): Auth, Path(name): Path<String>, method: Method, headers: HeaderMap) -> R<Response> {
    send_media(&app, &s.user, &name, &method, &headers).await
}

async fn media_put(State(app): State<Shared>, Auth(s): Auth, Path(name): Path<String>, Query(qs): Q, body: Body) -> R<Response> {
    if !valid_media_name(&name) {
        return Err(bad("bad file name"));
    }
    let (offset, total) = (qn(&qs, "offset", -1), qn(&qs, "total", -1));
    if offset < 0 || total < 0 {
        return Err(bad("bad offset or total"));
    }
    if total as u64 > app.max_upload {
        return Err(Error::new(StatusCode::PAYLOAD_TOO_LARGE, "The file is too big"));
    }
    let dir = media_dir(&app, &s.user).await?;
    let final_path = dir.join(&name);
    if let Ok(m) = std::fs::metadata(&final_path) {
        return Ok(Json(json!({ "size": m.len(), "done": true })).into_response());
    }
    let incoming = dir.parent().unwrap_or(&dir).join(crate::data::INCOMING);
    std::fs::create_dir_all(&incoming)?;
    let part = incoming.join(format!("{name}.part"));
    let have = std::fs::metadata(&part).map(|m| m.len() as i64).unwrap_or(0);
    if offset != have || offset > total {
        return Err(conflict("offset doesn't match").with(json!({ "size": have })));
    }
    let mut f = tokio::fs::OpenOptions::new().create(true).write(true).append(offset > 0).truncate(offset == 0).open(&part).await?;
    let wrote = write_body(body, &mut f, (total - offset) as u64 + 1).await;
    drop(f);
    if let Err(e) = wrote {
        if e.status == StatusCode::PAYLOAD_TOO_LARGE {
            let _ = std::fs::remove_file(&part);
            return Err(bad("more bytes than total"));
        }
        return Err(e);
    }
    let size = std::fs::metadata(&part).map(|m| m.len() as i64).unwrap_or(0);
    if size > total {
        let _ = std::fs::remove_file(&part);
        return Err(bad("more bytes than total"));
    }
    if size == total {
        std::fs::create_dir_all(&dir)?;
        std::fs::rename(&part, &final_path)?;
        return Ok(Json(json!({ "size": size, "done": true })).into_response());
    }
    Ok(Json(json!({ "size": size, "done": false })).into_response())
}

async fn media_link(State(app): State<Shared>, Auth(s): Auth, Path(name): Path<String>) -> R<Json<Value>> {
    if !valid_media_name(&name) {
        return Err(bad("bad file name"));
    }
    if !media_dir(&app, &s.user).await?.join(&name).is_file() {
        return Err(not_found("not found"));
    }
    let token = links::sign(&app.secret, json!({ "u": s.user, "n": name }), 6 * 3_600_000);
    Ok(Json(json!({ "url": format!("/api/v1/stream/{token}/{}", pct(&name)) })))
}

async fn stream_get(State(app): State<Shared>, Path((token, name)): Path<(String, String)>, method: Method, headers: HeaderMap) -> R<Response> {
    let claims = links::verify(&app.secret, &token).filter(|c| c["n"] == name).ok_or_else(|| forbidden("This link expired"))?;
    let user = claims["u"].as_str().unwrap_or("").to_string();
    send_media(&app, &user, &name, &method, &headers).await
}

fn pct(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

/* ─── File Station ─── */

async fn share_ctx(app: &Shared, s: &Session, share: &str) -> R<files::ShareCtx> {
    let (se, sh) = (s.clone(), share.to_string());
    app.db.run(move |c| files::open_share(c, &se, &sh)).await
}

async fn fs_shares(State(app): State<Shared>, Auth(s): Auth) -> R<Json<Value>> {
    Ok(Json(json!({ "shares": app.db.run(move |c| files::visible_shares(c, &s)).await? })))
}

async fn fs_list(State(app): State<Shared>, Auth(s): Auth, Query(qs): Q) -> R<Json<Value>> {
    let ctx = share_ctx(&app, &s, q(&qs, "share")).await?;
    let path = q(&qs, "path").to_string();
    let entries = tokio::task::spawn_blocking(move || files::list_dir(&ctx.root, &path)).await.map_err(|e| internal(e.to_string()))??;
    Ok(Json(json!({ "entries": entries })))
}

async fn fs_mkdir(State(app): State<Shared>, Auth(se): Auth, Json(b): Json<Value>) -> R<Json<Value>> {
    let ctx = share_ctx(&app, &se, &s(&b, "share")).await?;
    ctx.writable()?;
    files::mkdir(&ctx.root, &s(&b, "path"), &s(&b, "name"))?;
    Ok(Json(json!({ "ok": true })))
}

async fn fs_move(State(app): State<Shared>, Auth(se): Auth, Json(b): Json<Value>) -> R<Json<Value>> {
    let ctx = share_ctx(&app, &se, &s(&b, "share")).await?;
    ctx.writable()?;
    files::rename(&ctx.root, &s(&b, "from"), &s(&b, "to"))?;
    Ok(Json(json!({ "ok": true })))
}

async fn fs_delete(State(app): State<Shared>, Auth(se): Auth, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let share = s(&b, "share");
    let ctx = share_ctx(&app, &se, &share).await?;
    ctx.writable()?;
    let paths: Vec<String> = b["paths"].as_array().map(|a| a.iter().filter_map(|p| p.as_str().map(str::to_string)).collect()).unwrap_or_default();
    let n = files::delete(&ctx, &paths)?;
    let msg = format!("Deleted {n} items in {share}");
    let user = se.user.clone();
    app.db.run(move |c| Ok(log(c, "info", "files", &user, &ip, &msg))).await?;
    Ok(Json(json!({ "deleted": n })))
}

async fn fs_upload(State(app): State<Shared>, Auth(s): Auth, Query(qs): Q, body: Body) -> R<Json<Value>> {
    let ctx = share_ctx(&app, &s, q(&qs, "share")).await?;
    ctx.writable()?;
    let name = q(&qs, "name");
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err(bad("bad file name"));
    }
    let dir = storage::resolve(&ctx.root, q(&qs, "path"))?;
    let dest = dir.join(name);
    if dest.exists() && q(&qs, "overwrite") != "1" {
        return Err(conflict("There's already a file with that name"));
    }
    std::fs::create_dir_all(&dir)?;
    let tmp = dir.join(format!(".{name}.{}.upload", auth::random_hex(4)));
    let mut f = tokio::fs::File::create(&tmp).await?;
    let r = write_body(body, &mut f, app.max_upload).await;
    let _ = f.shutdown().await;
    drop(f);
    match r {
        Ok(n) => {
            std::fs::rename(&tmp, &dest)?;
            Ok(Json(json!({ "size": n })))
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(e)
        }
    }
}

async fn fs_link(State(app): State<Shared>, Auth(se): Auth, Json(b): Json<Value>) -> R<Json<Value>> {
    let share = s(&b, "share");
    let path = s(&b, "path");
    let ctx = share_ctx(&app, &se, &share).await?;
    if !storage::resolve(&ctx.root, &path)?.is_file() {
        return Err(not_found("not found"));
    }
    let token = links::sign(&app.secret, json!({ "u": se.user, "a": se.admin, "s": share, "p": path }), 3_600_000);
    Ok(Json(json!({ "url": format!("/api/v1/fs/raw/{token}") })))
}

async fn fs_raw(State(app): State<Shared>, Path(token): Path<String>, method: Method, headers: HeaderMap, Query(qs): Q) -> R<Response> {
    let c = links::verify(&app.secret, &token).ok_or_else(|| forbidden("This link expired"))?;
    let se = Session { user: s(&c, "u"), device: String::new(), admin: c["a"].as_bool().unwrap_or(false) };
    // 權限照現在的（連結發出後被拿掉權限就不能再用）
    let ctx = share_ctx(&app, &se, c["s"].as_str().unwrap_or("")).await?;
    let path = storage::resolve(&ctx.root, c["p"].as_str().unwrap_or(""))?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let inline = q(&qs, "inline") == "1";
    send_file(&path, SendOpts { range, head: method == Method::HEAD, mime: mime_of(&name), download: if inline { None } else { Some(&name) }, cache: "private, no-cache" }).await
}

/* ─── 控制台 API ─── */

fn admin_routes() -> Router<Shared> {
    Router::new()
        .route("/overview", get(overview))
        .route("/users", get(users).post(add_user))
        .route("/users/{name}", axum::routing::patch(update_user).delete(remove_user))
        .route("/groups", get(groups).post(add_group))
        .route("/groups/{name}", axum::routing::patch(update_group).delete(remove_group))
        .route("/sessions", get(all_sessions))
        .route("/sessions/{id}", axum::routing::delete(revoke_session))
        .route("/devices", get(devices))
        .route("/blocked", get(blocked))
        .route("/blocked/{ip}", axum::routing::delete(unblock))
        .route("/volumes", get(volumes).post(add_volume))
        .route("/volumes/{name}", axum::routing::delete(remove_volume))
        .route("/shares", get(shares).post(add_share))
        .route("/shares/{name}", axum::routing::patch(update_share).delete(remove_share))
        .route("/records", get(records))
        .route("/record", get(record))
        .route("/records/delete", post(delete_record))
        .route("/versions/{vid}", get(version))
        .route("/versions/{vid}/restore", post(restore_version))
        .route("/stats", get(stats))
        .route("/conflicts", get(all_conflicts))
        .route("/conflicts/{cid}", axum::routing::delete(admin_drop_conflict))
        .route("/snapshots", get(snapshots).post(take_snapshot))
        .route("/snapshots/{sid}", axum::routing::patch(update_snapshot).delete(remove_snapshot))
        .route("/snapshots/{sid}/restore", post(restore_snapshot))
        .route("/backups", get(backups))
        .route("/backups/restore", post(schedule_restore).delete(cancel_restore))
        .route("/tasks", get(task_list).post(add_task))
        .route("/tasks/catalog", get(|| async { Json(tasks::steps_catalog()) }))
        .route("/tasks/{id}", put(save_task).delete(remove_task))
        .route("/tasks/{id}/run", post(run_task))
        .route("/runs", get(task_runs))
        .route("/logs", get(logs))
        .route("/monitor", get(monitor))
        .route("/settings", get(settings).patch(update_settings))
}

/// 管理動作：在資料庫裡做、記進記錄中心
async fn admin_do<T: Send + 'static>(app: &Shared, who: &Session, ip: &str, what: String, f: impl FnOnce(&mut rusqlite::Connection) -> R<T> + Send + 'static) -> R<T> {
    let (u, ip) = (who.user.clone(), ip.to_string());
    app.db
        .run(move |c| {
            let r = f(c)?;
            log(c, "info", "admin", &u, &ip, &what);
            Ok(r)
        })
        .await
}

fn ok() -> Json<Value> {
    Json(json!({ "ok": true }))
}

async fn overview(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    let backup_targets = app.db.run(backup_targets).await?;
    let latest_backup = tokio::task::spawn_blocking(move || backup::list(&backup_targets).into_iter().next()).await.map_err(|e| internal(e.to_string()))?;
    let pending = backup::pending(&app.data_dir);
    let online = app.hub.online();
    let lb = latest_backup.clone();
    let mut data = app
        .db
        .run(move |c| {
            let count = |sql: &str| -> R<i64> { Ok(c.query_row(sql, [], |r| r.get(0))?) };
            let volumes = storage::list_volumes(c)?;
            let tasks = tasks::list(c)?;
            let mut notes: Vec<Value> = Vec::new();
            for v in &volumes {
                let name = v["name"].as_str().unwrap_or("");
                if v["online"] == false {
                    notes.push(json!({ "level": "error", "text": format!("Volume {name} is offline ({})", v["path"].as_str().unwrap_or("")), "page": "storage" }));
                } else if let (Some(t), Some(f)) = (v["total"].as_u64(), v["free"].as_u64()) {
                    if t > 0 && (t - f) * 100 / t >= 90 {
                        notes.push(json!({ "level": "warn", "text": format!("Volume {name} is {}% full", (t - f) * 100 / t), "page": "storage" }));
                    }
                }
            }
            for t in &tasks {
                if matches!(t["last_status"].as_str(), Some("failed" | "partial")) && t["enabled"] == true {
                    notes.push(json!({ "level": "error", "text": format!("Task \"{}\" {} last time", t["name"].as_str().unwrap_or(""), if t["last_status"] == "failed" { "failed" } else { "partly failed" }), "page": "tasks" }));
                }
            }
            let conflicts = count("SELECT count(*) FROM conflicts")?;
            if conflicts > 0 {
                notes.push(json!({ "level": "info", "text": format!("{conflicts} sync conflicts are waiting (users can Restore them in Banyan)"), "page": "data" }));
            }
            match lb.as_ref().and_then(|b| b["manifest"]["created_at"].as_i64()) {
                None => notes.push(json!({ "level": "warn", "text": "There's no backup yet. Run the Weekly backup task.", "page": "backup" })),
                Some(t) if now() - t > 8 * 86_400_000 => notes.push(json!({ "level": "warn", "text": "The last backup is more than a week old", "page": "backup" })),
                _ => {}
            }
            let mut st = c.prepare("SELECT at, level, category, user_name, message FROM logs ORDER BY id DESC LIMIT 8")?;
            let recent: Vec<Value> = st
                .query_map([], |r| Ok(json!({ "at": r.get::<_, i64>(0)?, "level": r.get::<_, String>(1)?, "category": r.get::<_, String>(2)?, "user": r.get::<_, String>(3)?, "message": r.get::<_, String>(4)? })))?
                .collect::<Result<_, _>>()?;
            Ok(json!({
                "name": App::server_name(c),
                "counts": {
                    "users": count("SELECT count(*) FROM users")?, "groups": count("SELECT count(*) FROM groups")?,
                    "devices": count("SELECT count(*) FROM tokens")?, "records": count("SELECT count(*) FROM records WHERE NOT deleted")?,
                    "versions": count("SELECT count(*) FROM versions")?, "snapshots": count("SELECT count(*) FROM snapshots")?,
                    "shares": count("SELECT count(*) FROM shares")?, "conflicts": conflicts, "tasks": tasks.len(),
                },
                "volumes": volumes, "tasks": tasks, "notifications": notes, "recent": recent,
            }))
        })
        .await?;
    if let Some(p) = &pending {
        data["notifications"].as_array_mut().unwrap().insert(0, json!({ "level": "warn", "text": format!("A restore from {} will run the next time Station starts", p["path"].as_str().unwrap_or("")), "page": "backup" }));
    }
    data["version"] = json!(VERSION);
    data["started"] = json!(app.started);
    data["system"] = app.monitor.system();
    data["now"] = app.monitor.latest();
    data["online"] = json!(online);
    data["last_backup"] = latest_backup.unwrap_or(Value::Null);
    data["data_dir"] = json!(app.data_dir.to_string_lossy());
    Ok(Json(data))
}

async fn users(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    let rows = app
        .db
        .run(|c| {
            let mut st = c.prepare(
                "SELECT u.name, u.is_admin, u.disabled, u.email, u.description, u.created_at,
                        (SELECT count(*) FROM records r WHERE r.user_name = u.name AND NOT r.deleted),
                        (SELECT count(*) FROM tokens t WHERE t.user_name = u.name),
                        (SELECT max(last_used) FROM tokens t WHERE t.user_name = u.name)
                   FROM users u ORDER BY u.name",
            )?;
            let mut rows: Vec<Value> = st
                .query_map([], |r| {
                    Ok(json!({
                        "name": r.get::<_, String>(0)?, "admin": r.get::<_, i64>(1)? != 0, "disabled": r.get::<_, i64>(2)? != 0,
                        "email": r.get::<_, String>(3)?, "description": r.get::<_, String>(4)?, "created_at": r.get::<_, i64>(5)?,
                        "records": r.get::<_, i64>(6)?, "devices": r.get::<_, i64>(7)?, "last_seen": r.get::<_, Option<i64>>(8)?,
                    }))
                })?
                .collect::<Result<_, _>>()?;
            for u in rows.iter_mut() {
                let name = u["name"].as_str().unwrap_or("").to_string();
                u["groups"] = json!(storage::groups_of(c, &name)?);
                u["home"] = json!(storage::home_dir(c, &name)?.to_string_lossy());
            }
            Ok(rows)
        })
        .await?;
    Ok(Json(json!({ "users": rows })))
}

fn set_groups(c: &rusqlite::Connection, user: &str, groups: &Value) -> R<()> {
    if let Some(list) = groups.as_array() {
        c.execute("DELETE FROM group_members WHERE user_name = ?1", [user])?;
        for g in list.iter().filter_map(Value::as_str) {
            c.execute("INSERT OR IGNORE INTO group_members (group_name, user_name) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM groups WHERE name = ?1)", params![g, user])?;
        }
    }
    Ok(())
}

async fn add_user(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let name = s(&b, "name");
    admin_do(&app, &who, &ip, format!("Created user {name}"), move |c| {
        auth::create_user(c, &name, &s(&b, "password"), b["admin"].as_bool().unwrap_or(false))?;
        c.execute("UPDATE users SET email = ?2, description = ?3 WHERE name = ?1", params![name, s(&b, "email"), s(&b, "description")])?;
        set_groups(c, &name, &b["groups"])?;
        std::fs::create_dir_all(storage::banyan_root(c, &name)?)?;
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn update_user(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(name): Path<String>, Json(b): Json<Value>) -> R<Json<Value>> {
    let me = who.user.clone();
    admin_do(&app, &who, &ip, format!("Changed user {name}"), move |c| {
        c.query_row("SELECT 1 FROM users WHERE name = ?1", [&name], |_| Ok(())).optional()?.ok_or_else(|| not_found("No such user"))?;
        if name == me && (b["admin"] == false || b["disabled"] == true) {
            return Err(bad("You can't remove your own administrator rights or disable yourself"));
        }
        if let Some(a) = b["admin"].as_bool() {
            c.execute("UPDATE users SET is_admin = ?2 WHERE name = ?1", params![name, a as i64])?;
        }
        if let Some(d) = b["disabled"].as_bool() {
            c.execute("UPDATE users SET disabled = ?2 WHERE name = ?1", params![name, d as i64])?;
            if d {
                c.execute("DELETE FROM tokens WHERE user_name = ?1", [&name])?;
            }
        }
        for k in ["email", "description"] {
            if let Some(v) = b[k].as_str() {
                c.execute(&format!("UPDATE users SET {k} = ?2 WHERE name = ?1"), params![name, v])?;
            }
        }
        if let Some(pw) = b["password"].as_str().filter(|p| !p.is_empty()) {
            auth::set_password(c, &name, pw)?;
        }
        set_groups(c, &name, &b["groups"])?;
        let admins: i64 = c.query_row("SELECT count(*) FROM users WHERE is_admin AND NOT disabled", [], |r| r.get(0))?;
        if admins == 0 {
            return Err(bad("There must be at least one administrator"));
        }
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn remove_user(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(name): Path<String>) -> R<Json<Value>> {
    if name == who.user {
        return Err(bad("You can't remove yourself"));
    }
    admin_do(&app, &who, &ip, format!("Removed user {name} (home folder kept)"), move |c| {
        if c.execute("DELETE FROM users WHERE name = ?1", [&name])? == 0 {
            return Err(not_found("No such user"));
        }
        c.execute("DELETE FROM share_acl WHERE principal = ?1", [format!("u:{name}")])?;
        c.execute("DELETE FROM snapshots WHERE user_name = ?1", [&name])?;
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn groups(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    let rows = app
        .db
        .run(|c| {
            let mut st = c.prepare("SELECT name, description, created_at FROM groups ORDER BY name")?;
            let mut rows: Vec<Value> = st
                .query_map([], |r| Ok(json!({ "name": r.get::<_, String>(0)?, "description": r.get::<_, String>(1)?, "created_at": r.get::<_, i64>(2)? })))?
                .collect::<Result<_, _>>()?;
            for g in rows.iter_mut() {
                let mut st = c.prepare("SELECT user_name FROM group_members WHERE group_name = ?1 ORDER BY user_name")?;
                let members: Vec<String> = st.query_map([g["name"].as_str().unwrap_or("")], |r| r.get(0))?.collect::<Result<_, _>>()?;
                g["members"] = json!(members);
            }
            Ok(rows)
        })
        .await?;
    Ok(Json(json!({ "groups": rows })))
}

fn set_members(c: &rusqlite::Connection, group: &str, members: &Value) -> R<()> {
    if let Some(list) = members.as_array() {
        c.execute("DELETE FROM group_members WHERE group_name = ?1", [group])?;
        for u in list.iter().filter_map(Value::as_str) {
            c.execute("INSERT OR IGNORE INTO group_members (group_name, user_name) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM users WHERE name = ?2)", params![group, u])?;
        }
    }
    Ok(())
}

async fn add_group(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let name = s(&b, "name");
    admin_do(&app, &who, &ip, format!("Created group {name}"), move |c| {
        if !auth::valid_user_name(&name) {
            return Err(bad("Group names use letters, digits, . _ @ - (up to 64)"));
        }
        if c.query_row("SELECT 1 FROM groups WHERE name = ?1", [&name], |_| Ok(())).optional()?.is_some() {
            return Err(conflict("There's already a group with that name"));
        }
        c.execute("INSERT INTO groups (name, description, created_at) VALUES (?1, ?2, ?3)", params![name, s(&b, "description"), now()])?;
        set_members(c, &name, &b["members"])
    })
    .await?;
    Ok(ok())
}

async fn update_group(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(name): Path<String>, Json(b): Json<Value>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Changed group {name}"), move |c| {
        if let Some(d) = b["description"].as_str() {
            if c.execute("UPDATE groups SET description = ?2 WHERE name = ?1", params![name, d])? == 0 {
                return Err(not_found("No such group"));
            }
        }
        set_members(c, &name, &b["members"])
    })
    .await?;
    Ok(ok())
}

async fn remove_group(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(name): Path<String>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Removed group {name}"), move |c| {
        if c.execute("DELETE FROM groups WHERE name = ?1", [&name])? == 0 {
            return Err(not_found("No such group"));
        }
        c.execute("DELETE FROM share_acl WHERE principal = ?1", [format!("g:{name}")])?;
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn all_sessions(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    Ok(Json(json!({ "sessions": app.db.run(|c| sessions(c, None)).await? })))
}

async fn revoke_session(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(id): Path<String>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Signed out session {id}"), move |c| {
        if c.execute("DELETE FROM tokens WHERE substr(hash, 1, 12) = ?1", [&id])? == 0 {
            return Err(not_found("not found"));
        }
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn devices(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    let rows = app
        .db
        .run(|c| {
            let top: HashMap<String, i64> = {
                let mut st = c.prepare("SELECT user_name, coalesce(max(rev), 0) FROM records GROUP BY 1")?;
                st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?
            };
            let mut st = c.prepare("SELECT user_name, device, name, last_seen, synced_to FROM devices ORDER BY last_seen DESC")?;
            let rows: Vec<Value> = st
                .query_map([], |r| {
                    let user: String = r.get(0)?;
                    let synced: i64 = r.get(4)?;
                    Ok(json!({ "user": user, "device": r.get::<_, String>(1)?, "name": r.get::<_, String>(2)?, "last_seen": r.get::<_, i64>(3)?, "synced_to": synced, "behind": top.get(&user).map(|t| (t - synced).max(0)).unwrap_or(0) }))
                })?
                .collect::<Result<_, _>>()?;
            Ok(rows)
        })
        .await?;
    Ok(Json(json!({ "devices": rows, "online": app.hub.online() })))
}

async fn blocked(State(app): State<Shared>, Admin(_): Admin) -> Json<Value> {
    Json(json!({ "blocked": app.limiter.list().into_iter().map(|(ip, n, until)| json!({ "ip": ip, "fails": n, "until": until })).collect::<Vec<_>>() }))
}

async fn unblock(State(app): State<Shared>, Admin(_): Admin, Path(ip): Path<String>) -> Json<Value> {
    app.limiter.clear(&ip);
    ok()
}

async fn volumes(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    Ok(Json(json!({ "volumes": app.db.run(|c| storage::list_volumes(c)).await? })))
}

async fn add_volume(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let name = s(&b, "name");
    admin_do(&app, &who, &ip, format!("Added volume {name} at {}", s(&b, "path")), move |c| storage::add_volume(c, &name, &s(&b, "path"), &s(&b, "description"))).await?;
    Ok(ok())
}

async fn remove_volume(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(name): Path<String>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Removed volume {name}"), move |c| storage::remove_volume(c, &name)).await?;
    Ok(ok())
}

async fn shares(State(app): State<Shared>, Admin(_): Admin, Query(qs): Q) -> R<Json<Value>> {
    let size = q(&qs, "size") == "1";
    Ok(Json(json!({ "shares": app.db.run(move |c| storage::list_shares(c, size)).await? })))
}

async fn add_share(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let name = s(&b, "name");
    admin_do(&app, &who, &ip, format!("Created shared folder {name}"), move |c| {
        storage::add_share(c, &name, &s(&b, "volume"), &s(&b, "description"), b["recycle"].as_bool().unwrap_or(true))?;
        if let Some(acl) = b["acl"].as_object() {
            storage::update_share(c, &name, None, None, Some(acl))?;
        }
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn update_share(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(name): Path<String>, Json(b): Json<Value>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Changed shared folder {name}"), move |c| {
        storage::update_share(c, &name, b["description"].as_str(), b["recycle"].as_bool(), b["acl"].as_object())
    })
    .await?;
    Ok(ok())
}

async fn remove_share(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(name): Path<String>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Removed shared folder {name} (files kept on disk)"), move |c| storage::remove_share(c, &name)).await?;
    Ok(ok())
}

async fn records(State(app): State<Shared>, Admin(_): Admin, Query(qs): Q) -> R<Json<Value>> {
    let user = q(&qs, "user").to_string();
    let kind = Some(q(&qs, "kind").to_string()).filter(|k| !k.is_empty());
    let term = q(&qs, "q").to_string();
    let deleted = q(&qs, "deleted") == "1";
    let (offset, limit) = (qn(&qs, "offset", 0), qn(&qs, "limit", 50));
    Ok(Json(app.db.run(move |c| sync::list_records(c, &user, kind.as_deref(), &term, deleted, offset, limit)).await?))
}

async fn record(State(app): State<Shared>, Admin(_): Admin, Query(qs): Q) -> R<Json<Value>> {
    let (user, kind, id) = (q(&qs, "user").to_string(), q(&qs, "kind").to_string(), q(&qs, "id").to_string());
    Ok(Json(
        app.db
            .run(move |c| {
                let mut r = sync::get_record(c, &user, &kind, &id)?;
                r["versions"] = json!(sync::versions_of(c, &user, &kind, &id)?);
                Ok(r)
            })
            .await?,
    ))
}

async fn delete_record(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let (user, kind, id) = (s(&b, "user"), s(&b, "kind"), s(&b, "id"));
    let by = format!("console:{}", who.user);
    let u2 = user.clone();
    let k2 = kind.clone();
    admin_do(&app, &who, &ip, format!("Deleted {kind}/{id} of {user}"), move |c| sync::admin_delete(c, &user, &kind, &id, &by)).await?;
    app.hub.changed(&u2, "console", [k2].into());
    Ok(ok())
}

async fn version(State(app): State<Shared>, Admin(_): Admin, Path(vid): Path<i64>) -> R<Json<Value>> {
    let (user, kind, id, deleted, data) = app.db.run(move |c| sync::version_data(c, vid)).await?;
    Ok(Json(json!({ "vid": vid, "user": user, "kind": kind, "id": id, "deleted": deleted, "data": data })))
}

async fn restore_version(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(vid): Path<i64>) -> R<Json<Value>> {
    let by = format!("console:{}", who.user);
    let (user, rev) = admin_do(&app, &who, &ip, format!("Restored version #{vid}"), move |c| sync::restore_version(c, vid, &by)).await?;
    app.hub.changed(&user, "console", Default::default());
    Ok(Json(json!({ "rev": rev })))
}

async fn stats(State(app): State<Shared>, Admin(_): Admin, Query(qs): Q) -> R<Json<Value>> {
    let user = Some(q(&qs, "user").to_string()).filter(|u| !u.is_empty());
    Ok(Json(app.db.run(move |c| sync::stats(c, user.as_deref())).await?))
}

async fn all_conflicts(State(app): State<Shared>, Admin(_): Admin, Query(qs): Q) -> R<Json<Value>> {
    let user = Some(q(&qs, "user").to_string()).filter(|u| !u.is_empty());
    Ok(Json(json!({ "conflicts": app.db.run(move |c| sync::list_conflicts(c, user.as_deref())).await? })))
}

async fn admin_drop_conflict(State(app): State<Shared>, Admin(_): Admin, Path(cid): Path<i64>) -> R<Json<Value>> {
    if !app.db.run(move |c| sync::drop_conflict(c, None, cid)).await? {
        return Err(not_found("not found"));
    }
    Ok(ok())
}

async fn snapshots(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    Ok(Json(json!({ "snapshots": app.db.run(|c| sync::list_snapshots(c)).await? })))
}

async fn take_snapshot(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let user = Some(s(&b, "user")).filter(|u| !u.is_empty());
    let label = Some(s(&b, "label")).filter(|l| !l.is_empty()).unwrap_or_else(|| "Manual".into());
    let by = who.user.clone();
    let sid = admin_do(&app, &who, &ip, format!("Took snapshot \"{label}\""), move |c| sync::create_snapshot(c, user.as_deref(), &label, &by)).await?;
    Ok(Json(json!({ "sid": sid })))
}

async fn update_snapshot(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(sid): Path<i64>, Json(b): Json<Value>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Changed snapshot #{sid}"), move |c| {
        if let Some(l) = b["locked"].as_bool() {
            c.execute("UPDATE snapshots SET locked = ?2 WHERE sid = ?1", params![sid, l as i64])?;
        }
        if let Some(l) = b["label"].as_str() {
            c.execute("UPDATE snapshots SET label = ?2 WHERE sid = ?1", params![sid, l])?;
        }
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn remove_snapshot(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(sid): Path<i64>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Removed snapshot #{sid}"), move |c| {
        if c.execute("DELETE FROM snapshots WHERE sid = ?1", [sid])? == 0 {
            return Err(not_found("No such snapshot"));
        }
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn restore_snapshot(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(sid): Path<i64>, body: Option<Json<Value>>) -> R<Json<Value>> {
    let only = body.and_then(|Json(b)| Some(s(&b, "user")).filter(|u| !u.is_empty()));
    let by = format!("console:{}", who.user);
    let n = admin_do(&app, &who, &ip, format!("Restored snapshot #{sid}"), move |c| sync::restore_snapshot(c, sid, only.as_deref(), &by)).await?;
    // 所有使用者的裝置都同步一輪
    for p in app.db.run(|c| Ok(c.prepare("SELECT name FROM users")?.query_map([], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?)).await? {
        app.hub.changed(&p, "console", Default::default());
    }
    Ok(Json(json!({ "changed": n })))
}

fn backup_targets(c: &mut rusqlite::Connection) -> R<Vec<(String, PathBuf)>> {
    let mut st = c.prepare("SELECT name FROM shares ORDER BY name")?;
    let names: Vec<String> = st.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    names.into_iter().filter(|n| n != storage::HOMES).map(|n| Ok((n.clone(), storage::share_root(c, &n)?))).collect()
}

async fn backups(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    let targets = app.db.run(backup_targets).await?;
    let list = tokio::task::spawn_blocking(move || backup::list(&targets)).await.map_err(|e| internal(e.to_string()))?;
    Ok(Json(json!({ "backups": list, "pending": backup::pending(&app.data_dir) })))
}

async fn schedule_restore(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let targets = app.db.run(backup_targets).await?;
    let want = s(&b, "path");
    // 只能選列出來的備份
    let known = backup::list(&targets).into_iter().any(|x| x["path"] == want);
    if !known {
        return Err(not_found("No such backup"));
    }
    backup::schedule_restore(&app.data_dir, std::path::Path::new(&want), b["shares"].as_bool().unwrap_or(true))?;
    admin_do(&app, &who, &ip, format!("Scheduled a restore from {want} at next start"), |_| Ok(())).await?;
    Ok(ok())
}

async fn cancel_restore(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip) -> R<Json<Value>> {
    backup::cancel_restore(&app.data_dir)?;
    admin_do(&app, &who, &ip, "Cancelled the scheduled restore".into(), |_| Ok(())).await?;
    Ok(ok())
}

async fn task_list(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    let running: Vec<i64> = app.running.lock().unwrap().iter().copied().collect();
    Ok(Json(json!({ "tasks": app.db.run(|c| tasks::list(c)).await?, "running": running })))
}

async fn add_task(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    let id = admin_do(&app, &who, &ip, format!("Created task \"{}\"", s(&b, "name")), move |c| tasks::save(c, None, &b)).await?;
    Ok(Json(json!({ "id": id })))
}

async fn save_task(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(id): Path<i64>, Json(b): Json<Value>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Changed task \"{}\"", s(&b, "name")), move |c| tasks::save(c, Some(id), &b)).await?;
    Ok(Json(json!({ "id": id })))
}

async fn remove_task(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Path(id): Path<i64>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, format!("Removed task #{id}"), move |c| {
        if c.execute("DELETE FROM tasks WHERE id = ?1", [id])? == 0 {
            return Err(not_found("No such task"));
        }
        Ok(())
    })
    .await?;
    Ok(ok())
}

async fn run_task(State(app): State<Shared>, Admin(who): Admin, Path(id): Path<i64>) -> R<Json<Value>> {
    let run = tasks::run(app.clone(), id, &format!("run by {}", who.user)).await?;
    Ok(Json(json!({ "run": run })))
}

async fn task_runs(State(app): State<Shared>, Admin(_): Admin, Query(qs): Q) -> R<Json<Value>> {
    let task = qs.get("task").and_then(|t| t.parse().ok());
    let limit = qn(&qs, "limit", 50);
    Ok(Json(json!({ "runs": app.db.run(move |c| tasks::runs(c, task, limit)).await? })))
}

async fn logs(State(app): State<Shared>, Admin(_): Admin, Query(qs): Q) -> R<Json<Value>> {
    let level = Some(q(&qs, "level").to_string()).filter(|x| !x.is_empty());
    let cat = Some(q(&qs, "category").to_string()).filter(|x| !x.is_empty());
    let term = q(&qs, "q").to_string();
    let before = qn(&qs, "before", i64::MAX);
    let limit = qn(&qs, "limit", 100).clamp(1, 1000);
    let rows = app
        .db
        .run(move |c| {
            let pattern = format!("%{}%", term.replace('%', "").replace('_', ""));
            let mut st = c.prepare(
                "SELECT id, at, level, category, user_name, ip, message FROM logs
                  WHERE id < ?1 AND (?2 IS NULL OR level = ?2) AND (?3 IS NULL OR category = ?3) AND (message LIKE ?4 OR user_name LIKE ?4 OR ip LIKE ?4)
                  ORDER BY id DESC LIMIT ?5",
            )?;
            let rows: Vec<Value> = st
                .query_map(params![before, level, cat, pattern, limit], |r| {
                    Ok(json!({ "id": r.get::<_, i64>(0)?, "at": r.get::<_, i64>(1)?, "level": r.get::<_, String>(2)?, "category": r.get::<_, String>(3)?, "user": r.get::<_, String>(4)?, "ip": r.get::<_, String>(5)?, "message": r.get::<_, String>(6)? }))
                })?
                .collect::<Result<_, _>>()?;
            Ok(rows)
        })
        .await?;
    Ok(Json(json!({ "logs": rows })))
}

async fn monitor(State(app): State<Shared>, Admin(_): Admin, Query(qs): Q) -> Json<Value> {
    Json(json!({ "samples": app.monitor.samples(qn(&qs, "since", 0)), "system": app.monitor.system(), "online": app.hub.online().len() }))
}

const SETTINGS: [(&str, &str); 2] = [("server_name", ""), ("login_notice", "")];

async fn settings(State(app): State<Shared>, Admin(_): Admin) -> R<Json<Value>> {
    let mut v = app
        .db
        .run(|c| {
            let mut out = serde_json::Map::new();
            for (k, d) in SETTINGS {
                out.insert(k.into(), json!(crate::db::setting(c, k)?.unwrap_or_else(|| d.to_string())));
            }
            out.insert("default_name".into(), json!(sysinfo::System::host_name().unwrap_or_default()));
            Ok(Value::Object(out))
        })
        .await?;
    v["data_dir"] = json!(app.data_dir.to_string_lossy());
    v["max_upload"] = json!(app.max_upload);
    v["version"] = json!(VERSION);
    Ok(Json(v))
}

async fn update_settings(State(app): State<Shared>, Admin(who): Admin, Ip(ip): Ip, Json(b): Json<Value>) -> R<Json<Value>> {
    admin_do(&app, &who, &ip, "Changed settings".into(), move |c| {
        for (k, _) in SETTINGS {
            if let Some(v) = b[k].as_str() {
                crate::db::set_setting(c, k, v.trim())?;
            }
        }
        Ok(())
    })
    .await?;
    Ok(ok())
}
