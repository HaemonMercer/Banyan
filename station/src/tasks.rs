//! 工作流程（參考 Synology 的工作排程器＋Hyper Backup／Snapshot Replication 的排程）：
//!
//! 一個工作＝觸發條件＋依序執行的步驟。觸發：
//!   { "type": "manual" }
//!   { "type": "interval", "minutes": 60 }
//!   { "type": "daily", "at": "03:00", "days": [0, 6] }   （days：0＝星期日；空的＝每天）
//!   { "type": "change", "kinds": ["journals"], "user": "", "delay": 60 }  （資料改了，等 delay 秒沒有新的修改再執行）
//! 步驟（`action`）見 `STEPS`。每次執行的紀錄（每一步的輸出）存在 task_runs，控制台看得到。

use std::path::PathBuf;

use chrono::{Datelike, Local, NaiveTime, TimeZone, Timelike};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use crate::app::{App, Shared, VERSION};
use crate::backup;
use crate::db::{log, now};
use crate::error::{R, bad, not_found};
use crate::{mirror, storage, sync};

/// 所有步驟與它們的參數（控制台的步驟編輯器照這張表畫）
pub fn steps_catalog() -> Value {
    json!([
        { "action": "snapshot", "title": "Take a snapshot", "params": [
            { "key": "user", "label": "User (empty = everyone)", "type": "user" },
            { "key": "keep", "label": "Keep the newest", "type": "number", "default": 30 } ] },
        { "action": "backup", "title": "Back up", "params": [
            { "key": "share", "label": "Save to shared folder", "type": "share", "default": "backups" },
            { "key": "shares", "label": "Shared folders to include", "type": "shares", "default": ["homes"] },
            { "key": "keep", "label": "Keep the newest", "type": "number", "default": 8 } ] },
        { "action": "mirror", "title": "Write Banyan folders", "hint": "Write each user's notes into homes/<user>/Banyan so the desktop app can open them", "params": [
            { "key": "user", "label": "User (empty = everyone)", "type": "user" },
            { "key": "full", "label": "Rewrite everything", "type": "bool", "default": false } ] },
        { "action": "import", "title": "Import a Banyan folder", "params": [
            { "key": "user", "label": "Into user", "type": "user" },
            { "key": "share", "label": "Shared folder", "type": "share" },
            { "key": "path", "label": "Folder inside it", "type": "text" } ] },
        { "action": "prune_versions", "title": "Remove old versions", "hint": "Snapshots and the newest version of everything are kept", "params": [
            { "key": "days", "label": "Older than (days)", "type": "number", "default": 180 } ] },
        { "action": "empty_recycle", "title": "Empty recycle bins", "params": [
            { "key": "days", "label": "Older than (days)", "type": "number", "default": 30 } ] },
        { "action": "verify_media", "title": "Check media files", "hint": "Each media file's name is a hash of its content; this finds damaged files", "params": [
            { "key": "user", "label": "User (empty = everyone)", "type": "user" } ] },
        { "action": "check_storage", "title": "Check free space", "params": [
            { "key": "percent", "label": "Warn when a volume is fuller than (%)", "type": "number", "default": 90 } ] },
        { "action": "clean_sessions", "title": "Sign out idle devices", "params": [
            { "key": "days", "label": "Unused for (days)", "type": "number", "default": 365 } ] },
        { "action": "rotate_logs", "title": "Remove old logs", "params": [
            { "key": "days", "label": "Older than (days)", "type": "number", "default": 180 } ] },
        { "action": "vacuum", "title": "Optimize the database", "params": [] }
    ])
}

pub fn valid_trigger(t: &Value) -> R<()> {
    match t["type"].as_str() {
        Some("manual") => Ok(()),
        Some("interval") => (t["minutes"].as_i64().unwrap_or(0) >= 1).then_some(()).ok_or_else(|| bad("Interval needs minutes ≥ 1")),
        Some("daily") => {
            parse_at(t["at"].as_str().unwrap_or(""))?;
            if let Some(days) = t["days"].as_array() {
                if days.iter().any(|d| !d.as_u64().is_some_and(|d| d < 7)) {
                    return Err(bad("Days are 0 (Sunday) to 6"));
                }
            }
            Ok(())
        }
        Some("change") => Ok(()),
        _ => Err(bad("Trigger type must be manual, interval, daily or change")),
    }
}

