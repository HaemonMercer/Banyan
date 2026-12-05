//! File Station：在瀏覽器裡管理共用資料夾的檔案（列出、上傳、下載、新增資料夾、改名、搬移、刪除）。
//! 刪除先搬進共用資料夾的 `#recycle/<日期>/`（資源回收筒），清理時整天整天地刪。
//! 每個使用者都有一個虛擬的共用資料夾 `home`＝自己的家目錄。

use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde_json::{Value, json};

use crate::auth::Session;
use crate::error::{R, bad, conflict, forbidden, not_found};
use crate::storage::{self, HOMES, Perm, RECYCLE};

pub struct ShareCtx {
    pub root: PathBuf,
    pub perm: Perm,
    pub recycle: bool,
}

pub fn open_share(c: &Connection, s: &Session, share: &str) -> R<ShareCtx> {
    if share == "home" {
        let root = storage::home_dir(c, &s.user)?;
        std::fs::create_dir_all(&root)?;
        return Ok(ShareCtx { root, perm: Perm::Rw, recycle: true });
    }
    if share == HOMES && !s.admin {
        return Err(forbidden("Use your own home folder"));
    }
    let exists: i64 = c.query_row("SELECT COUNT(*) FROM shares WHERE name = ?1", [share], |r| r.get(0))?;
    if exists == 0 {
        return Err(not_found("No such shared folder"));
    }
    let perm = storage::perm(c, &s.user, s.admin, share)?;
    if perm == Perm::None {
        return Err(forbidden("You don't have access to this shared folder"));
    }
    let recycle: bool = c.query_row("SELECT recycle FROM shares WHERE name = ?1", [share], |r| r.get::<_, i64>(0)).map(|v| v != 0)?;
    Ok(ShareCtx { root: storage::share_root(c, share)?, perm, recycle })
}

impl ShareCtx {
    pub fn writable(&self) -> R<()> {
        if self.perm == Perm::Rw { Ok(()) } else { Err(forbidden("This shared folder is read-only for you")) }
    }
}

/// 使用者看得到的共用資料夾
pub fn visible_shares(c: &Connection, s: &Session) -> R<Vec<Value>> {
    let mut out = vec![json!({ "name": "home", "title": "My home", "kind": "home", "perm": "rw", "description": "Your own folder. Banyan/ inside it is your Banyan data." })];
    for sh in storage::list_shares(c, false)? {
        let name = sh["name"].as_str().unwrap_or("").to_string();
        if name == HOMES && !s.admin {
            continue;
        }
        let perm = storage::perm(c, &s.user, s.admin, &name)?;
        if perm == Perm::None {
            continue;
        }
        out.push(json!({ "name": name, "title": name, "kind": sh["kind"], "perm": perm.as_str(), "description": sh["description"] }));
    }
    Ok(out)
}

fn mtime(m: &std::fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn list_dir(root: &Path, rel: &str) -> R<Vec<Value>> {
    let dir = storage::resolve(root, rel)?;
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { not_found("No such folder") } else { e.into() })? {
        let e = e?;
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') && name != ".banyan" {
            continue;
        }
        let Ok(m) = e.metadata() else { continue };
        out.push(json!({ "name": name, "dir": m.is_dir(), "size": if m.is_dir() { 0 } else { m.len() }, "mtime": mtime(&m) }));
    }
    out.sort_by(|a, b| b["dir"].as_bool().cmp(&a["dir"].as_bool()).then_with(|| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase())));
    Ok(out)
}

fn check_name(name: &str) -> R<()> {
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', '\0']) || name.len() > 255 {
        return Err(bad("That name can't be used"));
    }
    Ok(())
}

pub fn mkdir(root: &Path, parent: &str, name: &str) -> R<()> {
    check_name(name)?;
    let p = storage::resolve(root, parent)?.join(name);
    if p.exists() {
        return Err(conflict("There's already something with that name"));
    }
    std::fs::create_dir_all(p)?;
    Ok(())
}

