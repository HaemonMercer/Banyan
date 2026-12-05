//! 整個服務共用的狀態。

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::auth::Limiter;
use crate::db::Db;
use crate::hub::Hub;
use crate::monitor::Monitor;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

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
