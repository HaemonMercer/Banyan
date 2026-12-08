# Banyan 設計規範

> 新增或修改任何功能前先讀這份。它規定**做出來的東西要長什麼樣、怎麼互動、資料怎麼放**。新功能必須符合；真的不符合時，先跟使用者討論，同意後改這份文件再動手。
>
> 分工：「怎麼寫程式、測試、提交」在 [Conventions.md](Conventions.md)；各模組的檔案、函式、資料格式在 [CLAUDE.md](../CLAUDE.md)；已實作的功能在 [Features.md](Features.md)；Office 功能對照在 [OfficeParity.md](OfficeParity.md)；手機與平板的路線在 [Mobile.md](Mobile.md)；行事曆接 Google 日曆的規劃在 [Calendar.md](Calendar.md)。這份只寫跨模組都要遵守的設計規則，盡量不重複上面的細節。
>
> 根據 2026-12-01 的程式整理（重構第 1–6 步之後，見 [RefactorAudit.md](RefactorAudit.md)）。

---

## 1. 產品原則

1. **使用者的資料是本體，Banyan 只是看它的方式。** 文件存成人讀得懂的 Markdown／JSON，放在使用者選的資料夾。編輯只改必要的行，不重新序列化；刪除能復原；同步時「這裡沒有」不能變成「刪掉」。
2. **參照，不複製。** 同一個東西只存一份，其他地方放參照：日記卡片放到 Desk 是 `daycard`、文獻是 `[[@引用鍵]]`、Excel 的表格嵌入是 `![[檔案/標題#^id]]`、附件指向檔案庫的那一筆、樣式是 `data-style`／`data-cs` 名稱。新功能要「把 A 放到 B」時，先想參照怎麼做。
3. **參考成熟的軟體，但只有一種 Banyan 的外觀。** 功能照著好用的軟體做（下表），介面一律用 Banyan 現有的四種畫面原型（第 3 節），不照搬別人的版面。

   | 區域 | 功能參考 | 外觀 |
   |---|---|---|
   | 區塊編輯器、頁面、嵌入 | Notion、Logseq | 編輯器頁 |
   | 白板、心智圖、Draw、Sketch | Miro、XMind、draw.io、Figma | 畫布（白板） |
   | Word、簡報、Excel | Pages、Keynote、Numbers | 文件（iWork） |
   | Drawer、Desk 首頁、Card Library | Zotero、Finder | 資料庫（三欄） |
   | Dock 分割、Tasks 看板、版本歷史 | VS Code、Trello、Google Docs | 沿用所在的原型 |
   | Banyan Git | GitHub Desktop（簡單）、Fork（功能）、多帳號 | 資料庫（三欄）＋上方工具列 |

4. **簡單優先：不要一個功能一顆按鈕。** 新的東西放進既有的入口：白板的 Insert ▾（`INSERTS`）、斜線選單、右鍵選單、樣式列的面板、`⋯` 更多選單、快捷鍵說明（Ctrl＋/）。工具列只放圖示，名稱放 tooltip；不加常駐的提示文字。
5. **一個動作，一條路。** 打開東西一律 `viewOf…` → `navigate`；刪除一律 `deleteTargets`；放進 Desk 一律 `putInDeskFile`／`placeJournalCards`；改連結一律 `rewriteLinks`。新功能要加入口時，加一個 `viewOf…`／用既有的函式，不要在元件裡另寫一份。
6. **四個平台同一套。** Windows 桌面版、網頁版（Docker／Vault）、手機與平板（Android App）、網頁 Demo 看到的介面與行為一樣；平台差異只在 `shell/platform.ts` 判斷，做不到的功能藏起來，不做成另一套。**例外：Banyan Git 只有桌面版**（要執行本機的 git.exe；使用者 2026-12-02 決定），網頁版與 Android 不顯示它（`apps.ts` 的 `gitAvailable`／`availableApps`），Demo 用示範儲存庫。
7. **四個 App，一份程式。** Banyan 分成 Journal、Desk、Drawer 三個獨立 App（使用者 2026-12-01 決定，見 `Mobile.md`），2026-12-02 加上第四個 Git（使用者：「在桌面端增加個全新獨立的功能 Git 的客戶端」），同一份程式碼依 `shell/apps.ts` 的 `APP` 建置。**桌面版（Windows、macOS）是整合版**（使用者 2026-12-05：「桌面端為整合所有軟件的功能」）：一個 Banyan 有四區的全部功能、不交接（`INTEGRATED`、`hasApp`），分開的 App 只剩 Android 與網頁版。Git 不讀寫使用者的資料夾（儲存庫在別處，設定存在本機的 `git.json`），所以不進 Vault 同步、版本歷史與 Alt＋F 搜尋。Git 的指令一律不收畫面傳來的任意參數，**例外只有儲存庫右邊的命令列**（使用者 2026-12-02：「在右邊增加一個可摺疊的命令行空間」，選了「只有 git 指令」；`GitTerminal.tsx`＋Rust `git_cli`）：使用者自己打的參數原樣交給 git.exe（不經過 shell、工作目錄固定是儲存庫、不能互動），不要把這條路給程式內部的功能用。每個 App 讀全部資料、照常顯示別區的內容（唯讀），打開或編輯別區的東西一律經 `navigate` → `openInApp` 交給那個 App，不在這裡另做一份編輯介面。

