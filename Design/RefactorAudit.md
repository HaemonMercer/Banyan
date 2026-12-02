# 重構盤點（2026-11-30）

使用者：「重構整個桌面版的程式 重新理順流程 UI UX 確保每一個平台上的一致性」，選了「先盤點」；平台四個都要一致：Windows 桌面版（Tauri）、網頁版（Docker／Vault）、手機與平板寬度、網頁 Demo。盤點前的工作先提交成 `01d94ed`。

前端約 75,000 行（Desk 約 29,000、Editor 13,600、Drawer 11,900、Sheet 10,600），`App.tsx` 1,383 行。下面依「流程」「共用介面」「平台一致性」整理，最後是建議的順序。數字都是用 grep 量的，行號是 `01d94ed` 的。

## 1. 流程（App 外殼）

### 1.1 錯誤：Dock 分頁的刪除按鈕沒有作用

頂端列的刪除（`App.tsx:1229`）在 Desk 檔案時一律顯示（`deletable`），但 Dock 開著文件時 `target` 是 `{ kind: "doc" }`，`confirmDelete`（`App.tsx:716`）對 `doc` 直接回傳 false，按下去什麼都不會發生、也沒有提示。白板與 Tasks 分頁正常。

### 1.2 「打開某個東西」有七條路

把某種目標換成 `View` 的函式各寫一份，焦點也分成兩個狀態（`boardFocus`、`fileFocus`）：`openTarget`（側邊欄）、`openCardRef`（白板卡片）、`openGraphTarget`（關聯圖）、`openTaskWidget`（Tasks 視窗）、`openSearchHit`（搜尋）、`OPEN_PAGE_EVENT`（連結）、`CardLibrary` 的 `onOpenCard`。同一種目標在不同地方的行為不一樣，例如日記：`openDay` 會保留白板分頁，其他幾條不會。

建議：`shell/nav.ts` 定義一個 `Location`（含要選取的卡片、Drawer 的備註等焦點），App 只有一個 `open(loc)`；焦點成為 `View` 的一部分，上一頁／下一頁也帶著它。

### 1.3 刪除有三種做法

- 側邊欄、白板卡片：`askDelete`，正開著才離開畫面。
- 頂端列：一律先離開（日記、頁面回行事曆，檔案回 Desk 首頁）。
- Desk 首頁群選：在 JSX 裡另寫一個 `window.confirm`。

而且都寫「This can't be undone」，但 Card Library 的刪除有 Undo、版本歷史也還在。建議一個 `deleteTargets(targets)`：App 自己的確認框、刪完出現 Undo（內容還在記憶體裡）。

### 1.4 App.tsx 做太多事

同一個元件裡有：資料來源與 Vault 模式、同步、連結改寫、範本、版本歷史面板、快捷鍵、頂端列、所有畫面的路由。另外：

- 「用不重複的名稱新增 Desk 檔案」寫了三次（`addDayCardsToDesk`、`addAnnotsToDesk`、`addPicksToDesk`）。
- 讀存起來的畫面寫了兩次（`loadView`、`openDesk` 讀 `DESK_LAST_KEY`）。
- 標題、圖示、`page-*` class、分頁切換（`DeskSwitch`／`DrawerSwitch`／`DaySwitch`）、能不能刪、有沒有版本歷史，各是一串三元運算。

建議拆成：`useAppData`（stores、Vault 模式、同步）、`useLinkRewrite`、`TopBar`、`HistoryPanel`，畫面種類用一張表（標題、圖示、版面 class、分頁、能力）。

## 2. 共用介面

