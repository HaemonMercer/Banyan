// AI 管理資料（MCP，spec「AI 管理資料（MCP）」）的兩半：
//
//   Claude ──stdio── banyan --mcp（relay）──本機 socket── 執行中的 Banyan（serve）──事件── 畫面端 src/ai/
//
// serve：設定 › AI 開啟時（mcp_listen）在 socket 等連線，每一行訊息轉給畫面端（事件 mcp-request），
//        回覆由 mcp_reply 寫回去；連上、斷線也告訴畫面端（事件 mcp-conn）。
// relay：Claude 啟動的那支程式，只負責轉送；Banyan 沒開時自己回答，工具一律回「請先打開 Banyan」。
// socket 只有同一個系統使用者能連（權限 600），不開網路埠。Windows 還沒做（要用 named pipe）。
use serde::Serialize;
use std::path::PathBuf;

/// 工具清單和畫面端共用同一份（Banyan 沒開時也要列得出來）
const TOOLS: &str = include_str!("../../src/ai/tools.json");
const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/// 一則訊息最長多少，超過就斷線
const MAX_LINE: usize = 4 * 1024 * 1024;

/// socket 的位置：和 App 的資料放在同一個地方（identifier 是 com.banyan）
pub fn socket_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    #[cfg(target_os = "macos")]
    let dir = home.join("Library/Application Support/com.banyan");
    #[cfg(not(target_os = "macos"))]
    let dir = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".local/share")).join("com.banyan");
    Some(dir.join("mcp.sock"))
}

#[derive(Serialize, Clone)]
struct Request {
    conn: u64,
    line: String,
}

/// 讀一行，太長就當成斷線
#[cfg(unix)]
fn read_line(r: &mut impl std::io::BufRead) -> Option<String> {
    use std::io::{BufRead, Read};
    let mut buf = Vec::new();
    let n = r.take(MAX_LINE as u64 + 1).read_until(b'\n', &mut buf).ok()?;
    if n == 0 || buf.len() > MAX_LINE {
        return None;
    }
    while buf.last().is_some_and(|b| *b == b'\n' || *b == b'\r') {
        buf.pop();
    }
    String::from_utf8(buf).ok()
}

// ---------- Banyan 這一端 ----------

#[derive(Serialize, Clone)]
struct ConnEvent {
    conn: u64,
    open: bool,
}

#[cfg(unix)]
mod serve_unix {
    use super::*;
    use std::collections::HashMap;
    use std::io::BufReader;
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    use tauri::{Emitter, Manager};

    #[derive(Default)]
    pub struct Conns(pub Mutex<HashMap<u64, UnixStream>>);
    /// 正在等連線時是 Some：設成 true 就停
    #[derive(Default)]
    pub struct Listening(Mutex<Option<Arc<AtomicBool>>>);

    pub fn setup(app: &tauri::AppHandle) {
        app.manage(Conns::default());
        app.manage(Listening::default());
    }

    /// 打開或關掉連線（設定 › AI 有任何一個工作區開啟時打開）。回傳現在是不是開著
    pub fn listen(app: &tauri::AppHandle, on: bool) -> Result<bool, String> {
        let state = app.state::<Listening>();
        let mut cur = state.0.lock().unwrap();
        let path = socket_path().ok_or("找不到存放的位置")?;
        if !on {
            if let Some(stop) = cur.take() {
                stop.store(true, Ordering::SeqCst);
                // 叫醒正在等的 accept，讓它看到要停了
                let _ = UnixStream::connect(&path);
                let _ = std::fs::remove_file(&path);
            }
            for (_, s) in app.state::<Conns>().0.lock().unwrap().drain() {
                let _ = s.shutdown(std::net::Shutdown::Both);
            }
            return Ok(false);
        }
        if cur.is_some() {
            return Ok(true);
        }
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if path.exists() {
            // 另一個 Banyan 已經在用，就不搶；連不上的是上次留下的，刪掉
            if UnixStream::connect(&path).is_ok() {
                return Err("另一個 Banyan 已經在接 AI 的連線".into());
            }
            let _ = std::fs::remove_file(&path);
        }
        let listener = UnixListener::bind(&path).map_err(|e| format!("開不了 {}：{e}", path.display()))?;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        let stop = Arc::new(AtomicBool::new(false));
        *cur = Some(stop.clone());
        let app = app.clone();
        std::thread::spawn(move || {
            static NEXT: AtomicU64 = AtomicU64::new(1);
            for stream in listener.incoming() {
                if stop.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                let conn = NEXT.fetch_add(1, Ordering::Relaxed);
                let Ok(writer) = stream.try_clone() else { continue };
                app.state::<Conns>().0.lock().unwrap().insert(conn, writer);
                let _ = app.emit_to("main", "mcp-conn", ConnEvent { conn, open: true });
                let app = app.clone();
                std::thread::spawn(move || {
                    let mut r = BufReader::new(stream);
                    while let Some(line) = read_line(&mut r) {
                        if !line.trim().is_empty() {
                            let _ = app.emit_to("main", "mcp-request", Request { conn, line });
                        }
                    }
                    app.state::<Conns>().0.lock().unwrap().remove(&conn);
                    let _ = app.emit_to("main", "mcp-conn", ConnEvent { conn, open: false });
                });
            }
        });
        Ok(true)
    }
}

