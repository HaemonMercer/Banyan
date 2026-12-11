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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![token_get, token_set, token_delete])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
