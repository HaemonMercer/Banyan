mod mcp;
pub use mcp::relay as mcp_relay;

// 登入伺服器的權杖存在系統的鑰匙圈；server 是伺服器的網址。
fn entry(server: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("Banyan", server).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn token_get(server: String) -> Result<Option<String>, String> {
    match entry(&server)?.get_password() {
        Ok(t) => Ok(Some(t)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command(async)]
fn token_set(server: String, token: String) -> Result<(), String> {
    entry(&server)?.set_password(&token).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn token_delete(server: String) -> Result<(), String> {
    match entry(&server)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

// 用系統預設的程式打開媒體庫的附件：存到暫存資料夾再打開（spec「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）。
// 內容是原始的位元組，檔名放在 name 標頭（encodeURIComponent 過）。
#[tauri::command(async)]
fn open_temp_file(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("內容不對".into());
    };
    let raw = request
        .headers()
        .get("name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("檔案");
    let name = percent_decode(raw);
    // 只留檔名，不能跳到別的資料夾
    let name: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("檔案")
        .chars()
        .filter(|c| !c.is_control())
        .collect();
    let name = if name.trim_matches('.').is_empty() { "檔案".to_string() } else { name };
    let dir = std::env::temp_dir().join("Banyan");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}

// 右欄的網頁（子 WebView，spec「網頁的卡片狀態」）：上一頁、下一頁、重新整理、前往網址、讀目前的網址。
// 只能動自己開的（label 是 web- 開頭的）。
#[tauri::command]
fn web_cmd(app: tauri::AppHandle, label: String, cmd: String, url: Option<String>) -> Result<Option<String>, String> {
    use tauri::Manager;
    if !label.starts_with("web-") {
        return Err("不能動這個視窗".into());
    }
    let wv = app.get_webview(&label).ok_or("找不到這個網頁")?;
    match cmd.as_str() {
        "back" => wv.eval("history.back()").map_err(|e| e.to_string())?,
        "forward" => wv.eval("history.forward()").map_err(|e| e.to_string())?,
        "reload" => wv.eval("location.reload()").map_err(|e| e.to_string())?,
        "go" => {
            let u: tauri::Url = url.unwrap_or_default().parse().map_err(|_| "網址不對".to_string())?;
            if u.scheme() != "http" && u.scheme() != "https" {
                return Err("只能開 http、https 的網址".into());
            }
            wv.navigate(u).map_err(|e| e.to_string())?
        }
        "url" => return wv.url().map(|u| Some(u.to_string())).map_err(|e| e.to_string()),
        _ => return Err("不認得的指令".into()),
    }
    Ok(None)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // 抓網址的標題、封面（spec「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）
        .plugin(tauri_plugin_http::init())
        // AI 管理資料（MCP）：設定 › AI 開啟時，在本機 socket 等 AI 連線
        .setup(|app| {
            mcp::setup(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![token_get, token_set, token_delete, open_temp_file, web_cmd, mcp::mcp_reply, mcp::mcp_listen, mcp::mcp_exe])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