---

## 2. 資訊架構

### 2.1 主要區域

| 區域 | App | 畫面（`views.ts` 的 `View`） | 切換 | 分頁（Alt＋D 輪流） |
|---|---|---|---|---|
| Journal／行事曆 | Journal | `day`、`page`、`bujo`（行事曆） | Alt＋Shift＋1、Alt＋T 今天 | 日記：Journal／Board |
| Desk | Desk | `desk`（首頁）、`file` | Alt＋Shift＋2 | 檔案：Board／Dock／Tasks |
| Drawer | Drawer | `drawer`（有 `item`＝那個條目的白板，文獻庫連按兩下條目） | Alt＋Shift＋3 | Library／Files／Graph |
| Card Library | Journal | `cards`（`tab: "catalogs"`＝所有 Catalog；有 `catalog`＝那個 Catalog 的白板） | Alt＋Shift＋4 | Cards／Catalogs |
| Git（只有桌面版） | Git | `git`（沒有 `repo`＝首頁，照 Desk 首頁；有 `repo` 是那個儲存庫） | Alt＋Shift＋5（在儲存庫裡＝回首頁） | 儲存庫：Changes／History／Tasks |

設定、搜尋、版本歷史、收藏與最近每個 App 都有。切換到別的 App 的畫面就是交接（`openInApp`）。

- **桌面版的底部頁面列**（使用者 12-01：「桌面端改成 DaVinci 的 UI，Drawer Desk Journal 變成下方的 Bar」）：參考 DaVinci Resolve 的 page bar，`shell/PageBar.tsx` 橫跨整個視窗寬：左邊品牌、中間的 App（Journal、Desk、Drawer，桌面版還有 Git；圖示＋名稱，現在這個用 `--ed-accent` 亮起來，點別的就是交接）、右邊搜尋、快捷鍵、設定。所以 561px 以上側邊欄不再列「Apps」與設定（只留這個 App 的主要畫面、收藏、最近）。側邊欄上方原本的 App 名稱改成使用者（使用者 12-01：「把 Banyan Journal 改成用戶，點擊後出現用戶資料」；`shell/UserMenu.tsx`：頭像＋Vault 帳號，沒登入是 Local；點了是使用者資料卡）。高度是 `--pagebar-h`（560px 以下是 0、換成手機的 `TabBar`），**固定在視窗底部的東西（提示、Undo、格式列、輸入法標記）一律加上 `var(--pagebar-h)`**，不要蓋住它。

- **新功能先決定它屬於哪一個 App、哪一區、是哪一個畫面的哪一個分頁。** 新的 `View` 要在 `apps.ts` 的 `appOfView` 指定 App。 優先做成既有畫面裡的東西（白板上的一種卡片、Dock 的一種文件、Drawer 的一種範圍），最後才考慮新的 `View`。
- 新的 `View` 要同時處理：`parseView`／`savedView`（存起來能讀回）、`viewTitle`、`pageClass`、`vaultDocOf`、頂端列的標題與圖示、上一頁／下一頁、側邊欄的收藏與最近（`NavTarget`）、搜尋結果（`viewOfSearch`）。
- 「要選取的東西」是畫面的一部分（`View.card`），不另外存焦點狀態，上一頁回來時會再選一次。

### 2.2 全域入口（不要另做一份）

| 需要 | 用 |
|---|---|
| 搜尋 | Alt＋F `SearchDialog` |
| 今天的待辦／任務 | 頂端列的 Tasks（`TasksButton`）、日記的 `DayAgenda` |
| 新卡片 | Card Library 的 `+ Card`（`newCardToday`） |
| 插入圖片 | `pickImages()`（Upload／Drawer／Attachments／By URL） |
| 插入 Excel 表格或圖表 | `pickSheetObject()` |
| 範本 | 頁面 `Template/…`；Dock 文件 `docTemplates.ts`；Desk 檔案 `deskTemplates.ts`；選擇器都是 `TemplateGallery` |
| 版本歷史 | 頂端列的歷史面板（`VersionLog`） |
| 設定 | `Settings.tsx`，一區一個標題 |