| 項目 | 現況 |
|---|---|
| 選單、挑選器元件 | 約 38 個各自寫（Editor 6 個、DrawView 4 個、Dock 4 個、Whiteboard 4 個…），只有 3 個檔案用 `drawer/ui.tsx` 的 `Menu` |
| 選單容器的 CSS class | 30 種（`.block-menu`、`.board-menu`、`.dc-menu`、`.dr-menu`、`.sv-pop`、`.tasks-pop`…） |
| 對話框外框 | 6 種（`.modal`、`.dr-dialog`、`.cards-dialog-backdrop`、`.search-dialog`、`.vh-scrim`、`.al-overlay`） |
| 按鈕基本 class | 12 種（`.icon-btn`、`.dr-btn`、`.sv-btn`、`.dc-tbtn`、`.set-btn`、`.cl-btn`…） |
| 原生 `confirm`／`alert`／`prompt` | 10 個檔案、23 處；樣子和 App 不一樣，桌面版是系統對話框 |
| Esc 關閉 | 42 個檔案各自處理（CardsDialog 與 FilterChip 還要靠 `defaultPrevented` 協調） |
| 字級 | 52 種值 |
| 圓角 | 12 種以上（1–12px、999px） |
| z-index | 1 到 9000 隨意取，1000 用了 13 次 |
| 深色模式 | 12 個 CSS 檔沒有任何深色規則；多數用變數，但有寫死的（例如 `drawer.css:1079` 的 `background: #fff`） |

建議做一組基本元件（放在 `src/ui/`）：`Popover`（portal、定位、點外面與 Esc 關閉、事件不往白板冒泡）、`Menu`／`MenuItem`、`Dialog`（照 `CardsDialog` 擋住所有事件）、`confirmDialog()`、`Toast`（含 Undo）、`Button`；再加設計變數：`--radius-*`、`--fs-*`、z-index 層級（畫布 < 浮動列 < 選單 < 對話框 < 提示）。之後一區一區把選單換過去。

## 3. 平台一致性

### 3.1 拖檔案進來只有桌面版能用

編輯器（`Editor.tsx:1071`）、白板（`Whiteboard.tsx:1689`）、Drawer（`DrawerView.tsx:600`）只接 Tauri 的 `onDragDropEvent`，沒有 HTML5 `drop`。Docker 版、Vault 網頁版、Demo 拖檔案進來完全沒反應。

建議：`useFileDrop(onFiles)`。桌面版給路徑（`import_media`），網頁版給 `File`（`save_media`），兩邊進同一個處理函式。

### 3.2 觸控

- 13 個檔案有右鍵選單，只有白板有長按。手機、平板打不開編輯器、Dock、Excel、Drawer 的右鍵選單。
- 14 個 CSS 檔有「平常透明、滑過才出現」的按鈕，只有 3 個（側邊欄、日記、Card Library）有 `(hover: none)` 的規則。CLAUDE.md 寫觸控時一直顯示，實際上編輯器的區塊把手、白板、Desk、Excel 的這類按鈕在觸控裝置上看不到。

建議：共用的 `useLongPress` → 和右鍵同一個選單；滑過才出現的按鈕統一用一個 class（例如 `.reveal`），由一條 `(hover: none)` 規則處理。

### 3.3 斷點

文件寫 760／560px，實際有 11 種（320、500、560、640、680、720、760、900、1100、1101、1440）。建議收成三個：手機 560、窄 760、寬 1100；Dock 文件照舊看文件區寬度（`useNarrowArea`）。

### 3.4 平台判斷分散

`isTauri()` 13 處、`WEB` 15 處、`hasBackend()` 15 處、`DEMO` 3 處，各畫面自己決定要不要顯示某個功能。建議 `shell/platform.ts` 一個能力物件（`fileDrop`、`nativeExport`、`chooseStorage`、`updates`、`revealInExplorer`…），介面只看能力；這樣也能在 Demo、測試裡切換平台。

## 4. 建議順序

