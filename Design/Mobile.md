# 三個 App 與手機、平板

使用者：「開發手機和平板端 先規劃」，之後：「把桌面版移植到手機和平板 並桌面版的功能拆開成 journal Desk Drawer」。問過後決定：

- **只有三個獨立 App**：Banyan Journal、Banyan Desk、Banyan Drawer，不再有整合版。
- **2026-12-05 改：桌面版（Windows、macOS）是一個整合的 Banyan**（使用者：「桌面端為整合所有軟件的功能」，選了「桌面版只有一個 App」）：Journal、Desk、Drawer、Git 都在同一個視窗，不交接（`apps.ts` 的 `INTEGRATED`）；分開的四個桌面 App 不再打包。Android 與網頁版照舊分開（下面各節講的交接只剩它們）。
- **跨 App 的東西顯示內容，點了跳到另一個 App**：Desk 白板上的日記卡片、文獻引用、`![[嵌入]]`、關聯圖照常顯示；要打開、編輯別區的東西就交給那個 App。
- **手機與平板是 Tauri 原生 App：先 Android，iOS 之後**（目前沒有 Mac、iPhone，iOS 先不排）。
- 測試設備：Android 手機、Android 平板。

做完一步就把結果搬進 `Features.md`，這裡只留還沒做的與做法。

## 1. 三個 App 的分工

| App | 畫面（`views.ts` 的 `View`） | 側邊欄 | 識別碼 |
| --- | --- | --- | --- |
| **Banyan Journal** | `day`（日記與那天的白板）、`page`、`bujo`（行事曆）、`cards`（Card Library） | Today、Calendar、Card Library | `com.banyan.journal` |
| **Banyan Desk** | `desk`（首頁）、`file`（白板／Dock／Tasks） | Desk | `com.banyan.desk` |
| **Banyan Drawer** | `drawer`（Library／Files／Graph） | Drawer | `com.banyan.drawer` |
| 三個都有 | `settings`、搜尋（Alt＋F）、版本歷史、收藏與最近 | — | — |

- 同一份程式碼、同一個 Rust 後端，建置時用 `VITE_APP=journal|desk|drawer` 決定是哪一個（`src/shell/apps.ts` 的 `APP`）。網頁版（Docker、Vault、Demo）是同一個網站的三個入口（`?app=desk`）。
- **每個 App 都讀全部資料**（反向連結、嵌入、行事曆、關聯圖、`[[檔案/文件]]` 都要），只有介面分開。
- **一個動作，一條路**照舊：打開東西一律 `viewOf…` → `navigate`；`navigate` 發現畫面屬於別的 App（`appOfView`）就交給 `openInApp`，不在這個 App 裡打開。
- 自動的資料維護不分 App：Desk 檔案改名時改寫日記裡的 `[[檔案/文件]]`、樣式改名改寫所有文件——這些照樣在做改名的那個 App 裡完成（第 3 節的檔案監看讓別的 App 看到）。
- 跨 App 的內容在這個 App 裡唯讀：例如 Desk 白板上的 `daycard`（某天白板的便利貼）顯示內容，編輯要打開 Journal。

## 2. 交接（從一個 App 打開另一個 App 的東西）

`openInApp(app, view)`：

| 平台 | 做法 |
| --- | --- |
| 網頁版 | 換網址到 `?app=<app>#open=<畫面 JSON>`（同一個分頁；`useDocs` 在 beforeunload 會先存檔） |
| 桌面版 | 深層連結 `banyan-<app>://open?view=<畫面 JSON>`（`tauri-plugin-deep-link`；`tauri-plugin-single-instance` 讓已經開著的那個收到、換畫面並拿到前面） |
| Android | 同一個 scheme 的 intent（deep-link 外掛在 Android 用 intent filter） |
| 沒裝那個 App | 提示「Install Banyan Desk to open this」，內容仍可在這裡唯讀看 |

收到的一方：啟動時 `takeHandoff()` 讀網址或深層連結的畫面，優先於上次存的畫面；開著時收到就 `navigate`。

## 3. 三個 App 共用資料

