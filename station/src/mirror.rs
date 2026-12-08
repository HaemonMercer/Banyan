//! 紀錄 ⇄ Banyan 資料夾（和桌面版同一種結構，讀寫規則直接用 `src-tauri/src/data.rs`）。
//!
//! - 鏡像（mirror）：把一個使用者的紀錄寫成 `homes/<使用者>/Banyan/` 底下的檔案，只寫上次之後改過的。
//!   用 SMB／Finder 打開 NAS 的家目錄，桌面版就能直接打開這個資料夾；Synology Drive 的「檔案就在家目錄裡」也是這個意思。
//! - 匯入（import）：讀任何一個 Banyan 資料夾，推成紀錄（沒有基準版：伺服器沒有＝新增、不同＝推上來的贏、原本的記成衝突）。
//!
//!   journals/YYYY_MM_DD.md           ⇄ journals/YYYY-MM-DD
//!   journals/boards/YYYY_MM_DD.json  ⇄ dayboards/YYYY-MM-DD
//!   pages/<名稱>.md                  ⇄ pages/<名稱>
//!   desk/<名稱>.json                 ⇄ desk/<名稱>
//!   desk/templates/<名稱>.json       ⇄ templates/<名稱>
//!   .banyan/styles/block-styles.json ⇄ styles/main
//!   git/notes/<遠端>.json            ⇄ gitnotes/<遠端>（Banyan Git 的提交筆記）
//!   drawer/boards/<條目 id>.json     ⇄ itemboards/<條目 id>（Drawer 條目的白板）
//!   journals/catalogs/<id>.json      ⇄ catalogboards/<id>（日記白板的 Catalog）
//!   drawer/library.json              ⇄ items、collections、folders、files 一筆一筆
//!   media/<檔名>                     ⇄ 媒體檔（同一個資料夾，不用搬）

use std::path::Path;

use rusqlite::{Connection, params};
use serde_json::{Map, Value, json};

use crate::data;
use crate::db::{set_setting, setting};
use crate::error::R;
use crate::protocol::{LIBRARY_KINDS, valid_media_name};

pub struct Changed {
    pub kind: String,
    pub id: String,
    pub deleted: bool,
    pub text: String,
}

pub struct MirrorPlan {
    pub docs: Vec<Changed>,
    /// 文獻庫有改：整份重寫（所有還在的條目）
    pub library: Option<Map<String, Value>>,
    pub top: i64,
}

fn key(user: &str) -> String {
    format!("mirror_rev:{user}")
}

/// 在資料庫裡算好要寫什麼（拿著鎖的時間要短，寫檔在外面）
pub fn plan(c: &Connection, user: &str, full: bool) -> R<MirrorPlan> {
    let since: i64 = if full { 0 } else { setting(c, &key(user))?.and_then(|s| s.parse().ok()).unwrap_or(0) };
    let top: i64 = c.query_row("SELECT coalesce(max(rev), 0) FROM records WHERE user_name = ?1", [user], |r| r.get(0))?;
    let mut st = c.prepare("SELECT kind, id, deleted, coalesce(json_extract(data, '$.text'), '') FROM records WHERE user_name = ?1 AND rev > ?2 ORDER BY rev")?;
    let rows: Vec<(String, String, bool, String)> =
        st.query_map(params![user, since], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0, r.get(3)?)))?.collect::<Result<_, _>>()?;
    let library_changed = rows.iter().any(|r| LIBRARY_KINDS.contains(&r.0.as_str()));
    let docs = rows.into_iter().filter(|r| !LIBRARY_KINDS.contains(&r.0.as_str())).map(|(kind, id, deleted, text)| Changed { kind, id, deleted, text }).collect();
    let library = if library_changed {
        let mut lib = Map::new();
        for kind in LIBRARY_KINDS {
            let mut st = c.prepare("SELECT data FROM records WHERE user_name = ?1 AND kind = ?2 AND NOT deleted ORDER BY id")?;
            let list: Vec<Value> = st.query_map(params![user, kind], |r| r.get::<_, String>(0))?.filter_map(|s| s.ok().and_then(|s| serde_json::from_str(&s).ok())).collect();
            lib.insert(kind.to_string(), Value::Array(list));
        }
        Some(lib)
    } else {
        None
    };
    Ok(MirrorPlan { docs, library, top })
}

/// 寫檔（不碰資料庫）。回傳寫了幾個檔案與錯誤
pub fn write(root: &Path, p: &MirrorPlan) -> (usize, Vec<String>) {
    let mut n = 0;
    let mut errors = Vec::new();
    for d in &p.docs {
        let text = if d.deleted { "" } else { d.text.as_str() };
        let r = match d.kind.as_str() {
            "journals" => data::journal_write(root, &d.id, text),
            "pages" => data::page_write(root, &d.id, text),
            "dayboards" => data::day_board_write(root, &d.id, text),
            "desk" => data::desk_write(root, &d.id, text),
            "templates" => data::desk_template_write(root, &d.id, text),
            "styles" if d.id == "main" => data::styles_write(root, text),
            "gitnotes" => data::git_note_write(root, &d.id, text),
            "itemboards" => data::item_board_write(root, &d.id, text),
            "catalogboards" => data::catalog_board_write(root, &d.id, text),
            _ => continue,
        };
        match r {
            Ok(()) => n += 1,
            Err(e) => errors.push(format!("{}/{}: {e}", d.kind, d.id)),
        }
    }
    if let Some(lib) = &p.library {
        // 留著 library.json 裡其他的欄位（版本號之類）
        let mut whole: Map<String, Value> = data::drawer_read(root).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        whole.extend(lib.clone());
        let empty = LIBRARY_KINDS.iter().all(|k| whole.get(*k).and_then(Value::as_array).is_none_or(|a| a.is_empty()));
        let text = if empty { String::new() } else { serde_json::to_string_pretty(&whole).unwrap_or_default() };
        match data::drawer_write(root, &text) {
            Ok(()) => n += 1,
            Err(e) => errors.push(format!("drawer/library.json: {e}")),
        }
    }
    (n, errors)
}