1. **修 1.1**（一行）。
2. **平台**：`platform.ts`、`useFileDrop`（網頁版可以拖檔案）、長按、`.reveal`。使用者最有感，範圍小。
3. **基本元件**：`Popover`、`Menu`、`Dialog`、`confirmDialog`、`Toast`；先換掉 23 個原生對話框，刪除改成有 Undo（1.3）。
4. **導覽**：`Location`＋`open()`（1.2）、拆 App.tsx（1.4）。
5. **設計變數**：圓角、字級、z-index、斷點、深色模式寫死的顏色。
6. **一區一區換選單**：Editor → Desk（Dock、Whiteboard、DrawView、SlideDeck）→ Sheet → Drawer。

每一步獨立提交、跑 `npm test` 與 `tsc`，介面的改變用預覽（寬、760、375、深色）截圖確認；桌面版才有的部分（拖檔案、系統對話框）要在 `npm run tauri dev` 裡試。

## 5. 進度

- **2026-11-30 第 1、2 步**：
  - 1.1 修好：Desk 檔案的刪除按鈕刪整個檔案（Dock 開著文件時也一樣）。
  - 3.1 `shell/fileDrop.ts` 的 `useFileDrop`：編輯器、白板、Drawer 改用它，網頁版可以拖檔案進來；`installDropGuard` 擋掉放在空白處的檔案。
  - 3.2 `shell/longPress.ts`（長按＝右鍵，4 個測試）；`shell.css` 一條 `(hover: none)` 規則涵蓋 20 種滑過才出現的按鈕。
  - 3.4 `shell/platform.ts`：`isDesktop()`、`WEB`、`DEMO`、`touchOnly()`；原本的 `isTauri()` 都改用它（`backend.ts` 自己除外）。
  - 還沒做：3.3 斷點（放到第 5 步設計變數一起做）。
- **2026-11-30 第 3 步**：
  - `src/ui/dialogs.tsx`＋`ui.css`：`confirmDialog`／`alertDialog`／`promptDialog`／`toast`、`<UiHost />`（6 個測試）；23 個原生 `confirm`／`alert`／`prompt` 全部換掉。
  - 1.3 刪除：`deleteTargets` 取代 `confirmDelete`／`askDelete`／頂端列／Desk 首頁群選四種寫法；內容在記憶體裡就不問、給 Undo，否則用確認框。白板的 `onDeleteRef` 可以是非同步。
  - Card Library 自己的提示改用 `toast`（拿掉 `.jc-toast`）。
  - 還沒做：`Popover`／`Menu`（選單 38 個）放到第 6 步一區一區換時一起做，先做出來沒有人用。
- **2026-11-30 第 4 步**：
  - 1.2 導覽：`shell/views.ts`（`View`、`parseView`、`savedView`、`viewOf…` 七個入口換成畫面、`viewTitle`、`pageClass`…，10 個測試）。要選取的卡片放進畫面（`card`），拿掉 `boardFocus`／`fileFocus`；上一頁也會再選一次。Drawer 的 `drawerFocus` 留著（Drawer 自己的狀態，要 `stamp` 才能點同一個備註兩次）。
  - 1.4 App.tsx 1,383 → 1,166 行：`useHistoryNav`／`useToday` 到 `shell/useHistoryNav.ts`，頂端列到 `shell/TopBar.tsx`，標題、圖示、版面 class 的三元運算換成 `views.ts`，三個「新增 Desk 檔案」合成 `putInDeskFile`，`openDesk` 用 `parseView`。
  - 還沒做：`useAppData`（stores、Vault、同步）與 `useLinkRewrite` 還在 App 裡；它們和其他狀態綁很緊，拆開的風險比好處大，等第 6 步碰到再說。
