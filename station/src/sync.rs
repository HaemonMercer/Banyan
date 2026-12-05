//! 同步（路線 C：紀錄＋版本號）、版本、快照。讀寫資料庫的部分；決策在 `protocol.rs`。
//!
//! - 拉：`rev > since` 依序分頁（`next` 是這一頁最後一筆的 rev；沒有更多時前進到目前最大的 rev）。
//! - 推：每個操作照 `protocol::decide` 決定、寫入（rev 取自全域序號），結果原樣回傳給用戶端當基準版。
//! - 每次寫入另存一份到 `versions`（檔案版本）；快照只記一個 rev，還原時找每一筆在那個 rev 以前最後的版本。

use std::collections::{BTreeSet, HashMap};

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use crate::db::{current_seq, next_seq, now};
use crate::error::{R, bad, not_found};
use crate::protocol::{Decision, Op, Rec, Status, Stored, decide, is_kind, parse_op, snippet_of};

pub const PAGE: i64 = 500;

fn parse_rec(s: &str) -> Rec {
    serde_json::from_str::<Value>(s).ok().and_then(|v| v.as_object().cloned()).unwrap_or_default()
}

fn parse_val(s: Option<String>) -> Value {
    s.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null)
}

fn meta_text(v: &Value) -> Option<String> {
    if v.is_null() { None } else { Some(v.to_string()) }
}

pub fn touch_device(c: &Connection, user: &str, device: &str, name: &str, synced_to: Option<i64>) -> R<()> {
    if device.is_empty() {
        return Ok(());
    }
    c.execute(
        "INSERT INTO devices (user_name, device, name, last_seen, synced_to) VALUES (?1, ?2, ?3, ?4, coalesce(?5, 0))
         ON CONFLICT (user_name, device) DO UPDATE SET
           name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE devices.name END,
           last_seen = excluded.last_seen,
           synced_to = CASE WHEN ?5 IS NULL THEN devices.synced_to ELSE max(devices.synced_to, ?5) END",
        params![user, device, name, now(), synced_to],
    )?;
    Ok(())
}

pub fn pull(c: &Connection, user: &str, since: i64, skip: &[String], limit: i64) -> R<Value> {
    let top: i64 = c.query_row("SELECT coalesce(max(rev), 0) FROM records WHERE user_name = ?1", [user], |r| r.get(0))?;
    let skip_json = serde_json::to_string(skip)?;
    let mut st = c.prepare(
        "SELECT kind, id, rev, deleted, data FROM records
          WHERE user_name = ?1 AND rev > ?2 AND kind NOT IN (SELECT value FROM json_each(?3))
          ORDER BY rev LIMIT ?4",
    )?;
    let mut rows: Vec<(String, String, i64, bool, String)> = st
        .query_map(params![user, since, skip_json, limit + 1], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0, r.get(4)?)))?
        .collect::<Result<_, _>>()?;
    let more = rows.len() as i64 > limit;
    if more {
        rows.truncate(limit as usize);
    }
    let mut next = rows.last().map(|r| r.2).unwrap_or(since);
    if !more {
        next = next.max(top).max(since);
    }
    let changes: Vec<Value> = rows
        .into_iter()
        .map(|(kind, id, rev, deleted, data)| json!({ "kind": kind, "id": id, "rev": rev, "deleted": deleted, "data": Value::Object(parse_rec(&data)) }))
        .collect();
    Ok(json!({ "next": next, "more": more, "changes": changes }))
}