| 東西 | 做法 |
| --- | --- |
| 資料夾 | 三個 App 的預設資料夾都是舊的 `%APPDATA%\com.banyan`（`default_root` 不再用各自的 `app_data_dir()`），所以不用搬資料；自訂資料夾記在共用的 `com.banyan\settings.json` |
| 同時開著 | Rust 用 `notify` 監看資料夾，別的 App 寫了檔案就發事件給前端；`useDocs` 重新讀那一份（自己也改了、還沒存的用 `vaultDocs.ts` 的合併規則，Markdown 照行、JSON 照欄位）。沒做這個之前，兩個 App 同時改同一份會蓋掉對方 |
| 偏好設定 | 主題、輔助打字、清理等在 localStorage，各 App 的 WebView 各自一份；改成存在資料夾的 `.banyan/prefs.json`（Rust `prefs_read`／`prefs_write`），三個 App 一起變 |
| Vault 登入 | 每個 App 各自登入（在 Vault 的 `/status` 是三台裝置）；之後可以讓第二個 App 沿用第一個的 token |
| 收藏、最近 | 三個 App 共用（放在 `prefs.json`），點了別區的東西就交接 |
| Android | 三個 App 的資料夾互相看不到（各自的沙盒）。**要看到彼此的資料就要登入 Vault**（每個 App 是 Vault 的快取）；不登入時只看得到自己這一區的資料 |

## 4. 程式怎麼拆

- `src/shell/apps.ts`：`AppId`、`APP`、`appOfView`、`defaultView`、`appKey`（localStorage 鍵加上 App）、`openInApp`、`takeHandoff`、`APP_NAMES`。
- `views.ts` 的 `loadView` 用 `appKey(VIEW_KEY)` 與 `defaultView(APP)`，存的畫面不屬於這個 App 就用預設的。
- `Sidebar` 只列這個 App 的主要畫面，下方「Apps」列出另外兩個 App（交接）。
- 快捷鍵不變（Alt＋Shift＋1／2／3／4），屬於別的 App 的就交接。
- 每個 App 只先載入自己一定會用到的（第 3 步）：畫面是 `shell/lazyViews.tsx` 的 `React.lazy`，屬於別的 App 的畫面不會在這個 App 打開，所以永遠不會下載。啟動時載入的程式從 2.1 MB 降到 1.1 MB（壓縮前；gzip 675 → 374 kB），三個 App 一樣：剩下的是 React、編輯器、Markdown、程式碼上色，以及每個 App 都要讀的資料（Desk 檔案、Excel、文獻庫的解析）。再往下切要把 `desk/file.ts`（它拉進 `draw.ts`、`sketch.ts`）、`sheet/model.ts`／`formula.ts`、`sheet/embedEdit.tsx` 的純資料部分與畫面分開，留到手機上量過再決定。
- 建置：`npm run dev:journal|desk|drawer`、`build:journal|desk|drawer`；Tauri 是 `src-tauri/apps/<app>.conf.json`（`productName`、`identifier`、視窗標題、深層連結 scheme、圖示），用 `tauri build --config` 疊在 `tauri.conf.json` 上。
- 發佈：三個安裝檔、三個 `latest.json`（Journal 沿用 `latest.json`，Desk、Drawer 是 `latest-desk.json`、`latest-drawer.json`），三個 App 的版本號一起改。Journal 的 productName 從 `banyan` 改成 `Banyan Journal`，安裝程式會裝到新的資料夾：舊的 `banyan` 要使用者自己解除安裝（資料在 `%APPDATA%\com.banyan`，不會被刪）。
- 三個 App 目前用同一個圖示；之後再各自設計。

## 5. 手機與平板

### 5.1 裝置分類

不要只看寬度判斷「是不是手機」。版面看寬度，互動看指標：

| 類別 | 判斷 | 版面 |
| --- | --- | --- |
| 手機 | 寬 < 560px | 單欄、底部分頁列、全螢幕對話框、檢閱器變成底部抽屜 |
| 平板直放／小平板 | 560–1100px | 側邊欄抽屜（760 以下）或可收合；Dock 單一群組；檢閱器蓋在右邊 |
| 平板橫放、接鍵盤 | ≥ 1100px | 跟桌面一樣 |
| 互動 | `touchOnly()`、`(hover: none)`、`pointerType === "pen"` | 觸控目標至少 44px、長按選單、觸控筆可以框選與畫 |

### 5.2 各 App 在手機、平板上的範圍

手機以「記錄、查看、整理」為主，平板做到完整編輯。

| App | 手機 | 平板 |
| --- | --- | --- |
| Journal | 日記與頁面完整編輯（鍵盤工具列、左右滑換天）；任務；行事曆改成清單（Agenda），長按→選日期排程；每天的白板查看、加便利貼、拍照；Card Library 單欄 | 完整；白板觸控筆 |
| Desk | 首頁、白板查看與加卡片；Dock 筆記與 Word 編輯；簡報播放與改文字；Excel 查看、改格子、排序篩選；Draw／Sketch／心智圖查看＋捏合；Tasks 一次一欄、左右滑換清單 | 完整；Draw／Sketch／心智圖捏合與觸控筆；Dock 分割 |
| Drawer | 查條目、看附件（PDF、電子書、影片）、劃記；用 DOI 或拍照新增 | 完整 |