- **2026-11-30 第 5 步**：
  - `src/ui/tokens.css`：字級（10–15px 六級）、圓角（4／6／8／10／12、pill）、圖層十層。字級 539 處、圓角 398 處換成變數；半號（11.5、12.5、13.5、14.5px）併到大一號、3／5／7／9／11px 的圓角併到旁邊那一級（差 0.5–1px）。16px 以上的字（標題、圖示）、1–2px 與 14px 以上的圓角、50% 不動。
  - 圖層：portal 到 body 的選單有的在 30–61（低於對話框外框 50、窄視窗的側邊欄 40），全部改成 `--z-popover`；對話框外框改成 `--z-modal`（500），比選單低、比側邊欄高，對話框裡打開的選單才在上面。拖曳的影子（原本 20–2000）與框選框（15–50，Card Library 的對話框裡會被蓋住）一律 `--z-drag`。
  - 斷點：720、720、640 併到 760；900、1100、1440 是刻意的版面階段，留著並寫進 tokens.css；shell/library.css 的是 container query，不算。
  - 深色模式：寫死的淺色背景都是刻意的（投影片、紙張、範本縮圖、Draw 卡片與匯出一樣是淺色、取色器的漸層、主題縮圖），Excel 尋找的醒目提示本來就有深色規則，沒有要改的。
- **2026-11-30 第 6 步**：
  - 盤點時以為 38 個選單各長各的，細看是外觀早就共用 editor.css 的 `.popover`；不一樣的是行為：每個都自己寫「量大小、推回視窗」與「點外面、Esc 關掉」，Esc 有的往下傳（同時關掉對話框、結束編輯）、有的不傳，只有幾個在捲動、失去焦點時關，子選單各自用 class 判斷。
  - `src/ui/popover.ts`：`usePopoverClose`（一疊開著的選單：子選單裡按下不關母選單、Esc 只關最上層而且不往下傳、確認框開著時不搶 Esc）與 `useMenuPosition`（7 個測試）；`src/ui/Menu.tsx` 的 `Menu`／`MenuRow`，Drawer 的選單改成它。
  - 換掉 25 處自己寫的關選單：Editor（區塊、任務、日期選單，表格右鍵選單、程式碼語言）、Desk（Format 的下拉與浮動色盤、Dock 的新增、清單右鍵、匯出、外觀、分頁右鍵、投影片縮圖右鍵、Tasks 清單、Add to Desk、白板的 Insert、送到 Dock、兩個挑選器、右鍵選單、樣式列）、Card Library 的篩選、Drawer 標註的 Add to Desk、Excel（浮動選單、嵌入表格的設定、樞紐分析欄位）。行為的改變：Editor 的選單按 Esc 不會再連編輯一起結束；樞紐分析的欄位選單、白板的 Insert 也能按 Esc 關。
  - 沒換的：Editor 的斜線選單與連結選單（跟著游標、由編輯器的按鍵控制）、Draw 的圖層面板（是面板）、字預測列、Excel 點外面存檔（不是選單）。
  - 1.4 剩下的 `useAppData`／`useLinkRewrite` 仍在 App.tsx（見第 4 步）。

## 6. 對照設計規範 3.5 的缺口（2026-12-01）

使用者要求把現有的類型對照 `DesignGuide.md` 3.5「每種類型必須有的功能」。方法：grep 各畫面的按鍵、事件與 import，缺的再讀程式碼確認；**沒有實際操作**，觸控、Esc、Demo、深色模式沒有逐一檢查。做完一項就從這裡劃掉、寫進 Features.md。

### 6.1 基準（A）的缺口

