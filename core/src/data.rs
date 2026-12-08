// 資料夾格式（模組說明在 `lib.rs` 的 `pub mod data`）。
//
// 這個檔案不能有 `//!`、`#![...]` 這類內部屬性：`src-tauri/src/data.rs` 用 `include!` 把它原樣接進去，
// 給還在用 `#[path = ".../src-tauri/src/data.rs"]` 的 banyan-vault 編譯；`include!` 進來的檔案不能有內部屬性。
// 只能用 std 與 serde_json。

use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

pub const JOURNALS: &str = "journals";
pub const JOURNAL_BOARDS: &str = "journals/boards";
pub const PAGES: &str = "pages";
pub const MEDIA: &str = "media";
pub const DESK: &str = "desk";
pub const DESK_TEMPLATES: &str = "desk/templates";
pub const DRAWER: &str = "drawer";
/// Drawer 條目的白板（一個條目一個 `<條目 id>.json`）
pub const ITEM_BOARDS: &str = "drawer/boards";
/// 日記白板的 Catalog（一個 Catalog 一個 `<Catalog id>.json`）
pub const CATALOG_BOARDS: &str = "journals/catalogs";
/// Banyan Git 的提交筆記：一個遠端一個 JSON（`git/notes/<遠端>.json`），沒有遠端的儲存庫在 `local/`
pub const GIT_NOTES: &str = "git/notes";
pub const GIT_NOTES_LOCAL: &str = "git/notes/local";
pub const HISTORY: &str = ".banyan/history";
pub const STYLES: &str = ".banyan/styles";
pub const PREDICT: &str = ".banyan/predict";
/// 三個 App 共用的偏好設定
pub const PREFS: &str = ".banyan/prefs.json";

/// 資料夾裡屬於 Banyan 的上層資料夾（換位置時複製這些）。
pub const DATA_SUBDIRS: [&str; 7] = [JOURNALS, PAGES, MEDIA, DESK, DRAWER, "git", ".banyan"];

/// 舊版位置 → 新位置。
pub const MOVED_DIRS: [(&str, &str); 4] = [
    ("desk-templates", DESK_TEMPLATES),
    ("history", HISTORY),
    ("styles", STYLES),
    ("predict", PREDICT),
];

/// 把舊版的資料夾搬到新位置；新位置已經有的檔案不動（舊的留在原處），搬完把空的舊資料夾刪掉。
/// 不用的 databases/ 是空的也刪掉。
pub fn migrate_layout(root: &Path) -> Result<(), String> {
    for (old, new) in MOVED_DIRS {
        move_missing(&root.join(old), &root.join(new))?;
    }
    let _ = fs::remove_dir(root.join("databases"));
    Ok(())
}

/// 把 from 底下的東西搬到 to（遞迴）；to 已經有的檔案不覆蓋。from 空了就刪掉。
pub fn move_missing(from: &Path, to: &Path) -> Result<(), String> {
    if !from.is_dir() {
        return Ok(());
    }
    if !to.exists() {
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        return fs::rename(from, to).map_err(|e| format!("Couldn't move {}: {e}", from.display()));
    }
    for entry in fs::read_dir(from).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let (src, dst) = (entry.path(), to.join(entry.file_name()));
        if src.is_dir() {
            move_missing(&src, &dst)?;
        } else if !dst.exists() {
            fs::rename(&src, &dst).map_err(|e| format!("Couldn't move {}: {e}", src.display()))?;
        }
    }
    let _ = fs::remove_dir(from);
    Ok(())
}

/// 把 from 底下的檔案複製到 to（遞迴）；to 已經有的檔案不覆蓋。
pub fn copy_missing(from: &Path, to: &Path) -> Result<(), String> {
    if !from.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(from).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let src = entry.path();
        let dst = to.join(entry.file_name());
        if src.is_dir() {
            copy_missing(&src, &dst)?;
        } else if !dst.exists() {
            fs::copy(&src, &dst).map_err(|e| format!("Couldn't copy {}: {e}", src.display()))?;
        }
    }
    Ok(())
}

pub fn same_dir(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => a == b,
    }
}

// ─── 媒體檔案（圖片、GIF、影片） ─────────────────────────────────
//
// 檔案複製到 media/ 底下，檔名是內容的雜湊值（同一個檔案只存一份）。
// Markdown 裡寫相對路徑 `media/檔名`。

/// media 資料夾（不存在就建立）。
pub fn media_root(root: &Path) -> Result<PathBuf, String> {
    let dir = root.join(MEDIA);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// 副檔名只留英數字、轉小寫、最多 8 個字。
pub fn clean_ext(ext: &str) -> String {
    let e: String = ext
        .trim_start_matches('.')
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    if e.is_empty() { "bin".into() } else { e }
}

/// 以內容雜湊值命名的檔名（Drawer 的重複偵測靠它，不要改算法）。
pub fn media_name(bytes: &[u8], ext: &str) -> String {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:016x}.{}", h.finish(), clean_ext(ext))
}

/// media/ 裡有哪些檔名（Vault 同步比對用；沒有資料夾是空的，不建立）。
pub fn media_list(root: &Path) -> Result<Vec<String>, String> {
    let mut names = file_names(&root.join(MEDIA))?;
    names.sort();
    Ok(names)
}

/// 存一個媒體檔，回傳 `media/檔名`。
pub fn store_media(root: &Path, bytes: &[u8], ext: &str) -> Result<String, String> {
    let name = media_name(bytes, ext);
    let path = media_root(root)?.join(&name);
    if !path.exists() {
        fs::write(&path, bytes).map_err(|e| e.to_string())?;
    }
    Ok(format!("media/{name}"))
}