### 5.3 共用的介面工作

1. **安全區與鍵盤**（安全區 12-01 做了；鍵盤還沒）：`viewport-fit=cover`＋`env(safe-area-inset-*)`（`tokens.css` 的變數）；`visualViewport` 讓編輯中的那一行不被鍵盤蓋住。
2. **手機的底部分頁列**（12-01 做了：`shell/TabBar.tsx`，More 打開側邊欄抽屜，打字時藏起來）：這個 App 的主要畫面＋搜尋，取代側邊欄抽屜的主要入口。
3. **編輯器鍵盤工具列**（12-01 做了：`editor/KeyboardBar.tsx`；圖片用 Upload 分頁；還沒在手機上用螢幕鍵盤試過）：貼在鍵盤上方，縮排／取消縮排、任務、核取方塊、`[[`、斜線選單、圖片、復原、收起鍵盤；pointerdown 時 preventDefault，指令走 `editorBus`。
4. **底部抽屜**（`ui/Sheet.tsx`）：手機上的檢閱器、右鍵選單、`WhenMenu` 從底部升起；`Menu` 在手機上自動換成它。
5. **手勢**（`shell/useSwipe`）：左右滑換天、換清單；從左緣滑出側邊欄；避開選取文字與捲動中的元素。
6. **觸控筆**：畫布上筆是工具、手指是平移與捏合；Draw／Sketch／心智圖接上 `wheelZoom.ts` 的捏合。
7. **長按與選字**：編輯中的文字上長按是系統選字，`longPress.ts` 不搶；改成選取後浮出的小工具列。
8. **拖曳**：補 `touch-action` 與長按才開始拖。
9. **觸控目標**：`(pointer: coarse)` 下至少 44px。

### 5.4 效能

- 每個 App 只載入自己的模組（第 4 節）；主程式現在 2 MB。
- `touchOnly()` 時不載 n-gram 模型（`zh-ngram` 5 MB＋`en-ngram` 4 MB），螢幕鍵盤有自己的預測。
- 白板、Card Library 在手機上用縮圖。

### 5.5 Android 要補的

已經做的（第 4 步）：Rust 在 Android 編譯（`cargo check --target aarch64-linux-android` 通過；updater、process 只在桌面版，權限分到 `capabilities/desktop.json`）；前端 `isNativeApp()`／`isMobileApp()`，Android 上藏起換資料夾、更新、Tailscale，匯出先提示「還不能」（不會默默失敗）；深層連結的 Android scheme（`apps/*.conf.json` 的 `deep-link.mobile`，host `open`）；`npm run <app> -- android init|dev|build`，三個 App 各一份 Android 專案（`gen/android-<app>`，執行時換到 `gen/android`）。

這台要先裝（使用者自己裝）：Android Studio（含 SDK Platform、SDK Build-Tools、Platform-Tools、NDK (Side by side)、Command-line Tools），設環境變數 `JAVA_HOME`（Android Studio 的 `jbr`）、`ANDROID_HOME`（`%LOCALAPPDATA%\Android\Sdk`）、`NDK_HOME`（`%ANDROID_HOME%\ndk\<版本>`），`rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`；手機開「開發人員選項」的 USB 偵錯。然後每個 App 一次 `npm run journal -- android init`。

