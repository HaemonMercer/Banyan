//! 資料夾裡的檔案讀寫（日記、頁面、Desk、Drawer、版本歷史…）。
//!
//! 只依賴 std 與 serde_json，參數一律是資料夾的根目錄 `root`，不碰 Tauri：
//! 桌面版（`lib.rs` 的 `#[tauri::command]`）與 Docker 版的伺服器（`server/`，用 `#[path]` 引入這個檔案）共用，
//! 兩邊的檔名規則、媒體檔名的雜湊才會一樣。
//!
//! 所有資料放在同一個資料夾。上層是使用者的內容，Banyan 自己管理的放在 `.banyan/`：
//!
//!   journals/          日記；boards/ 是每天的白板
//!   pages/             頁面
//!   desk/              Desk 檔案；templates/ 是使用者存的檔案範本
//!   drawer/            library.json（文獻庫與檔案庫）
//!   media/             圖片、影片、附件
//!   .banyan/history/   版本歷史
//!   .banyan/styles/    Word、簡報共用的已存樣式
//!   .banyan/predict/   使用者訓練的字預測模型
//!
//! 讀的時候不建立資料夾，寫的時候才建立（不會留下一堆空資料夾）。
//! 舊版的位置（desk-templates/、history/、styles/、predict/）在啟動與換位置時由 `migrate_layout` 搬過來。

#![allow(dead_code)]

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
pub const HISTORY: &str = ".banyan/history";
pub const STYLES: &str = ".banyan/styles";
pub const PREDICT: &str = ".banyan/predict";

/// 資料夾裡屬於 Banyan 的上層資料夾（換位置時複製這些）。
pub const DATA_SUBDIRS: [&str; 6] = [JOURNALS, PAGES, MEDIA, DESK, DRAWER, ".banyan"];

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
    let same = a.to_lowercase() == b.to_lowercase();
    let dir = root.join(DESK);
    let (src, dst) = (dir.join(format!("{a}.json")), dir.join(format!("{b}.json")));
    if dst.exists() && !same {
        return Err(format!("A file named {to} already exists"));
    }
    if src.exists() {
        fs::rename(&src, &dst).map_err(|e| e.to_string())?;
    }
    let hist = root.join(HISTORY).join("desk");
    let (hs, hd) = (hist.join(&a), hist.join(&b));
    if hs.exists() && (same || !hd.exists()) {
        fs::rename(&hs, &hd).map_err(|e| e.to_string())?;
    }
    Ok(())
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
    fn json_names() {
        assert_eq!(encoded_file("研究/計畫", "json").unwrap(), "研究%2F計畫.json");
        let file = encoded_file("a: b", "json").unwrap();
        assert_eq!(decoded_name(&file, ".json").as_deref(), Some("a: b"));
        assert_eq!(decoded_name("x.md", ".json"), None);
    }
}