---

## 3. 畫面原型

新畫面先選一個原型套用；沒有適合的，跟使用者討論後再在這裡加一種。

### 3.1 編輯器頁（日記、頁面、筆記）

- 內容置中、最大寬度固定；區塊左邊滑過出現把手（觸控時編輯中的那一塊才顯示）。
- 父區塊和子區塊是一個整體（2026-12-08）：選取、拖曳、複製、刪除都連子區塊一起，選取畫成連續的一整塊；有子項目的清單項目在把手左邊有收合的三角形（收合只是畫面，不寫進 Markdown）；在項目下面按 Enter 打的字留在項目裡、對齊項目的文字。
- 所見即所得，原始碼仍是 Markdown。行內格式：選取文字後的浮動工具列與 Ctrl 快捷鍵；區塊：斜線選單、把手選單。
- 擴充語法（`[[ ]]`、`![[ ]]`、任務 `{ }`、`WhenChip`）只在顯示時換成元件。

### 3.2 畫布（白板、每天的白板、心智圖、Draw、Sketch、白板上的 Excel）

- 點狀背景 `.board`；左上工具列 `board-toolbar`（只有圖示 `bt-icon`）；新增東西在 Insert ▾。
- 選了東西時下方置中出現樣式列（`.mm-bar`：`CardStyleBar`、`TableStyleBar`、`DrawStyleBar`）；**不加側邊面板**（Draw 的圖層面板是唯一例外）。
- 右鍵選單：兩三行文字＋一排圖示＋Fit；右下角縮放 `board-zoom`。
- 自由擺放的東西一律接輔助對齊（`src/align/`），兩指捏合與 Ctrl＋滾輪縮放。
- 大型物件（圖表、表格、Draw）在白板上是預覽，編輯打開 `CardEditor`／`DrawEditor`，或像表格一樣就地進入 live 模式。

### 3.3 文件（Dock 的 Word、簡報、Excel，參考 Apple iWork）

- **下方樣式列（像 Sketch，2026-12-07 使用者：「將 Dock 的文件、簡報等等變成 Sketch 的操作方式」「我想要下方的 Bar」）**：和畫布同一個 `.mm-bar`，浮在文件區下方中央、跟著選取的東西換內容——文字（筆記、Word、簡報：`DocStyleBar.tsx` 的 `TextBar`）、Word 沒在編輯是紙張、簡報是投影片或物件（`SlideCanvas.tsx` 的 `BoxBar`）、Excel 是格子或圖表（`CellStyleBar`，和白板上的表格同一條）。**所有設定都在樣式列上，沒有右邊的檢閱器**（2026-12-07 使用者：「請你完全刪除 並將所有的功能遷移到新的形式」）：常用的是按鈕與清單選單（`BarPop list`），一段一段的設定是往上打開的面板（`BarPop panel`：寬 300px、可以捲、高度到文件區頂端，裡面照舊用 `Section`／`Field`／`ColorPill`；同一條列同時只開一個，點外面或 Esc 關掉）——文字的 Styles、Layout，Word 的 Document，簡報的 Slide、Animate、Document、物件的 Style、Arrange、母片，嵌入表格的 Style／Text／Layout／Pivot，Excel 的 Table／Cell／Text／Organize／Chart。改東西的規則共用（`textTools`、`pickParaStyle`），不要另寫一份。放不下時用 `barFit.ts` 一層一層藏（`bar-opt1`／`bar-opt2`），藏的必須是面板裡也有的；面板的按鈕本身不藏。新的文件種類也要有樣式列，新的設定加進它的面板。
- 上方工具列：圖示在上、名稱在下（`DocChrome.tsx` 的 `Toolbar`／`TBtn`／`TMenu`），窄的時候只留圖示（`useNarrowArea`）。
- 不要再做右邊一欄的設定（以前的 Format／Document／Animate 檢閱器、Excel 的 Format／Organize 都拿掉了）。左右欄只剩大綱、縮圖、文件清單這類導覽，可摺疊（`CollapseBtn`）。間距（行距、段前段後、換行處、字距）在樣式列的 Spacing。
- 有標籤的顏色設定用 `ColorPill`；所有色盤下方有 `CustomColor`。
- 文件的整份設定（版面、主題、母片）存在 `DockDoc` 自己的欄位，不寫進 Markdown。
- 新的文件種類先在 `Design/OfficeParity.md` 對照 Office 該有的功能。
- **所有 Dock 文件同一套操作**（`docOps.ts`，2026-12-07）：
  - 復原歷史跟著文件（`useKeptRef(docHistoryKey(文件 id, 部分))`），換分頁、分割視窗重掛都還在；不要把歷史只放在元件的 ref 裡。
  - 縮放：工具列一律用 `DocChrome.tsx` 的 `ZoomMenu`，級距 `ZOOM_STEPS`，每份文件記住自己的（`useDocZoom`）。Draw／Sketch 是畫布，照畫布的縮放。
  - 共同快捷鍵 Ctrl＋F 尋找、Ctrl＋H 取代、Ctrl＋P 列印、Ctrl＋=／−／0 縮放、Shift＋1 符合畫面：由 `DocPane` 的 `useDocCommandRouter` 統一接、只交給焦點所在的那份（`ownsKeys`），文件用 `useDocCommands` 登記怎麼做，不要自己在 window 上再接一次。Excel 照試算表的習慣：Ctrl＋D 是向下填滿、選了整列整欄時 Ctrl＋− 是刪除（`zoomOut` 回傳 false 讓給它）。
  - 尋找取代：文字類（筆記、Word、簡報）共用 `DocFind`，Excel 用自己的 `FindBar`；再按一次 Ctrl＋F 把焦點放回尋找欄（`focus` 計數）。
  - 每種文件都能列印／存成 PDF（匯出選單的 Print or Save as PDF…）。
  - 刪除文件、資料夾、表格、工作表不問，給 Undo（`toast`；文件用 `restoreDocs` 放回原位）；文件清單 Ctrl＋D 製作副本（`duplicateDocs`）。