pub fn index(c: &Connection, user: &str, since: i64, limit: i64) -> R<Value> {
    let mut st = c.prepare("SELECT kind, id, rev, deleted, meta, ix_seq FROM records WHERE user_name = ?1 AND ix_seq > ?2 ORDER BY ix_seq LIMIT ?3")?;
    let mut rows: Vec<(String, String, i64, bool, Option<String>, i64)> = st
        .query_map(params![user, since, limit + 1], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0, r.get(4)?, r.get(5)?)))?
        .collect::<Result<_, _>>()?;
    let more = rows.len() as i64 > limit;
    if more {
        rows.truncate(limit as usize);
    }
    let next = rows.last().map(|r| r.5).unwrap_or(since);
    let changes: Vec<Value> =
        rows.into_iter().map(|(kind, id, rev, deleted, meta, _)| json!({ "kind": kind, "id": id, "rev": rev, "deleted": deleted, "meta": parse_val(meta) })).collect();
    Ok(json!({ "next": next, "more": more, "changes": changes }))
}

pub fn get_stored(c: &Connection, user: &str, kind: &str, id: &str) -> R<Option<Stored>> {
    Ok(c
        .query_row("SELECT rev, deleted, data, meta FROM records WHERE user_name = ?1 AND kind = ?2 AND id = ?3", params![user, kind, id], |r| {
            Ok(Stored { rev: r.get(0)?, deleted: r.get::<_, i64>(1)? != 0, data: parse_rec(&r.get::<_, String>(2)?), meta: parse_val(r.get(3)?) })
        })
        .optional()?)
}

pub fn get_record(c: &Connection, user: &str, kind: &str, id: &str) -> R<Value> {
    let row = c
        .query_row(
            "SELECT rev, deleted, data, meta, updated_at, updated_by FROM records WHERE user_name = ?1 AND kind = ?2 AND id = ?3",
            params![user, kind, id],
            |r| {
                Ok(json!({
                    "kind": kind, "id": id, "rev": r.get::<_, i64>(0)?, "deleted": r.get::<_, i64>(1)? != 0,
                    "data": Value::Object(parse_rec(&r.get::<_, String>(2)?)), "meta": parse_val(r.get(3)?),
                    "updated_at": r.get::<_, i64>(4)?, "updated_by": r.get::<_, String>(5)?,
                }))
            },
        )
        .optional()?;
    row.ok_or_else(|| not_found("not found"))
}

/// 寫入一筆新版本（rev 取自全域序號），同時存進 versions
pub fn write_record(c: &Connection, user: &str, kind: &str, id: &str, deleted: bool, data: &Rec, meta: &Value, by: &str) -> R<i64> {
    let rev = next_seq(c)?;
    let t = now();
    let text = Value::Object(data.clone()).to_string();
    c.execute(
        "INSERT INTO records (user_name, kind, id, rev, ix_seq, deleted, data, meta, updated_at, updated_by)
         VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (user_name, kind, id) DO UPDATE SET
           rev = excluded.rev, ix_seq = excluded.ix_seq, deleted = excluded.deleted, data = excluded.data,
           meta = excluded.meta, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
        params![user, kind, id, rev, deleted as i64, text, meta_text(meta), t, by],
    )?;
    c.execute(
        "INSERT INTO versions (user_name, kind, id, rev, deleted, data, at, by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![user, kind, id, rev, deleted as i64, text, t, by],
    )?;
    Ok(rev)
}

/// 推一批操作的結果
pub struct Pushed {
    pub results: Vec<Value>,
    /// 有寫入的種類（工作流程的「資料改變時」觸發用）
    pub kinds: BTreeSet<String>,
}

