//! 同步協定（Vault API v1）的純函式：資料種類、三方合併、推上來的操作怎麼處理。
//!
//! 規則和 banyan-vault-node 的 `core/`、Banyan 用戶端的 `vaultSync.ts` 一致：照最上層欄位三方合併，
//! 本機沒改的欄位用伺服器的；兩邊都改了用推上來的，伺服器原本的值記成衝突（可以 Restore）。
//! 這個模組不碰資料庫，所有平台的用戶端（Swift、Kotlin、TypeScript）要照同一份規則（`Design/Platform.md`）：
//! Station 直接用它，Swift／Kotlin 經 `banyan-ffi`（UniFFI）用它。

use std::collections::BTreeSet;

use serde_json::{Map, Value};

/// Drawer（文獻庫）一筆一筆：data 是物件
pub const LIBRARY_KINDS: [&str; 4] = ["items", "collections", "folders", "files"];
/// 文件：data 是 `{ id, text }`；text 是 Markdown（journals、pages）或 JSON 字串（其他）。
/// `gitnotes` 是 Banyan Git 的提交筆記：id 是儲存庫的遠端（`github.com/owner/repo`），text 是 `{ <SHA>: [筆記…] }`。
/// `itemboards` 是 Drawer 條目的白板：id 是條目的 id，text 是白板的 JSON。
/// `catalogboards` 是日記白板的 Catalog：id 是 Catalog 的 id，text 是 `{ name, …白板, filed }`。
/// 這三種用戶端看 `/api/v1/hello` 的 `kinds` 有沒有它才送（舊的伺服器不認得）。
pub const DOC_KINDS: [&str; 9] = ["journals", "pages", "dayboards", "desk", "templates", "styles", "gitnotes", "itemboards", "catalogboards"];

/// 舊的用戶端不認得的種類（拿到不認得的種類，舊版 Banyan 會當成 Drawer 的紀錄而出錯）：
/// 拉變更時只給有要的（`/api/v1/sync?with=gitnotes`），沒指定種類的搜尋也不找它們
pub const OPT_IN_KINDS: [&str; 3] = ["gitnotes", "itemboards", "catalogboards"];

/// 拉變更時要略過的種類：用戶端給的 `skip`，加上沒在 `with` 裡的 `OPT_IN_KINDS`
pub fn pull_skip(skip: &[String], with: &[String]) -> Vec<String> {
    let mut out = skip.to_vec();
    for k in OPT_IN_KINDS {
        if !with.iter().any(|w| w == k) && !out.iter().any(|s| s == k) {
            out.push(k.to_string());
        }
    }
    out
}

/// 沒指定種類的搜尋找哪些種類（不含 `OPT_IN_KINDS`）
pub fn default_search_kinds() -> Vec<String> {
    kinds().into_iter().filter(|k| !OPT_IN_KINDS.contains(k)).map(String::from).collect()
}

pub fn kinds() -> Vec<&'static str> {
    LIBRARY_KINDS.iter().chain(DOC_KINDS.iter()).copied().collect()
}

pub fn is_kind(k: &str) -> bool {
    LIBRARY_KINDS.contains(&k) || DOC_KINDS.contains(&k)
}

pub fn is_doc_kind(k: &str) -> bool {
    DOC_KINDS.contains(&k)
}

/// id：不能空、不能有控制字元、不能太長（頁面名稱可以有空白、中文、斜線）
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().count() <= 512 && !id.chars().any(|c| (c as u32) < 0x20 || c as u32 == 0x7f)
}

/// 媒體檔名（Banyan 的 `media/檔名`：內容雜湊＋副檔名）
pub fn valid_media_name(n: &str) -> bool {
    let mut chars = n.chars();
    let first_ok = chars.next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    first_ok
        && n.len() <= 200
        && !n.contains("..")
        && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-')
}

pub type Rec = Map<String, Value>;

/// 欄位相同（serde_json 的物件鍵已排序，順序不算差異；沒有這個欄位和 null 不同）
fn same_field(a: Option<&Value>, b: Option<&Value>) -> bool {
    a == b
}