### 3.4 資料庫（Drawer、Desk 首頁、Card Library）

- 三欄：左欄範圍（All／Recent／Unfiled／Trash／資料夾樹／標籤）、中間清單或縮圖、右欄選取項目的資料（`drawer.css` 的 `.dr-*`、`drawer/ui.tsx`）。1100px 變兩欄、760px 一欄。
- 清單可框選（`boxSelect`）、Shift／Ctrl 多選；多選時右欄變成批次操作。
- 資料流固定：收集 → 搜尋 → 篩選 → 排序（例：`gatherCards`→`filterCards`→`applyLibraryFilter`→`sortCards`），每一步是純函式。
- 刪除先進垃圾桶（記 `trashedAt`，定期清理），不直接刪。

### 3.5 每種類型必須有的功能

功能分三層：**所有類型都必須有**（基準）→ **同一種原型必須有** → **依內容才需要**。新類型（新的卡片、Dock 文件、畫面）上線前，基準與它所屬原型的「●」要全部做到；做不到的要在 Features.md 的「已知限制」寫明原因，並跟使用者確認。

#### A. 基準：所有類型都必須有

| 功能 | 規則 |
|---|---|
| 自動存檔 | 改了就存（`useDocs`），沒有「儲存」按鈕；存檔失敗要提示 |
| 復原／重做 | Ctrl＋Z／Ctrl＋Y（Ctrl＋Shift＋Z）；每個改資料的操作都進復原歷史，一個動作復原一次 |
| 刪除可復原 | 給 Undo（`toast`／`deleteTargets`）或進垃圾桶；不能復原的才用確認框 |
| 複製、剪下、貼上 | 在同一種類型裡完整保留（JSON／Markdown）；貼到別的 App 至少有純文字（能畫成圖的另有圖片） |
| 選取 | 點選、Shift／Ctrl 多選、Ctrl＋A 全選、Delete／Backspace 刪除選取的 |
| 右鍵選單 | 對選取的東西有右鍵選單，長按也能開 |
| Esc | 一層一層退出（選單 → 編輯 → 選取） |
| 打開與回來 | 有自己的 `View`（或屬於某個 `View`）、能被 `[[連結]]` 或卡片參照打開、能加進收藏與最近、上一頁回得來 |
| 搜尋 | Alt＋F 的搜尋找得到它的文字內容（`search.ts`） |
| 版本歷史 | 存成文件的類型都有，預覽用真正的元件（`Preview.tsx`） |
| 同步 | 加進 Vault 同步與索引摘要（第 8 節第 6 點）；離線、沒讀進來時不會變成空白 |
| 平台 | 淺色／深色、寬／760px／375px、觸控、桌面版／網頁版／Demo 都能用 |
| 快捷鍵說明 | 這個類型自己的快捷鍵寫進 Ctrl＋/ |

#### B. 依原型必須有的功能

● 必須有　○ 內容適用時要有　— 不要做

