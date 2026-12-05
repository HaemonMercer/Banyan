//! 備份（參考 Synology Hyper Backup、Time Machine）：
//!
//! `<備份用的共用資料夾>/Banyan Station/<時間>/` 裡有：
//!   station.db      資料庫（`VACUUM INTO`，執行中也能拍）
//!   shares/<名稱>/  共用資料夾的檔案；和上一份一樣的檔案用硬連結，每一份看起來都完整、實際只多存改過的
//!   manifest.json   時間、版本、大小
//!
//! 還原要停下服務才能換資料庫：控制台寫一個 `restore.json`，下次啟動時（`apply_pending_restore`）先還原再開資料庫。

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde_json::{Value, json};

use crate::error::{R, bad, not_found};

pub const DIR: &str = "Banyan Station";
const SKIP: [&str; 2] = [crate::storage::RECYCLE, "incoming"];

#[derive(Default, Debug)]
pub struct CopyStats {
    pub files: u64,
    pub bytes: u64,
    pub linked: u64,
    pub copied_bytes: u64,
}

fn same_file(a: &std::fs::Metadata, b: &std::fs::Metadata) -> bool {
    a.len() == b.len() && a.modified().ok().is_some() && a.modified().ok() == b.modified().ok()
}

/// 遞迴複製；`prev` 有同樣大小與修改時間的檔案就用硬連結
pub fn copy_tree(src: &Path, dst: &Path, prev: Option<&Path>, stats: &mut CopyStats) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for e in std::fs::read_dir(src)? {
        let e = e?;
        let name = e.file_name();
        if SKIP.iter().any(|s| name == *s) {
            continue;
        }
        let ft = e.file_type()?;
        let (s, d) = (e.path(), dst.join(&name));
        let p = prev.map(|p| p.join(&name));
        if ft.is_dir() {
            copy_tree(&s, &d, p.as_deref(), stats)?;
        } else if ft.is_file() {
            let meta = e.metadata()?;
            stats.files += 1;
            stats.bytes += meta.len();
            if let Some(p) = p.filter(|p| std::fs::metadata(p).is_ok_and(|pm| same_file(&meta, &pm))) {
                if std::fs::hard_link(&p, &d).is_ok() {
                    stats.linked += 1;
                    continue;
                }
            }
            std::fs::copy(&s, &d)?;
            stats.copied_bytes += meta.len();
            if let Ok(m) = meta.modified() {
                let _ = std::fs::File::options().write(true).open(&d).and_then(|f| f.set_modified(m));
            }
        }
    }
    Ok(())
}

/// 合併式的複製（還原用）：蓋掉同名檔案，不刪多出來的
fn restore_tree(src: &Path, dst: &Path) -> std::io::Result<u64> {
    std::fs::create_dir_all(dst)?;
    let mut n = 0;
    for e in std::fs::read_dir(src)? {
        let e = e?;
        let (s, d) = (e.path(), dst.join(e.file_name()));
        if e.file_type()?.is_dir() {
            n += restore_tree(&s, &d)?;
        } else {
            std::fs::copy(&s, &d)?;
            n += 1;
        }
    }
    Ok(n)
}

pub fn backup_root(share_root: &Path) -> PathBuf {
    share_root.join(DIR)
}

/// 一份備份裡的資料夾名稱（時間，排序就是新舊）
pub fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d_%H%M%S").to_string()
}

fn sets(root: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(root)
        .map(|rd| rd.flatten().filter(|e| e.path().join("manifest.json").is_file()).map(|e| e.path()).collect())
        .unwrap_or_default();
    v.sort();
    v
}

/// 資料庫的那一份（要在拿著資料庫的地方呼叫）
pub fn snapshot_db(c: &Connection, dest: &Path) -> R<()> {
    std::fs::create_dir_all(dest)?;
    let file = dest.join("station.db");
    if file.exists() {
        return Err(bad("Backup folder already has a database"));
    }
    c.execute("VACUUM INTO ?1", [file.to_string_lossy()])?;
    Ok(())
}

/// 檔案的那一份＋manifest＋輪替（不碰資料庫）。`shares` 是 (名稱, 根目錄)
pub fn copy_shares(dest: &Path, shares: &[(String, PathBuf)], keep: usize, info: Value, log: &mut Vec<String>) -> R<Value> {
    let parent = dest.parent().ok_or_else(|| bad("bad backup path"))?;
    let prev = sets(parent).into_iter().filter(|p| p != dest).last();
    let mut total = CopyStats::default();
    for (name, root) in shares {
        if !root.is_dir() {
            log.push(format!("Skipped {name}: folder is missing"));
            continue;
        }
        let mut st = CopyStats::default();
        let prev_share = prev.as_ref().map(|p| p.join("shares").join(name));
        copy_tree(root, &dest.join("shares").join(name), prev_share.as_deref(), &mut st)?;
        log.push(format!("{name}: {} files, {} copied, {} unchanged (linked)", st.files, human(st.copied_bytes), st.linked));
        total.files += st.files;
        total.bytes += st.bytes;
        total.linked += st.linked;
        total.copied_bytes += st.copied_bytes;
    }
    let db_bytes = std::fs::metadata(dest.join("station.db")).map(|m| m.len()).unwrap_or(0);
    let mut manifest = info;
    manifest["shares"] = json!(shares.iter().map(|s| s.0.clone()).collect::<Vec<_>>());
    manifest["files"] = json!(total.files);
    manifest["bytes"] = json!(total.bytes + db_bytes);
    manifest["new_bytes"] = json!(total.copied_bytes + db_bytes);
    manifest["linked"] = json!(total.linked);
    std::fs::write(dest.join("manifest.json"), serde_json::to_string_pretty(&manifest)?)?;
    // 輪替：只留最新的 keep 份
    let all = sets(parent);
    if keep > 0 && all.len() > keep {
        for old in &all[..all.len() - keep] {
            std::fs::remove_dir_all(old)?;
            log.push(format!("Removed old backup {}", old.file_name().unwrap_or_default().to_string_lossy()));
        }
    }
    Ok(manifest)
}