// ─── 大檔案（影片、大型文件）：一段一段處理，不整個讀進記憶體 ─────────
//
// 名稱的雜湊和 `media_name` 完全相同：`[u8]` 的 Hash 是「長度（usize）＋內容」，
// SipHash 的 write 分幾次寫和一次寫結果一樣，所以先寫長度、再一段一段寫內容就行（測試 `streamed_hash_matches`）。
// 上傳中的暫存檔在 `.banyan/incoming/`（和 media/ 在同一個磁碟，完成時直接改名）。

pub const INCOMING: &str = ".banyan/incoming";
/// 一次讀寫多少
const CHUNK: usize = 1024 * 1024;
/// `media_read` 一次最多回傳多少
pub const MEDIA_READ_MAX: u64 = 16 * 1024 * 1024;

/// 和 `media_name` 一樣的雜湊，但一段一段算
pub struct MediaHasher(DefaultHasher);

impl MediaHasher {
    /// `len` 是整個檔案的大小（要先知道：它是雜湊的開頭）
    pub fn new(len: u64) -> Self {
        let mut h = DefaultHasher::new();
        h.write_usize(len as usize);
        MediaHasher(h)
    }
    pub fn update(&mut self, bytes: &[u8]) {
        self.0.write(bytes);
    }
    pub fn name(&self, ext: &str) -> String {
        format!("{:016x}.{}", self.0.finish(), clean_ext(ext))
    }
}

/// 磁碟上一個檔案的媒體檔名（一段一段讀）
pub fn media_name_of_file(path: &Path, ext: &str) -> Result<String, String> {
    use std::io::Read;
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let len = f.metadata().map_err(|e| e.to_string())?.len();
    let mut h = MediaHasher::new(len);
    let mut buf = vec![0u8; CHUNK];
    let mut seen = 0u64;
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        seen += n as u64;
    }
    if seen != len {
        return Err("The file changed while it was being read".into());
    }
    Ok(h.name(ext))
}

/// 暫存檔的名稱（同一個程式裡不重複）
fn temp_name() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("t{:x}-{:x}-{}", std::process::id(), nanos, SEQ.fetch_add(1, Ordering::Relaxed))
}

