//! 儲存空間（Storage Manager）與共用資料夾（Shared Folders），參考 Synology DSM／TrueNAS：
//!
//! - 儲存空間（volume）：一個資料夾（通常是一顆磁碟或一個掛載點），容量照它所在的檔案系統算。
//! - 共用資料夾（share）：放在某個儲存空間上，`<volume>/<share>`；權限給使用者或群組（rw、ro、na，na 優先）。
//! - `homes`：每個使用者的家目錄 `homes/<使用者>`，裡面的 `Banyan/` 就是一個 Banyan 資料夾
//!   （和桌面版同一種結構，`src-tauri/src/data.rs`），同步的媒體檔就存在它的 `media/`。
//! - 刪除的檔案先進共用資料夾的 `#recycle`（資源回收筒）。

use std::path::{Component, Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use crate::db::now;
use crate::error::{R, bad, conflict, forbidden, not_found};

pub const HOMES: &str = "homes";
pub const BACKUPS: &str = "backups";
pub const RECYCLE: &str = "#recycle";
/// 家目錄裡的 Banyan 資料夾
pub const BANYAN_DIR: &str = "Banyan";

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Perm {
    None,
    Ro,
    Rw,
}

impl Perm {
    pub fn as_str(self) -> &'static str {
        match self {
            Perm::None => "na",
            Perm::Ro => "ro",
            Perm::Rw => "rw",
        }
    }
}

pub fn valid_name(n: &str) -> bool {
    !n.is_empty()
        && n.len() <= 64
        && !n.starts_with('.')
        && !n.starts_with('#')
        && n.chars().all(|c| c.is_alphanumeric() || " _-.".contains(c))
        && n.trim() == n
}

/// 第一次啟動：建立 `volume1` 與系統的共用資料夾
pub fn ensure_defaults(c: &Connection, data_dir: &Path) -> R<()> {
    let n: i64 = c.query_row("SELECT count(*) FROM volumes", [], |r| r.get(0))?;
    if n == 0 {
        let p = data_dir.join("volume1");
        std::fs::create_dir_all(&p)?;
        c.execute(
            "INSERT INTO volumes (name, path, description, created_at) VALUES ('volume1', ?1, 'Created at first start', ?2)",
            params![p.to_string_lossy(), now()],
        )?;
    }
    for (share, kind, desc) in [(HOMES, "homes", "Each user's home folder, with their Banyan data"), (BACKUPS, "backup", "Backups made by tasks")] {
        let exists: bool = c.query_row("SELECT 1 FROM shares WHERE name = ?1", [share], |_| Ok(true)).optional()?.unwrap_or(false);
        if !exists {
            let vol: String = c.query_row("SELECT name FROM volumes ORDER BY created_at LIMIT 1", [], |r| r.get(0))?;
            c.execute(
                "INSERT INTO shares (name, volume, kind, description, recycle, created_at) VALUES (?1, ?2, ?3, ?4, 1, ?5)",
                params![share, vol, kind, desc, now()],
            )?;
        }
        std::fs::create_dir_all(share_root(c, share)?)?;
    }
    Ok(())
}

pub fn volume_path(c: &Connection, name: &str) -> R<PathBuf> {
    let p: Option<String> = c.query_row("SELECT path FROM volumes WHERE name = ?1", [name], |r| r.get(0)).optional()?;
    p.map(PathBuf::from).ok_or_else(|| not_found(format!("No volume \"{name}\"")))
}

pub fn share_root(c: &Connection, share: &str) -> R<PathBuf> {
    let vol: Option<String> = c.query_row("SELECT volume FROM shares WHERE name = ?1", [share], |r| r.get(0)).optional()?;
    let vol = vol.ok_or_else(|| not_found(format!("No shared folder \"{share}\"")))?;
    Ok(volume_path(c, &vol)?.join(share))
}

pub fn home_dir(c: &Connection, user: &str) -> R<PathBuf> {
    Ok(share_root(c, HOMES)?.join(user))
}

/// 使用者的 Banyan 資料夾（媒體檔、鏡像的文件都在這裡）
pub fn banyan_root(c: &Connection, user: &str) -> R<PathBuf> {
    Ok(home_dir(c, user)?.join(BANYAN_DIR))
}

