//! 資料指令（`POST /api/<指令名>`）→ `banyan-core` 的 `data`（`core/src/data.rs`）：Docker 版的 `server/` 和 Banyan Vault 的網頁版（banyan-vault 的 `api/`，
//! 用 `#[path]` 引入這個檔案與 `src-tauri/src/data.rs`（相容用，`include!` 了 core 的 data.rs））共用，兩邊的資料夾格式、媒體檔名才會一模一樣。新的資料指令加在這裡。
//! 只能用 std 與 serde_json（呼叫端要在 crate 最上層有 `data`：`use banyan_core::data;` 或 `mod data`）。

use std::path::Path;

use serde_json::{Value, json};

use crate::data;

fn ok<T: Into<Value>>(r: Result<T, String>) -> Result<Value, String> {
    r.map(Into::into)
}

fn done(r: Result<(), String>) -> Result<Value, String> {
    r.map(|_| Value::Null)
}

pub fn dispatch(root: &Path, cmd: &str, ext: Option<&str>, body: &[u8]) -> Result<Value, String> {
    if cmd == "save_media" {
        return ok(data::store_media(root, body, ext.unwrap_or("bin")));
    }
    let args: Value = if body.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(body).map_err(|e| format!("Bad arguments: {e}"))?
    };
    let arg = |k: &str| -> Result<&str, String> {
        args.get(k).and_then(Value::as_str).ok_or_else(|| format!("Missing argument: {k}"))
    };
    match cmd {
        "journal_list" => ok(data::journal_list(root)),
        "journal_read" => ok(data::journal_read(root, arg("date")?)),
        "journal_write" => done(data::journal_write(root, arg("date")?, arg("content")?)),
        "day_board_list" => ok(data::day_board_list(root)),
        "day_board_read" => ok(data::day_board_read(root, arg("date")?)),
        "day_board_write" => done(data::day_board_write(root, arg("date")?, arg("content")?)),
        "item_board_list" => ok(data::item_board_list(root)),
        "item_board_read" => ok(data::item_board_read(root, arg("id")?)),
        "item_board_write" => done(data::item_board_write(root, arg("id")?, arg("content")?)),
        "catalog_board_list" => ok(data::catalog_board_list(root)),
        "catalog_board_read" => ok(data::catalog_board_read(root, arg("id")?)),
        "catalog_board_write" => done(data::catalog_board_write(root, arg("id")?, arg("content")?)),
        "page_list" => ok(data::page_list(root)),
        "page_read" => ok(data::page_read(root, arg("name")?)),
        "page_write" => done(data::page_write(root, arg("name")?, arg("content")?)),
        "desk_list" => ok(data::desk_list(root)),
        "desk_read" => ok(data::desk_read(root, arg("name")?)),
        "desk_write" => done(data::desk_write(root, arg("name")?, arg("content")?)),
        "desk_rename" => done(data::desk_rename(root, arg("from")?, arg("to")?)),
        "desk_template_list" => ok(data::desk_template_list(root)),
        "desk_template_read" => ok(data::desk_template_read(root, arg("name")?)),
        "desk_template_write" => done(data::desk_template_write(root, arg("name")?, arg("content")?)),
        "history_read" => ok(data::history_read(root, arg("kind")?, arg("key")?, arg("file")?)),
        "history_write" => done(data::history_write(root, arg("kind")?, arg("key")?, arg("file")?, arg("content")?)),
        "media_list" => ok(data::media_list(root)),
        "drawer_read" => ok(data::drawer_read(root)),
        "drawer_write" => done(data::drawer_write(root, arg("content")?)),
        "styles_read" => ok(data::styles_read(root)),
        "styles_write" => done(data::styles_write(root, arg("content")?)),
        "prefs_read" => ok(data::prefs_read(root)),
        "prefs_write" => done(data::prefs_write(root, arg("content")?)),
        "predict_model_read" => ok(data::predict_model_read(root, arg("lang")?)),
        "predict_model_write" => done(data::predict_model_write(root, arg("lang")?, arg("content")?)),
        _ => Err(format!("Unknown command: {cmd}")),
    }
}