| 功能 | 編輯器頁 | 畫布 | 文件 | 資料庫 |
|---|:-:|:-:|:-:|:-:|
| 斜線選單、Markdown 快捷輸入 | ● | — | ● | — |
| 行內格式（粗斜體、連結、顏色） | ● | ○ 文字卡片 | ● | — |
| `[[連結]]`、`![[嵌入]]`、反向連結 | ● | ○ 卡片參照 | ● | — |
| 輔助打字、字預測 | ● | ● 打字的地方 | ● | ● 輸入框 |
| 插入圖片（`pickImages`）、拖檔案進來（`useFileDrop`） | ● | ● | ● | ● 檔案 |
| 拖曳搬動（區塊／物件／項目） | ● 區塊 | ● | ● | ● 到資料夾、收藏 |
| Insert ▾ 加入新東西 | — | ● | ● 工具列 | — |
| 平移、縮放（Ctrl＋滾輪、捏合、Fit） | — | ● | ● 紙張、投影片、表格 | — |
| 框選 | ○ 區塊 | ● | ○ 物件 | ● |
| 輔助對齊（`src/align/`） | — | ● | ● 自由擺放的物件 | — |
| 下方樣式列（`.mm-bar`） | — | ● | — | — |
| 工具列（`DocChrome`）＋下方樣式列與面板（`DocStyleBar`） | — | — | ● | — |
| 右欄詳細資料、多選時批次操作 | — | — | — | ● |
| 範圍左欄、搜尋＋篩選＋排序 | — | — | — | ● |
| 在畫面內尋找（Ctrl＋F）、取代 | ○ | ○ 卡片多時 | ● 尋找取代（`DocFind`） | ● 搜尋框 |
| 範本（`TemplateGallery`／`Template/…`） | ● | ○ | ● | ○ 新增時 |
| 匯出 | ○ Markdown | ● PNG／SVG（`copyPng`／`snapCard`） | ● .docx／.pptx／.xlsx／PDF | ○ BibTeX、CSL-JSON 等 |
| 匯入 | ○ 貼上 HTML 轉 Markdown | ○ | ● `importAsDoc`／`readSpreadsheet` | ● 檔案、DOI |
| 列印／存成 PDF（`print.ts`） | ○ | — | ● | — |
| 引用文獻（`Card.cites`、`[[@引用鍵]]`） | ● | ● | ● | — |
| 放到 Desk（`putInDeskFile`／`placeJournalCards`） | ○ | ● 每天的白板、卡片 | — | ● 標註、圖片 |
| 垃圾桶 | — | — | — | ● |

#### C. 依內容才需要的功能

內容裡有這些東西，就要接上對應的全域功能（第 9 節有怎麼接）：

| 內容裡有 | 必須 |
|---|---|
| 日期、時間 | 出現在行事曆（`CalendarView`）與 `DayAgenda`；日期顯示用 `journal.ts` |
| 任務、核取方塊 | 出現在任務彙整（`allTasks.ts`／`agenda.ts`）；打勾在任何地方都寫回本體 |
| 引用 | 出現在關聯圖（`buildGraph`）、參考文獻照算 |
| 圖片、影片 | Card Library 的縮圖（`firstImage`）、Vault 用到才下載（`fetchMedia`）、大檔案進度 |
| `#標籤` | Card Library 的標籤篩選（`findTags`） |
| 名稱（會被參照） | 改名時改寫所有連結（`rewriteLinks`、`renameFile` 那一串） |
| 表格、圖表 | 可以被 `![[檔案/標題#^id]]` 嵌入（Excel 是本體） |
| 樣式名稱 | 改樣式清單時一起改（`setRewriteDocs`） |

---

## 4. 視覺

### 4.1 設計變數（一律用變數，不寫數字）

| 種類 | 變數 | 位置 |
|---|---|---|
| 顏色 | `--ed-text`／`-soft`／`muted`／`faint`、`--ed-bg`、`--ed-chrome`、`--ed-hover`、`--ed-popover`、`--ed-shadow` | `editor/editor.css` |
| 強調、選取、危險 | `--ed-accent`（綠）、`--ed-accent-soft`／`-ring`、`--ed-select`、`--ed-select-box`、`--ed-danger`／`-soft` | 同上 |
| 品牌 | `--brand`（只給標誌與品牌區塊，不當介面強調色） | `editor.css` |
| 文字／標註色盤 | `--tc-gray`…`--tc-red`（存檔存名稱，CSS 用 `inkCss`） | `editor.css` |
| 字型 | `--ed-font`（介面與內文）、`--ed-mono`（程式碼） | `editor.css` |
| 字級 | `--fs-2xs` 10 · `xs` 11 · `s` 12 · `m` 13 · `base` 14 · `l` 15（介面文字；文件內容用 em） | `ui/tokens.css` |
| 圓角 | `--r-xs` 4 · `s` 6 · `m` 8 · `l` 10 · `xl` 12 · `pill`（1–2px 細線、50% 圓形不用變數） | `ui/tokens.css` |
| 圖層 | `--z-float` < `sidebar` < `modal` < `popover` < `drag` < `gate` < `banner` < `toast` < `predict` < `dialog` | `ui/tokens.css` |

