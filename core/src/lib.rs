//! Banyan 的資料核心：所有平台共用、只寫一次的規則（`Design/Platform.md` 第 2 節）。
//!
//! - `data`：Banyan 資料夾的格式（檔名、位置、媒體檔名雜湊）。
//! - `protocol`：同步協定 Vault API v1 的規則（三方合併 `merge3`、推上來的操作怎麼處理 `decide`）。
//!
//! 使用者：桌面版（`src-tauri/`）、Banyan Station（`station/`）、Docker 版（`server/`），
//! 以及 Swift／Kotlin（經 `core/ffi/` 的 UniFFI 綁定）。只能依賴 std 與 serde_json，不碰 Tauri、資料庫、網路。

/// 資料夾裡的檔案讀寫（日記、頁面、Desk、Drawer、版本歷史…）。
///
/// 只依賴 std 與 serde_json，參數一律是資料夾的根目錄 `root`，不碰 Tauri：
/// 桌面版（`lib.rs` 的 `#[tauri::command]`）、Docker 版的伺服器（`server/`）、Banyan Station 共用，
/// 各處的檔名規則、媒體檔名的雜湊才會一樣。
///
/// 所有資料放在同一個資料夾。上層是使用者的內容，Banyan 自己管理的放在 `.banyan/`：
///
/// ```text
/// journals/          日記；boards/ 是每天的白板
/// pages/             頁面
/// desk/              Desk 檔案；templates/ 是使用者存的檔案範本
/// drawer/            library.json（文獻庫與檔案庫）
/// media/             圖片、影片、附件
/// .banyan/history/   版本歷史
/// .banyan/styles/    Word、簡報共用的已存樣式
/// .banyan/predict/   使用者訓練的字預測模型
/// ```
///
/// 讀的時候不建立資料夾，寫的時候才建立（不會留下一堆空資料夾）。
/// 舊版的位置（desk-templates/、history/、styles/、predict/）在啟動與換位置時由 `migrate_layout` 搬過來。
pub mod data;
pub mod protocol;
