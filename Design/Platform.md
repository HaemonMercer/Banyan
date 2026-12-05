# 平台與後端：Banyan Station

使用者（2026-12-05）：「重構整個系統，做適合各自平台的程式語言，資料可以互通；後端參考市面上 NAS 的做法、工作流程；資料庫伺服器需要一個控制台，用網頁做。一切你自行決定。」

這份文件記下決定、資料與同步的規格、Station 的功能對照與接下來的路線。已經做好的是 **Banyan Station**（`station/`）與共用的 Rust 核心 **`banyan-core`**（`core/`，含 Swift／Kotlin 綁定 `core/ffi/`）；各平台的原生用戶端是規劃，還沒有動工。

## 1. 決定

| 問題 | 決定 | 理由 |
| --- | --- | --- |
| 後端是什麼 | **Banyan Station**：一個 Rust 執行檔＋SQLite＋內建網頁控制台，像 Synology DSM／QNAP QTS 那樣管理「一台家裡的機器」 | 一個檔案就能跑（NAS、樹莓派、舊電腦、Docker），不用另外裝資料庫 |
| 和現有 App 的關係 | **完全相容 Vault API v1**（`src/drawer/vault.ts` 不用改）：Banyan 設定 → Vault 填 Station 的網址就能同步 | 不讓現有用戶端跟著重寫；banyan-vault（Node 版）可以逐步換掉 |
| 資料互通 | **兩種格式、同一份資料**：同步用的「紀錄」（kind／id／rev／JSON）＋人看得懂的「Banyan 資料夾」（Markdown、JSON；`data.rs` 定義）。Station 兩邊都會寫、都會讀 | 紀錄適合多台同步與合併；資料夾適合備份、用別的軟體打開、搬家 |
| 格式規則放哪 | 資料夾格式與同步規則只有一份：`banyan-core` crate（`core/`），桌面版、Station、Docker 版 `server/` 都依賴它；banyan-vault 暫時還用 `#[path]` 引入相容的 `src-tauri/src/data.rs` | 不會有兩份規則慢慢走樣 |
| 控制台 | 原生 HTML／CSS／JS，沒有建置步驟，`include_str!` 包進執行檔，路徑 `/console/` | 伺服器只有一個檔案；控制台不跟 App 的 React 綁在一起 |

## 2. 各平台的語言

原則：**資料規則與同步只寫一次（Rust），介面用各平台最自然的語言**。

| 平台 | 介面 | 資料／同步核心 | 狀態 |
| --- | --- | --- | --- |
| 伺服器（NAS、Linux、Docker、Windows、macOS） | 網頁控制台（HTML／JS） | Rust（`station/`） | ✅ 已做 |
| Windows、macOS 桌面版 | React＋TypeScript（Tauri 2） | Rust（`src-tauri/`） | ✅ 現有 |
| 網頁版 | React＋TypeScript | TypeScript（`vault.ts`、`vaultDocs.ts`），伺服器端 Rust | ✅ 現有 |
| Android | 先沿用 Tauri（React）；之後換 **Kotlin＋Jetpack Compose** | Rust 核心經 **UniFFI** 產生 Kotlin 綁定（`core/ffi/`） | 綁定 ✅，App 規劃中 |
| iOS、iPadOS | **Swift＋SwiftUI** | 同一個 Rust 核心經 UniFFI 產生 Swift 綁定（`core/ffi/`） | 綁定 ✅，App 規劃中 |
| Windows 輸入法 | — | Rust（`ime/`） | ✅ 現有 |

### Rust 核心（`banyan-core`，`core/`）

散在三個地方的規則收成一個 crate（2026-12-05），給 Tauri、Station、`server/`、UniFFI（Swift／Kotlin）共用。只能依賴 std 與 serde_json：