這台的實際情況（12-01 第一次在 Pixel 8 上跑起來）：
- Android Studio 在 `D:\Android Studio`（`JAVA_HOME`＝`D:\Android Studio\jbr`）；SDK 在 `%LOCALAPPDATA%\Android\Sdk`；C 槽空間不夠，NDK 30 裝在 `D:\Android\sdk-extra\ndk\30.0.16248370`（`NDK_HOME`），Gradle 的快取用 `GRADLE_USER_HOME=D:\Android\gradle`。環境變數沒有寫進系統，每次在指令前設。
- Windows 要開「開發人員模式」，否則 Tauri 不能建立 `jniLibs` 的符號連結。
- 這裡連 services.gradle.org 很慢，`gen/android/gradle/wrapper/gradle-wrapper.properties` 加了 `networkTimeout=300000`。
- **`android dev` 不能用**：開發模式由 Tauri 在 Rust 裡代理 Vite，幾百個模組載到一百多個就卡住，畫面一直白的。改用 `npm run journal -- android build --debug --apk --target aarch64`（前端打包進 APK，不需要電腦和 Wi-Fi），再 `adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`。除錯：`adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`，用 Chrome 的 `chrome://inspect` 或 CDP。
- 登入 Vault：手機只找得到 `banyan.local`／`localhost:9300`（Tailscale 機器的清單是 `tailscale_peers` 指令，只有桌面版），這台的 Vault 只開在 `127.0.0.1:9300`，區網要經過 banyan-vault 的 `banyan-lan`（`http://192.168.1.108`，port 80）。Windows 的 Wi-Fi 要是「私人網路」（Banyan Vault 的防火牆規則只開私人網路），手機才連得進來；12-01 改成私人後登入成功。還沒做：Android 也在 Tailscale 上找 Vault（出門用）。
- 手機版面（第 5 步開始，12-01）：560px 以下頁面左邊距 60→28px，編輯器的把手只留拖曳鈕（「＋」藏起來，打 / 一樣能加區塊）；日記上方的換天列往上拉的距離跟著手機的上邊距，不再躲到頂端列底下；`#root`、登入畫面加安全區。
- Kotlin 的「Could not close incremental caches」是 Cargo 的套件在 C 槽、專案在 D 槽造成的警告，不影響建置。

還沒做的：

- Desk、Drawer 的 `tauri android init`（Journal 的已經有；`src-tauri/gen/android` 進 git；`npx tauri icon` 產生的 android 圖示這時要留著，CLAUDE.md 的品牌規則一起改）。
- `lib.rs`：`storage_set`、`tailscale_peers`、`export_save`、updater、`reveal` 用 `#[cfg(desktop)]`；`platform.ts` 加 `isMobileApp()`，`isDesktop()` 不再等於 `isTauri()`。
- 匯出用分享選單、匯入用系統檔案挑選器；「分享到 Banyan」（Journal：加到今天的日記；Drawer：新增條目或檔案）；相機用 `<input type="file" capture>`。
- 發佈：自己簽的 APK（GitHub Release），之後再考慮 Play 商店。

## 6. 階段

| 步驟 | 內容 | 完成的樣子 |
| --- | --- | --- |
| **1. 前端分成三個 App**（12-01 完成） | 第 4 節的 `apps.ts`、`loadView`、側邊欄、`navigate` 交接、網頁版的 `?app=` 交接 | 預覽用 `?app=journal|desk|drawer` 各自只看到自己的畫面，點別區的東西換到那個 App 並打開它 |
| **2. 桌面版三個執行檔**（12-01 完成，發佈流程還沒走過） | 建置指令（`dev:journal`…，Windows 上設 `VITE_APP` 不能靠 shell 語法）、Tauri 設定、共用資料夾與設定、深層連結＋單一執行個體、檔案監看與重新讀取、`prefs.json`、三個安裝檔與 updater | Windows 上裝三個 App，同時開著互相交接、改了對方看得到 |
| **3. 依 App 切程式**（12-01 完成） | 動態載入、跨 App 內容的唯讀元件 | 每個 App 的首次載入明顯變小 |
| **4. Android**（12-01：Journal 的除錯版 APK 在 Pixel 8 上能裝、能開；Desk、Drawer、Vault 登入、交接、平板還沒試） | 第 5.5 節；Vault 共用資料 | 三個 APK 在手機與平板上能裝、能登入 Vault、能交接 |
| **5. 手機版面**（12-01 開始：安全區、底部分頁列、手機頂端列、編輯器邊距、日記換天列） | 第 5.3 節 1–5、9；5.4 | 手機上順手地寫日記、管任務、看 Desk 與 Drawer |
| **6. 平板** | 第 5.3 節 6–8；5.2 的平板欄 | Android 平板當主力編輯 |
| **7. iOS** | 需要 Mac 與 Apple Developer 帳號 | 目前不排 |

每一步照 `Conventions.md`：純函式寫 Vitest；介面在預覽用 `resize_window`（mobile／tablet）＋觸控模擬先驗，再在 Android 手機與平板上走一遍（打字、中文輸入法、鍵盤升降、旋轉、深色、離線、交接）。

> 2026-12-02：加了第四個 App「Banyan Git」（Git 用戶端），只有桌面版（要執行本機的 git.exe），Android 與網頁版不顯示，`scripts/app.mjs` 不讓它跑 `android`。