pub fn valid_steps(steps: &Value) -> R<()> {
    let list = steps.as_array().ok_or_else(|| bad("Steps must be a list"))?;
    let catalog = steps_catalog();
    let known: Vec<&str> = catalog.as_array().unwrap().iter().filter_map(|s| s["action"].as_str()).collect();
    for s in list {
        let a = s["action"].as_str().unwrap_or("");
        if !known.contains(&a) {
            return Err(bad(format!("Unknown step \"{a}\"")));
        }
    }
    Ok(())
}

fn parse_at(at: &str) -> R<NaiveTime> {
    NaiveTime::parse_from_str(at, "%H:%M").map_err(|_| bad("Time must look like 03:00"))
}

/// 下一次執行的時間（毫秒）；手動、資料改變觸發是 None
pub fn next_run(trigger: &Value, from: i64) -> Option<i64> {
    match trigger["type"].as_str()? {
        "interval" => Some(from + trigger["minutes"].as_i64()?.max(1) * 60_000),
        "daily" => {
            let at = parse_at(trigger["at"].as_str()?).ok()?;
            let days: Vec<u32> = trigger["days"].as_array().map(|d| d.iter().filter_map(|x| x.as_u64().map(|x| x as u32)).collect()).unwrap_or_default();
            let start = Local.timestamp_millis_opt(from).single()?;
            for i in 0..8 {
                let day = start.date_naive() + chrono::Days::new(i);
                let t = Local.from_local_datetime(&day.and_hms_opt(at.hour(), at.minute(), 0)?).earliest()?;
                if t.timestamp_millis() > from && (days.is_empty() || days.contains(&day.weekday().num_days_from_sunday())) {
                    return Some(t.timestamp_millis());
                }
            }
            None
        }
        _ => None,
    }
}

/// 第一次啟動時的預設工作（像 NAS 出廠就排好的維護工作）
pub fn ensure_defaults(c: &Connection) -> R<()> {
    if crate::db::setting(c, "default_tasks")?.is_some() {
        return Ok(());
    }
    let defaults = [
        ("Nightly snapshot", json!({ "type": "daily", "at": "02:00" }), json!([{ "action": "snapshot", "keep": 30 }])),
        ("Weekly backup", json!({ "type": "daily", "at": "03:00", "days": [0] }), json!([{ "action": "backup", "share": "backups", "shares": ["homes"], "keep": 8 }])),
        ("Write Banyan folders", json!({ "type": "change", "kinds": [], "delay": 60 }), json!([{ "action": "mirror" }])),
        (
            "Housekeeping",
            json!({ "type": "daily", "at": "04:00", "days": [1] }),
            json!([
                { "action": "prune_versions", "days": 180 },
                { "action": "empty_recycle", "days": 30 },
                { "action": "verify_media" },
                { "action": "check_storage", "percent": 90 },
                { "action": "clean_sessions", "days": 365 },
                { "action": "rotate_logs", "days": 180 },
                { "action": "vacuum" }
            ]),
        ),
    ];
    for (name, trigger, steps) in defaults {
        c.execute(
            "INSERT INTO tasks (name, enabled, trigger, steps, on_error, created_at, next_run) VALUES (?1, 1, ?2, ?3, 'continue', ?4, ?5)",
            params![name, trigger.to_string(), steps.to_string(), now(), next_run(&trigger, now())],
        )?;
    }
    crate::db::set_setting(c, "default_tasks", "1")
}