- `data`（`core/src/data.rs`）：資料夾格式。媒體檔名雜湊（`media_name`／`MediaHasher`，**算法不能改**；測試釘了固定值 `media_name(b"banyan", "png") == "5ac2ce43c267e314.png"`）。
- `protocol`（`core/src/protocol.rs`）：同步規則 `merge3`、`decide`、`parse_op`／`Op`、合法的 kind／id／媒體檔名。Station 的 `protocol.rs` 只是轉出它，再加上搜尋片段。
- 相容：banyan-vault 還用 `#[path]` 引入 `src-tauri/src/data.rs` 與 `server/src/dispatch.rs`。`src-tauri/src/data.rs` 留成一行 `include!("../../core/src/data.rs")`（所以 `core/src/data.rs` 不能有內部屬性），`dispatch.rs` 照舊用 `crate::data`；banyan-vault 改成依賴 `banyan-core` 後刪掉相容檔。
- 之後：TypeScript 的 `vaultDocs.ts`（Markdown 照行合併 `mergeLines`）、`docMeta.ts`（索引摘要）移植到 Rust，網頁版用 wasm 載入，四個平台算出一模一樣的結果。

### 原生綁定（`banyan-ffi`，`core/ffi/`）

UniFFI（proc-macro，0.33）。另一個 crate，所以 Tauri、Station、`server/` 不用編譯 UniFFI。介面先開最小的一組，夠做「日記：讀、寫、同步」：

| 函式 | 說明 |
| --- | --- |
| `merge3(prev, mine, cur) → MergeResult` | 三方合併；參數與 `merged` 是 JSON 物件字串，`conflicts` 是 `FieldConflict { field, kept, lost }` |
| `decide(op, current?) → Decision` | `op` 是 Vault API v1 的 op JSON，`current` 是 `StoredRecord { rev, deleted, data, meta }`；回傳 `Write`／`Meta`／`Nothing`＋`SyncStatus` |
| `syncKinds()`、`validId(id)`、`validMediaName(name)` | 合法的資料種類與名稱 |
| `journalList(root)`、`journalRead(root, date)`、`journalWrite(root, date, content)` | Banyan 資料夾裡的日記（`date` 是 `YYYY-MM-DD`，空內容＝刪檔） |
| `mediaName(bytes, ext)` | 媒體檔名 |

錯誤是 `CoreError`（`Invalid`、`Io`；Swift 是 throws、Kotlin 是 `CoreException`）。紀錄在介面上一律是 JSON 字串（和線上格式相同），原生端不用再定義每種資料的欄位。

產生綁定：`core/ffi/generate.sh`（先編 cdylib，再用同一個 crate 的 `uniffi-bindgen` 讀出介面）→ `core/ffi/bindings/swift/`（`banyan_ffi.swift`、`banyan_ffiFFI.h`、`.modulemap`）、`bindings/kotlin/`（`uniffi/banyan_ffi/banyan_ffi.kt`），不進 git。Swift 綁定已在 macOS 上用 `swiftc` 編譯並實際呼叫過（寫日記、合併、媒體檔名）；Kotlin 綁定有產生、還沒編譯過（這台沒有 kotlinc）。原生 App 還要各平台的函式庫：iOS 用 staticlib（`aarch64-apple-ios` 等包成 XCFramework）、Android 用 cdylib（cargo-ndk，放進 `jniLibs`）。

TypeScript 這邊在移植完成前照舊是本體；移植時用同一組測試資料（`station` 與 `vaultSync.test.ts` 的案例）比對兩邊的結果。

## 3. 資料格式（互通的規格）

### 3.1 紀錄（同步用）

一筆紀錄 = `(user, kind, id)` → `{ rev, deleted, data: JSON 物件, meta?: JSON }`。

| kind | id | data |
| --- | --- | --- |
| `journals` | `YYYY-MM-DD` | `{ id, text }`（Markdown） |
| `pages` | 頁面名稱 | `{ id, text }` |
| `dayboards` | `YYYY-MM-DD` | `{ id, text }`（白板 JSON 字串） |
| `desk` | 檔案名稱 | `{ id, text }`（Desk 檔案 JSON 字串） |
| `templates` | 範本名稱 | `{ id, text }` |
| `styles` | `block-styles` | `{ id, text }` |
| `items`、`collections`、`folders`、`files` | Drawer 的 id | 欄位直接攤平（Drawer 的條目、收藏、檔案庫） |

- `rev` 是全伺服器共用的遞增序號（`seq` 表），pull 用它當游標。
- `meta` 是索引摘要（`docMeta.ts` 算的），Notion 模式靠它在不下載內容的情況下顯示反向連結、行事曆等。
- 媒體檔另外存：`media/<內容雜湊>.<副檔名>`，名稱本身就是內容的雜湊，所以不會衝突、可以跨使用者去重。

