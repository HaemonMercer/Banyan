use std::fs;
use std::path::{Path, PathBuf};

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};

// 檔案讀寫的規則在 data.rs（Docker 版的 server/ 也用同一個檔案）；這裡只有 Tauri 的指令與桌面版才有的功能。
mod data;
use data::*;

// ─── 儲存位置 ────────────────────────────────────────────────────
//
// 所有資料放在同一個資料夾（結構見 data.rs）。預設是 App 資料夾；使用者在設定裡可以換成別的資料夾
// （例如同步資料夾），位置記在 App 設定資料夾的 settings.json（`{"dataDir": "..."}`）。

/// Banyan 安裝的資料夾（banyan.exe 所在的地方）。
fn install_dir() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(Path::to_path_buf)
}

/// dir 是不是安裝資料夾或在它裡面（資料放這裡，解除安裝或更新時可能被刪掉）。
fn in_install_dir(dir: &Path) -> bool {
    let Some(inst) = install_dir() else { return false };
    match (fs::canonicalize(dir), fs::canonicalize(&inst)) {
        (Ok(d), Ok(i)) => d.starts_with(i),
        _ => dir.starts_with(&inst),
    }
}

fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("settings.json"))
}

fn default_root(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

/// settings.json 裡自訂的資料夾（沒設定、格式不對就是 None）。
fn custom_root(app: &AppHandle) -> Option<PathBuf> {
    let text = fs::read_to_string(settings_file(app).ok()?).ok()?;
    parse_data_dir(&text)
}

fn parse_data_dir(text: &str) -> Option<PathBuf> {
    let v: serde_json::Value = serde_json::from_str(text).ok()?;
    let dir = v.get("dataDir")?.as_str()?.trim();
    if dir.is_empty() { None } else { Some(PathBuf::from(dir)) }
}

/// 目前的資料夾：自訂的優先，否則是 App 資料夾。
fn data_root(app: &AppHandle) -> Result<PathBuf, String> {
    match custom_root(app) {
        Some(p) => Ok(p),
        None => default_root(app),
    }
}

/// 讓 asset protocol 可以讀目前資料夾的 media/（預設位置已寫在 tauri.conf.json）。
fn allow_media(app: &AppHandle) {
    if let Ok(root) = data_root(app) {
        let _ = app.asset_protocol_scope().allow_directory(root.join(MEDIA), true);
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StorageInfo {
    dir: String,
    default_dir: String,
    custom: bool,
    /// 資料夾是 Banyan 的安裝資料夾（或在它裡面）
    in_install_dir: bool,
}

#[tauri::command]
fn storage_info(app: AppHandle) -> Result<StorageInfo, String> {
    let default_dir = default_root(&app)?;
    let custom = custom_root(&app);
    let dir = custom.clone().unwrap_or_else(|| default_dir.clone());
    Ok(StorageInfo {
        in_install_dir: in_install_dir(&dir),
        dir: dir.to_string_lossy().into_owned(),
        default_dir: default_dir.to_string_lossy().into_owned(),
        custom: custom.is_some(),
    })
}

/// 換資料夾。`dir` 是 None 就回到預設位置；`copy` 時把目前的資料複製過去（不覆蓋新位置已有的檔案，原檔留著）。
#[tauri::command]
fn storage_set(app: AppHandle, dir: Option<String>, copy: bool) -> Result<StorageInfo, String> {
    let target = match dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => {
            let p = PathBuf::from(d);
            if !p.is_absolute() {
                return Err("Choose a full folder path".into());
            }
            if in_install_dir(&p) {
                return Err("This is where Banyan is installed. Choose another folder so uninstalling or updating can't remove your notes.".into());
            }
            fs::create_dir_all(&p).map_err(|e| format!("Couldn't use {d}: {e}"))?;
            Some(p)
        }
        None => None,
    };
    let old = data_root(&app)?;
    let new = match &target {
        Some(p) => p.clone(),
        None => default_root(&app)?,
    };
    if !same_dir(&old, &new) {
        // 只換位置（不複製）時，新資料夾也可能是舊版的結構
        migrate_layout(&new)?;
    }
    if copy && !same_dir(&old, &new) {
        migrate_layout(&old)?;
        for sub in DATA_SUBDIRS {
            copy_missing(&old.join(sub), &new.join(sub))?;
        }
    }
    let file = settings_file(&app)?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut v: serde_json::Value = fs::read_to_string(&file)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .filter(|v: &serde_json::Value| v.is_object())
        .unwrap_or_else(|| serde_json::json!({}));
    match &target {
        Some(p) => v["dataDir"] = serde_json::Value::String(p.to_string_lossy().into_owned()),
        None => {
            v.as_object_mut().map(|o| o.remove("dataDir"));
        }
    }
    fs::write(&file, serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    allow_media(&app);
    storage_info(app)
}

// ─── 媒體檔案（圖片、GIF、影片） ─────────────────────────────────
//
// 檔案複製到資料夾的 media/ 底下（`data::store_media`），前端顯示時換成 asset protocol 的網址。

/// Tailscale 網路裡上線的機器名稱（`tailscale status --json` 的 DNSName，這台排第一）。
/// Vault 登入時自動找伺服器用；沒裝 Tailscale 或沒登入就是空的。只有桌面版有。
#[tauri::command]
async fn tailscale_peers() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut out = vec![];
        for exe in ["tailscale", r"C:\Program Files\Tailscale\tailscale.exe"] {
            let mut cmd = std::process::Command::new(exe);
            cmd.args(["status", "--json"]);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW：不要閃出主控台視窗
            }
            let Ok(o) = cmd.output() else { continue };
            let Ok(v) = serde_json::from_slice::<serde_json::Value>(&o.stdout) else { continue };
            let name = |p: &serde_json::Value| p.get("DNSName").and_then(|d| d.as_str()).map(|d| d.trim_end_matches('.').to_string()).filter(|d| !d.is_empty());
            if let Some(n) = v.get("Self").and_then(name) {
                out.push(n);
            }
            if let Some(peers) = v.get("Peer").and_then(|p| p.as_object()) {
                for p in peers.values() {
                    if p.get("Online").and_then(|o| o.as_bool()) == Some(true) {
                        out.extend(name(p));
                    }
                }
            }
            break;
        }
        out
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
fn media_list(app: AppHandle) -> Result<Vec<String>, String> {
    data::media_list(&data_root(&app)?)
}

/// media 資料夾的絕對路徑（前端用來組 asset 網址）。
#[tauri::command]
fn media_dir(app: AppHandle) -> Result<String, String> {
    media_root(&data_root(&app)?).map(|p| p.to_string_lossy().into_owned())
}

/// 儲存前端傳來的檔案內容（原始位元組，標頭 `x-ext` 是副檔名），回傳 `media/檔名`。
#[tauri::command]
fn save_media(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要檔案的原始位元組".into());
    };
    let ext = request
        .headers()
        .get("x-ext")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("bin");
    store_media(&data_root(&app)?, bytes, ext)
}

/// 從磁碟上的檔案（例如從檔案總管拖進來的）複製一份，回傳 `media/檔名`。
#[tauri::command]
fn import_media(app: AppHandle, path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let bytes = fs::read(&p).map_err(|e| format!("讀不到 {path}：{e}"))?;
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("bin");
    store_media(&data_root(&app)?, &bytes, ext)
}

// ─── 日記、每天的白板、頁面、Desk、範本、版本歷史、Drawer、樣式、字預測模型 ─────────
//
// 規則都在 data.rs，這裡只換成目前的資料夾。

#[tauri::command]
fn journal_list(app: AppHandle) -> Result<Vec<String>, String> {
    data::journal_list(&data_root(&app)?)
}

#[tauri::command]
fn journal_read(app: AppHandle, date: String) -> Result<String, String> {
    data::journal_read(&data_root(&app)?, &date)
}

#[tauri::command]
fn journal_write(app: AppHandle, date: String, content: String) -> Result<(), String> {
    data::journal_write(&data_root(&app)?, &date, &content)
}

#[tauri::command]
fn day_board_list(app: AppHandle) -> Result<Vec<String>, String> {
    data::day_board_list(&data_root(&app)?)
}

#[tauri::command]
fn day_board_read(app: AppHandle, date: String) -> Result<String, String> {
    data::day_board_read(&data_root(&app)?, &date)
}

#[tauri::command]
fn day_board_write(app: AppHandle, date: String, content: String) -> Result<(), String> {
    data::day_board_write(&data_root(&app)?, &date, &content)
}

#[tauri::command]
fn page_list(app: AppHandle) -> Result<Vec<String>, String> {
    data::page_list(&data_root(&app)?)
}

#[tauri::command]
fn page_read(app: AppHandle, name: String) -> Result<String, String> {
    data::page_read(&data_root(&app)?, &name)
}

#[tauri::command]
fn page_write(app: AppHandle, name: String, content: String) -> Result<(), String> {
    data::page_write(&data_root(&app)?, &name, &content)
}

#[tauri::command]
fn desk_list(app: AppHandle) -> Result<Vec<String>, String> {
    data::desk_list(&data_root(&app)?)
}

#[tauri::command]
fn desk_read(app: AppHandle, name: String) -> Result<String, String> {
    data::desk_read(&data_root(&app)?, &name)
}

#[tauri::command]
fn desk_write(app: AppHandle, name: String, content: String) -> Result<(), String> {
    data::desk_write(&data_root(&app)?, &name, &content)
}

#[tauri::command]
fn desk_rename(app: AppHandle, from: String, to: String) -> Result<(), String> {
    data::desk_rename(&data_root(&app)?, &from, &to)
}

#[tauri::command]
fn desk_template_list(app: AppHandle) -> Result<Vec<String>, String> {
    data::desk_template_list(&data_root(&app)?)
}

#[tauri::command]
fn desk_template_read(app: AppHandle, name: String) -> Result<String, String> {
    data::desk_template_read(&data_root(&app)?, &name)
}

#[tauri::command]
fn desk_template_write(app: AppHandle, name: String, content: String) -> Result<(), String> {
    data::desk_template_write(&data_root(&app)?, &name, &content)
}

#[tauri::command]
fn history_read(app: AppHandle, kind: String, key: String, file: String) -> Result<String, String> {
    data::history_read(&data_root(&app)?, &kind, &key, &file)
}

#[tauri::command]
fn history_write(app: AppHandle, kind: String, key: String, file: String, content: String) -> Result<(), String> {
    data::history_write(&data_root(&app)?, &kind, &key, &file, &content)
}

#[tauri::command]
fn drawer_read(app: AppHandle) -> Result<String, String> {
    data::drawer_read(&data_root(&app)?)
}

#[tauri::command]
fn drawer_write(app: AppHandle, content: String) -> Result<(), String> {
    data::drawer_write(&data_root(&app)?, &content)
}

#[tauri::command]
fn styles_read(app: AppHandle) -> Result<String, String> {
    data::styles_read(&data_root(&app)?)
}

#[tauri::command]
fn styles_write(app: AppHandle, content: String) -> Result<(), String> {
    data::styles_write(&data_root(&app)?, &content)
}

#[tauri::command]
fn predict_model_read(app: AppHandle, lang: String) -> Result<String, String> {
    data::predict_model_read(&data_root(&app)?, &lang)
}

#[tauri::command]
fn predict_model_write(app: AppHandle, lang: String, content: String) -> Result<(), String> {
    data::predict_model_write(&data_root(&app)?, &lang, &content)
}

// ─── 字預測：使用者自己的文本（只有桌面版能選本機資料夾） ──────────
//
// 前端（`src/editor/predictLearn.ts`）列出資料夾裡的文字檔、逐一讀進來訓練，結果用 predict_model_write 存起來。

/// 拿來訓練的檔案種類
const CORPUS_EXTS: [&str; 4] = ["txt", "md", "markdown", "text"];
/// 最多列幾個檔案、單一檔案最多幾 MB（太大的多半不是自己寫的文字）
const CORPUS_MAX_FILES: usize = 20000;
const CORPUS_MAX_BYTES: u64 = 64 * 1024 * 1024;

#[derive(serde::Serialize)]
struct CorpusFile {
    path: String,
    size: u64,
}

fn collect_corpus(dir: &Path, out: &mut Vec<CorpusFile>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        if out.len() >= CORPUS_MAX_FILES {
            return;
        }
        let path = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() {
            collect_corpus(&path, out);
        } else if meta.len() <= CORPUS_MAX_BYTES
            && path.extension().is_some_and(|x| CORPUS_EXTS.contains(&x.to_string_lossy().to_lowercase().as_str()))
        {
            out.push(CorpusFile { path: path.to_string_lossy().into_owned(), size: meta.len() });
        }
    }
}