/// 所有備份（每個備份用的共用資料夾）
pub fn list(targets: &[(String, PathBuf)]) -> Vec<Value> {
    let mut out = Vec::new();
    for (share, root) in targets {
        for set in sets(&backup_root(root)).into_iter().rev() {
            let manifest: Value = std::fs::read_to_string(set.join("manifest.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null);
            out.push(json!({ "share": share, "name": set.file_name().unwrap_or_default().to_string_lossy(), "path": set.to_string_lossy(), "manifest": manifest }));
        }
    }
    out.sort_by(|a, b| b["name"].as_str().cmp(&a["name"].as_str()));
    out
}

pub fn pending_file(data_dir: &Path) -> PathBuf {
    data_dir.join("restore.json")
}

/// 排定還原（下次啟動時執行）
pub fn schedule_restore(data_dir: &Path, set: &Path, shares: bool) -> R<()> {
    if !set.join("station.db").is_file() {
        return Err(not_found("That backup has no database"));
    }
    std::fs::write(pending_file(data_dir), json!({ "path": set, "shares": shares }).to_string())?;
    Ok(())
}

pub fn cancel_restore(data_dir: &Path) -> R<()> {
    let p = pending_file(data_dir);
    if p.exists() {
        std::fs::remove_file(p)?;
    }
    Ok(())
}

pub fn pending(data_dir: &Path) -> Option<Value> {
    std::fs::read_to_string(pending_file(data_dir)).ok().and_then(|s| serde_json::from_str(&s).ok())
}

/// 啟動時：有排定的還原就先做。共用資料夾的位置要從還原後的資料庫讀（`share_root`）
pub fn apply_pending_restore(data_dir: &Path, db_path: &Path) -> Result<Option<String>, String> {
    let Some(p) = pending(data_dir) else { return Ok(None) };
    let set = PathBuf::from(p["path"].as_str().unwrap_or_default());
    let backup_db = set.join("station.db");
    if !backup_db.is_file() {
        let _ = std::fs::remove_file(pending_file(data_dir));
        return Err(format!("Restore cancelled: {} is gone", backup_db.display()));
    }
    // 現在的資料庫留一份
    let keep = data_dir.join(format!("station.db.before-restore-{}", stamp()));
    if db_path.exists() {
        std::fs::rename(db_path, &keep).map_err(|e| e.to_string())?;
    }
    for ext in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(PathBuf::from(format!("{}{ext}", db_path.display())));
    }
    std::fs::copy(&backup_db, db_path).map_err(|e| e.to_string())?;
    let mut msg = format!("Restored the database from {} (the old one is {})", set.display(), keep.display());
    if p["shares"].as_bool().unwrap_or(true) {
        let c = Connection::open(db_path).map_err(|e| e.to_string())?;
        if let Ok(rd) = std::fs::read_dir(set.join("shares")) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                match crate::storage::share_root(&c, &name) {
                    Ok(root) => {
                        let n = restore_tree(&e.path(), &root).map_err(|e| e.to_string())?;
                        msg.push_str(&format!("; {name}: {n} files"));
                    }
                    Err(_) => msg.push_str(&format!("; skipped {name} (no such shared folder)")),
                }
            }
        }
    }
    let _ = std::fs::remove_file(pending_file(data_dir));
    Ok(Some(msg))
}

pub fn human(n: u64) -> String {
    let units = ["B", "KB", "MB", "GB", "TB"];
    let mut v = n as f64;
    let mut i = 0;
    while v >= 1024.0 && i < units.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    if i == 0 { format!("{n} B") } else { format!("{v:.1} {}", units[i]) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incremental_copy_links_unchanged_files() {
        let t = tempfile::tempdir().unwrap();
        let src = t.path().join("src");
        std::fs::create_dir_all(src.join("a/#recycle")).unwrap();
        std::fs::write(src.join("a/one.txt"), "1").unwrap();
        std::fs::write(src.join("two.txt"), "22").unwrap();
        std::fs::write(src.join("a/#recycle/old.txt"), "x").unwrap();
        let mut s1 = CopyStats::default();
        copy_tree(&src, &t.path().join("b1"), None, &mut s1).unwrap();
        assert_eq!((s1.files, s1.linked), (2, 0));
        assert!(!t.path().join("b1/a/#recycle").exists());
        std::fs::write(src.join("two.txt"), "333").unwrap();
        let mut s2 = CopyStats::default();
        copy_tree(&src, &t.path().join("b2"), Some(&t.path().join("b1")), &mut s2).unwrap();
        assert_eq!((s2.files, s2.linked), (2, 1));
        assert_eq!(std::fs::read_to_string(t.path().join("b2/two.txt")).unwrap(), "333");
    }
}