### 3.2 Banyan 資料夾（人看得懂、備份用）

就是桌面版的資料夾（`journals/2026_12_05.md`、`pages/名稱.md`、`journals/boards/`、`desk/名稱.json`、`desk/templates/`、`drawer/library.json`、`.banyan/styles/block-styles.json`、`media/`）。規則全部在 `banyan-core` 的 `data`（`core/src/data.rs`）。

Station 的對應：

- **寫出**（工作 `mirror`）：把某個使用者的紀錄寫成 `homes/<user>/Banyan/`。只寫上次之後變的（`mirror_rev:<user>`），刪掉的紀錄刪檔；`library.json` 照欄位合併，沒同步的欄位留著。
- **讀進**（工作 `import`）：把一個 Banyan 資料夾變成 upsert（`mirror::scan`），經過一般的同步規則（所以會合併、會留版本），媒體檔照檔名搬進去。

所以：桌面版的資料夾可以直接丟進 Station 的家目錄匯入；Station 的家目錄也可以直接被桌面版打開（設定 → 資料夾）。

## 4. 同步協定（Vault API v1）

全部在 `/api/v1`，`Authorization: Bearer <token>`。

| 端點 | 用途 |
| --- | --- |
| `GET /hello` | 認出 Station／Vault：`{ app: "banyan-vault", version, name, setup, notice }`（`setup: true`＝還沒有使用者） |
| `POST /setup` | 第一次啟動建立管理員（只有沒有使用者時可用） |
| `POST /login`、`DELETE /login` | 帳號密碼換 token（64 字元 hex，伺服器只存 sha256）；登出 |
| `GET /sync?since=&skip=&device=&name=` | 拉變更：`{ changes: [{kind,id,rev,deleted,data}], next, more }`，一頁一頁拉到 `more: false` |
| `POST /sync` | 推：`{ ops: [...] }` → `{ results: [{kind,id,status,record?}], ... }` |
| `GET /index?since=` | 只拉 `meta`（Notion 模式的索引） |
| `GET /{kind}/{id}` | 讀一筆完整內容（用到才下載） |
| `GET /conflicts`、`DELETE /conflicts/{id}` | 合併時輸掉的值 |
| `GET /search?q=` | 全文搜尋 |
| `GET /events`（SSE）、`POST /presence` | 別台改了就通知；誰在看哪份文件 |
| `GET/HEAD/PUT /media/{name}`、`POST /media/{name}/link` | 媒體檔（PUT 可續傳：先 `PUT` 空的拿到 409 `{size}`，從那裡接著送；`Range` 讀取）；串流連結 `/stream/{token}/{name}` 讓 `<video>` 不用帶標頭 |

### 4.1 Banyan 網頁版（`station/src/web.rs`）

`STATION_WEB`（`npm run build:web` 的 `dist-web/`；沒設找 `../dist-web`，Docker 映像是 `/app/web`）有 `index.html` 時，Station 在 `/` 提供完整的 Banyan，一個 Station 帳號就能用。`/api/v1`、`/console/` 不變。

| 路徑 | 用途 |
| --- | --- |
| `GET /`（及其他不是 API 的路徑） | 沒登入：登入頁（`station/web/login.html`，編進執行檔）；登入了：前端檔案，其他路徑都給 `index.html` |
| `POST /web/login` | `{ user, password, device }` → 一般的裝置 token（Devices 看得到、可撤銷），放在 cookie `station_session`（HttpOnly、SameSite=Lax、https 時 Secure），不回給頁面 |
| `POST /web/signout` | 撤銷 cookie 的 token、清掉 cookie |
| `POST /api/<指令名>` | 網頁版的資料指令（`backend.ts` 的 `call`），照 `server/src/dispatch.rs`（`#[path]` 引入，和 Docker 版、banyan-vault 同一份）；資料夾是登入者的 `homes/<user>/Banyan`（`storage::banyan_root`）。`save_media` 串流寫檔；失敗是 400＋文字；沒登入是 401 |
| `GET/HEAD /media/{name}` | 網頁版的 `media/…` 相對網址（cookie 登入、支援 Range），和 `/api/v1/media/{name}` 同一個資料夾 |