- 不要寫死藍色或任何色碼；需要新顏色先加變數（淺色、深色兩組都寫）。
- 刻意固定淺色的只有「紙」：投影片、Word 紙張、範本縮圖、匯出檔、取色器漸層。
- 中文粗體標題明寫正黑體（Segoe UI Variable 的中文後備沒有粗體）。

### 4.2 深色模式

每個新的 CSS 檔都要在深色下看過。深色變數同時寫在 `@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` 與 `:root[data-theme="dark"]`。只用 `--ed-*` 變數的元件自動跟著，不用另寫。

### 4.3 圖示

- 介面圖示放 `editor/icons.tsx`（線條、`currentColor`、跟著字級）；不另外引入圖示套件或 CDN。
- 標誌：`BanyanMark`、`public/favicon.svg`、`src-tauri/app-icon.svg` 同一個圖形。

### 4.4 文字

- **介面文字英文**，句子大小寫（Sentence case：`Add to Desk`、`Clean up now` 這類固定名稱保留大寫）；按鈕用動詞開頭，選單的「打開對話框」項目結尾加 `…`。
- 日期一律 `journal.ts` 的 `dayTitle`／`weekday`／`monthName`，不在元件裡組字串。
- 數量、狀態用簡短的徽章，不用整句說明；錯誤訊息說「發生什麼＋能怎麼做」。

---

## 5. 元件（`src/ui/` 優先）

| 需要 | 一律用 | 不要 |
|---|---|---|
| 確認、提示、輸入 | `confirmDialog`／`alertDialog`／`promptDialog`（刪除類 `ok: "Delete", danger: true`） | 瀏覽器的 `confirm`／`alert`／`prompt` |
| 底部提示、Undo | `toast`（同時只有一個） | 自己做的提示列 |
| 右鍵選單 | `ui/Menu.tsx` 的 `Menu`／`MenuRow`／`MenuSep`，外觀 `.popover` | 新的選單 class |
| 選單、浮動視窗的關閉 | `usePopoverClose`（點外面、Esc 只關最上層） | 在 window 上自己裝 pointerdown／keydown |
| 選單位置 | `useMenuPosition`（推回視窗裡）；portal 到 `body`、`--z-popover` | 在縮放的畫布裡 absolute |
| 選一筆 | `drawer/ui.tsx` 的 `PickDialog` | — |
| 標籤 | `TagsEditor` | — |
| 顏色 | 色盤＋`CustomColor`；面板用 `ColorPill`；Dock 裡自動換 `AdobeColor` | 新的取色器 |
| 影片、音訊 | `ui/VideoPlayer.tsx`（Plyr） | 連外部 CDN |
| 大檔案進度 | `trackTransfer` → `Transfers` | — |
| 文件的工具列、樣式列與面板 | `DocChrome.tsx`、`DocStyleBar.tsx`（`BarPop panel`） | 另做一套、右邊一欄的檢閱器 |
| 可調整的數值（字級、間距、縮排、位置大小、不透明度、列數…） | `ui/NumField.tsx` 的 `NumField`（pt 欄位用 `DocChrome.tsx` 的 `PtField`）：左邊名稱、右邊數值，左右拖改數值 | 名稱在上、只能打字的數字框、`<input type="range">` |
| 範本選擇 | `TemplateGallery.tsx` | — |

- 對話框擋住所有指標、鍵盤、剪貼簿事件（不讓事件沿 React 樹冒泡回白板），Esc／Enter 在 window 捕捉階段處理，關掉後焦點回到原來的元素。
- 在編輯器外面操作編輯器的東西（工具列、樣式列、選單）加 `editor-ui`，mousedown 時 `preventDefault`。
- **設定一律「左邊名稱、右邊數值」**（2026-12-07 使用者：「把所有的可調整的參數 為右左排列 … 並能用拖曳的方法調整數值」，做好後說「左右倒轉」）：數字用 `NumField`，其他控制項（色盤、選單、分段按鈕）用 `DocChrome.tsx` 的 `Field`（也是名稱在左、控制項在右）。數值在數字框或名稱上左右拖就改（往右變大，Shift 十倍、Alt 十分之一；`ui/scrub.ts`），點一下才打字；拖曳不拿走編輯器的焦點，選取的文字照樣在。拖曳中每變一次就套用，**整次拖曳只記一個復原點**：新的復原歷史在記之前問 `ui/gesture.ts` 的 `sameGesture`（編輯器、簡報、母片、Draw、Excel 已經接了）。

---

## 6. 互動

### 6.1 滑鼠與觸控