pub fn push(c: &mut Connection, user: &str, device: &str, raw_ops: &[Value]) -> R<Pushed> {
    let tx = c.transaction()?;
    let mut results = Vec::with_capacity(raw_ops.len());
    let mut kinds = BTreeSet::new();
    for raw in raw_ops {
        let op = match parse_op(raw) {
            Ok(op) => op,
            Err(inv) => {
                results.push(json!({ "kind": inv.kind, "id": inv.id, "status": "invalid", "error": inv.error }));
                continue;
            }
        };
        let (kind, id) = (op.kind().to_string(), op.id().to_string());
        let cur = get_stored(&tx, user, &kind, &id)?;
        let record = |s: &Stored| json!({ "rev": s.rev, "deleted": s.deleted, "data": Value::Object(s.data.clone()) });
        match decide(&op, cur.as_ref()) {
            Decision::None(status) => {
                let mut r = json!({ "kind": kind, "id": id, "status": status.as_str() });
                if let (Some(s), false) = (&cur, status == Status::Missing) {
                    r["record"] = record(s);
                }
                results.push(r);
            }
            Decision::Meta(meta) => {
                let seq = next_seq(&tx)?;
                tx.execute(
                    "UPDATE records SET meta = ?4, ix_seq = ?5 WHERE user_name = ?1 AND kind = ?2 AND id = ?3",
                    params![user, kind, id, meta_text(&meta), seq],
                )?;
                kinds.insert(kind.clone());
                let s = cur.expect("meta needs a record");
                results.push(json!({ "kind": kind, "id": id, "status": "ok", "record": record(&s) }));
            }
            Decision::Write { deleted, data, meta, conflicts, status } => {
                let rev = write_record(&tx, user, &kind, &id, deleted, &data, &meta, device)?;
                let t = now();
                for cf in conflicts {
                    tx.execute(
                        "INSERT INTO conflicts (user_name, kind, id, field, kept, lost, at, device) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                        params![user, kind, id, cf.field, cf.kept.to_string(), cf.lost.to_string(), t, device],
                    )?;
                }
                kinds.insert(kind.clone());
                results.push(json!({ "kind": kind, "id": id, "status": status.as_str(), "record": { "rev": rev, "deleted": deleted, "data": Value::Object(data) } }));
            }
        }
    }
    tx.commit()?;
    Ok(Pushed { results, kinds })
}

/* ─── 衝突 ─── */