決定：

- **cookie 只給網頁版用**：`backend.ts` 的 fetch 與 `<img>`、`<video>` 帶不了 Bearer 標頭。`/api/v1` 照舊只認 Bearer。資料指令和 Docker 版一樣擋跨站請求（只收 JSON／原始位元組、看 `Sec-Fetch-Site`），cookie 是 SameSite=Lax。
- **網頁版＝登入 Vault 的 Notion 模式**：登入後的 `index.html` 最前面插入一段程式，把同一個 token 寫進 `localStorage["banyan.vault"]`（`url` 是這個網站、換了帳號就換掉）。所以日記、頁面、每天的白板、Desk 經 `/api/v1` 同步、快取在瀏覽器的 IndexedDB；Drawer、範本、樣式、版本歷史、字預測經 `/api/<指令名>` 寫進使用者的 Banyan 資料夾（和寫出／讀進、媒體檔同一個資料夾）。前端不用改。
- **登出**：設定裡 Sign out 會撤銷 token（`vault.ts`）→ 下一個資料指令 401 → `backend.ts` 重新載入 → 登入頁。管理員在控制台撤銷裝置、改密碼也一樣。

### 推送規則（`banyan-core` 的 `protocol::decide`）

每個 op 帶「我以為伺服器上是什麼」（`prev`）：

| 情況 | 結果 |
| --- | --- |
| 伺服器沒有這筆 | 寫入，`ok` |
| 伺服器的值＝`prev` | 寫入，`ok` |
| 伺服器的值＝要寫的值 | `unchanged`（不產生新版本） |
| 伺服器的值≠`prev` | **三方合併**（頂層欄位）：只有一邊改的欄位直接採用 → `merged`；兩邊都改同一欄位 → 推的人贏，伺服器原本的值存進 `conflicts` → `conflict` |
| 刪除但 `base` 不是目前的 rev | `conflict`（不刪） |

用戶端拿回 `record` 再在本機合併（Markdown 照行，`vaultDocs.ts`）。**伺服器永遠不會因為「這裡沒有」就刪資料**——刪除只能是明確的 delete op。

## 5. Station：NAS 功能對照

參考 Synology DSM（Storage Manager、Shared Folder、File Station、Hyper Backup、Snapshot Replication、Task Scheduler、Log Center、Resource Monitor）。

| DSM | Station | 說明 |
| --- | --- | --- |
| Storage Manager | **Storage Manager**（`storage.rs`） | 「儲存空間」＝一個資料夾（通常是一顆硬碟的掛載點）；顯示容量（sysinfo）、健康狀態 |
| Shared Folder＋權限 | **Shared Folders** | 共用資料夾放在某個儲存空間；權限是使用者／群組 × 讀寫／唯讀／禁止（禁止優先）；可開資源回收筒 |
| homes | `homes` 共用資料夾 | 每個使用者 `homes/<user>/`，裡面的 `Banyan/` 就是他的 Banyan 資料夾 |
| File Station | **File Station**（`files.rs`） | 瀏覽、上傳（串流寫暫存檔再改名）、新資料夾、改名／搬移、刪除（進 `#recycle/<日期>/`）、分享連結（HMAC 簽章、有期限） |
| Snapshot Replication | **Snapshots** | 快照＝一個 rev 編號（不複製資料）；還原＝每筆紀錄寫回那個時間點的版本（產生新版本，先自動拍一張「還原前」）；可鎖定 |
| Hyper Backup | **Backup & Restore**（`backup.rs`） | 資料庫用 `VACUUM INTO`、檔案用硬連結做增量（沒變的檔案不佔空間，每份備份都完整）；還原排到下次啟動執行，舊資料庫留一份 |
| Task Scheduler | **Task Scheduler**（`tasks.rs`） | 工作＝觸發條件＋一串步驟。觸發：手動、每隔、每天幾點（星期幾）、資料改變後（延遲合併）。步驟：快照、備份、寫出／讀進 Banyan 資料夾、清舊版本、清回收筒、檢查媒體檔、檢查空間、登出閒置裝置、清紀錄、整理資料庫 |
| Log Center | **Log Center** | 登入、管理動作、工作執行都記下來（等級、類別、使用者、IP） |
| Resource Monitor | **Resource Monitor**（`monitor.rs`） | 每 5 秒取樣 CPU、記憶體、網路、負載、連線數，留一小時 |
| 使用者與群組、AutoBlock | **Users & Groups**、**Devices & Sessions** | 停用帳號、配額、群組；登入失敗 10 次／10 分鐘封鎖 IP（可解除）；看每台裝置同步到哪、強制登出 |
| — | **Sync Data** | Banyan 專屬：每種資料的筆數與大小、瀏覽紀錄、看每個版本、還原單一版本、合併衝突 |

