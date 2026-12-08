//! SQLite（一個檔案 `station.db`，WAL）：像 NAS 的系統資料庫一樣內建，不用另外架資料庫伺服器。
//! 所有存取經過 `Db::run`（一條連線＋鎖，在 blocking 執行緒上跑），交易裡的寫入自然排隊，
//! 所以全域序號（rev）的提交順序就是大小順序，拉變更的人不會跳過晚提交的小 rev。

use std::path::Path;
use std::sync::{Arc, Mutex};

use rusqlite::{Connection, OptionalExtension, params};

use crate::error::{R, internal};

/// 版本：每加一段 migration 就加一
const MIGRATIONS: &[&str] = &[
    // 1：使用者、同步紀錄、版本、快照、儲存空間、共用資料夾、工作流程、記錄
    r#"
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE seq (id INTEGER PRIMARY KEY CHECK (id = 1), v INTEGER NOT NULL);
INSERT INTO seq (id, v) VALUES (1, 0);

CREATE TABLE users (
  name        TEXT PRIMARY KEY,
  pw_hash     TEXT NOT NULL,
  is_admin    INTEGER NOT NULL DEFAULT 0,
  disabled    INTEGER NOT NULL DEFAULT 0,
  email       TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  quota_mb    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE TABLE groups (
  name        TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE TABLE group_members (
  group_name  TEXT NOT NULL REFERENCES groups(name) ON DELETE CASCADE ON UPDATE CASCADE,
  user_name   TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY (group_name, user_name)
);

CREATE TABLE tokens (
  hash        TEXT PRIMARY KEY,
  user_name   TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
  device      TEXT NOT NULL,
  label       TEXT NOT NULL DEFAULT '',
  ip          TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  last_used   INTEGER NOT NULL
);
CREATE INDEX tokens_user ON tokens(user_name);

CREATE TABLE devices (
  user_name   TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
  device      TEXT NOT NULL,
  name        TEXT NOT NULL DEFAULT '',
  last_seen   INTEGER NOT NULL,
  synced_to   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_name, device)
);

CREATE TABLE records (
  user_name   TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  id          TEXT NOT NULL,
  rev         INTEGER NOT NULL,
  ix_seq      INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  data        TEXT NOT NULL DEFAULT '{}',
  meta        TEXT,
  updated_at  INTEGER NOT NULL,
  updated_by  TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_name, kind, id)
);
CREATE INDEX records_rev ON records(user_name, rev);
CREATE INDEX records_ix ON records(user_name, ix_seq);

-- 每一次寫入留一份（像 NAS 的檔案版本），快照只記一個 rev
CREATE TABLE versions (
  vid         INTEGER PRIMARY KEY,
  user_name   TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  id          TEXT NOT NULL,
  rev         INTEGER NOT NULL,
  deleted     INTEGER NOT NULL,
  data        TEXT NOT NULL,
  at          INTEGER NOT NULL,
  by          TEXT NOT NULL DEFAULT ''
);
CREATE INDEX versions_rec ON versions(user_name, kind, id, rev);
CREATE INDEX versions_at ON versions(at);

CREATE TABLE conflicts (
  cid         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_name   TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  id          TEXT NOT NULL,
  field       TEXT NOT NULL,
  kept        TEXT,
  lost        TEXT,
  at          INTEGER NOT NULL,
  device      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX conflicts_user ON conflicts(user_name);

CREATE TABLE snapshots (
  sid         INTEGER PRIMARY KEY,
  user_name   TEXT,
  rev         INTEGER NOT NULL,
  label       TEXT NOT NULL DEFAULT '',
  locked      INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  created_by  TEXT NOT NULL DEFAULT ''
);

CREATE TABLE volumes (
  name        TEXT PRIMARY KEY,
  path        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE TABLE shares (
  name        TEXT PRIMARY KEY,
  volume      TEXT NOT NULL REFERENCES volumes(name),
  kind        TEXT NOT NULL DEFAULT 'files',
  description TEXT NOT NULL DEFAULT '',
  recycle     INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL
);
-- principal：'u:名稱' 或 'g:名稱'；perm：rw、ro、na（不能存取，優先於其他）
CREATE TABLE share_acl (
  share       TEXT NOT NULL REFERENCES shares(name) ON DELETE CASCADE ON UPDATE CASCADE,
  principal   TEXT NOT NULL,
  perm        TEXT NOT NULL,
  PRIMARY KEY (share, principal)
);

CREATE TABLE tasks (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1,
  trigger     TEXT NOT NULL,
  steps       TEXT NOT NULL,
  on_error    TEXT NOT NULL DEFAULT 'stop',
  created_at  INTEGER NOT NULL,
  last_run    INTEGER,
  last_status TEXT NOT NULL DEFAULT '',
  next_run    INTEGER
);
CREATE TABLE task_runs (
  id          INTEGER PRIMARY KEY,
  task_id     INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  started_at  INTEGER NOT NULL,
  finished_at INTEGER,
  status      TEXT NOT NULL DEFAULT 'running',
  cause       TEXT NOT NULL DEFAULT '',
  log         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX task_runs_task ON task_runs(task_id, id);

CREATE TABLE logs (
  id          INTEGER PRIMARY KEY,
  at          INTEGER NOT NULL,
  level       TEXT NOT NULL,
  category    TEXT NOT NULL,
  user_name   TEXT NOT NULL DEFAULT '',
  ip          TEXT NOT NULL DEFAULT '',
  message     TEXT NOT NULL
);
CREATE INDEX logs_at ON logs(at);
"#,
];

#[derive(Clone)]
pub struct Db(Arc<Mutex<Connection>>);

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

impl Db {
    pub fn open(path: &Path) -> R<Db> {
        let conn = Connection::open(path)?;
        Self::setup(conn)
    }

    #[cfg(test)]
    pub fn memory() -> Db {
        Self::setup(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn setup(mut conn: Connection) -> R<Db> {
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;")?;
        let have: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(have as usize) {
            let tx = conn.transaction()?;
            tx.execute_batch(sql)?;
            tx.execute_batch(&format!("PRAGMA user_version = {}", i + 1))?;
            tx.commit()?;
        }
        Ok(Db(Arc::new(Mutex::new(conn))))
    }

    /// 在 blocking 執行緒上用資料庫
    pub async fn run<T, F>(&self, f: F) -> R<T>
    where
        T: Send + 'static,
        F: FnOnce(&mut Connection) -> R<T> + Send + 'static,
    {
        let c = self.0.clone();
        tokio::task::spawn_blocking(move || {
            let mut g = c.lock().map_err(|_| internal("database lock poisoned"))?;
            f(&mut g)
        })
        .await
        .map_err(|e| internal(e.to_string()))?
    }

    /// 同步版（啟動、命令列、測試用）
    pub fn blocking<T>(&self, f: impl FnOnce(&mut Connection) -> R<T>) -> R<T> {
        let mut g = self.0.lock().map_err(|_| internal("database lock poisoned"))?;
        f(&mut g)
    }
}

/// 查詢的每一列換成 T（`prepare`＋`query_map`＋`collect` 一次做完）
pub fn rows<T>(c: &Connection, sql: &str, p: impl rusqlite::Params, f: impl FnMut(&rusqlite::Row) -> rusqlite::Result<T>) -> R<Vec<T>> {
    let mut st = c.prepare(sql)?;
    let v = st.query_map(p, f)?.collect::<Result<Vec<_>, _>>()?;
    Ok(v)
}

/// 全域序號的下一個
pub fn next_seq(c: &Connection) -> R<i64> {
    Ok(c.query_row("UPDATE seq SET v = v + 1 WHERE id = 1 RETURNING v", [], |r| r.get(0))?)
}

pub fn current_seq(c: &Connection) -> R<i64> {
    Ok(c.query_row("SELECT v FROM seq WHERE id = 1", [], |r| r.get(0))?)
}

pub fn setting(c: &Connection, key: &str) -> R<Option<String>> {
    Ok(c.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional()?)
}

pub fn set_setting(c: &Connection, key: &str, value: &str) -> R<()> {
    c.execute("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value])?;
    Ok(())
}

/// 記錄中心（Log Center）
pub fn log(c: &Connection, level: &str, category: &str, user: &str, ip: &str, message: &str) {
    let _ = c.execute(
        "INSERT INTO logs (at, level, category, user_name, ip, message) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![now(), level, category, user, ip, message],
    );
}