#[derive(Debug, Clone, PartialEq)]
pub struct FieldConflict {
    pub field: String,
    /// 留下來的（推上來的）
    pub kept: Value,
    /// 被蓋掉的（伺服器原本的）
    pub lost: Value,
}

/// 三方合併：`prev` 是用戶端以為的伺服器版本，`mine` 是推上來的，`cur` 是伺服器現在的。
pub fn merge3(prev: &Rec, mine: &Rec, cur: &Rec) -> (Rec, Vec<FieldConflict>) {
    let mut out = Rec::new();
    let mut conflicts = Vec::new();
    let keys: BTreeSet<&String> = cur.keys().chain(mine.keys()).chain(prev.keys()).collect();
    for k in keys {
        let (p, m, c) = (prev.get(k), mine.get(k), cur.get(k));
        let mine_changed = !same_field(m, p);
        let cur_changed = !same_field(c, p);
        let v = if mine_changed { m } else { c };
        if mine_changed && cur_changed && !same_field(m, c) {
            conflicts.push(FieldConflict {
                field: k.clone(),
                kept: m.cloned().unwrap_or(Value::Null),
                lost: c.cloned().unwrap_or(Value::Null),
            });
        }
        if let Some(v) = v {
            out.insert(k.clone(), v.clone());
        }
    }
    (out, conflicts)
}

/// 推上來的操作（Banyan 的 `Op`）
#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    /// `meta` 是 None＝沒送這個欄位（和送了 null 不同）
    Upsert { kind: String, id: String, data: Rec, prev: Option<Rec>, meta: Option<Value> },
    Delete { kind: String, id: String, base: i64 },
    Meta { kind: String, id: String, meta: Value },
}