/// 資料夾（含子資料夾）裡可以拿來訓練的文字檔
#[tauri::command]
fn corpus_files(dir: String) -> Result<Vec<CorpusFile>, String> {
    let root = PathBuf::from(&dir);
    if !root.is_dir() {
        return Err(format!("not a folder: {dir}"));
    }
    let mut out = Vec::new();
    collect_corpus(&root, &mut out);
    // 記住列出來的檔案：corpus_read 只能讀這些（不讓網頁讀任意檔案）
    if let Ok(mut set) = corpus_allowed().lock() {
        *set = out.iter().map(|f| PathBuf::from(&f.path)).collect();
    }
    Ok(out)
}

/// 最近一次 corpus_files 列出的檔案
fn corpus_allowed() -> &'static std::sync::Mutex<std::collections::HashSet<PathBuf>> {
    static SET: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<PathBuf>>> = std::sync::OnceLock::new();
    SET.get_or_init(Default::default)
}

/// 讀一個文字檔（不是 UTF-8 的字元換成 �）；只能讀 corpus_files 列出的檔案
#[tauri::command]
fn corpus_read(path: String) -> Result<String, String> {
    let allowed = corpus_allowed().lock().map(|set| set.contains(&PathBuf::from(&path))).unwrap_or(false);
    if !allowed {
        return Err(format!("not in the chosen folder: {path}"));
    }
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

// ─── 匯出（Word、PowerPoint） ─────────────────────────────────────
//
// 前端產生檔案內容，這裡存到使用者的「下載」資料夾；已經有同名的檔案就加上 (1)、(2)…

/// 匯出的檔名：去掉路徑與 Windows 不允許的字元，副檔名只留英數字。
fn export_name(name: &str) -> (String, String) {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.trim().is_empty() => (s, clean_ext(e)),
        _ => (name, "bin".to_string()),
    };
    let mut out: String = stem
        .chars()
        .map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() { '_' } else { c })
        .take(120)
        .collect();
    out = out.trim().trim_end_matches('.').trim_start_matches('.').to_string();
    if out.is_empty() {
        out = "Untitled".into();
    }
    (out, ext)
}