pub fn list(c: &Connection) -> R<Vec<Value>> {
    let mut st = c.prepare("SELECT id, name, enabled, trigger, steps, on_error, created_at, last_run, last_status, next_run FROM tasks ORDER BY id")?;
    let rows = st
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?, "name": r.get::<_, String>(1)?, "enabled": r.get::<_, i64>(2)? != 0,
                "trigger": serde_json::from_str::<Value>(&r.get::<_, String>(3)?).unwrap_or(Value::Null),
                "steps": serde_json::from_str::<Value>(&r.get::<_, String>(4)?).unwrap_or(Value::Null),
                "on_error": r.get::<_, String>(5)?, "created_at": r.get::<_, i64>(6)?, "last_run": r.get::<_, Option<i64>>(7)?,
                "last_status": r.get::<_, String>(8)?, "next_run": r.get::<_, Option<i64>>(9)?,
            }))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn save(c: &Connection, id: Option<i64>, body: &Value) -> R<i64> {
    let name = body["name"].as_str().unwrap_or("").trim();
    if name.is_empty() {
        return Err(bad("Give the task a name"));
    }
    let trigger = &body["trigger"];
    valid_trigger(trigger)?;
    valid_steps(&body["steps"])?;
    let enabled = body["enabled"].as_bool().unwrap_or(true);
    let on_error = if body["on_error"].as_str() == Some("continue") { "continue" } else { "stop" };
    let next = if enabled { next_run(trigger, now()) } else { None };
    match id {
        Some(id) => {
            let n = c.execute(
                "UPDATE tasks SET name = ?2, enabled = ?3, trigger = ?4, steps = ?5, on_error = ?6, next_run = ?7 WHERE id = ?1",
                params![id, name, enabled as i64, trigger.to_string(), body["steps"].to_string(), on_error, next],
            )?;
            if n == 0 {
                return Err(not_found("No such task"));
            }
            Ok(id)
        }
        None => {
            c.execute(
                "INSERT INTO tasks (name, enabled, trigger, steps, on_error, created_at, next_run) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![name, enabled as i64, trigger.to_string(), body["steps"].to_string(), on_error, now(), next],
            )?;
            Ok(c.last_insert_rowid())
        }
    }
}

pub fn runs(c: &Connection, task: Option<i64>, limit: i64) -> R<Vec<Value>> {
    let mut st = c.prepare(
        "SELECT r.id, r.task_id, t.name, r.started_at, r.finished_at, r.status, r.cause, r.log FROM task_runs r JOIN tasks t ON t.id = r.task_id
          WHERE ?1 IS NULL OR r.task_id = ?1 ORDER BY r.id DESC LIMIT ?2",
    )?;
    let rows = st
        .query_map(params![task, limit.clamp(1, 500)], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?, "task_id": r.get::<_, i64>(1)?, "task": r.get::<_, String>(2)?, "started_at": r.get::<_, i64>(3)?,
                "finished_at": r.get::<_, Option<i64>>(4)?, "status": r.get::<_, String>(5)?, "cause": r.get::<_, String>(6)?, "log": r.get::<_, String>(7)?,
            }))
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

/* ─── 執行 ─── */

fn users_of(c: &Connection, user: Option<&str>) -> R<Vec<String>> {
    match user.filter(|u| !u.is_empty()) {
        Some(u) => Ok(vec![u.to_string()]),
        None => {
            let mut st = c.prepare("SELECT name FROM users ORDER BY name")?;
            let rows = st.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
            Ok(rows)
        }
    }
}

fn opt_str(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string).filter(|s| !s.is_empty())
}

