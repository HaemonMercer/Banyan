use std::fs;
use std::path::{Path, PathBuf};

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};

// 檔案讀寫的規則在 banyan-core 的 data（core/src/data.rs；Station、Docker 版的 server/ 也用它）；這裡只有 Tauri 的指令與桌面版才有的功能。
use banyan_core::data;
use data::*;

// Banyan Git（第四個 App，只有桌面版）：系統的 git.exe 與帳號
mod git;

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

/// 三個 App（Journal、Desk、Drawer，識別碼不同）共用的資料夾名稱：舊版整合版的識別碼，
/// 所以預設資料夾與 settings.json 都還在原來的地方（`%APPDATA%\com.banyan`），不用搬。
/// 開發中（`npm run tauri dev`，`tauri::is_dev()`，前端的 `TEST_BUILD`）是測試版：預設資料夾、settings.json、
/// Git 的設定檔（git.json、git-tasks.json…）都改用 `com.banyan.test`，不碰正式版的資料（它也只連測試用的 Station）。
const SHARED_ID: &str = if tauri::is_dev() { "com.banyan.test" } else { "com.banyan" };

fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().config_dir().map_err(|e| e.to_string())?.join(SHARED_ID).join("settings.json"))
}

fn default_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().data_dir().map_err(|e| e.to_string())?.join(SHARED_ID))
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
    start_watch(&app);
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
        // PATH 上的、Windows 的安裝位置、macOS 的 App（App Store 版不會放進 PATH）
        for exe in [
            "tailscale",
            r"C:\Program Files\Tailscale\tailscale.exe",
            "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
        ] {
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
/// 一段一段複製（幾 GB 的影片也不佔記憶體）；`async` 讓它不在主執行緒跑，複製大檔案時畫面不會卡住。
#[tauri::command(async)]
fn import_media(app: AppHandle, path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("bin");
    import_media_file(&data_root(&app)?, &p, ext)
}

/// 分段上傳的一段（原始位元組；標頭 `x-upload` 是編號、`x-offset` 是位置），回傳暫存檔的大小。
/// 前端的大檔案（選檔案、貼上、從 Vault 下載）一段一段送，不必整個放進記憶體。
#[tauri::command(async)]
fn media_part(app: AppHandle, request: Request<'_>) -> Result<u64, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要檔案的原始位元組".into());
    };
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    let offset = header("x-offset").parse::<u64>().map_err(|_| "x-offset 要是數字".to_string())?;
    data::media_part(&data_root(&app)?, header("x-upload"), offset, bytes)
}

#[tauri::command(async)]
fn media_finish(app: AppHandle, id: String, ext: String) -> Result<String, String> {
    data::media_finish(&data_root(&app)?, &id, &ext)
}

#[tauri::command]
fn media_cancel(app: AppHandle, id: String) -> Result<(), String> {
    data::media_cancel(&data_root(&app)?, &id)
}

#[tauri::command]
fn media_size(app: AppHandle, name: String) -> Result<u64, String> {
    data::media_size(&data_root(&app)?, &name)
}