pub fn done(c: &Connection, user: &str, top: i64) -> R<()> {
    set_setting(c, &key(user), &top.to_string())
}

/// 讀一個 Banyan 資料夾 → 推送用的操作（upsert、沒有基準版）。回傳 (操作, 媒體檔, 略過的)
pub fn scan(root: &Path) -> Result<(Vec<Value>, Vec<(String, std::path::PathBuf)>, Vec<String>), String> {
    if !root.is_dir() {
        return Err(format!("Not a folder: {}", root.display()));
    }
    let mut ops = Vec::new();
    let mut skipped = Vec::new();
    let mut doc = |kind: &str, id: &str, text: String| {
        if !text.trim().is_empty() {
            ops.push(json!({ "op": "upsert", "kind": kind, "id": id, "data": { "id": id, "text": text }, "prev": null }));
        }
    };
    for d in data::journal_list(root)? {
        doc("journals", &d, data::journal_read(root, &d)?);
    }
    for d in data::day_board_list(root)? {
        doc("dayboards", &d, data::day_board_read(root, &d)?);
    }
    for p in data::page_list(root)? {
        doc("pages", &p, data::page_read(root, &p)?);
    }
    for f in data::desk_list(root)? {
        doc("desk", &f, data::desk_read(root, &f)?);
    }
    for t in data::desk_template_list(root)? {
        doc("templates", &t, data::desk_template_read(root, &t)?);
    }
    doc("styles", "main", data::styles_read(root)?);
    for r in data::git_note_list(root)? {
        doc("gitnotes", &r, data::git_note_read(root, &r)?);
    }
    for i in data::item_board_list(root)? {
        doc("itemboards", &i, data::item_board_read(root, &i)?);
    }
    for c in data::catalog_board_list(root)? {
        doc("catalogboards", &c, data::catalog_board_read(root, &c)?);
    }
    let lib = data::drawer_read(root)?;
    if !lib.trim().is_empty() {
        match serde_json::from_str::<Map<String, Value>>(&lib) {
            Ok(parsed) => {
                for kind in LIBRARY_KINDS {
                    for r in parsed.get(kind).and_then(Value::as_array).into_iter().flatten() {
                        match r.get("id").and_then(Value::as_str) {
                            Some(id) => ops.push(json!({ "op": "upsert", "kind": kind, "id": id, "data": r, "prev": null })),
                            None => skipped.push(format!("drawer/library.json {kind} entry without an id")),
                        }
                    }
                }
            }
            Err(_) => skipped.push("drawer/library.json (not valid JSON)".into()),
        }
    }
    let mut media = Vec::new();
    if let Ok(rd) = std::fs::read_dir(root.join(data::MEDIA)) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if !e.file_type().map(|t| t.is_file()).unwrap_or(false) {
                continue;
            }
            if valid_media_name(&name) {
                media.push((name, e.path()));
            } else {
                skipped.push(format!("media/{name}"));
            }
        }
    }
    Ok((ops, media, skipped))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::create_user;
    use crate::db::Db;
    use crate::sync::push;

    #[test]
    fn mirror_then_scan_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let db = Db::memory();
        db.blocking(|c| {
            create_user(c, "amy", "password1", false)?;
            push(
                c,
                "amy",
                "d",
                &[
                    json!({ "op": "upsert", "kind": "journals", "id": "2026-12-05", "data": { "id": "2026-12-05", "text": "# Today" } }),
                    json!({ "op": "upsert", "kind": "pages", "id": "Template/Journal", "data": { "id": "Template/Journal", "text": "- " } }),
                    json!({ "op": "upsert", "kind": "items", "id": "smith2020", "data": { "id": "smith2020", "title": "A book" } }),
                    json!({ "op": "upsert", "kind": "gitnotes", "id": "github.com/amy/app", "data": { "id": "github.com/amy/app", "text": "{}" } }),
                ],
            )?;
            let p = plan(c, "amy", false)?;
            let (n, errors) = write(root, &p);
            assert!(errors.is_empty(), "{errors:?}");
            assert_eq!(n, 4);
            done(c, "amy", p.top)?;
            assert!(plan(c, "amy", false)?.docs.is_empty());
            Ok(())
        })
        .unwrap();
        assert_eq!(std::fs::read_to_string(root.join("journals/2026_12_05.md")).unwrap(), "# Today");
        let (ops, _, skipped) = scan(root).unwrap();
        assert!(skipped.is_empty());
        assert_eq!(ops.len(), 4);
        assert!(ops.iter().any(|o| o["id"] == "Template/Journal"));
        assert_eq!(std::fs::read_to_string(root.join("git/notes/github.com%2Famy%2Fapp.json")).unwrap(), "{}");
        assert!(ops.iter().any(|o| o["kind"] == "gitnotes" && o["id"] == "github.com/amy/app"));
    }
}