/// 執行一個步驟，輸出寫進 `log`
async fn run_step(app: &Shared, task_name: &str, step: &Value, log: &mut Vec<String>) -> R<()> {
    let action = step["action"].as_str().unwrap_or("");
    let num = |k: &str, d: i64| step[k].as_i64().unwrap_or(d);
    match action {
        "snapshot" => {
            let user = opt_str(&step["user"]);
            let label = format!("Task: {task_name}");
            let keep = num("keep", 30);
            let (sid, removed) = app
                .db
                .run(move |c| {
                    let sid = sync::create_snapshot(c, user.as_deref(), &label, "task")?;
                    Ok((sid, sync::rotate_snapshots(c, &label, keep)?))
                })
                .await?;
            log.push(format!("Snapshot #{sid} taken; removed {removed} older"));
        }
        "backup" => {
            let target = opt_str(&step["share"]).unwrap_or_else(|| storage::BACKUPS.into());
            let include: Vec<String> = step["shares"].as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(str::to_string)).collect()).unwrap_or_else(|| vec![storage::HOMES.into()]);
            let keep = num("keep", 8).max(1) as usize;
            let t2 = target.clone();
            let (dest, shares, info) = app
                .db
                .run(move |c| {
                    let dest = backup::backup_root(&storage::share_root(c, &t2)?).join(backup::stamp());
                    backup::snapshot_db(c, &dest)?;
                    let shares: Vec<(String, PathBuf)> = include.iter().filter(|s| **s != t2).map(|s| Ok((s.clone(), storage::share_root(c, s)?))).collect::<R<_>>()?;
                    let users: i64 = c.query_row("SELECT count(*) FROM users", [], |r| r.get(0))?;
                    let records: i64 = c.query_row("SELECT count(*) FROM records WHERE NOT deleted", [], |r| r.get(0))?;
                    let info = json!({ "created_at": now(), "version": VERSION, "server": App::server_name(c), "users": users, "records": records, "seq": crate::db::current_seq(c)? });
                    Ok((dest, shares, info))
                })
                .await?;
            let mut lines = Vec::new();
            let d2 = dest.clone();
            let manifest = tokio::task::spawn_blocking(move || {
                let m = backup::copy_shares(&d2, &shares, keep, info, &mut lines);
                (m, lines)
            })
            .await
            .map_err(|e| crate::error::internal(e.to_string()))?;
            log.extend(manifest.1);
            let m = manifest.0?;
            log.push(format!("Backup saved to {target}/{}/{} ({} new)", backup::DIR, dest.file_name().unwrap_or_default().to_string_lossy(), backup::human(m["new_bytes"].as_u64().unwrap_or(0))));
        }
        "mirror" => {
            let user = opt_str(&step["user"]);
            let full = step["full"].as_bool().unwrap_or(false);
            let users = app.db.run(move |c| users_of(c, user.as_deref())).await?;
            for u in users {
                let u2 = u.clone();
                let (root, plan) = app.db.run(move |c| Ok((storage::banyan_root(c, &u2)?, mirror::plan(c, &u2, full)?))).await?;
                if plan.docs.is_empty() && plan.library.is_none() {
                    continue;
                }
                let top = plan.top;
                let (n, errors) = tokio::task::spawn_blocking(move || mirror::write(&root, &plan)).await.map_err(|e| crate::error::internal(e.to_string()))?;
                log.push(format!("{u}: wrote {n} files"));
                if !errors.is_empty() {
                    log.extend(errors.iter().map(|e| format!("{u}: {e}")));
                    return Err(bad(format!("{} files couldn't be written", errors.len())));
                }
                let u3 = u.clone();
                app.db.run(move |c| mirror::done(c, &u3, top)).await?;
            }
        }
        "import" => {
            let user = opt_str(&step["user"]).ok_or_else(|| bad("Import needs a user"))?;
            let share = opt_str(&step["share"]).ok_or_else(|| bad("Import needs a shared folder"))?;
            let path = step["path"].as_str().unwrap_or("").to_string();
            let u2 = user.clone();
            let (folder, media_dir) = app.db.run(move |c| Ok((storage::resolve(&storage::share_root(c, &share)?, &path)?, storage::banyan_root(c, &u2)?.join(crate::data::MEDIA)))).await?;
            let f2 = folder.clone();
            let (ops, media, skipped) = tokio::task::spawn_blocking(move || mirror::scan(&f2)).await.map_err(|e| crate::error::internal(e.to_string()))??;
            let u3 = user.clone();
            let n_ops = ops.len();
            let pushed = app.db.run(move |c| sync::push(c, &u3, "import", &ops)).await?;
            let mut counts = std::collections::BTreeMap::<String, usize>::new();
            for r in &pushed.results {
                *counts.entry(r["status"].as_str().unwrap_or("?").to_string()).or_default() += 1;
            }
            log.push(format!("{user}: {n_ops} records ({counts:?})"));
            if !pushed.kinds.is_empty() {
                app.hub.changed(&user, "import", pushed.kinds);
            }
            let same = std::fs::canonicalize(folder.join(crate::data::MEDIA)).ok() == std::fs::canonicalize(&media_dir).ok();
            if !same {
                let copied = tokio::task::spawn_blocking(move || -> std::io::Result<usize> {
                    std::fs::create_dir_all(&media_dir)?;
                    let mut n = 0;
                    for (name, src) in media {
                        let dst = media_dir.join(&name);
                        if !dst.exists() {
                            std::fs::copy(src, dst)?;
                            n += 1;
                        }
                    }
                    Ok(n)
                })
                .await
                .map_err(|e| crate::error::internal(e.to_string()))??;
                log.push(format!("{user}: copied {copied} media files"));
            }
            for s in skipped {
                log.push(format!("Skipped {s}"));
            }
        }
        "prune_versions" => {
            let days = num("days", 180);
            let n = app.db.run(move |c| sync::prune_versions(c, days)).await?;
            log.push(format!("Removed {n} old versions"));
        }
        "empty_recycle" => {
            let days = num("days", 30);
            let roots = app.db.run(|c| Ok(storage::list_shares(c, false)?.iter().filter_map(|s| s["path"].as_str().map(PathBuf::from)).collect::<Vec<_>>())).await?;
            let n = tokio::task::spawn_blocking(move || roots.iter().map(|r| crate::files::empty_recycle(r, days)).sum::<usize>()).await.map_err(|e| crate::error::internal(e.to_string()))?;
            log.push(format!("Removed {n} items from recycle bins"));
        }
        "verify_media" => {
            let user = opt_str(&step["user"]);
            let dirs = app
                .db
                .run(move |c| users_of(c, user.as_deref())?.into_iter().map(|u| Ok((u.clone(), storage::banyan_root(c, &u)?.join(crate::data::MEDIA)))).collect::<R<Vec<_>>>())
                .await?;
            let (checked, bad_files) = tokio::task::spawn_blocking(move || {
                let mut checked = 0;
                let mut bad_files = Vec::new();
                for (u, dir) in dirs {
                    let Ok(rd) = std::fs::read_dir(&dir) else { continue };
                    for e in rd.flatten() {
                        let name = e.file_name().to_string_lossy().into_owned();
                        let Some((_, ext)) = name.rsplit_once('.') else { continue };
                        checked += 1;
                        match crate::data::media_name_of_file(&e.path(), ext) {
                            Ok(n) if n == name => {}
                            Ok(_) => bad_files.push(format!("{u}: media/{name} doesn't match its content")),
                            Err(err) => bad_files.push(format!("{u}: media/{name}: {err}")),
                        }
                    }
                }
                (checked, bad_files)
            })
            .await
            .map_err(|e| crate::error::internal(e.to_string()))?;
            log.push(format!("Checked {checked} media files"));
            if !bad_files.is_empty() {
                log.extend(bad_files.iter().cloned());
                return Err(bad(format!("{} media files are damaged", bad_files.len())));
            }
        }
        "check_storage" => {
            let pct = num("percent", 90) as f64;
            let vols = app.db.run(|c| storage::list_volumes(c)).await?;
            let mut full = Vec::new();
            for v in vols {
                let name = v["name"].as_str().unwrap_or("").to_string();
                match (v["online"].as_bool(), v["total"].as_u64(), v["free"].as_u64()) {
                    (Some(false), _, _) => full.push(format!("{name} is offline")),
                    (_, Some(t), Some(f)) if t > 0 => {
                        let used = 100.0 * (t - f) as f64 / t as f64;
                        log.push(format!("{name}: {used:.0}% used, {} free", backup::human(f)));
                        if used >= pct {
                            full.push(format!("{name} is {used:.0}% full"));
                        }
                    }
                    _ => {}
                }
            }
            if !full.is_empty() {
                return Err(bad(full.join("; ")));
            }
        }
        "clean_sessions" => {
            let cutoff = now() - num("days", 365) * 86_400_000;
            let n = app.db.run(move |c| Ok(c.execute("DELETE FROM tokens WHERE last_used < ?1", [cutoff])?)).await?;
            log.push(format!("Signed out {n} idle devices"));
        }
        "rotate_logs" => {
            let cutoff = now() - num("days", 180) * 86_400_000;
            let n = app
                .db
                .run(move |c| {
                    let n = c.execute("DELETE FROM logs WHERE at < ?1", [cutoff])?;
                    c.execute("DELETE FROM task_runs WHERE started_at < ?1", [cutoff])?;
                    Ok(n)
                })
                .await?;
            log.push(format!("Removed {n} old log entries"));
        }
        "vacuum" => {
            let (before, after) = app
                .db
                .run(|c| {
                    let size = |c: &Connection| -> R<i64> { Ok(c.query_row("SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()", [], |r| r.get(0))?) };
                    let before = size(c)?;
                    c.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA optimize;")?;
                    Ok((before, size(c)?))
                })
                .await?;
            log.push(format!("Database {} → {}", backup::human(before as u64), backup::human(after as u64)));
        }
        other => return Err(bad(format!("Unknown step \"{other}\""))),
    }
    Ok(())
}