#[cfg(unix)]
pub use serve_unix::setup;

#[cfg(unix)]
#[tauri::command]
pub fn mcp_listen(app: tauri::AppHandle, on: bool) -> Result<bool, String> {
    serve_unix::listen(&app, on)
}

#[cfg(unix)]
#[tauri::command]
pub fn mcp_reply(conns: tauri::State<'_, serve_unix::Conns>, conn: u64, line: String) -> Result<(), String> {
    use std::io::Write;
    let mut map = conns.0.lock().unwrap();
    let Some(s) = map.get_mut(&conn) else { return Ok(()) };
    if s.write_all(line.as_bytes()).and_then(|_| s.write_all(b"\n")).and_then(|_| s.flush()).is_err() {
        map.remove(&conn);
    }
    Ok(())
}

#[cfg(not(unix))]
pub fn setup(_app: &tauri::AppHandle) {}

#[cfg(not(unix))]
#[tauri::command]
pub fn mcp_listen(_on: bool) -> Result<bool, String> {
    Err("這個系統還不支援".into())
}

#[cfg(not(unix))]
#[tauri::command]
pub fn mcp_reply(_conn: u64, _line: String) -> Result<(), String> {
    Ok(())
}

/// 這支程式的完整路徑：設定 › AI 的「加到 Claude」指令要用
#[tauri::command]
pub fn mcp_exe() -> Result<String, String> {
    std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).map_err(|e| e.to_string())
}

// ---------- Claude 那一端：banyan --mcp ----------

/// Banyan 沒開時自己回答
fn offline(msg: &serde_json::Value) -> Option<serde_json::Value> {
    use serde_json::json;
    let id = msg.get("id").filter(|v| !v.is_null())?.clone();
    let method = msg.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let result = match method {
        "initialize" => {
            let want = msg.pointer("/params/protocolVersion").and_then(|v| v.as_str()).unwrap_or("");
            let version = if VERSIONS.contains(&want) { want } else { VERSIONS[0] };
            json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "banyan", "title": "Banyan", "version": env!("CARGO_PKG_VERSION") }
            })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": serde_json::from_str::<serde_json::Value>(TOOLS).unwrap_or(json!([])) }),
        "tools/call" => json!({
            "content": [{ "type": "text", "text": "Banyan 沒有開著，或沒有開啟 AI。請先打開 Banyan，再試一次。" }],
            "isError": true
        }),
        _ => return Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": format!("Method not found: {method}") } })),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

