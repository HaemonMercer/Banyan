//! 錯誤：每個錯誤帶 HTTP 狀態碼，回應一律是 `{ "error": "訊息", ...附加欄位 }`（和 Vault API 一樣）。

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

#[derive(Debug)]
pub struct Error {
    pub status: StatusCode,
    pub msg: String,
    pub extra: Option<Value>,
}

pub type R<T> = Result<T, Error>;

impl Error {
    pub fn new(status: StatusCode, msg: impl Into<String>) -> Self {
        Error { status, msg: msg.into(), extra: None }
    }
    pub fn with(mut self, extra: Value) -> Self {
        self.extra = Some(extra);
        self
    }
}

pub fn bad(msg: impl Into<String>) -> Error {
    Error::new(StatusCode::BAD_REQUEST, msg)
}
pub fn not_found(msg: impl Into<String>) -> Error {
    Error::new(StatusCode::NOT_FOUND, msg)
}
pub fn forbidden(msg: impl Into<String>) -> Error {
    Error::new(StatusCode::FORBIDDEN, msg)
}
pub fn unauthorized(msg: impl Into<String>) -> Error {
    Error::new(StatusCode::UNAUTHORIZED, msg)
}
pub fn conflict(msg: impl Into<String>) -> Error {
    Error::new(StatusCode::CONFLICT, msg)
}
pub fn internal(msg: impl Into<String>) -> Error {
    Error::new(StatusCode::INTERNAL_SERVER_ERROR, msg)
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        if self.status.is_server_error() {
            eprintln!("error: {}", self.msg);
        }
        let mut body = json!({ "error": self.msg });
        if let (Some(Value::Object(extra)), Some(obj)) = (self.extra, body.as_object_mut()) {
            obj.extend(extra);
        }
        (self.status, Json(body)).into_response()
    }
}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        internal(format!("database: {e}"))
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        match e.kind() {
            std::io::ErrorKind::NotFound => not_found(e.to_string()),
            std::io::ErrorKind::PermissionDenied => forbidden(e.to_string()),
            std::io::ErrorKind::AlreadyExists => conflict(e.to_string()),
            _ => internal(e.to_string()),
        }
    }
}

impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        bad(format!("JSON: {e}"))
    }
}

/// `data.rs` 的錯誤是字串
impl From<String> for Error {
    fn from(e: String) -> Self {
        bad(e)
    }
}