/// 搬移或改名（`to` 是新的完整相對路徑）
pub fn rename(root: &Path, from: &str, to: &str) -> R<()> {
    let a = storage::resolve(root, from)?;
    let b = storage::resolve(root, to)?;
    if a == root || b == root {
        return Err(bad("Can't move the shared folder itself"));
    }
    if let Some(name) = b.file_name() {
        check_name(&name.to_string_lossy())?;
    }
    if b.starts_with(&a) {
        return Err(bad("Can't move a folder into itself"));
    }
    if b.exists() {
        return Err(conflict("There's already something with that name"));
    }
    if let Some(p) = b.parent() {
        std::fs::create_dir_all(p)?;
    }
    std::fs::rename(a, b)?;
    Ok(())
}

fn free_name(p: PathBuf) -> PathBuf {
    if !p.exists() {
        return p;
    }
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (2..).map(|i| p.with_file_name(format!("{stem} ({i}){ext}"))).find(|q| !q.exists()).unwrap()
}

/// 刪除：有資源回收筒就搬進 `#recycle/<今天>/原本的路徑`；已經在回收筒裡的直接刪
pub fn delete(ctx: &ShareCtx, rels: &[String]) -> R<usize> {
    let mut n = 0;
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    for rel in rels {
        let p = storage::resolve(&ctx.root, rel)?;
        if p == ctx.root {
            return Err(bad("Can't delete the shared folder itself"));
        }
        let meta = std::fs::symlink_metadata(&p).map_err(|_| not_found(format!("{rel} isn't there")))?;
        let in_recycle = p.strip_prefix(&ctx.root).ok().and_then(|r| r.components().next()).is_some_and(|c| c.as_os_str() == RECYCLE);
        if ctx.recycle && !in_recycle {
            let dest = free_name(storage::resolve(&ctx.root.join(RECYCLE).join(&today), rel)?);
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::rename(&p, dest)?;
        } else if meta.is_dir() {
            std::fs::remove_dir_all(&p)?;
        } else {
            std::fs::remove_file(&p)?;
        }
        n += 1;
    }
    Ok(n)
}

/// 清掉回收筒裡超過 `days` 天的（以 `#recycle/<日期>` 判斷）；家目錄各自的回收筒也算
pub fn empty_recycle(share_root: &Path, days: i64) -> usize {
    let cutoff = (chrono::Local::now() - chrono::Duration::days(days.max(0))).format("%Y-%m-%d").to_string();
    let mut bins = vec![share_root.join(RECYCLE)];
    if let Ok(rd) = std::fs::read_dir(share_root) {
        bins.extend(rd.flatten().map(|e| e.path().join(RECYCLE)));
    }
    let mut n = 0;
    for bin in bins {
        let Ok(rd) = std::fs::read_dir(&bin) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.len() == 10 && name.as_str() < cutoff.as_str() && std::fs::remove_dir_all(e.path()).is_ok() {
                n += 1;
            }
        }
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delete_goes_to_recycle() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().to_path_buf();
        std::fs::create_dir_all(root.join("docs")).unwrap();
        std::fs::write(root.join("docs/a.txt"), "x").unwrap();
        let ctx = ShareCtx { root: root.clone(), perm: Perm::Rw, recycle: true };
        assert_eq!(delete(&ctx, &["docs/a.txt".into()]).unwrap(), 1);
        assert!(!root.join("docs/a.txt").exists());
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let moved = root.join(RECYCLE).join(&today).join("docs/a.txt");
        assert!(moved.exists());
        // 回收筒裡再刪＝真的刪
        delete(&ctx, &[format!("{RECYCLE}/{today}/docs/a.txt")]).unwrap();
        assert!(!moved.exists());
        assert!(delete(&ctx, &["../x".into()]).is_err());
        mkdir(&root, "", "New").unwrap();
        rename(&root, "New", "docs/Moved").unwrap();
        assert!(root.join("docs/Moved").is_dir());
        assert!(rename(&root, "docs", "docs/inner").is_err());
        let names: Vec<String> = list_dir(&root, "").unwrap().iter().map(|e| e["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, vec!["#recycle", "docs"]);
    }
}