#[cfg(unix)]
pub fn relay() {
    use std::collections::HashSet;
    use std::io::{BufReader, Write};
    use std::os::unix::net::UnixStream;
    use std::sync::{Arc, Mutex};

    struct Link {
        writer: Option<UnixStream>,
        /// 送給 Banyan、還沒回答的請求 id
        pending: HashSet<String>,
    }
    let out = Arc::new(Mutex::new(std::io::stdout()));
    let say = {
        let out = out.clone();
        move |v: &serde_json::Value| {
            let mut o = out.lock().unwrap();
            let _ = writeln!(o, "{v}");
            let _ = o.flush();
        }
    };
    let link = Arc::new(Mutex::new(Link { writer: None, pending: HashSet::new() }));
    // AI 是誰（initialize 帶來的）；Banyan 比 AI 晚打開時，連上後先告訴它
    let mut client: Option<serde_json::Value> = None;
    let path = socket_path();
    let mut stdin = BufReader::new(std::io::stdin());

    while let Some(line) = read_line(&mut stdin) {
        if line.trim().is_empty() {
            continue;
        }
        let msg: serde_json::Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => {
                say(&serde_json::json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "Parse error" } }));
                continue;
            }
        };
        let id = msg.get("id").filter(|v| !v.is_null()).map(|v| v.to_string());
        let is_init = msg.get("method").and_then(|m| m.as_str()) == Some("initialize");
        if is_init {
            client = msg.pointer("/params/clientInfo").cloned();
        }
        let mut l = link.lock().unwrap();
        // 沒連上就每一則都試一次：Banyan 可能剛打開
        if l.writer.is_none() {
            if let Some(stream) = path.as_ref().and_then(|p| UnixStream::connect(p).ok()) {
                if let Ok(reader) = stream.try_clone() {
                    let mut stream = stream;
                    if let (Some(c), false) = (&client, is_init) {
                        let hello = serde_json::json!({ "jsonrpc": "2.0", "method": "banyan/hello", "params": { "clientInfo": c } });
                        let _ = writeln!(stream, "{hello}");
                    }
                    l.writer = Some(stream);
                    let (link, out, say) = (link.clone(), out.clone(), say.clone());
                    std::thread::spawn(move || {
                        let mut r = BufReader::new(reader);
                        while let Some(reply) = read_line(&mut r) {
                            {
                                let mut o = out.lock().unwrap();
                                let _ = writeln!(o, "{reply}");
                                let _ = o.flush();
                            }
                            // 寫出去之後才從清單拿掉：主程式看到清單空了才結束
                            if let Some(id) = serde_json::from_str::<serde_json::Value>(&reply).ok().and_then(|v| v.get("id").cloned()) {
                                link.lock().unwrap().pending.remove(&id.to_string());
                            }
                        }
                        // Banyan 關掉了：還沒回答的請求回錯誤，下一則重新連
                        let left: Vec<String> = {
                            let mut l = link.lock().unwrap();
                            l.writer = None;
                            l.pending.drain().collect()
                        };
                        for id in left {
                            if let Ok(id) = serde_json::from_str::<serde_json::Value>(&id) {
                                say(&serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": "Banyan 關掉了" } }));
                            }
                        }
                    });
                }
            }
        }
        let mut sent = false;
        if l.writer.is_some() {
            // 先記下再送：回覆要拿到鎖才能從清單拿掉，不會比這裡早
            if let Some(id) = &id {
                l.pending.insert(id.clone());
            }
            let w = l.writer.as_mut().unwrap();
            sent = w.write_all(line.as_bytes()).and_then(|_| w.write_all(b"\n")).and_then(|_| w.flush()).is_ok();
            if !sent {
                l.writer = None;
                if let Some(id) = &id {
                    l.pending.remove(id);
                }
            }
        }
        drop(l);
        if !sent {
            if let Some(reply) = offline(&msg) {
                say(&reply);
            }
        }
    }
    // AI 關掉輸入了：等還沒回答的請求回來再結束（最多 60 秒），不然回覆會丟掉
    let until = std::time::Instant::now() + std::time::Duration::from_secs(60);
    while std::time::Instant::now() < until {
        let l = link.lock().unwrap();
        if l.pending.is_empty() || l.writer.is_none() {
            break;
        }
        drop(l);
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
}

#[cfg(not(unix))]
pub fn relay() {
    use std::io::Write;
    let mut stdin = std::io::BufReader::new(std::io::stdin());
    let mut out = std::io::stdout();
    while let Some(line) = read_line_any(&mut stdin) {
        if let Some(reply) = serde_json::from_str(&line).ok().and_then(|m| offline(&m)) {
            let _ = writeln!(out, "{reply}");
            let _ = out.flush();
        }
    }
}

#[cfg(not(unix))]
fn read_line_any(r: &mut impl std::io::BufRead) -> Option<String> {
    let mut s = String::new();
    (r.read_line(&mut s).ok()? > 0).then(|| s.trim_end().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offline_answers() {
        let init = offline(&serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18" } })).unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
        let list = offline(&serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).unwrap();
        assert_eq!(list["result"]["tools"][0]["name"], "search");
        let call = offline(&serde_json::json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "search" } })).unwrap();
        assert_eq!(call["result"]["isError"], true);
        assert!(offline(&serde_json::json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).is_none());
    }
}
