//! 整個服務共用的狀態。

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::auth::Limiter;
use crate::db::Db;
use crate::hub::Hub;
use crate::monitor::Monitor;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// 這台 Station 是正式的還是測試的（環境變數 `STATION_ENV=test`，`compose.test.yml` 有設）。
/// `/api/v1/hello` 回傳它：開發中的 Banyan 只連 `test`，正式版不連 `test`（`vault.ts` 的 `serverFits`）。
pub fn station_env() -> &'static str {
    env_kind(std::env::var("STATION_ENV").ok().as_deref())
}

fn env_kind(v: Option<&str>) -> &'static str {
    match v.map(|s| s.trim().to_ascii_lowercase()) {
        Some(s) if s == "test" => "test",
        _ => "production",
    }
}

#[cfg(test)]
mod env_tests {
    #[test]
    fn only_test_is_test() {
        assert_eq!(super::env_kind(Some("test")), "test");
        assert_eq!(super::env_kind(Some(" TEST ")), "test");
        assert_eq!(super::env_kind(None), "production");
        assert_eq!(super::env_kind(Some("")), "production");
        assert_eq!(super::env_kind(Some("staging")), "production");
    }
}

pub struct App {
    pub db: Db,
    pub data_dir: PathBuf,
    pub hub: Hub,
    pub limiter: Limiter,
    pub monitor: Monitor,
    /// 簽章連結的金鑰（存在 settings，重開不會讓連結失效）
    pub secret: String,
    pub started: i64,
    pub max_upload: u64,
    /// 正在執行的工作（同一個工作不重複執行）
    pub running: Mutex<HashSet<i64>>,
    /// Banyan 網頁版的資料夾（`web.rs`）；None 是只有控制台
    pub web: Option<PathBuf>,
}

pub type Shared = Arc<App>;

impl App {
    /// 伺服器名稱（控制台的設定，沒設是主機名稱）
    pub fn server_name(c: &rusqlite::Connection) -> String {
        crate::db::setting(c, "server_name")
            .ok()
            .flatten()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| sysinfo::System::host_name().unwrap_or_else(|| "Banyan Station".into()))
    }
}