fn incoming_dir(root: &Path) -> Result<PathBuf, String> {
    let dir = root.join(INCOMING);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// 已經算好名稱的暫存檔放進 media/（已經有同名的就丟掉暫存檔：名稱是內容雜湊，同名就是同一個檔案）
fn adopt_media(root: &Path, tmp: &Path, name: &str) -> Result<String, String> {
    let dest = media_root(root)?.join(name);
    if dest.exists() {
        let _ = fs::remove_file(tmp);
    } else {
        fs::rename(tmp, &dest).map_err(|e| e.to_string())?;
    }
    Ok(format!("media/{name}"))
}

/// 複製磁碟上的檔案到 media/（從檔案總管拖進來的）：一邊讀一邊算雜湊、寫暫存檔，幾 GB 的影片也不佔記憶體
pub fn import_media_file(root: &Path, src: &Path, ext: &str) -> Result<String, String> {
    use std::io::{Read, Write};
    let mut from = fs::File::open(src).map_err(|e| format!("Couldn't read {}: {e}", src.display()))?;
    let len = from.metadata().map_err(|e| e.to_string())?.len();
    let tmp = incoming_dir(root)?.join(temp_name());
    let result = (|| {
        let mut to = std::io::BufWriter::with_capacity(CHUNK, fs::File::create(&tmp).map_err(|e| e.to_string())?);
        let mut h = MediaHasher::new(len);
        let mut buf = vec![0u8; CHUNK];
        let mut seen = 0u64;
        loop {
            let n = from.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            h.update(&buf[..n]);
            to.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            seen += n as u64;
        }
        to.flush().map_err(|e| e.to_string())?;
        if seen != len {
            return Err("The file changed while it was being copied".to_string());
        }
        drop(to);
        adopt_media(root, &tmp, &h.name(ext))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// 分段上傳的編號：英數字與連字號，最長 64 字（不讓路徑跑出資料夾）
fn upload_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err(format!("Bad upload id: {id}"));
    }
    Ok(incoming_dir(root)?.join(format!("{id}.part")))
}

/// 分段上傳的一段：接在暫存檔後面。`offset` 0 是重新開始；其他位置要等於暫存檔目前的大小。回傳暫存檔的大小。
pub fn media_part(root: &Path, id: &str, offset: u64, bytes: &[u8]) -> Result<u64, String> {
    use std::io::Write;
    let path = upload_path(root, id)?;
    if offset == 0 {
        sweep_incoming(root);
    }
    let mut f = if offset == 0 {
        fs::File::create(&path).map_err(|e| e.to_string())?
    } else {
        let have = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if have != offset {
            return Err(format!("The upload is at {have}, not {offset}"));
        }
        fs::OpenOptions::new().append(true).open(&path).map_err(|e| e.to_string())?
    };
    f.write_all(bytes).map_err(|e| e.to_string())?;
    Ok(offset + bytes.len() as u64)
}

/// 一個新的暫存檔位置（伺服器把上傳的內容串流寫進去，再交給 `store_media_file`）
pub fn incoming_file(root: &Path) -> Result<PathBuf, String> {
    Ok(incoming_dir(root)?.join(temp_name()))
}

/// 寫好的暫存檔放進 media/：算雜湊、改名，回傳 `media/檔名`；失敗時暫存檔刪掉
pub fn store_media_file(root: &Path, tmp: &Path, ext: &str) -> Result<String, String> {
    let result = media_name_of_file(tmp, ext).and_then(|name| adopt_media(root, tmp, &name));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

/// 分段上傳完成：算雜湊、放進 media/，回傳 `media/檔名`
pub fn media_finish(root: &Path, id: &str, ext: &str) -> Result<String, String> {
    store_media_file(root, &upload_path(root, id)?, ext)
}

/// 放棄分段上傳
pub fn media_cancel(root: &Path, id: &str) -> Result<(), String> {
    let path = upload_path(root, id)?;
    match fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

/// 一天以上沒動的暫存檔（上傳到一半就關掉 App）清掉
fn sweep_incoming(root: &Path) {
    let Ok(entries) = fs::read_dir(root.join(INCOMING)) else { return };
    let day = std::time::Duration::from_secs(24 * 60 * 60);
    for e in entries.flatten() {
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age > day);
        if old {
            let _ = fs::remove_file(e.path());
        }
    }
}

/// `media/檔名` 的檔名部分要是 media/ 裡的一個檔案（英數字、底線、連字號、點，不以點開頭）
fn media_file(root: &Path, name: &str) -> Result<PathBuf, String> {
    let ok = !name.is_empty() && !name.starts_with('.') && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'));
    if !ok {
        return Err(format!("Bad media name: {name}"));
    }
    Ok(root.join(MEDIA).join(name))
}

/// 媒體檔的大小（位元組）
pub fn media_size(root: &Path, name: &str) -> Result<u64, String> {
    fs::metadata(media_file(root, name)?).map(|m| m.len()).map_err(|e| e.to_string())
}

/// 讀媒體檔的一段（上傳到 Vault 用）；最多 `MEDIA_READ_MAX`，檔案結尾之後是空的
pub fn media_read(root: &Path, name: &str, offset: u64, len: u64) -> Result<Vec<u8>, String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = fs::File::open(media_file(root, name)?).map_err(|e| e.to_string())?;
    f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    f.take(len.min(MEDIA_READ_MAX)).read_to_end(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

// ─── 日記 ────────────────────────────────────────────────────────
//
// 每天一個 Markdown 檔，存在 journals/ 底下，檔名和 Logseq 相同：
// `2026_11_17.md`。前端用 `2026-11-17` 表示日期。內容是空的就刪掉檔案。

/// `2026-11-17` → `2026_11_17.md`；格式不對就是錯誤（不讓路徑跑出資料夾）。
pub fn journal_file(date: &str) -> Result<String, String> {
    let b = date.as_bytes();
    let ok = b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if !ok {
        return Err(format!("日期格式不對：{date}"));
    }
    Ok(format!("{}.md", date.replace('-', "_")))
}

/// 檔名 `2026_11_17.md` → `2026-11-17`；不是日記檔就是 None。
pub fn journal_date(file: &str) -> Option<String> {
    let date = file.strip_suffix(".md")?.replace('_', "-");
    journal_file(&date).ok().map(|_| date)
}

/// 有寫日記的日期，新的在前。
pub fn journal_list(root: &Path) -> Result<Vec<String>, String> {
    let mut dates: Vec<String> = file_names(&root.join(JOURNALS))?
        .iter()
        .filter_map(|f| journal_date(f))
        .collect();
    dates.sort_unstable_by(|a, b| b.cmp(a));
    Ok(dates)
}

/// 讀一天的日記（沒有就是空字串）。
pub fn journal_read(root: &Path, date: &str) -> Result<String, String> {
    read_or_empty(&root.join(JOURNALS).join(journal_file(date)?))
}

/// 寫一天的日記；內容只有空白就刪掉檔案。
pub fn journal_write(root: &Path, date: &str, content: &str) -> Result<(), String> {
    write_or_remove(&root.join(JOURNALS).join(journal_file(date)?), content)
}

// ─── 每天的白板 ──────────────────────────────────────────────────
//
// 日記的每一天也有一張白板，存在 journals/boards/2026_11_17.json，
// 內容是白板的 JSON（和 Desk 檔案的 `board` 同一種格式）。白板空了前端寫空字串，檔案就刪掉。

pub fn board_file(date: &str) -> Result<String, String> {
    Ok(journal_file(date)?.replace(".md", ".json"))
}

/// 有白板的日期，新的在前。
pub fn day_board_list(root: &Path) -> Result<Vec<String>, String> {
    let mut dates: Vec<String> = file_names(&root.join(JOURNAL_BOARDS))?
        .iter()
        .filter_map(|f| f.strip_suffix(".json").and_then(|s| journal_date(&format!("{s}.md"))))
        .collect();
    dates.sort_unstable_by(|a, b| b.cmp(a));
    Ok(dates)
}

pub fn day_board_read(root: &Path, date: &str) -> Result<String, String> {
    read_or_empty(&root.join(JOURNAL_BOARDS).join(board_file(date)?))
}

pub fn day_board_write(root: &Path, date: &str, content: &str) -> Result<(), String> {
    write_atomic(&root.join(JOURNAL_BOARDS).join(board_file(date)?), content)
}

// ─── 頁面 ────────────────────────────────────────────────────────
//
// `[[頁面名稱]]` 連到的頁面，每頁一個 Markdown 檔，存在 pages/ 底下。
// 檔名就是頁面名稱，Windows 不允許的字元（與 `%`）寫成 `%XX`（和 Logseq 一樣是 URL 編碼）。

/// 頁面名稱 → 檔名。
pub fn page_file(name: &str) -> Result<String, String> {
    encoded_file(name, "md")
}

/// 網址參數用的編碼（英數與 -_.~ 以外的位元組都寫成 %XX）
pub fn percent_encode(s: &str) -> String {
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

/// 名稱 → URL 編碼的檔名（頁面 `.md`、白板 `.json` 共用）。
pub fn encoded_file(name: &str, ext: &str) -> Result<String, String> {
    Ok(format!("{}.{ext}", encoded_stem(name)?))
}

/// 名稱 → URL 編碼、沒有副檔名的檔名（版本歷史的資料夾名稱也用它）。
pub fn encoded_stem(name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 200 {
        return Err("頁面名稱不能是空的或太長".into());
    }
    let mut out = String::new();
    for (i, c) in name.chars().enumerate() {
        let bad = matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '%')
            || c.is_control()
            // 開頭的點（隱藏檔、`..`）
            || (i == 0 && c == '.');
        if bad {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        } else {
            out.push(c);
        }
    }
    // Windows 會吃掉結尾的點
    if out.ends_with('.') {
        out.pop();
        out.push_str("%2E");
    }
    Ok(out)
}

/// 檔名 → 頁面名稱（解開 `%XX`）。
pub fn page_name(file: &str) -> Option<String> {
    decoded_name(file, ".md")
}

pub fn decoded_name(file: &str, suffix: &str) -> Option<String> {
    let stem = file.strip_suffix(suffix)?;
    let bytes = stem.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    let name = String::from_utf8(out).ok()?;
    if name.trim().is_empty() { None } else { Some(name) }
}

/// 所有頁面的名稱。
pub fn page_list(root: &Path) -> Result<Vec<String>, String> {
    let mut names: Vec<String> = file_names(&root.join(PAGES))?
        .iter()
        .filter_map(|f| page_name(f))
        .collect();
    names.sort();
    Ok(names)
}

pub fn page_read(root: &Path, name: &str) -> Result<String, String> {
    read_or_empty(&root.join(PAGES).join(page_file(name)?))
}

/// 寫入頁面；內容只有空白就刪掉檔案。
pub fn page_write(root: &Path, name: &str, content: &str) -> Result<(), String> {
    write_or_remove(&root.join(PAGES).join(page_file(name)?), content)
}

// ─── 讀寫的共用函式 ──────────────────────────────────────────────

/// 資料夾裡的檔名（資料夾不存在就是空的；子資料夾不算）。
pub fn file_names(dir: &Path) -> Result<Vec<String>, String> {
    match fs::read_dir(dir) {
        Ok(entries) => Ok(entries
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// 寫入檔案，需要時建立上層資料夾。
pub fn write_file(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(path, content).map_err(|e| e.to_string())
}

/// 先寫暫存檔再改名，寫到一半當掉也不會弄壞原本的檔案。內容是空的就刪掉。
pub fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    if content.trim().is_empty() {
        return write_or_remove(path, content);
    }
    let tmp = path.with_extension("json.tmp");
    write_file(&tmp, content)?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub fn read_or_empty(path: &Path) -> Result<String, String> {
    match fs::read_to_string(path) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// 寫入；內容只有空白就刪掉檔案。
pub fn write_or_remove(path: &Path, content: &str) -> Result<(), String> {
    if content.trim().is_empty() {
        if path.exists() {
            fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    write_file(path, content)
}

// ─── Desk（白板發想＋Dock 整理） ──────────────────────────────────
//
// 每個檔案一個 desk/名稱.json（白板與 Dock 的文件），檔名編碼和頁面相同。

fn json_names(dir: &Path) -> Result<Vec<String>, String> {
    let mut names: Vec<String> = file_names(dir)?
        .iter()
        .filter_map(|f| decoded_name(f, ".json"))
        .collect();
    names.sort();
    Ok(names)
}

pub fn desk_list(root: &Path) -> Result<Vec<String>, String> {
    json_names(&root.join(DESK))
}

pub fn desk_read(root: &Path, name: &str) -> Result<String, String> {
    read_or_empty(&root.join(DESK).join(encoded_file(name, "json")?))
}

/// 寫入 Desk 檔案；內容是空的就刪掉檔案。
pub fn desk_write(root: &Path, name: &str, content: &str) -> Result<(), String> {
    write_or_remove(&root.join(DESK).join(encoded_file(name, "json")?), content)
}

/// 改名：搬 desk/舊.json → desk/新.json，版本歷史的資料夾 .banyan/history/desk/舊 → 新 一起搬。
/// 只差大小寫也可以（Windows 檔名不分大小寫，同一個檔案直接改名）；新名稱已經有別的檔案就失敗。
pub fn desk_rename(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let (a, b) = (encoded_stem(from)?, encoded_stem(to)?);
    if a == b {
        return Ok(());
    }
    let dir = root.join(DESK);
    let (src, dst) = (dir.join(format!("{a}.json")), dir.join(format!("{b}.json")));
    // 只差大小寫時，檔名不分大小寫的磁碟（Windows、macOS）上 dst.exists() 指的是 src 自己；
    // 分大小寫的（Docker 的 Linux）可能真的有另一個檔案，要看資料夾裡有沒有一模一樣的名稱，不然會蓋掉它
    let taken = |dir: &Path, name: &str| has_entry(dir, name) || (dir.join(name).exists() && a.to_lowercase() != b.to_lowercase());
    if taken(&dir, &format!("{b}.json")) {
        return Err(format!("A file named {to} already exists"));
    }
    if src.exists() {
        fs::rename(&src, &dst).map_err(|e| e.to_string())?;
    }
    let hist = root.join(HISTORY).join("desk");
    let (hs, hd) = (hist.join(&a), hist.join(&b));
    if hs.exists() && !taken(&hist, &b) {
        fs::rename(&hs, &hd).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 資料夾裡有沒有名稱完全相同（大小寫也一樣）的項目。
fn has_entry(dir: &Path, name: &str) -> bool {
    fs::read_dir(dir).is_ok_and(|rd| rd.flatten().any(|e| e.file_name().to_str() == Some(name)))
}

// 使用者存的 Desk 檔案範本：desk/templates/名稱.json，內容和 Desk 檔案相同。

pub fn desk_template_list(root: &Path) -> Result<Vec<String>, String> {
    json_names(&root.join(DESK_TEMPLATES))
}

pub fn desk_template_read(root: &Path, name: &str) -> Result<String, String> {
    read_or_empty(&root.join(DESK_TEMPLATES).join(encoded_file(name, "json")?))
}

/// 寫入範本；內容是空的就刪掉。
pub fn desk_template_write(root: &Path, name: &str, content: &str) -> Result<(), String> {
    write_or_remove(&root.join(DESK_TEMPLATES).join(encoded_file(name, "json")?), content)
}

// ─── Drawer 條目的白板 ──────────────────────────────────────────────
//
// drawer/boards/<條目 id>.json：Drawer 文獻庫的每個條目可以有一張白板（在 Drawer 連按兩下條目打開），
// 內容是白板的 JSON（和每天的白板同一種格式，另外記著自動放上來的文獻區段 `filed`）。白板空了前端寫空字串，檔案就刪掉。
// 用條目的 id（不會變）當檔名，引用鍵改了也找得到。

/// 有白板的條目 id
pub fn item_board_list(root: &Path) -> Result<Vec<String>, String> {
    json_names(&root.join(ITEM_BOARDS))
}

pub fn item_board_read(root: &Path, id: &str) -> Result<String, String> {
    read_or_empty(&root.join(ITEM_BOARDS).join(encoded_file(id, "json")?))
}

pub fn item_board_write(root: &Path, id: &str, content: &str) -> Result<(), String> {
    write_atomic(&root.join(ITEM_BOARDS).join(encoded_file(id, "json")?), content)
}

// ─── Catalog 的白板 ────────────────────────────────────────────────
//
// journals/catalogs/<Catalog id>.json：每天白板上的 Catalog 區段（`Section.catalog`）歸到的 Catalog，一個一張白板
// （在 Card Library 的 Catalogs 打開），內容是 `{ name, …白板, filed }`（格式和條目的白板一樣，多了名稱）。
// 用 id 當檔名：改名只改檔案裡的 name，不用改寫每天的白板。刪掉 Catalog 前端寫空字串，檔案就刪掉。

/// 所有 Catalog 的 id
pub fn catalog_board_list(root: &Path) -> Result<Vec<String>, String> {
    json_names(&root.join(CATALOG_BOARDS))
}

pub fn catalog_board_read(root: &Path, id: &str) -> Result<String, String> {
    read_or_empty(&root.join(CATALOG_BOARDS).join(encoded_file(id, "json")?))
}

pub fn catalog_board_write(root: &Path, id: &str, content: &str) -> Result<(), String> {
    write_atomic(&root.join(CATALOG_BOARDS).join(encoded_file(id, "json")?), content)
}

// ─── Banyan Git 的提交筆記 ─────────────────────────────────────────
//
// git/notes/<遠端>.json：一個遠端（`github.com/owner/repo`，檔名 URL 編碼）一份，內容是 `{ <SHA>: [筆記…] }`，
// 和同步的一筆紀錄（`gitnotes/<遠端>`）一樣；同一個遠端的好幾個 clone 共用。
// git/notes/local/<路徑>.json：沒有遠端的儲存庫（鍵是本機路徑，只在這台、不同步）。
// 本機路徑連到哪個遠端是每台電腦自己的，存在 App 設定資料夾（`git-notes.json` 的 `links`），不在這裡。

/// 所有有筆記的遠端
pub fn git_note_list(root: &Path) -> Result<Vec<String>, String> {
    json_names(&root.join(GIT_NOTES))
}

pub fn git_note_read(root: &Path, remote: &str) -> Result<String, String> {
    read_or_empty(&root.join(GIT_NOTES).join(encoded_file(remote, "json")?))
}

/// 寫入一個遠端的筆記；內容是空的就刪掉檔案。
pub fn git_note_write(root: &Path, remote: &str, content: &str) -> Result<(), String> {
    write_or_remove(&root.join(GIT_NOTES).join(encoded_file(remote, "json")?), content)
}

/// 沒有遠端的儲存庫（鍵是本機路徑）
pub fn git_local_note_list(root: &Path) -> Result<Vec<String>, String> {
    json_names(&root.join(GIT_NOTES_LOCAL))
}

pub fn git_local_note_read(root: &Path, repo: &str) -> Result<String, String> {
    read_or_empty(&root.join(GIT_NOTES_LOCAL).join(encoded_file(repo, "json")?))
}

pub fn git_local_note_write(root: &Path, repo: &str, content: &str) -> Result<(), String> {
    write_or_remove(&root.join(GIT_NOTES_LOCAL).join(encoded_file(repo, "json")?), content)
}

// ─── 版本歷史（參考 Google Docs 的 Version history） ──────────────────
//
// .banyan/history/<種類>/<編碼後的名稱>/ 底下：index.json（版本清單，前端管理）與每個版本一個 <id>.txt。
// 種類是 journals、pages、desk；名稱的編碼和頁面檔名相同。合併、刪除舊版本的規則都在前端（src/history/）。

pub fn history_path(root: &Path, kind: &str, key: &str, file: &str) -> Result<PathBuf, String> {
    if !matches!(kind, "journals" | "pages" | "desk") {
        return Err(format!("Unknown history kind: {kind}"));
    }
    if !history_file_ok(file) {
        return Err(format!("Bad history file name: {file}"));
    }
    Ok(root.join(HISTORY).join(kind).join(encoded_stem(key)?).join(file))
}

/// 只允許 `index.json` 與 `英數字-_.txt`（不能跳出資料夾）。
pub fn history_file_ok(file: &str) -> bool {
    if file == "index.json" {
        return true;
    }
    match file.strip_suffix(".txt") {
        Some(stem) => !stem.is_empty() && stem.len() <= 64 && stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'),
        None => false,
    }
}

pub fn history_read(root: &Path, kind: &str, key: &str, file: &str) -> Result<String, String> {
    read_or_empty(&history_path(root, kind, key, file)?)
}

/// 寫入版本歷史的一個檔案；內容是空的就刪掉。
pub fn history_write(root: &Path, kind: &str, key: &str, file: &str, content: &str) -> Result<(), String> {
    let path = history_path(root, kind, key, file)?;
    if content.is_empty() {
        if path.exists() {
            fs::remove_file(&path).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    write_file(&path, content)
}

// ─── Drawer（文獻庫，參考 Zotero） ────────────────────────────────
//
// 整個文獻庫是一份 drawer/library.json；附件和圖片一樣存在 media/。

fn drawer_file(root: &Path) -> PathBuf {
    root.join(DRAWER).join("library.json")
}

pub fn drawer_read(root: &Path) -> Result<String, String> {
    read_or_empty(&drawer_file(root))
}

/// 寫入文獻庫；先寫暫存檔再改名，寫到一半當掉也不會弄壞原本的檔案。內容是空的就刪掉。
pub fn drawer_write(root: &Path, content: &str) -> Result<(), String> {
    write_atomic(&drawer_file(root), content)
}

// ─── 區塊樣式（Word、簡報共用的已存樣式） ────────────────────────
//
// 所有文件共用一份 .banyan/styles/block-styles.json（前端 `desk/styleLibrary.ts`）。

fn styles_file(root: &Path) -> PathBuf {
    root.join(STYLES).join("block-styles.json")
}

pub fn styles_read(root: &Path) -> Result<String, String> {
    read_or_empty(&styles_file(root))
}

/// 寫入已存的樣式；跟文獻庫一樣先寫暫存檔再改名。內容是空的就刪掉。
pub fn styles_write(root: &Path, content: &str) -> Result<(), String> {
    write_atomic(&styles_file(root), content)
}

// ─── 三個 App 共用的偏好設定 ──────────────────────────────────────
//
// Journal、Desk、Drawer 是三個 App，桌面版各自有自己的 WebView（localStorage 互相看不到）；主題、收藏、
// 輔助打字這些要一起變的存在 .banyan/prefs.json（前端 `shell/sharedPrefs.ts`，內容是 { 鍵: 值 }）。

fn prefs_file(root: &Path) -> PathBuf {
    root.join(PREFS)
}

pub fn prefs_read(root: &Path) -> Result<String, String> {
    read_or_empty(&prefs_file(root))
}

pub fn prefs_write(root: &Path, content: &str) -> Result<(), String> {
    write_atomic(&prefs_file(root), content)
}

// ─── 資料夾裡哪一份文件改了（三個 App 同時開著時，`lib.rs` 監看資料夾用） ──

/// 改了的文件：種類（前端 `shell/dataWatch.ts`）與鍵。
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ChangedDoc {
    pub kind: &'static str,
    pub key: String,
}

/// 資料夾裡的相對路徑（`/` 或 `\` 分隔）→ 哪一份文件；不是文件（暫存檔、媒體檔、版本歷史…）就是 None。
pub fn changed_doc(rel: &str) -> Option<ChangedDoc> {
    let rel = rel.replace('\\', "/");
    let (dir, file) = match rel.rsplit_once('/') {
        Some((d, f)) => (d, f),
        None => return None,
    };
    let doc = |kind: &'static str, key: String| Some(ChangedDoc { kind, key });
    match dir {
        JOURNALS => doc("journals", journal_date(file)?),
        JOURNAL_BOARDS => doc("dayboards", journal_date(&format!("{}.md", file.strip_suffix(".json")?))?),
        PAGES => doc("pages", page_name(file)?),
        DESK => doc("desk", decoded_name(file, ".json")?),
        GIT_NOTES => doc("gitnotes", decoded_name(file, ".json")?),
        ITEM_BOARDS => doc("itemboards", decoded_name(file, ".json")?),
        CATALOG_BOARDS => doc("catalogboards", decoded_name(file, ".json")?),
        DRAWER if file == "library.json" => doc("drawer", "library".into()),
        STYLES if file == "block-styles.json" => doc("styles", String::new()),
        ".banyan" if file == "prefs.json" => doc("prefs", String::new()),
        _ => None,
    }
}

// ─── 字預測：使用者自己的文本訓練的下一個字模型 ──────────────────
//
// 結果存在 `.banyan/predict/zh-ngram.txt`、`en-ngram.txt`（格式見 `src/editor/ngram.ts`）。

fn predict_file(root: &Path, lang: &str) -> Result<PathBuf, String> {
    if lang != "zh" && lang != "en" {
        return Err(format!("unknown language: {lang}"));
    }
    Ok(root.join(PREDICT).join(format!("{lang}-ngram.txt")))
}

pub fn predict_model_read(root: &Path, lang: &str) -> Result<String, String> {
    read_or_empty(&predict_file(root, lang)?)
}

/// 寫入訓練好的模型；內容是空的就刪掉（設定裡的 Forget）。
pub fn predict_model_write(root: &Path, lang: &str, content: &str) -> Result<(), String> {
    write_or_remove(&predict_file(root, lang)?, content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_without_overwriting() {
        let base = std::env::temp_dir().join(format!("banyan-copy-{}", std::process::id()));
        let (from, to) = (base.join("from"), base.join("to"));
        fs::create_dir_all(from.join("sub")).unwrap();
        fs::create_dir_all(&to).unwrap();
        fs::write(from.join("a.md"), "old a").unwrap();
        fs::write(from.join("sub").join("b.md"), "b").unwrap();
        fs::write(to.join("a.md"), "kept").unwrap();
        copy_missing(&from, &to).unwrap();
        assert_eq!(fs::read_to_string(to.join("a.md")).unwrap(), "kept");
        assert_eq!(fs::read_to_string(to.join("sub").join("b.md")).unwrap(), "b");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn streamed_hash_matches() {
        // 一段一段算的名稱一定要和 media_name 一樣（舊檔案、Drawer 的重複偵測、Vault 都靠它）
        let bytes: Vec<u8> = (0..3_000_000u32).map(|i| (i * 7 % 251) as u8).collect();
        for cut in [0usize, 1, 1000, CHUNK, bytes.len()] {
            let mut h = MediaHasher::new(bytes.len() as u64);
            h.update(&bytes[..cut]);
            h.update(&bytes[cut..]);
            assert_eq!(h.name("MP4"), media_name(&bytes, "mp4"));
        }
        assert_eq!(MediaHasher::new(0).name("txt"), media_name(b"", "txt"));
    }

    #[test]
    fn big_files_go_through_parts() {
        let root = std::env::temp_dir().join(format!("banyan-media-parts-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let bytes: Vec<u8> = (0..2_500_000u32).map(|i| (i % 253) as u8).collect();
        let want = format!("media/{}", media_name(&bytes, "mp4"));
        // 從磁碟複製（拖進來的檔案）
        let src = root.join("clip.mp4");
        fs::create_dir_all(&root).unwrap();
        fs::write(&src, &bytes).unwrap();
        assert_eq!(import_media_file(&root, &src, "mp4").unwrap(), want);
        assert_eq!(fs::read(root.join(&want)).unwrap(), bytes);
        // 分段上傳
        assert_eq!(media_part(&root, "u1", 0, &bytes[..1_000_000]).unwrap(), 1_000_000);
        assert!(media_part(&root, "u1", 5, b"x").is_err());
        assert_eq!(media_part(&root, "u1", 1_000_000, &bytes[1_000_000..]).unwrap(), bytes.len() as u64);
        assert_eq!(media_finish(&root, "u1", "mp4").unwrap(), want);
        assert!(!root.join(INCOMING).join("u1.part").exists());
        assert!(media_part(&root, "../x", 0, b"x").is_err());
        // 讀一段
        let name = &want["media/".len()..];
        assert_eq!(media_size(&root, name).unwrap(), bytes.len() as u64);
        assert_eq!(media_read(&root, name, 10, 5).unwrap(), &bytes[10..15]);
        assert!(media_read(&root, name, bytes.len() as u64 + 10, 5).unwrap().is_empty());
        assert!(media_read(&root, "../secret", 0, 5).is_err());
        assert_eq!(media_list(&root).unwrap(), [name]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn ext_is_cleaned() {
        assert_eq!(clean_ext(".PNG"), "png");
        assert_eq!(clean_ext("g?i/f"), "gif");
        assert_eq!(clean_ext(""), "bin");
        assert_eq!(clean_ext("averyverylongext"), "averyver");
    }

    #[test]
    fn same_content_same_name() {
        assert_eq!(media_name(b"abc", "png"), media_name(b"abc", "PNG"));
        assert_ne!(media_name(b"abc", "png"), media_name(b"abd", "png"));
        assert!(media_name(b"abc", "gif").ends_with(".gif"));
        // 固定值：檔名一變，舊的 media/ 檔案、Drawer 的重複偵測、Vault／Station 上的檔案就全部對不起來
        assert_eq!(media_name(b"banyan", "png"), "5ac2ce43c267e314.png");
    }

    #[test]
    fn journal_names() {
        assert_eq!(journal_file("2026-11-17").unwrap(), "2026_11_17.md");
        assert!(journal_file("../etc/pwd").is_err());
        assert!(journal_file("2026-1-17").is_err());
        assert!(journal_file("2026-11-1x").is_err());
        assert_eq!(journal_date("2026_11_17.md").as_deref(), Some("2026-11-17"));
        assert_eq!(journal_date("notes.md"), None);
        assert_eq!(journal_date("2026_11_17.txt"), None);
        assert_eq!(board_file("2026-11-17").unwrap(), "2026_11_17.json");
        assert!(board_file("../x").is_err());
    }

    #[test]
    fn page_names() {
        assert_eq!(page_file("讀書筆記").unwrap(), "讀書筆記.md");
        assert_eq!(page_file("a/b: c?").unwrap(), "a%2Fb%3A c%3F.md");
        assert_eq!(page_file("..").unwrap(), "%2E%2E.md");
        assert_eq!(page_file("x.").unwrap(), "x%2E.md");
        assert!(page_file("  ").is_err());
        for name in ["讀書筆記", "a/b: c?", "..", "x.", "100%", "C#"] {
            let file = page_file(name).unwrap();
            assert_eq!(page_name(&file).as_deref(), Some(name), "{file}");
        }
        assert_eq!(page_name("notes.txt"), None);
    }

    #[test]
    fn history_files() {
        assert!(history_file_ok("index.json"));
        assert!(history_file_ok("m3k9x2-ab_1.txt"));
        assert!(!history_file_ok("../x.txt"));
        assert!(!history_file_ok(".txt"));
        assert!(!history_file_ok("a.md"));
        assert_eq!(encoded_stem("a/b").unwrap(), "a%2Fb");
    }

    #[test]
    fn desk_rename_case_only() {
        let root = std::env::temp_dir().join(format!("banyan-rename-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        desk_write(&root, "Plan", "{\"a\":1}").unwrap();
        desk_write(&root, "Other", "{\"b\":2}").unwrap();
        assert!(desk_rename(&root, "Plan", "Other").is_err());
        // 只差大小寫：改得過去，內容不變
        desk_rename(&root, "Plan", "plan").unwrap();
        assert_eq!(desk_read(&root, "plan").unwrap(), "{\"a\":1}");
        assert!(has_entry(&root.join(DESK), "plan.json"));
        // 分大小寫的磁碟上可以同時有 plan 和 Plan：改名不能蓋掉另一個
        desk_write(&root, "Plan", "{\"c\":3}").unwrap();
        if fs::read_dir(root.join(DESK)).unwrap().count() == 3 {
            assert!(desk_rename(&root, "plan", "Plan").is_err());
            assert_eq!(desk_read(&root, "Plan").unwrap(), "{\"c\":3}");
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn json_names() {
        assert_eq!(encoded_file("研究/計畫", "json").unwrap(), "研究%2F計畫.json");
        let file = encoded_file("a: b", "json").unwrap();
        assert_eq!(decoded_name(&file, ".json").as_deref(), Some("a: b"));
        assert_eq!(decoded_name("x.md", ".json"), None);
    }

    #[test]
    fn item_board_files() {
        let root = std::env::temp_dir().join(format!("banyan-item-boards-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        assert!(item_board_list(&root).unwrap().is_empty());
        item_board_write(&root, "i3k9x", "{\"cards\":[]}").unwrap();
        assert!(root.join("drawer/boards/i3k9x.json").is_file());
        assert_eq!(item_board_list(&root).unwrap(), vec!["i3k9x".to_string()]);
        assert_eq!(item_board_read(&root, "i3k9x").unwrap(), "{\"cards\":[]}");
        // 文獻庫本身不算
        drawer_write(&root, "{}").unwrap();
        assert_eq!(item_board_list(&root).unwrap().len(), 1);
        item_board_write(&root, "i3k9x", "").unwrap();
        assert!(item_board_list(&root).unwrap().is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn catalog_board_files() {
        let root = std::env::temp_dir().join(format!("banyan-catalog-boards-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        assert!(catalog_board_list(&root).unwrap().is_empty());
        catalog_board_write(&root, "c7f2a", "{\"name\":\"Ideas\"}").unwrap();
        assert!(root.join("journals/catalogs/c7f2a.json").is_file());
        assert_eq!(catalog_board_list(&root).unwrap(), vec!["c7f2a".to_string()]);
        assert_eq!(catalog_board_read(&root, "c7f2a").unwrap(), "{\"name\":\"Ideas\"}");
        // 每天的白板、日記不算
        day_board_write(&root, "2026-12-08", "{\"cards\":[]}").unwrap();
        assert_eq!(catalog_board_list(&root).unwrap().len(), 1);
        assert_eq!(day_board_list(&root).unwrap().len(), 1);
        catalog_board_write(&root, "c7f2a", "").unwrap();
        assert!(catalog_board_list(&root).unwrap().is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn git_notes_files() {
        let root = std::env::temp_dir().join(format!("banyan-git-notes-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        git_note_write(&root, "github.com/ada/banyan", "{\"a\":[]}").unwrap();
        git_local_note_write(&root, "/users/me/x", "{}").unwrap();
        assert!(root.join("git/notes/github.com%2Fada%2Fbanyan.json").is_file());
        assert_eq!(git_note_list(&root).unwrap(), vec!["github.com/ada/banyan".to_string()]);
        assert_eq!(git_local_note_list(&root).unwrap(), vec!["/users/me/x".to_string()]);
        assert_eq!(git_note_read(&root, "github.com/ada/banyan").unwrap(), "{\"a\":[]}");
        git_note_write(&root, "github.com/ada/banyan", "").unwrap();
        assert!(git_note_list(&root).unwrap().is_empty());
        assert_eq!(git_note_read(&root, "github.com/ada/banyan").unwrap(), "");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn changed_docs() {
        let d = |k: &'static str, key: &str| Some(ChangedDoc { kind: k, key: key.into() });
        assert_eq!(changed_doc("journals/2026_12_01.md"), d("journals", "2026-12-01"));
        assert_eq!(changed_doc("journals\\boards\\2026_12_01.json"), d("dayboards", "2026-12-01"));
        assert_eq!(changed_doc(&format!("pages/{}", page_file("A/B 頁").unwrap())), d("pages", "A/B 頁"));
        assert_eq!(changed_doc(&format!("desk/{}", encoded_file("專案", "json").unwrap())), d("desk", "專案"));
        assert_eq!(changed_doc("drawer/library.json"), d("drawer", "library"));
        assert_eq!(changed_doc("git/notes/github.com%2Fada%2Fbanyan.json"), d("gitnotes", "github.com/ada/banyan"));
        assert_eq!(changed_doc("drawer\\boards\\i3k9x.json"), d("itemboards", "i3k9x"));
        assert_eq!(changed_doc("journals/catalogs/c7f2a.json"), d("catalogboards", "c7f2a"));
        assert_eq!(changed_doc("drawer/library.json"), d("drawer", "library"));
        assert_eq!(changed_doc("git/notes/local/%2Fusers%2Fme%2Fx.json"), None);
        assert_eq!(changed_doc(".banyan/styles/block-styles.json"), d("styles", ""));
        assert_eq!(changed_doc(".banyan/prefs.json"), d("prefs", ""));
        assert_eq!(changed_doc("journals/2026_12_01.md.tmp"), None);
        assert_eq!(changed_doc("media/abc.png"), None);
        assert_eq!(changed_doc("desk/templates/x.json"), None);
        assert_eq!(changed_doc(".banyan/history/journals/x/index.json"), None);
        assert_eq!(changed_doc("prefs.json"), None);
    }
}