預設建立的工作：每晚 02:00 快照、每週日 03:00 備份（留 8 份）、資料改變 60 秒後寫出 Banyan 資料夾、每週一 04:00 整理（清 180 天前的舊版本、30 天前的回收筒、檢查媒體檔…）。

## 6. 執行

```bash
cd station
cargo run                                  # http://localhost:9300，資料在 ./station-data
STATION_DATA=/volume1/banyan cargo run --release
cargo run -- user add amy --admin          # 指令列加使用者（會問密碼）
cargo test
```

環境變數：`STATION_DATA`（資料夾）、`STATION_BIND`、`STATION_PORT`（9300，和 Vault 相同，Banyan 的 `findVault` 會自己找到）、`STATION_ADMIN`／`STATION_PASSWORD`（沒有使用者時建立管理員；不設就在網頁的設定精靈建立）、`STATION_MAX_UPLOAD_MB`。

Docker：`cd station && docker compose up -d --build`。`station/.env`（不進 git，compose 自動讀）設這台機器自己的值：`STATION_DATA_DIR`＝資料放在主機的哪個資料夾（沒設就用 Docker volume `station-data`）、`STATION_HOST_PORT`＝對外的埠（沒設是 9300）。開發用的 Mac 上資料在外接硬碟 `/Volumes/Drive/banyan-station-data`、埠 9300（2026-12-05 起取代那台的 banyan-vault Node 版，Node 版的容器、映像已刪，資料夾丟進 Drive 的垃圾桶）。

**從 banyan-vault 搬過來**：密碼雜湊格式相同（Node `crypto.scrypt` 預設參數，`auth.rs` 的 `node_vault_hashes` 測試釘住），帳號照原樣複製 `users` 的 `name`／`pw_hash`／`is_admin`／`created_at` 就能用原本的密碼登入；紀錄照原樣複製要保留 `rev`，並把 `seq` 調到最大的 rev 以上，用戶端記得的同步位置才對得上。

第一次打開 `http://<機器>:9300/console/` 會出現設定精靈。對外連線請放在 Tailscale 或 HTTPS 反向代理後面（`X-Forwarded-For` 只信任 127.0.0.1 來的）。

資料夾結構：

```
station-data/
  station.db            SQLite（WAL）：使用者、紀錄、版本、快照、工作、紀錄檔
  media/                所有人的媒體檔（內容雜湊命名）
  volume1/              預設的儲存空間
    homes/<user>/Banyan/  每個使用者的 Banyan 資料夾（寫出／讀進）
    backups/            備份（Banyan Station/<時間>/）
```

## 7. 路線

1. ✅ Station：同步、NAS 功能、工作排程、控制台。
2. ✅ Station 直接提供 Banyan 網頁版（`npm run build:web` 的結果放在 `/`，登入用同一個帳號；第 4.1 節），取代 `server/`（Docker 版）與 banyan-vault 的網頁部分（`server/` 先留著，之後再拿掉）。
3. ✅ 抽出 `banyan-core` crate（第 2 節），Tauri、Station、`server/` 改成依賴它，不再用 `#[path]`（banyan-vault 還用相容檔，待它改成依賴 `banyan-core`）。
4. ✅ UniFFI 綁定（`core/ffi/`，Swift／Kotlin 產生得出來）。還沒做：最小的原生用戶端（日記：讀、寫、同步）驗證，以及 iOS XCFramework／Android `.so` 的打包腳本。
5. Android 換成 Kotlin＋Compose（先日記，Desk／Drawer 之後），iOS 用 SwiftUI。
6. Station 的多台備援：備份送到另一台 Station 或 S3 相容的儲存空間（像 Hyper Backup 的遠端目的地）。