impl Op {
    pub fn kind(&self) -> &str {
        match self {
            Op::Upsert { kind, .. } | Op::Delete { kind, .. } | Op::Meta { kind, .. } => kind,
        }
    }
    pub fn id(&self) -> &str {
        match self {
            Op::Upsert { id, .. } | Op::Delete { id, .. } | Op::Meta { id, .. } => id,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Invalid {
    pub error: String,
    pub kind: String,
    pub id: String,
}

/// 檢查格式（不碰資料庫）
pub fn parse_op(raw: &Value) -> Result<Op, Invalid> {
    let Some(o) = raw.as_object() else {
        return Err(Invalid { error: "op must be an object".into(), kind: String::new(), id: String::new() });
    };
    let kind = o.get("kind").and_then(Value::as_str).unwrap_or("").to_string();
    let id = o.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    let bad = |e: String| Invalid { error: e, kind: kind.clone(), id: id.clone() };
    if !is_kind(&kind) {
        return Err(bad(format!("unknown kind \"{kind}\"")));
    }
    if !valid_id(&id) {
        return Err(bad("bad id".into()));
    }
    match o.get("op").and_then(Value::as_str) {
        Some("upsert") => {
            let Some(data) = o.get("data").and_then(Value::as_object) else {
                return Err(bad("upsert needs data".into()));
            };
            let prev = match o.get("prev") {
                None | Some(Value::Null) => None,
                Some(Value::Object(p)) => Some(p.clone()),
                Some(_) => return Err(bad("prev must be an object or null".into())),
            };
            let meta = o.get("meta").cloned();
            Ok(Op::Upsert { kind: kind.clone(), id: id.clone(), data: data.clone(), prev, meta })
        }
        Some("delete") => Ok(Op::Delete { kind: kind.clone(), id: id.clone(), base: o.get("base").and_then(Value::as_i64).unwrap_or(0) }),
        Some("meta") => Ok(Op::Meta { kind: kind.clone(), id: id.clone(), meta: o.get("meta").cloned().unwrap_or(Value::Null) }),
        other => Err(bad(format!("unknown op \"{}\"", other.unwrap_or("undefined")))),
    }
}

/// 伺服器上的一筆（不含使用者）
#[derive(Debug, Clone, PartialEq)]
pub struct Stored {
    pub rev: i64,
    pub deleted: bool,
    pub data: Rec,
    pub meta: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Copy)]
pub enum Status {
    Ok,
    Merged,
    Conflict,
    Unchanged,
    Missing,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Ok => "ok",
            Status::Merged => "merged",
            Status::Conflict => "conflict",
            Status::Unchanged => "unchanged",
            Status::Missing => "missing",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Decision {
    /// 寫入新的版本（rev 由資料庫給）
    Write { deleted: bool, data: Rec, meta: Value, conflicts: Vec<FieldConflict>, status: Status },
    /// 只改索引，不改 rev
    Meta(Value),
    /// 什麼都不寫
    None(Status),
}

/// 一個操作在現在的紀錄（`cur`）上要做什麼。
///
/// - upsert、沒有 prev：伺服器沒有或已刪＝新增；有而且不同＝推上來的贏，原本的整份記成衝突（`*`）。
/// - upsert、有 prev：照欄位三方合併。
/// - delete：一律刪；刪之前伺服器又被改過（rev > base），整份記成衝突。
/// - meta：只改索引。
pub fn decide(op: &Op, cur: Option<&Stored>) -> Decision {
    let live = cur.filter(|c| !c.deleted);
    match op {
        Op::Meta { meta, .. } => match live {
            None => Decision::None(Status::Missing),
            Some(l) if &l.meta == meta => Decision::None(Status::Unchanged),
            Some(_) => Decision::Meta(meta.clone()),
        },
        Op::Delete { base, .. } => match live {
            None => Decision::None(Status::Missing),
            Some(l) => {
                let conflicts = if l.rev > *base {
                    vec![FieldConflict { field: "*".into(), kept: Value::Null, lost: Value::Object(l.data.clone()) }]
                } else {
                    vec![]
                };
                let status = if conflicts.is_empty() { Status::Ok } else { Status::Conflict };
                Decision::Write { deleted: true, data: Rec::new(), meta: Value::Null, conflicts, status }
            }
        },
        Op::Upsert { data, prev, meta: sent_meta, .. } => {
            let meta = sent_meta.clone().unwrap_or(Value::Null);
            let Some(l) = live else {
                return Decision::Write { deleted: false, data: data.clone(), meta, conflicts: vec![], status: Status::Ok };
            };
            let Some(prev) = prev else {
                if &l.data == data {
                    return if l.meta == meta || sent_meta.is_none() { Decision::None(Status::Unchanged) } else { Decision::Meta(meta) };
                }
                return Decision::Write {
                    deleted: false,
                    data: data.clone(),
                    meta,
                    conflicts: vec![FieldConflict { field: "*".into(), kept: Value::Object(data.clone()), lost: Value::Object(l.data.clone()) }],
                    status: Status::Conflict,
                };
            };
            let (merged, conflicts) = merge3(prev, data, &l.data);
            if merged == l.data {
                return if sent_meta.is_none() || l.meta == meta { Decision::None(Status::Unchanged) } else { Decision::Meta(meta) };
            }
            // 合併出來的不是推上來的那一份：索引是用戶端照它自己那份算的，不能用，留空等補
            let exact = &merged == data;
            let status = if !conflicts.is_empty() { Status::Conflict } else if exact { Status::Ok } else { Status::Merged };
            Decision::Write { deleted: false, data: merged, meta: if exact { meta } else { Value::Null }, conflicts, status }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rec(v: Value) -> Rec {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn opt_in_kinds_only_for_clients_that_ask() {
        assert!(is_doc_kind("gitnotes"));
        assert!(is_doc_kind("itemboards"));
        assert!(is_doc_kind("catalogboards"));
        assert_eq!(pull_skip(&[], &[]), vec!["gitnotes".to_string(), "itemboards".to_string(), "catalogboards".to_string()]);
        assert_eq!(
            pull_skip(&["journals".into()], &["gitnotes".into(), "itemboards".into(), "catalogboards".into()]),
            vec!["journals".to_string()]
        );
        assert_eq!(pull_skip(&["gitnotes".into()], &["itemboards".into(), "catalogboards".into()]), vec!["gitnotes".to_string()]);
        assert!(!default_search_kinds().iter().any(|k| k == "gitnotes" || k == "itemboards" || k == "catalogboards"));
        assert!(default_search_kinds().iter().any(|k| k == "pages"));
    }

    #[test]
    fn merge_keeps_both_sides_changes() {
        let prev = rec(json!({"a": 1, "b": 1}));
        let mine = rec(json!({"a": 2, "b": 1}));
        let cur = rec(json!({"a": 1, "b": 3}));
        let (out, c) = merge3(&prev, &mine, &cur);
        assert_eq!(Value::Object(out), json!({"a": 2, "b": 3}));
        assert!(c.is_empty());
    }

    #[test]
    fn merge_conflict_mine_wins() {
        let (out, c) = merge3(&rec(json!({"t": "x"})), &rec(json!({"t": "mine"})), &rec(json!({"t": "theirs"})));
        assert_eq!(out["t"], json!("mine"));
        assert_eq!(c, vec![FieldConflict { field: "t".into(), kept: json!("mine"), lost: json!("theirs") }]);
    }

    #[test]
    fn merge_removed_field() {
        let (out, c) = merge3(&rec(json!({"a": 1, "b": 2})), &rec(json!({"a": 1})), &rec(json!({"a": 1, "b": 2})));
        assert_eq!(Value::Object(out), json!({"a": 1}));
        assert!(c.is_empty());
    }

    #[test]
    fn parse_rejects_bad_ops() {
        assert!(parse_op(&json!({"op": "upsert", "kind": "nope", "id": "x", "data": {}})).is_err());
        assert!(parse_op(&json!({"op": "upsert", "kind": "pages", "id": "", "data": {}})).is_err());
        assert!(parse_op(&json!({"op": "upsert", "kind": "pages", "id": "a"})).is_err());
        assert!(parse_op(&json!({"op": "frob", "kind": "pages", "id": "a"})).is_err());
        assert!(matches!(parse_op(&json!({"op": "delete", "kind": "pages", "id": "a", "base": 4})), Ok(Op::Delete { base: 4, .. })));
    }

    fn stored(rev: i64, data: Value) -> Stored {
        Stored { rev, deleted: false, data: rec(data), meta: Value::Null }
    }

    #[test]
    fn decide_cases() {
        let up = |data: Value, prev: Option<Value>| Op::Upsert { kind: "pages".into(), id: "a".into(), data: rec(data), prev: prev.map(rec), meta: None };
        // 新增
        assert!(matches!(decide(&up(json!({"text": "x"}), None), None), Decision::Write { status: Status::Ok, .. }));
        // 一樣
        assert_eq!(decide(&up(json!({"text": "x"}), None), Some(&stored(3, json!({"text": "x"})))), Decision::None(Status::Unchanged));
        // 第一次碰到、不同：整份衝突
        assert!(matches!(decide(&up(json!({"text": "y"}), None), Some(&stored(3, json!({"text": "x"})))), Decision::Write { status: Status::Conflict, .. }));
        // 有 prev、伺服器改了別的欄位：合併
        let d = decide(&up(json!({"text": "y", "t": 1}), Some(json!({"text": "x", "t": 1}))), Some(&stored(3, json!({"text": "x", "t": 2}))));
        match d {
            Decision::Write { data, status, .. } => {
                assert_eq!(status, Status::Merged);
                assert_eq!(Value::Object(data), json!({"text": "y", "t": 2}));
            }
            _ => panic!("{d:?}"),
        }
        // 刪除：之後又被改過
        let del = Op::Delete { kind: "pages".into(), id: "a".into(), base: 2 };
        assert!(matches!(decide(&del, Some(&stored(3, json!({})))), Decision::Write { deleted: true, status: Status::Conflict, .. }));
        assert_eq!(decide(&del, None), Decision::None(Status::Missing));
    }

    #[test]
    fn names() {
        assert!(valid_media_name("abc123.png"));
        assert!(!valid_media_name("../x.png"));
        assert!(!valid_media_name(".hidden"));
        assert!(valid_id("Template/Journal"));
        assert!(!valid_id("a\nb"));
    }
}
