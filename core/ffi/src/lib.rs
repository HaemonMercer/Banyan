//! `banyan-core` 給 Swift（iOS、iPadOS、macOS）與 Kotlin（Android）用的 UniFFI 綁定（`Design/Platform.md` 路線第 4 步）。
//!
//! 先只開一個最小的介面，夠做「日記：讀、寫、同步」的原生用戶端：
//! - 同步規則：`merge3`、`decide`（和 Station 一模一樣，`banyan_core::protocol`）。
//! - Banyan 資料夾裡的日記：`journal_list`、`journal_read`、`journal_write`（`banyan_core::data`）。
//! - 媒體檔名：`media_name`（內容雜湊，算法不能改）。
//!
//! 紀錄（`data`、`meta`、op）在介面上一律是 JSON 字串：和 Vault API v1 線上的格式相同，
//! 原生用戶端直接把伺服器給的 JSON 傳進來，不用在 Swift／Kotlin 再定義一次每種資料的欄位。
//! 這裡只做型別轉換，規則不能寫在這裡（寫在 `banyan-core`）。
//!
//! 產生綁定：`./generate.sh`（輸出在 `core/ffi/bindings/swift`、`bindings/kotlin`）。

use std::path::Path;

use banyan_core::{data, protocol};
use serde_json::Value;

uniffi::setup_scaffolding!();

#[derive(Debug, uniffi::Error)]
pub enum CoreError {
    /// 參數不合格式（JSON 壞掉、不是物件、op 不認得）
    Invalid { message: String },
    /// 讀寫資料夾失敗
    Io { message: String },
}

impl std::fmt::Display for CoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CoreError::Invalid { message } => write!(f, "invalid: {message}"),
            CoreError::Io { message } => write!(f, "io: {message}"),
        }
    }
}

impl std::error::Error for CoreError {}

fn invalid(message: impl Into<String>) -> CoreError {
    CoreError::Invalid { message: message.into() }
}

fn io(message: String) -> CoreError {
    CoreError::Io { message }
}

fn parse_value(name: &str, json: &str) -> Result<Value, CoreError> {
    serde_json::from_str(json).map_err(|e| invalid(format!("{name}: {e}")))
}

fn parse_rec(name: &str, json: &str) -> Result<protocol::Rec, CoreError> {
    match parse_value(name, json)? {
        Value::Object(o) => Ok(o),
        _ => Err(invalid(format!("{name}: must be a JSON object"))),
    }
}

fn to_json(v: Value) -> String {
    v.to_string()
}

// ─── 同步規則 ────────────────────────────────────────────────────

/// 兩邊都改了同一個欄位：留下推上來的（`kept`），伺服器原本的（`lost`）記成衝突。`field` 是 `*` 表示整份。
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FieldConflict {
    pub field: String,
    /// JSON
    pub kept: String,
    /// JSON
    pub lost: String,
}