/// 讀媒體檔的一段（原始位元組，上傳到 Vault 用；asset protocol 一次只給 1000 KB）
#[tauri::command(async)]
fn media_read(app: AppHandle, name: String, offset: u64, len: u64) -> Result<tauri::ipc::Response, String> {
    data::media_read(&data_root(&app)?, &name, offset, len).map(tauri::ipc::Response::new)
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
fn item_board_list(app: AppHandle) -> Result<Vec<String>, String> {
    data::item_board_list(&data_root(&app)?)
}

#[tauri::command]
fn item_board_read(app: AppHandle, id: String) -> Result<String, String> {
    data::item_board_read(&data_root(&app)?, &id)
}

#[tauri::command]
fn item_board_write(app: AppHandle, id: String, content: String) -> Result<(), String> {
    data::item_board_write(&data_root(&app)?, &id, &content)
}

#[tauri::command]
fn catalog_board_list(app: AppHandle) -> Result<Vec<String>, String> {
    data::catalog_board_list(&data_root(&app)?)
}

#[tauri::command]
fn catalog_board_read(app: AppHandle, id: String) -> Result<String, String> {
    data::catalog_board_read(&data_root(&app)?, &id)
}

#[tauri::command]
fn catalog_board_write(app: AppHandle, id: String, content: String) -> Result<(), String> {
    data::catalog_board_write(&data_root(&app)?, &id, &content)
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

/// Banyan Git 的提交筆記（`git/notes/`）全部讀出來：`{ remote: { 遠端: 內容 }, local: { 本機路徑: 內容 } }`
#[tauri::command]
fn git_note_files(app: AppHandle) -> Result<serde_json::Value, String> {
    let root = data_root(&app)?;
    let mut remote = serde_json::Map::new();
    for id in data::git_note_list(&root)? {
        remote.insert(id.clone(), data::git_note_read(&root, &id)?.into());
    }
    let mut local = serde_json::Map::new();
    for id in data::git_local_note_list(&root)? {
        local.insert(id.clone(), data::git_local_note_read(&root, &id)?.into());
    }
    Ok(serde_json::json!({ "remote": remote, "local": local }))
}

/// 寫一個遠端（或沒有遠端的儲存庫，`local`）的提交筆記；內容是空的就刪掉檔案
#[tauri::command]
fn git_note_write(app: AppHandle, key: String, local: bool, content: String) -> Result<(), String> {
    let root = data_root(&app)?;
    if local { data::git_local_note_write(&root, &key, &content) } else { data::git_note_write(&root, &key, &content) }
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
fn prefs_read(app: AppHandle) -> Result<String, String> {
    data::prefs_read(&data_root(&app)?)
}

#[tauri::command]
fn prefs_write(app: AppHandle, content: String) -> Result<(), String> {
    data::prefs_write(&data_root(&app)?, &content)
}

// ─── 三個 App 同時開著：監看資料夾 ───────────────────────────────
//
// 別的 App（或同步資料夾）改了日記、頁面、Desk 檔案…，發 `data-changed` 事件（[{kind, key}]）給前端，
// 前端重新讀那幾份（`shell/dataWatch.ts`）。自己寫的也會收到，前端比對內容後略過。

/// 目前的監看（換資料夾時換掉；丟掉舊的就停止）
struct DataWatch(std::sync::Mutex<Option<notify::RecommendedWatcher>>);

fn start_watch(app: &AppHandle) {
    use notify::{RecursiveMode, Watcher};
    use tauri::Emitter;
    let Ok(root) = data_root(app) else { return };
    let _ = fs::create_dir_all(&root);
    let (tx, rx) = std::sync::mpsc::channel::<PathBuf>();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if !ev.kind.is_access() {
                for p in ev.paths {
                    let _ = tx.send(p);
                }
            }
        }
    });
    let Ok(mut watcher) = watcher else { return };
    if watcher.watch(&root, RecursiveMode::Recursive).is_err() {
        return;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        // 一次存檔會有好幾個事件（暫存檔、改名）：收到第一個後再等 300ms，合在一起送
        while let Ok(first) = rx.recv() {
            let mut paths = vec![first];
            while let Ok(p) = rx.recv_timeout(std::time::Duration::from_millis(300)) {
                paths.push(p);
            }
            let mut docs: Vec<data::ChangedDoc> = vec![];
            for p in paths {
                let Ok(rel) = p.strip_prefix(&root) else { continue };
                if let Some(d) = data::changed_doc(&rel.to_string_lossy()) {
                    if !docs.contains(&d) {
                        docs.push(d);
                    }
                }
            }
            if !docs.is_empty() {
                let payload: Vec<_> = docs.iter().map(|d| serde_json::json!({ "kind": d.kind, "key": d.key })).collect();
                let _ = handle.emit("data-changed", payload);
            }
        }
    });
    if let Some(state) = app.try_state::<DataWatch>() {
        *state.0.lock().unwrap() = Some(watcher);
    }
}