- **拖曳一律用指標事件**＋`data-drop`／`data-date`／`data-list` 這類放置目標；從檔案總管拖檔案用 `useFileDrop`。不用 HTML5 drag／drop。
- **右鍵 = 長按**：所有 `onContextMenu` 的選單自動支援長按（`installLongPress`），右鍵能做的事觸控也要能做。
- **滑過才出現的按鈕**：在觸控裝置上要看得到，加進 `shell.css` 那條 `(hover: none)` 規則；會蓋住內容的只在選取、編輯中的那一個顯示。
- 框選、Shift 選一段、Ctrl 加選在所有清單與畫布上行為一致。
- 會移動的列裡不要 `position: absolute` 疊符號（WebView2 殘影）。

### 6.2 鍵盤

- App 層級只用 Alt 組合鍵與 Ctrl＋\、Ctrl＋/；Ctrl 組合鍵留給編輯器；Alt＋數字留給字預測。新快捷鍵加進 `shortcuts.ts` 與快捷鍵說明。
- Esc 由內往外一層一層關（選單 → 對話框 → 編輯），不要一次關兩層。
- 打字中不重畫 contenteditable、不搶輸入框焦點（游標與輸入法會亂）。新的打字欄位自動有輔助打字與字預測（`fieldPredict.ts`）；不要的加 `data-no-assist`／`data-no-predict`。

### 6.3 回饋與安全

- 能復原就不問：刪除給 Undo（`deleteTargets`；Dock 的文件、資料夾、Excel 的表格與工作表也是），只有不能復原時才用確認框。
- 每個會改資料的操作進復原歷史（各模組的 `commit`／`modify`／`editMeta`）與版本歷史（`useDocs` 的 `onSaved`）。
- 超過 16 MB 的傳輸顯示進度；長時間的背景工作（同步、清理）不擋畫面，結果寫在設定裡。

---

## 7. 平台與版面寬度

| 斷點 | 意義 |
|---|---|
| 560px | 手機：單欄、手機版頂端列、底部分頁列 |
| 760px | 窄視窗：側邊欄變抽屜 |
| 900px | 平板 |
| 1100px | 寬：三欄完整 |
| 1440px | 很寬 |

- 只用這五個斷點。Dock 文件看文件區寬度（`useNarrowArea`），卡片清單用 container query。
- 版面看寬度，互動看指標（`touchOnly()`、`(hover: none)`、`(pointer: coarse)`）；手機以「記錄、查看、整理」為主，平板做到完整編輯（細節見 `Mobile.md`）。
- **手機（560px 以下）不照搬桌面版**，用手機的做法（使用者 12-01：「你不用完全跟桌面端一樣」）：
  - 主要入口是底部分頁列（`shell/TabBar.tsx`：這個 App 的主要畫面，清單和側邊欄的 `MAIN` 共用，＋Search＋More）；More 打開側邊欄抽屜（收藏、最近、別的 App、設定），頂端列不放側邊欄按鈕。打字時（有欄位拿著焦點＝螢幕鍵盤開著）分頁列藏起來。
  - 頂端列只放返回與這個畫面的動作；日記、頁面的標題文字拿掉（頁面上有大標題，`TopBar` 的 `data-view`），按鈕在觸控時 36px。
  - 編輯器沒有左邊的「＋」，只留拖曳把手，左邊距 28px（打 / 加區塊）。
  - 全部內容在安全區裡（`#root` 的 `env(safe-area-inset-*)`；蓋住整個視窗的抽屜、登入畫面自己加）。
  - 編輯中時螢幕鍵盤上方是鍵盤工具列（`editor/KeyboardBar.tsx`：取消縮排、縮排、任務、核取方塊、`[[`、`/`、圖片、復原、重做，右邊固定「收起」）；按鈕走 `editorBus`，`[[` 與 `/` 用打字的方式插入（選單照常出現）。新的編輯指令要給手機用，加在這裡。
  - 還沒做（`Mobile.md` 5.3）：底部抽屜取代選單與檢閱器、左右滑換天。
- 平台能力只問 `platform.ts`：`isNativeApp()`（Tauri：桌面版與 Android）、`isMobileApp()`（Android）、`isDesktop()`（檔案總管、選資料夾、存到下載資料夾、更新）、`WEB`、`DEMO`、`touchOnly()`；資料指令一律 `backend.ts` 的 `call`。做不到的功能隱藏，不顯示壞掉的按鈕。
- Demo 要有示範資料（`src/demo/`），新功能在 Demo 至少打得開、不報錯。

---

## 8. 資料設計