pub fn list_conflicts(c: &Connection, user: Option<&str>) -> R<Vec<Value>> {
    let mut st = c.prepare(
        "SELECT cid, user_name, kind, id, field, kept, lost, at, device FROM conflicts WHERE ?1 IS NULL OR user_name = ?1 ORDER BY cid",
    )?;
    let rows = st
        .query_map(params![user], |r| {
            Ok(json!({
                "cid": r.get::<_, i64>(0)?, "user": r.get::<_, String>(1)?, "kind": r.get::<_, String>(2)?, "id": r.get::<_, String>(3)?,
                "field": r.get::<_, String>(4)?, "kept": parse_val(r.get(5)?), "lost": parse_val(r.get(6)?),
                "at": r.get::<_, i64>(7)?, "device": r.get::<_, String>(8)?,
            }))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn drop_conflict(c: &Connection, user: Option<&str>, cid: i64) -> R<bool> {
    Ok(c.execute("DELETE FROM conflicts WHERE cid = ?2 AND (?1 IS NULL OR user_name = ?1)", params![user, cid])? > 0)
}

/* ─── 搜尋 ─── */

fn like_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

pub fn search(c: &Connection, user: &str, q: &str, limit: i64, kinds: &[String]) -> R<Vec<Value>> {
    let term = q.trim();
    if term.is_empty() {
        return Ok(vec![]);
    }
    let pattern = format!("%{}%", like_escape(term));
    let kinds: Vec<&String> = kinds.iter().filter(|k| is_kind(k)).collect();
    let kinds_json = if kinds.is_empty() { None } else { Some(serde_json::to_string(&kinds)?) };
    let mut st = c.prepare(
        "SELECT kind, id, json_extract(data, '$.text') FROM records
          WHERE user_name = ?1 AND NOT deleted
            AND (?4 IS NULL OR kind IN (SELECT value FROM json_each(?4)))
            AND (json_extract(data, '$.text') LIKE ?2 ESCAPE '\\' OR id LIKE ?2 ESCAPE '\\' OR json_extract(data, '$.title') LIKE ?2 ESCAPE '\\')
          ORDER BY (id LIKE ?2 ESCAPE '\\') DESC, updated_at DESC LIMIT ?3",
    )?;
    let rows = st
        .query_map(params![user, pattern, limit.clamp(1, 200), kinds_json], |r| {
            let (kind, id, text): (String, String, Option<String>) = (r.get(0)?, r.get(1)?, r.get(2)?);
            Ok(json!({ "kind": kind, "snippet": snippet_of(text.as_deref().unwrap_or(&id), term, 60), "id": id }))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

/* ─── 控制台：紀錄瀏覽 ─── */

pub fn list_records(c: &Connection, user: &str, kind: Option<&str>, q: &str, deleted: bool, offset: i64, limit: i64) -> R<Value> {
    let pattern = format!("%{}%", like_escape(q.trim()));
    let filter = "user_name = ?1 AND (?2 IS NULL OR kind = ?2) AND (?3 = '%%' OR id LIKE ?3 ESCAPE '\\' OR json_extract(data, '$.text') LIKE ?3 ESCAPE '\\' OR json_extract(data, '$.title') LIKE ?3 ESCAPE '\\') AND deleted = ?4";
    let total: i64 = c.query_row(&format!("SELECT count(*) FROM records WHERE {filter}"), params![user, kind, pattern, deleted as i64], |r| r.get(0))?;
    let mut st = c.prepare(&format!(
        "SELECT kind, id, rev, deleted, length(data), updated_at, updated_by, coalesce(json_extract(data, '$.title'), substr(json_extract(data, '$.text'), 1, 160), '')
           FROM records WHERE {filter} ORDER BY updated_at DESC LIMIT ?5 OFFSET ?6"
    ))?;
    let rows: Vec<Value> = st
        .query_map(params![user, kind, pattern, deleted as i64, limit.clamp(1, 500), offset.max(0)], |r| {
            Ok(json!({
                "kind": r.get::<_, String>(0)?, "id": r.get::<_, String>(1)?, "rev": r.get::<_, i64>(2)?, "deleted": r.get::<_, i64>(3)? != 0,
                "size": r.get::<_, i64>(4)?, "updated_at": r.get::<_, i64>(5)?, "updated_by": r.get::<_, String>(6)?,
                "preview": r.get::<_, Option<String>>(7)?.unwrap_or_default(),
            }))
        })?
        .collect::<Result<_, _>>()?;
    Ok(json!({ "total": total, "records": rows }))
}

pub fn versions_of(c: &Connection, user: &str, kind: &str, id: &str) -> R<Vec<Value>> {
    let mut st = c.prepare(
        "SELECT vid, rev, deleted, length(data), at, by FROM versions WHERE user_name = ?1 AND kind = ?2 AND id = ?3 ORDER BY rev DESC LIMIT 500",
    )?;
    let rows = st
        .query_map(params![user, kind, id], |r| {
            Ok(json!({ "vid": r.get::<_, i64>(0)?, "rev": r.get::<_, i64>(1)?, "deleted": r.get::<_, i64>(2)? != 0, "size": r.get::<_, i64>(3)?, "at": r.get::<_, i64>(4)?, "by": r.get::<_, String>(5)? }))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn version_data(c: &Connection, vid: i64) -> R<(String, String, String, bool, Rec)> {
    c.query_row("SELECT user_name, kind, id, deleted, data FROM versions WHERE vid = ?1", [vid], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0, parse_rec(&r.get::<_, String>(4)?)))
    })
    .optional()?
    .ok_or_else(|| not_found("No such version"))
}

/// 還原一個版本：寫成新版本（不刪舊的），用戶端下次同步就拿到
pub fn restore_version(c: &mut Connection, vid: i64, by: &str) -> R<(String, i64)> {
    let tx = c.transaction()?;
    let (user, kind, id, deleted, data) = version_data(&tx, vid)?;
    let cur = get_stored(&tx, &user, &kind, &id)?;
    let meta = Value::Null;
    if cur.as_ref().is_some_and(|s| s.deleted == deleted && s.data == data) {
        return Err(bad("That version is the current one"));
    }
    let data = if deleted { Rec::new() } else { data };
    let rev = write_record(&tx, &user, &kind, &id, deleted, &data, &meta, by)?;
    tx.commit()?;
    Ok((user, rev))
}

/// 控制台刪除一筆（和用戶端的刪除一樣，版本留著）
pub fn admin_delete(c: &mut Connection, user: &str, kind: &str, id: &str, by: &str) -> R<()> {
    let tx = c.transaction()?;
    let cur = get_stored(&tx, user, kind, id)?.filter(|s| !s.deleted).ok_or_else(|| not_found("not found"))?;
    let op = Op::Delete { kind: kind.into(), id: id.into(), base: cur.rev };
    if let Decision::Write { deleted, data, meta, .. } = decide(&op, Some(&cur)) {
        write_record(&tx, user, kind, id, deleted, &data, &meta, by)?;
    }
    tx.commit()?;
    Ok(())
}

/* ─── 快照 ─── */

pub fn create_snapshot(c: &Connection, user: Option<&str>, label: &str, by: &str) -> R<i64> {
    let rev = current_seq(c)?;
    c.execute(
        "INSERT INTO snapshots (user_name, rev, label, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![user, rev, label, now(), by],
    )?;
    Ok(c.last_insert_rowid())
}

pub fn list_snapshots(c: &Connection) -> R<Vec<Value>> {
    let mut st = c.prepare("SELECT sid, user_name, rev, label, locked, created_at, created_by FROM snapshots ORDER BY sid DESC")?;
    let rows = st
        .query_map([], |r| {
            Ok(json!({
                "sid": r.get::<_, i64>(0)?, "user": r.get::<_, Option<String>>(1)?, "rev": r.get::<_, i64>(2)?, "label": r.get::<_, String>(3)?,
                "locked": r.get::<_, i64>(4)? != 0, "created_at": r.get::<_, i64>(5)?, "created_by": r.get::<_, String>(6)?,
            }))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

/// 自動快照的保留：同一個標籤（工作流程）只留最新的 `keep` 個，鎖住的不算
pub fn rotate_snapshots(c: &Connection, label: &str, keep: i64) -> R<usize> {
    Ok(c.execute(
        "DELETE FROM snapshots WHERE label = ?1 AND locked = 0 AND sid NOT IN (SELECT sid FROM snapshots WHERE label = ?1 AND locked = 0 ORDER BY sid DESC LIMIT ?2)",
        params![label, keep.max(1)],
    )?)
}

/// 還原到快照：快照之後改過的每一筆，換回它在快照當時的版本（當時沒有就刪掉）。
/// 先自動拍一張「還原前」的快照，還原本身也能反悔。回傳改了幾筆。
pub fn restore_snapshot(c: &mut Connection, sid: i64, only_user: Option<&str>, by: &str) -> R<usize> {
    let tx = c.transaction()?;
    let (snap_user, rev): (Option<String>, i64) =
        tx.query_row("SELECT user_name, rev FROM snapshots WHERE sid = ?1", [sid], |r| Ok((r.get(0)?, r.get(1)?))).optional()?.ok_or_else(|| not_found("No such snapshot"))?;
    let user = match (snap_user.as_deref(), only_user) {
        (Some(a), Some(b)) if a != b => return Err(bad("That snapshot belongs to another user")),
        (Some(a), _) => Some(a.to_string()),
        (None, b) => b.map(str::to_string),
    };
    create_snapshot(&tx, user.as_deref(), &format!("Before restoring snapshot #{sid}"), by)?;
    let mut st = tx.prepare("SELECT user_name, kind, id, deleted FROM records WHERE rev > ?1 AND (?2 IS NULL OR user_name = ?2)")?;
    let changed: Vec<(String, String, String, bool)> =
        st.query_map(params![rev, user], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, i64>(3)? != 0)))?.collect::<Result<_, _>>()?;
    drop(st);
    let mut n = 0;
    for (u, kind, id, now_deleted) in changed {
        let then: Option<(bool, String)> = tx
            .query_row(
                "SELECT deleted, data FROM versions WHERE user_name = ?1 AND kind = ?2 AND id = ?3 AND rev <= ?4 ORDER BY rev DESC LIMIT 1",
                params![u, kind, id, rev],
                |r| Ok((r.get::<_, i64>(0)? != 0, r.get(1)?)),
            )
            .optional()?;
        match then {
            Some((false, data)) => {
                write_record(&tx, &u, &kind, &id, false, &parse_rec(&data), &Value::Null, by)?;
                n += 1;
            }
            _ if !now_deleted => {
                write_record(&tx, &u, &kind, &id, true, &Rec::new(), &Value::Null, by)?;
                n += 1;
            }
            _ => {}
        }
    }
    tx.commit()?;
    Ok(n)
}

/// 清掉舊版本：比 `days` 天舊、不是最新、也不是任何快照需要的版本
pub fn prune_versions(c: &mut Connection, days: i64) -> R<usize> {
    let cutoff = now() - days.max(0) * 86_400_000;
    let tx = c.transaction()?;
    let mut snaps: HashMap<Option<String>, Vec<i64>> = HashMap::new();
    {
        let mut st = tx.prepare("SELECT user_name, rev FROM snapshots")?;
        for row in st.query_map([], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, i64>(1)?)))? {
            let (u, rev) = row?;
            snaps.entry(u).or_default().push(rev);
        }
    }
    let mut doomed: Vec<i64> = Vec::new();
    {
        let mut st = tx.prepare("SELECT vid, user_name, kind, id, rev, at FROM versions ORDER BY user_name, kind, id, rev")?;
        let mut rows = st.query([])?;
        let mut group: Vec<(i64, i64, i64)> = Vec::new(); // vid, rev, at
        let mut key: Option<(String, String, String)> = None;
        let mut flush = |group: &mut Vec<(i64, i64, i64)>, user: &str| {
            let revs: Vec<i64> = snaps.get(&Some(user.to_string())).into_iter().chain(snaps.get(&None)).flatten().copied().collect();
            let last = group.len().saturating_sub(1);
            for (i, &(vid, rev, at)) in group.iter().enumerate() {
                if i == last || at >= cutoff {
                    continue;
                }
                let next_rev = group[i + 1].1;
                // 這個版本是某個快照當時的版本：rev <= 快照 < 下一個版本的 rev
                if revs.iter().any(|&s| rev <= s && s < next_rev) {
                    continue;
                }
                doomed.push(vid);
            }
            group.clear();
        };
        while let Some(r) = rows.next()? {
            let k: (String, String, String) = (r.get(1)?, r.get(2)?, r.get(3)?);
            if key.as_ref() != Some(&k) {
                if let Some(prev) = &key {
                    flush(&mut group, &prev.0);
                }
                key = Some(k);
            }
            group.push((r.get(0)?, r.get(4)?, r.get(5)?));
        }
        if let Some(prev) = &key {
            flush(&mut group, &prev.0);
        }
    }
    for chunk in doomed.chunks(500) {
        tx.execute("DELETE FROM versions WHERE vid IN (SELECT value FROM json_each(?1))", [serde_json::to_string(chunk)?])?;
    }
    tx.commit()?;
    Ok(doomed.len())
}

/* ─── 統計 ─── */

pub fn stats(c: &Connection, user: Option<&str>) -> R<Value> {
    let mut st = c.prepare(
        "SELECT user_name, kind, sum(NOT deleted), sum(deleted), sum(length(data)) FROM records WHERE ?1 IS NULL OR user_name = ?1 GROUP BY 1, 2 ORDER BY 1, 2",
    )?;
    let kinds: Vec<Value> = st
        .query_map(params![user], |r| {
            Ok(json!({ "user": r.get::<_, String>(0)?, "kind": r.get::<_, String>(1)?, "live": r.get::<_, i64>(2)?, "deleted": r.get::<_, i64>(3)?, "bytes": r.get::<_, i64>(4)? }))
        })?
        .collect::<Result<_, _>>()?;
    let versions: i64 = c.query_row("SELECT count(*) FROM versions WHERE ?1 IS NULL OR user_name = ?1", params![user], |r| r.get(0))?;
    let conflicts: i64 = c.query_row("SELECT count(*) FROM conflicts WHERE ?1 IS NULL OR user_name = ?1", params![user], |r| r.get(0))?;
    Ok(json!({ "seq": current_seq(c)?, "kinds": kinds, "versions": versions, "conflicts": conflicts }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::create_user;
    use crate::db::Db;

    fn up(kind: &str, id: &str, text: &str, prev: Option<&str>) -> Value {
        json!({ "op": "upsert", "kind": kind, "id": id, "data": { "id": id, "text": text }, "prev": prev.map(|p| json!({ "id": id, "text": p })) })
    }

    #[test]
    fn push_pull_versions_snapshots() {
        let db = Db::memory();
        db.blocking(|c| {
            create_user(c, "amy", "password1", false)?;
            let r = push(c, "amy", "d1", &[up("pages", "A", "one", None), up("journals", "2026-12-05", "today", None), json!({ "op": "bad" })])?;
            assert_eq!(r.results[0]["status"], "ok");
            assert_eq!(r.results[2]["status"], "invalid");
            let p = pull(c, "amy", 0, &[], PAGE)?;
            assert_eq!(p["changes"].as_array().unwrap().len(), 2);
            let since = p["next"].as_i64().unwrap();
            // 略過的種類也前進
            let p = pull(c, "amy", 0, &["pages".into()], PAGE)?;
            assert_eq!(p["changes"].as_array().unwrap().len(), 1);
            assert_eq!(p["next"].as_i64().unwrap(), since);

            let sid = create_snapshot(c, Some("amy"), "test", "admin")?;
            push(c, "amy", "d1", &[up("pages", "A", "two", Some("one")), up("pages", "B", "new", None)])?;
            // 衝突：別台用舊的基準改
            let r = push(c, "amy", "d2", &[up("pages", "A", "three", Some("one"))])?;
            assert_eq!(r.results[0]["status"], "conflict");
            assert_eq!(list_conflicts(c, Some("amy"))?.len(), 1);

            let n = restore_snapshot(c, sid, None, "admin")?;
            assert_eq!(n, 2);
            assert_eq!(get_stored(c, "amy", "pages", "A")?.unwrap().data["text"], "one");
            assert!(get_stored(c, "amy", "pages", "B")?.unwrap().deleted);
            assert_eq!(versions_of(c, "amy", "pages", "A")?.len(), 4);

            // 搜尋
            let hits = search(c, "amy", "today", 10, &[])?;
            assert_eq!(hits.len(), 1);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn prune_keeps_latest_and_snapshot_versions() {
        let db = Db::memory();
        db.blocking(|c| {
            create_user(c, "amy", "password1", false)?;
            push(c, "amy", "d", &[up("pages", "A", "1", None)])?;
            let sid = create_snapshot(c, None, "s", "")?;
            push(c, "amy", "d", &[up("pages", "A", "2", Some("1"))])?;
            push(c, "amy", "d", &[up("pages", "A", "3", Some("2"))])?;
            // 全部當成很舊
            c.execute("UPDATE versions SET at = 0", [])?;
            let removed = prune_versions(c, 1)?;
            assert_eq!(removed, 1); // 只有 "2" 可以刪
            let left: Vec<String> = versions_of(c, "amy", "pages", "A")?.iter().map(|v| v["rev"].to_string()).collect();
            assert_eq!(left.len(), 2);
            restore_snapshot(c, sid, None, "")?;
            assert_eq!(get_stored(c, "amy", "pages", "A")?.unwrap().data["text"], "1");
            Ok(())
        })
        .unwrap();
    }
}