pub fn groups_of(c: &Connection, user: &str) -> R<Vec<String>> {
    let mut st = c.prepare("SELECT group_name FROM group_members WHERE user_name = ?1 ORDER BY group_name")?;
    let rows = st.query_map([user], |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(rows)
}

/// 使用者對共用資料夾的權限（管理員一律可讀寫；na 優先，其次取最大的）
pub fn perm(c: &Connection, user: &str, admin: bool, share: &str) -> R<Perm> {
    if admin {
        return Ok(Perm::Rw);
    }
    let mut principals = vec![format!("u:{user}")];
    principals.extend(groups_of(c, user)?.into_iter().map(|g| format!("g:{g}")));
    let mut st = c.prepare("SELECT perm FROM share_acl WHERE share = ?1 AND principal IN (SELECT value FROM json_each(?2))")?;
    let perms: Vec<String> = st.query_map(params![share, serde_json::to_string(&principals)?], |r| r.get(0))?.collect::<Result<_, _>>()?;
    if perms.iter().any(|p| p == "na") {
        return Ok(Perm::None);
    }
    Ok(perms.iter().map(|p| if p == "rw" { Perm::Rw } else if p == "ro" { Perm::Ro } else { Perm::None }).max().unwrap_or(Perm::None))
}

/// 相對路徑接到根目錄後面；不能跑出根目錄（`..`、絕對路徑）
pub fn resolve(root: &Path, rel: &str) -> R<PathBuf> {
    let mut out = root.to_path_buf();
    for part in rel.split(['/', '\\']).filter(|s| !s.is_empty()) {
        match Path::new(part).components().next() {
            Some(Component::Normal(p)) if p == part && !part.contains(':') => out.push(part),
            _ => return Err(bad(format!("Bad path: {rel}"))),
        }
    }
    Ok(out)
}

/// 路徑所在的檔案系統：(掛載點, 總容量, 可用)
pub fn fs_usage(path: &Path) -> Option<(String, u64, u64)> {
    let real = std::fs::canonicalize(path).ok()?;
    let disks = sysinfo::Disks::new_with_refreshed_list();
    disks
        .list()
        .iter()
        .filter(|d| real.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| (d.mount_point().to_string_lossy().into_owned(), d.total_space(), d.available_space()))
}

/// 資料夾大小（檔案數超過上限就停，回傳 (位元組, 檔案數, 是否完整)）
pub fn dir_size(path: &Path, max_files: u64) -> (u64, u64, bool) {
    let mut bytes = 0;
    let mut files = 0;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                stack.push(e.path());
            } else if ft.is_file() {
                files += 1;
                bytes += e.metadata().map(|m| m.len()).unwrap_or(0);
                if files >= max_files {
                    return (bytes, files, false);
                }
            }
        }
    }
    (bytes, files, true)
}

/* ─── 控制台 ─── */

pub fn list_volumes(c: &Connection) -> R<Vec<Value>> {
    let mut st = c.prepare("SELECT name, path, description, created_at FROM volumes ORDER BY name")?;
    let rows: Vec<(String, String, String, i64)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?.collect::<Result<_, _>>()?;
    Ok(rows
        .into_iter()
        .map(|(name, path, description, created_at)| {
            let p = Path::new(&path);
            let online = p.is_dir();
            let usage = if online { fs_usage(p) } else { None };
            json!({
                "name": name, "path": path, "description": description, "created_at": created_at, "online": online,
                "mount": usage.as_ref().map(|u| u.0.clone()), "total": usage.as_ref().map(|u| u.1), "free": usage.as_ref().map(|u| u.2),
            })
        })
        .collect())
}

pub fn add_volume(c: &Connection, name: &str, path: &str, description: &str) -> R<()> {
    if !valid_name(name) {
        return Err(bad("Volume names use letters, digits, space, _ - . (up to 64)"));
    }
    let p = Path::new(path);
    if !p.is_absolute() {
        return Err(bad("Use a full path, for example /Volumes/Disk2/station"));
    }
    std::fs::create_dir_all(p).map_err(|e| bad(format!("Couldn't use {path}: {e}")))?;
    let used: Option<String> = c.query_row("SELECT name FROM volumes WHERE path = ?1 OR name = ?2", params![path, name], |r| r.get(0)).optional()?;
    if let Some(u) = used {
        return Err(conflict(format!("Volume \"{u}\" already uses that name or path")));
    }
    c.execute("INSERT INTO volumes (name, path, description, created_at) VALUES (?1, ?2, ?3, ?4)", params![name, path, description, now()])?;
    Ok(())
}

pub fn remove_volume(c: &Connection, name: &str) -> R<()> {
    let n: i64 = c.query_row("SELECT count(*) FROM shares WHERE volume = ?1", [name], |r| r.get(0))?;
    if n > 0 {
        return Err(conflict("Move or remove the shared folders on this volume first"));
    }
    if c.execute("DELETE FROM volumes WHERE name = ?1", [name])? == 0 {
        return Err(not_found("No such volume"));
    }
    Ok(())
}

