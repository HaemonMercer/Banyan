// 相容用的路徑：資料夾格式已經搬到 `banyan-core`（`core/src/data.rs`），Banyan 自己的三個 crate 直接依賴它。
// 這個檔案留給還用 `#[path = "../../Banyan/src-tauri/src/data.rs"] mod data;` 引入的 banyan-vault，
// 等它改成依賴 `banyan-core` 就可以刪掉。Banyan 裡沒有任何地方編譯這個檔案。
include!("../../core/src/data.rs");