1. **格式**：文字內容是 Markdown（擴充用 CommonMark 允許的 HTML 區塊，如 `<div class="box">`、`<div class="page-break">`）；結構化內容是 JSON。CommonMark 規格測試必須照舊通過。
2. **位置**：使用者的內容在資料夾上層（journals/、pages/、desk/、drawer/、media/），Banyan 自己的在 `.banyan/`；路徑用 `lib.rs` 的常數，讀不建資料夾。
3. **共用一份**：所有 Word／簡報共用的樣式在 `.banyan/styles/`；附件與檔案庫是同一筆；媒體檔名就是內容雜湊（不能改算法）。
4. **以名稱當鍵的東西要能改名**：新增以檔名、標題當鍵的狀態，要加進改名的流程（`renameFile`、`renameDocInLinks` 等）。
5. **顏色、樣式存名稱或固定寫法**（色盤名稱或 `#rrggbb`、`formatBlockStyle` 的白名單），畫面才換成 CSS。
6. **同步**：新的文件種類要加進 Vault 同步（`vaultDocs.ts` 的 `DOC_KINDS`、伺服器 `db::DOC_KINDS`；舊的用戶端不認得，要加進兩邊的 `OPT_IN_KINDS`）、索引摘要（`docMeta.ts`）與版本歷史（`history_path`）。「看全部文件」的功能讀 `view`，要改用 `modify`；不要讓任何功能把全部文件拉到本機。
7. **大檔案一段一段處理**，不整個讀進記憶體（`mediaWriter`、`MediaHasher`）。
8. **Drawer 存在 Banyan 的資料夾、經資料庫伺服器（Vault／Station）同步**（使用者 2026-12-05：「把所有有關Seafile都刪掉改回儲在資料庫伺服器中」）：文獻庫是 `drawer/library.json`、附件與檔案庫的檔案在 `media/`，不接 Seafile 或其他外部檔案服務。

---

## 9. 跨模組整合

新功能做好後，檢查它是否該接上這些（該接的都要接）：

| 整合點 | 怎麼接 |
|---|---|
| `[[連結]]`、反向連結 | `linkPages`／`refIndex.ts`；Desk 文件 `docLinks.ts` |
| `![[嵌入]]` | `embed.ts`、`setEmbedSources` |
| 引用文獻 | `Card.cites`、`[[@引用鍵]]`、關聯圖 `buildGraph` |
| 搜尋 | `search.ts`（與 Vault 的 `searchVault`） |
| 行事曆、任務 | `agenda.ts`、`CalendarView`、`allTasks.ts` |
| 白板卡片 | 加進 `INSERTS`、`CardRef`、`gatherCards`、`viewOfCardRef` |
| 放到 Desk | `placeJournalCards`／`putInDeskFile` |
| 收藏、最近 | `NavTarget` |
| 版本歷史 | `onSaved`、`Preview.tsx` 的預覽與標記 |
| 匯入、匯出、列印 | `docImport.ts`、`export.ts`、`print.ts`、`readSpreadsheet` |
| 同步 | 第 8 節第 6 點 |

---

## 10. 新功能檢查清單

設計階段：

- [ ] 屬於哪個 App、哪一區、哪個畫面、哪個分頁（第 2 節）；在別的 App 裡出現時是唯讀＋交接；能做成既有畫面裡的東西就不要新畫面
- [ ] 套用哪一種畫面原型（第 3 節）；功能參考哪個軟體，但外觀是 Banyan 的
- [ ] 列出它必須有的功能：3.5 的基準（A）＋所屬原型的「●」（B）＋內容帶來的（C）
- [ ] 入口放在既有的選單裡，沒有新增常駐按鈕或說明文字
- [ ] 資料是參照還是本體；格式、位置、改名、同步、版本歷史（第 8 節）
- [ ] 要接上哪些跨模組整合（第 9 節）

完成時：

- [ ] 只用設計變數（顏色、字級、圓角、圖層），淺色與深色都看過
- [ ] 用 `src/ui/` 的元件；選單用 `usePopoverClose`，沒有原生對話框
- [ ] 拖曳是指標事件；右鍵選單長按能開；滑過才出現的按鈕觸控時看得到
- [ ] 寬、760px、375px 都試過；平台限制用 `platform.ts`，Demo 打得開
- [ ] 介面文字英文、日期用 `journal.ts`；快捷鍵符合 6.2 並寫進說明
- [ ] 3.5 的 A、B「●」、C 全部做到；做不到的寫進 Features.md 的已知限制並已跟使用者確認
- [ ] 刪除可復原、操作進復原歷史
- [ ] 符合 `Conventions.md` 的提交前檢查清單，更新 Features.md、工作紀錄

---

## 11. 修改這份規範

- 使用者決定了新的設計方向（例如「Word 參考 Pages」、「白板去除文字」），當天寫進這份文件，並在工作紀錄註明。
- 發現既有程式不符合規範：小的順手改；大的記在 `RefactorAudit.md` 之後處理，不要在新功能裡跟著錯。