pub fn list_shares(c: &Connection, with_size: bool) -> R<Vec<Value>> {
    let mut st = c.prepare("SELECT name, volume, kind, description, recycle, created_at FROM shares ORDER BY kind <> 'homes', name")?;
    let rows: Vec<(String, String, String, String, bool, i64)> =
        st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get::<_, i64>(4)? != 0, r.get(5)?)))?.collect::<Result<_, _>>()?;
    let mut out = Vec::new();
    for (name, volume, kind, description, recycle, created_at) in rows {
        let mut acl = serde_json::Map::new();
        let mut st = c.prepare("SELECT principal, perm FROM share_acl WHERE share = ?1 ORDER BY principal")?;
        for row in st.query_map([&name], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (p, perm) = row?;
            acl.insert(p, Value::String(perm));
        }
        let root = share_root(c, &name)?;
        let size = if with_size { Some(dir_size(&root, 200_000)) } else { None };
        out.push(json!({
            "name": name, "volume": volume, "kind": kind, "description": description, "recycle": recycle, "created_at": created_at,
            "path": root.to_string_lossy(), "acl": acl, "online": root.is_dir(),
            "size": size.map(|s| s.0), "files": size.map(|s| s.1), "complete": size.map(|s| s.2),
        }));
    }
    Ok(out)
}

pub fn add_share(c: &Connection, name: &str, volume: &str, description: &str, recycle: bool) -> R<()> {
    if !valid_name(name) {
        return Err(bad("Shared folder names use letters, digits, space, _ - . (up to 64)"));
    }
    if name.eq_ignore_ascii_case("home") {
        return Err(bad("\"home\" is reserved (it's each user's own folder)"));
    }
    let vp = volume_path(c, volume)?;
    let exists: bool = c.query_row("SELECT 1 FROM shares WHERE lower(name) = lower(?1)", [name], |_| Ok(true)).optional()?.unwrap_or(false);
    if exists {
        return Err(conflict(format!("There's already a shared folder \"{name}\"")));
    }
    std::fs::create_dir_all(vp.join(name))?;
    c.execute(
        "INSERT INTO shares (name, volume, kind, description, recycle, created_at) VALUES (?1, ?2, 'files', ?3, ?4, ?5)",
        params![name, volume, description, recycle as i64, now()],
    )?;
    Ok(())
}

/// 改設定與權限（`acl` 是完整的新表：{ "u:amy": "rw", "g:family": "ro" }）
pub fn update_share(c: &Connection, name: &str, description: Option<&str>, recycle: Option<bool>, acl: Option<&serde_json::Map<String, Value>>) -> R<()> {
    share_root(c, name)?;
    if let Some(d) = description {
        c.execute("UPDATE shares SET description = ?2 WHERE name = ?1", params![name, d])?;
    }
    if let Some(r) = recycle {
        c.execute("UPDATE shares SET recycle = ?2 WHERE name = ?1", params![name, r as i64])?;
    }
    if let Some(acl) = acl {
        c.execute("DELETE FROM share_acl WHERE share = ?1", [name])?;
        for (p, v) in acl {
            let perm = v.as_str().unwrap_or("");
            if !["rw", "ro", "na"].contains(&perm) {
                return Err(bad(format!("Permission must be rw, ro or na (got {v})")));
            }
            let ok = match p.split_once(':') {
                Some(("u", u)) => c.query_row("SELECT 1 FROM users WHERE name = ?1", [u], |_| Ok(())).optional()?.is_some(),
                Some(("g", g)) => c.query_row("SELECT 1 FROM groups WHERE name = ?1", [g], |_| Ok(())).optional()?.is_some(),
                _ => false,
            };
            if !ok {
                return Err(bad(format!("Unknown user or group: {p}")));
            }
            c.execute("INSERT INTO share_acl (share, principal, perm) VALUES (?1, ?2, ?3)", params![name, p, perm])?;
        }
    }
    Ok(())
}

/// 拿掉共用資料夾（檔案留在磁碟上，和 NAS 一樣要另外決定要不要刪）
pub fn remove_share(c: &Connection, name: &str) -> R<()> {
    let kind: Option<String> = c.query_row("SELECT kind FROM shares WHERE name = ?1", [name], |r| r.get(0)).optional()?;
    match kind.as_deref() {
        None => Err(not_found("No such shared folder")),
        Some("homes") => Err(forbidden("The homes folder can't be removed")),
        _ => {
            c.execute("DELETE FROM shares WHERE name = ?1", [name])?;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_stays_inside() {
        let root = Path::new("/srv/share");
        assert_eq!(resolve(root, "a/b.txt").unwrap(), Path::new("/srv/share/a/b.txt"));
        assert_eq!(resolve(root, "/a//b/").unwrap(), Path::new("/srv/share/a/b"));
        assert!(resolve(root, "../etc").is_err());
        assert!(resolve(root, "a/../../x").is_err());
        assert!(resolve(root, "a/./b").is_err());
        assert!(resolve(root, "C:x").is_err());
    }

    #[test]
    fn names() {
        assert!(valid_name("Photos 2026"));
        assert!(!valid_name("#recycle"));
        assert!(!valid_name("a/b"));
        assert!(!valid_name(" x"));
    }
}