/// 執行一個工作；同一個工作已經在跑就不重複。回傳執行紀錄的 id
pub async fn run(app: Shared, id: i64, cause: &str) -> R<i64> {
    let task = app
        .db
        .run(move |c| {
            Ok(c.query_row("SELECT name, trigger, steps, on_error FROM tasks WHERE id = ?1", [id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))
            })
            .optional()?)
        })
        .await?
        .ok_or_else(|| not_found("No such task"))?;
    if !app.running.lock().unwrap().insert(id) {
        return Err(crate::error::conflict("This task is already running"));
    }
    let cause = cause.to_string();
    let c2 = cause.clone();
    let run_id = app
        .db
        .run(move |c| {
            c.execute("INSERT INTO task_runs (task_id, started_at, cause) VALUES (?1, ?2, ?3)", params![id, now(), c2])?;
            Ok(c.last_insert_rowid())
        })
        .await;
    let run_id = match run_id {
        Ok(r) => r,
        Err(e) => {
            app.running.lock().unwrap().remove(&id);
            return Err(e);
        }
    };
    let app2 = app.clone();
    tokio::spawn(async move {
        let (name, trigger, steps, on_error) = task;
        let steps: Vec<Value> = serde_json::from_str(&steps).unwrap_or_default();
        let mut lines = vec![format!("Started ({cause})")];
        let mut failed = 0;
        for (i, step) in steps.iter().enumerate() {
            let action = step["action"].as_str().unwrap_or("?");
            lines.push(format!("— Step {}: {action}", i + 1));
            let started = now();
            match run_step(&app2, &name, step, &mut lines).await {
                Ok(()) => lines.push(format!("  done in {:.1}s", (now() - started) as f64 / 1000.0)),
                Err(e) => {
                    failed += 1;
                    lines.push(format!("  FAILED: {}", e.msg));
                    if on_error != "continue" {
                        lines.push("Stopped (the task stops at the first failure)".into());
                        break;
                    }
                }
            }
        }
        let status = if failed == 0 { "ok" } else if failed < steps.len() && on_error == "continue" { "partial" } else { "failed" };
        let text = lines.join("\n");
        let trigger: Value = serde_json::from_str(&trigger).unwrap_or(Value::Null);
        let _ = app2
            .db
            .run(move |c| {
                let t = now();
                c.execute("UPDATE task_runs SET finished_at = ?2, status = ?3, log = ?4 WHERE id = ?1", params![run_id, t, status, text])?;
                // 資料改變觸發的工作：執行完就清掉排定時間，等下一次修改
                c.execute(
                    "UPDATE tasks SET last_run = ?2, last_status = ?3, next_run = CASE WHEN enabled THEN ?4 ELSE NULL END WHERE id = ?1",
                    params![id, t, status, next_run(&trigger, t)],
                )?;
                let level = if status == "ok" { "info" } else { "error" };
                log(c, level, "task", "", "", &format!("Task \"{name}\" finished: {status}"));
                Ok(())
            })
            .await;
        app2.running.lock().unwrap().remove(&id);
    });
    Ok(run_id)
}