/// 資料夾裡還沒有人用的檔名：`名稱.ext`、`名稱 (1).ext`…
fn free_path(dir: &PathBuf, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    (1..)
        .map(|i| dir.join(format!("{stem} ({i}).{ext}")))
        .find(|p| !p.exists())
        .unwrap()
}

/// 存匯出的檔案（原始位元組，標頭 `x-name` 是 URL 編碼的檔名），回傳存好的完整路徑。
#[tauri::command]
fn export_save(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要檔案的原始位元組".into());
    };
    let raw = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("Untitled.bin");
    let name = decoded_name(&format!("{raw}.x"), ".x").unwrap_or_else(|| raw.to_string());
    let (stem, ext) = export_name(&name);
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().document_dir())
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = free_path(&dir, &stem, &ext);
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // 舊版的資料夾位置搬到新位置（失敗不擋啟動，舊資料留在原處）
            if let Ok(root) = data_root(app.handle()) {
                let _ = migrate_layout(&root);
            }
            allow_media(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            media_dir,
            media_list,
            tailscale_peers,
            save_media,
            import_media,
            journal_list,
            journal_read,
            journal_write,
            day_board_list,
            day_board_read,
            day_board_write,
            page_list,
            page_read,
            page_write,
            desk_list,
            desk_read,
            desk_write,
            desk_rename,
            desk_template_list,
            desk_template_read,
            desk_template_write,
            drawer_read,
            drawer_write,
            styles_read,
            styles_write,
            history_read,
            history_write,
            export_save,
            storage_info,
            storage_set,
            predict_model_read,
            predict_model_write,
            corpus_files,
            corpus_read
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_dir_setting() {
        assert_eq!(parse_data_dir(r#"{"dataDir":"D:\\Notes"}"#), Some(PathBuf::from(r"D:\Notes")));
        assert_eq!(parse_data_dir(r#"{"dataDir":"  "}"#), None);
        assert_eq!(parse_data_dir(r#"{}"#), None);
        assert_eq!(parse_data_dir("not json"), None);
    }

    #[test]
    fn export_names() {
        assert_eq!(export_name("報告.docx"), ("報告".into(), "docx".into()));
        assert_eq!(export_name("a/b: c?.PPTX"), ("a_b_ c_".into(), "pptx".into()));
        assert_eq!(export_name("..docx"), ("Untitled".into(), "docx".into()));
        assert_eq!(export_name("noext"), ("noext".into(), "bin".into()));
    }

    #[test]
    fn free_paths() {
        let dir = std::env::temp_dir().join(format!("banyan-export-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let a = free_path(&dir, "x", "docx");
        assert!(a.ends_with("x.docx"));
        fs::write(&a, b"1").unwrap();
        assert!(free_path(&dir, "x", "docx").ends_with("x (1).docx"));
        fs::remove_dir_all(&dir).unwrap();
    }
}