| # | 缺什麼 | 哪裡 | 現況 |
|---|---|---|---|
| A1 | Alt＋F 搜尋不到內容 | Desk 白板的卡片、每天的白板、Excel、Draw／Sketch、Tasks 看板、Drawer 的條目與檔案 | `search.ts` 的 `localSearch` 只找名稱、日記、頁面、Dock 的筆記／Word／簡報（Drawer 有自己的搜尋框，但 Alt＋F 找不到） |
| A2 | 沒有版本歷史 | 每天的白板、Drawer 文獻庫 | `data.rs` 的 `history_path` 只允許 `journals`／`pages`／`desk`，App 只有這三個 `VersionLog` |
| A3 | 沒有 Ctrl＋Z 復原 | Drawer（條目欄位、收藏、標籤、檔案庫的搬移與改名）、行事曆（拖到別天、改時間）、Desk 首頁（改名） | 只有刪除有確認框或 Undo；行事曆改的是日記本體，只能到日記裡復原 |
| A4 | 沒有右鍵選單 | 編輯器頁的區塊（只有把手選單、表格、任務符號有）、Tasks 看板的卡片與清單、Card Library 的卡片、行事曆的項目 | 這些地方右鍵是瀏覽器的選單，長按也沒有東西 |
| A5 | 不能複製貼上 | Tasks 看板的卡片、Card Library 的卡片（不能複製後貼到白板）、Desk 首頁的檔案（沒有複製／製作副本）、行事曆的項目 | 只能經 Add to Desk 或手動重做 |
| A6 | 不能加進收藏與最近 | 每天的白板、Drawer 的條目與檔案 | `nav.ts` 的 `NavTarget` 只有 `day`／`page`／`file`／`doc` |
| A7 | 快捷鍵說明不完整 | Draw／Sketch、Excel、簡報、Tasks 看板、Drawer、Card Library、行事曆 | `shortcuts.ts` 的說明只有 Navigate、Interface、Dock、Whiteboard、Editing 五組，這些畫面自己的按鍵（例如 Ctrl＋A、Delete、方向鍵）沒寫 |

### 6.2 原型（B）「●」的缺口

| # | 缺什麼 | 哪裡 | 現況 |
|---|---|---|---|
| B1 | 尋找取代 | 簡報 | Word 有 `DocFind`、Excel 有尋找取代，簡報沒有 |
| B2 | 匯出成檔案 | Desk 白板、每天的白板（心智圖同） | 只有「Copy as image」（`snapItems`／`copyPng`），不能存成 PNG／SVG／PDF；Draw／Sketch 有完整匯出 |
| B3 | 引用文獻 | Excel（文件）；Draw／Sketch 的圖形、Tasks 看板的卡片 | 只有白板卡片（`Card.cites`）與 Markdown 文件（`[[@引用鍵]]`）能引用 |
| B4 | 垃圾桶 | Desk 首頁（資料庫原型） | 刪除檔案經 `deleteTargets` 給 Undo，提示消失後就找不回來（只剩版本歷史的檔案） |

「○」（內容適用時）沒有列：例如編輯器頁的 Ctrl＋F、Draw／Sketch 的範本，等有需要再評估。

### 6.3 依內容（C）

沒有發現明顯的缺口：日期、任務、引用、圖片、標籤、改名、嵌入、樣式都已經接上對應的全域功能。B3 補上之後，Excel 與 Draw 的引用也要進 `buildGraph`。

### 6.4 建議順序

1. **A7 快捷鍵說明**：只改 `shortcuts.ts`，最小。
2. **A1 搜尋**：`localSearch` 加白板卡片文字、每天的白板、Excel 格子、Draw 文字、Tasks 卡片、Drawer（條目標題、作者、備註、檔名）；結果用 `viewOfSearch` 打開到那張卡片／那一格。
3. **A4、A5 Tasks 看板與 Card Library 的右鍵選單、複製貼上**（看板卡片 JSON；Card Library 複製成參照卡片，貼到白板就是 `daycard`）。
4. **B1 簡報的尋找取代**（沿用 `DocFind`）。
5. **A2 每天的白板的版本歷史**（`history_path` 加 `dayboards`、`onSaved`、`Preview.tsx` 用 `Whiteboard`）。
6. **A3 Drawer 的復原**（`onModify` 記前後的文獻庫，像 `SheetView` 的 `modify`）。
7. **A6 收藏**（`NavTarget` 加 `dayboard`、`drawer`）、**B2 白板匯出**、**B4 Desk 首頁的垃圾桶**、**A3 行事曆的復原**、**B3 引用**：範圍較大，做之前先跟使用者確認要不要。