impl From<protocol::FieldConflict> for FieldConflict {
    fn from(c: protocol::FieldConflict) -> Self {
        FieldConflict { field: c.field, kept: to_json(c.kept), lost: to_json(c.lost) }
    }
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MergeResult {
    /// 合併後的紀錄（JSON 物件）
    pub merged: String,
    pub conflicts: Vec<FieldConflict>,
}

/// 三方合併（照最上層欄位）：`prev` 是以為的伺服器版本、`mine` 是自己的、`cur` 是伺服器現在的；三個都是 JSON 物件。
#[uniffi::export]
pub fn merge3(prev: String, mine: String, cur: String) -> Result<MergeResult, CoreError> {
    let (merged, conflicts) = protocol::merge3(&parse_rec("prev", &prev)?, &parse_rec("mine", &mine)?, &parse_rec("cur", &cur)?);
    Ok(MergeResult { merged: to_json(Value::Object(merged)), conflicts: conflicts.into_iter().map(Into::into).collect() })
}

/// 伺服器上的一筆（`data`、`meta` 是 JSON）
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct StoredRecord {
    pub rev: i64,
    pub deleted: bool,
    pub data: String,
    pub meta: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SyncStatus {
    Ok,
    Merged,
    Conflict,
    Unchanged,
    Missing,
}

impl From<protocol::Status> for SyncStatus {
    fn from(s: protocol::Status) -> Self {
        match s {
            protocol::Status::Ok => SyncStatus::Ok,
            protocol::Status::Merged => SyncStatus::Merged,
            protocol::Status::Conflict => SyncStatus::Conflict,
            protocol::Status::Unchanged => SyncStatus::Unchanged,
            protocol::Status::Missing => SyncStatus::Missing,
        }
    }
}

/// 一個操作要做什麼
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum Decision {
    /// 寫一個新版本
    Write { deleted: bool, data: String, meta: String, conflicts: Vec<FieldConflict>, status: SyncStatus },
    /// 只改索引（`meta`，JSON），不改 rev
    Meta { meta: String },
    /// 什麼都不寫
    Nothing { status: SyncStatus },
}

/// 推上來的操作（Vault API v1 的 op，JSON：`{ op: "upsert"|"delete"|"meta", kind, id, … }`）在現在的紀錄上要做什麼。
#[uniffi::export]
pub fn decide(op: String, current: Option<StoredRecord>) -> Result<Decision, CoreError> {
    let op = protocol::parse_op(&parse_value("op", &op)?).map_err(|e| invalid(e.error))?;
    let cur = match current {
        None => None,
        Some(c) => Some(protocol::Stored { rev: c.rev, deleted: c.deleted, data: parse_rec("data", &c.data)?, meta: parse_value("meta", &c.meta)? }),
    };
    Ok(match protocol::decide(&op, cur.as_ref()) {
        protocol::Decision::Write { deleted, data, meta, conflicts, status } => Decision::Write {
            deleted,
            data: to_json(Value::Object(data)),
            meta: to_json(meta),
            conflicts: conflicts.into_iter().map(Into::into).collect(),
            status: status.into(),
        },
        protocol::Decision::Meta(meta) => Decision::Meta { meta: to_json(meta) },
        protocol::Decision::None(status) => Decision::Nothing { status: status.into() },
    })
}

/// 同步的資料種類（`journals`、`pages`…）
#[uniffi::export]
pub fn sync_kinds() -> Vec<String> {
    protocol::kinds().into_iter().map(String::from).collect()
}

#[uniffi::export]
pub fn valid_id(id: String) -> bool {
    protocol::valid_id(&id)
}

#[uniffi::export]
pub fn valid_media_name(name: String) -> bool {
    protocol::valid_media_name(&name)
}

// ─── Banyan 資料夾 ───────────────────────────────────────────────

/// 資料夾裡所有日記的日期（`YYYY-MM-DD`）
#[uniffi::export]
pub fn journal_list(root: String) -> Result<Vec<String>, CoreError> {
    data::journal_list(Path::new(&root)).map_err(io)
}

/// 某天的日記（Markdown；沒有就是空字串）
#[uniffi::export]
pub fn journal_read(root: String, date: String) -> Result<String, CoreError> {
    data::journal_read(Path::new(&root), &date).map_err(io)
}

/// 寫某天的日記（空字串＝刪掉那個檔案）
#[uniffi::export]
pub fn journal_write(root: String, date: String, content: String) -> Result<(), CoreError> {
    data::journal_write(Path::new(&root), &date, &content).map_err(io)
}

/// 媒體檔名（`media/` 底下）：內容雜湊＋副檔名，和桌面版、Station 一模一樣
#[uniffi::export]
pub fn media_name(bytes: Vec<u8>, ext: String) -> String {
    data::media_name(&bytes, &ext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_and_decide() {
        let r = merge3(r#"{"a":1,"b":1}"#.into(), r#"{"a":2,"b":1}"#.into(), r#"{"a":1,"b":3}"#.into()).unwrap();
        assert_eq!(r.merged, r#"{"a":2,"b":3}"#);
        assert!(r.conflicts.is_empty());
        assert!(matches!(merge3("[]".into(), "{}".into(), "{}".into()), Err(CoreError::Invalid { .. })));

        let op = r#"{"op":"upsert","kind":"journals","id":"2026-12-05","data":{"id":"2026-12-05","text":"y"},"prev":{"id":"2026-12-05","text":"x"}}"#;
        let cur = StoredRecord { rev: 3, deleted: false, data: r#"{"id":"2026-12-05","text":"z"}"#.into(), meta: "null".into() };
        match decide(op.into(), Some(cur)).unwrap() {
            Decision::Write { status, conflicts, .. } => {
                assert_eq!(status, SyncStatus::Conflict);
                assert_eq!(conflicts, vec![FieldConflict { field: "text".into(), kept: r#""y""#.into(), lost: r#""z""#.into() }]);
            }
            d => panic!("{d:?}"),
        }
        assert_eq!(decide(r#"{"op":"delete","kind":"pages","id":"a"}"#.into(), None).unwrap(), Decision::Nothing { status: SyncStatus::Missing });
        assert!(decide(r#"{"op":"frob","kind":"pages","id":"a"}"#.into(), None).is_err());
    }

    #[test]
    fn journals_in_a_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().to_string();
        assert!(journal_list(root.clone()).unwrap().is_empty());
        journal_write(root.clone(), "2026-12-05".into(), "- hello".into()).unwrap();
        assert!(dir.path().join("journals/2026_12_05.md").exists());
        assert_eq!(journal_list(root.clone()).unwrap(), vec!["2026-12-05".to_string()]);
        assert_eq!(journal_read(root.clone(), "2026-12-05".into()).unwrap(), "- hello");
        assert!(journal_write(root, "../x".into(), "a".into()).is_err());
        assert_eq!(media_name(b"banyan".to_vec(), "png".into()), "5ac2ce43c267e314.png");
    }
}