/// 排程器：每 15 秒看有沒有到時間的工作；資料改了就排定「資料改變時」的工作
pub fn start(app: Shared) {
    let a = app.clone();
    tokio::spawn(async move {
        // 上次沒跑完（關機）的紀錄標成中斷
        let _ = a.db.run(|c| Ok(c.execute("UPDATE task_runs SET status = 'interrupted', finished_at = ?1 WHERE finished_at IS NULL", [now()])?)).await;
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(15));
        loop {
            tick.tick().await;
            let due = a
                .db
                .run(|c| {
                    let mut st = c.prepare("SELECT id FROM tasks WHERE enabled AND next_run IS NOT NULL AND next_run <= ?1")?;
                    let rows: Vec<i64> = st.query_map([now()], |r| r.get(0))?.collect::<Result<_, _>>()?;
                    Ok(rows)
                })
                .await
                .unwrap_or_default();
            for id in due {
                if a.running.lock().unwrap().contains(&id) {
                    continue;
                }
                if let Err(e) = run(a.clone(), id, "schedule").await {
                    eprintln!("task {id}: {}", e.msg);
                }
            }
        }
    });
    let b = app;
    tokio::spawn(async move {
        let mut rx = b.hub.subscribe_changes();
        loop {
            let ch = match rx.recv().await {
                Ok(ch) => ch,
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            };
            let _ = b
                .db
                .run(move |c| {
                    let mut st = c.prepare("SELECT id, trigger FROM tasks WHERE enabled")?;
                    let rows: Vec<(i64, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
                    for (id, t) in rows {
                        let t: Value = serde_json::from_str(&t).unwrap_or(Value::Null);
                        if t["type"] != "change" {
                            continue;
                        }
                        if let Some(u) = t["user"].as_str().filter(|u| !u.is_empty()) {
                            if u != ch.user {
                                continue;
                            }
                        }
                        let kinds: Vec<&str> = t["kinds"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
                        if !kinds.is_empty() && !ch.kinds.iter().any(|k| kinds.contains(&k.as_str())) {
                            continue;
                        }
                        // 延後：最後一次修改之後 delay 秒才跑（一直在打字就一直延後）
                        let at = now() + t["delay"].as_i64().unwrap_or(60).max(5) * 1000;
                        c.execute("UPDATE tasks SET next_run = ?2 WHERE id = ?1", params![id, at])?;
                    }
                    Ok(())
                })
                .await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schedules() {
        let base = Local.with_ymd_and_hms(2026, 12, 5, 10, 0, 0).unwrap().timestamp_millis(); // 星期六
        assert_eq!(next_run(&json!({ "type": "interval", "minutes": 30 }), base), Some(base + 1_800_000));
        let daily = next_run(&json!({ "type": "daily", "at": "03:00" }), base).unwrap();
        assert_eq!(Local.timestamp_millis_opt(daily).unwrap().format("%Y-%m-%d %H:%M").to_string(), "2026-12-06 03:00");
        let later = next_run(&json!({ "type": "daily", "at": "11:30" }), base).unwrap();
        assert_eq!(Local.timestamp_millis_opt(later).unwrap().format("%d %H:%M").to_string(), "05 11:30");
        let monday = next_run(&json!({ "type": "daily", "at": "04:00", "days": [1] }), base).unwrap();
        assert_eq!(Local.timestamp_millis_opt(monday).unwrap().format("%Y-%m-%d").to_string(), "2026-12-07");
        assert_eq!(next_run(&json!({ "type": "manual" }), base), None);
        assert!(valid_trigger(&json!({ "type": "daily", "at": "25:00" })).is_err());
        assert!(valid_steps(&json!([{ "action": "snapshot" }, { "action": "rm -rf" }])).is_err());
    }
}