// ─── 三個 App 互相交接 ───────────────────────────────────────────
//
// 打開別的 App 的畫面：深層連結 `banyan-<app>://open?view=<畫面 JSON>`（前端 `shell/appLink.ts`）。
// 那個 App 已經開著就由 single-instance 交給它，沒開就啟動它；沒裝（系統不認得這個 scheme）回傳錯誤。

#[tauri::command]
fn open_app(app: AppHandle, target: String, view: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !["journal", "desk", "drawer", "git"].contains(&target.as_str()) {
        return Err(format!("Unknown app: {target}"));
    }
    let url = format!("banyan-{target}://open?view={}", percent_encode(&view));
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// 網址參數用的編碼（英數與 -_.~ 以外的位元組都寫成 %XX）
fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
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
    let builder = tauri::Builder::default();
    // 一定要第一個：第二次啟動（例如別的 App 送來的深層連結）交給已經開著的視窗，並把它拿到前面
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }));
    // 更新與重新啟動只有桌面版（Android 由商店或 APK 更新）
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // 舊版的資料夾位置搬到新位置（失敗不擋啟動，舊資料留在原處）
            if let Ok(root) = data_root(app.handle()) {
                let _ = migrate_layout(&root);
            }
            allow_media(app.handle());
            app.manage(DataWatch(std::sync::Mutex::new(None)));
            start_watch(app.handle());
            // 開發中與沒經過安裝程式時，自己登記深層連結的 scheme（安裝程式也會登記）
            #[cfg(desktop)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            media_dir,
            media_list,
            tailscale_peers,
            save_media,
            import_media,
            media_part,
            media_finish,
            media_cancel,
            media_size,
            media_read,
            journal_list,
            journal_read,
            journal_write,
            day_board_list,
            day_board_read,
            day_board_write,
            item_board_list,
            item_board_read,
            item_board_write,
            catalog_board_list,
            catalog_board_read,
            catalog_board_write,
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
            prefs_read,
            prefs_write,
            open_app,
            history_read,
            history_write,
            export_save,
            storage_info,
            storage_set,
            predict_model_read,
            predict_model_write,
            corpus_files,
            corpus_read,
            git::git_version,
            git::git_root,
            git::git_status,
            git::git_log,
            git::git_commit_info,
            git::git_commit_files,
            git::git_diff,
            git::git_stage,
            git::git_unstage,
            git::git_apply,
            git::git_discard,
            git::git_discard_undo,
            git::git_commit,
            git::git_refs,
            git::git_stashes,
            git::git_remotes,
            git::git_identity,
            git::git_checkout,
            git::git_branch_create,
            git::git_branch_delete,
            git::git_branch_rename,
            git::git_tag_create,
            git::git_tag_delete,
            git::git_integrate,
            git::git_sequence,
            git::git_reset,
            git::git_fetch,
            git::git_pull,
            git::git_push,
            git::git_push_delete,
            git::git_stash_push,
            git::git_stash_op,
            git::git_remote_set,
            git::git_clone,
            git::git_init,
            git::git_repo_file_read,
            git::git_repo_file_write,
            git::git_ignored,
            git::git_check_ignore,
            git::git_tracked_ignored,
            git::git_untrack,
            git::git_lfs_info,
            git::git_lfs_install,
            git::git_lfs_files,
            git::git_renormalize,
            git::git_lfs_pull,
            git::git_snapshot_create,
            git::git_snapshots,
            git::git_snapshot_restore,
            git::git_snapshot_ref,
            git::git_token_set,
            git::git_token_has,
            git::git_state_read,
            git::git_state_write,
            git::git_tasks_read,
            git::git_tasks_write,
            git::git_notes_read,
            git::git_notes_write,
            git_note_files,
            git_note_write,
            git::git_tree_files,
            git::git_file_at,
            git::git_github,
            git::git_task_commits,
            git::git_cli,
            git::git_cli_stop
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_view() {
        assert_eq!(percent_encode(r#"{"kind":"desk"}"#), "%7B%22kind%22%3A%22desk%22%7D");
        assert_eq!(percent_encode("專"), "%E5%B0%88");
    }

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
