# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 目前狀態：從頭重寫

`rewrite` 分支在 `0b67f54`（"Initi"）刪掉了整個舊程式碼，Banyan 正從零開始重寫。目前已經做好的（2026-12-18；細節以 `Design/spec.md` 各段落為準）：

- 白板：卡片、連線、區塊（Section）、子白板、心智圖、白板表格、輔助對齊、複製成圖片、把卡片拖到別的白板。
- 卡片與編輯器：Notion 風格區塊編輯器（Markdown、區塊把手、斜線命令）、專注編輯、雙向連結、屬性、想法、快速記下；卡片庫頁（群選、儲存篩選與排序）。
- 資料：資料庫（五種檢視、關係、彙總、公式）、行事曆、文獻庫（BibTeX、附件）、媒體庫（Drawer：圖片、影片、PDF、網頁、音訊等，資料夾）。
- Office 檔：Word（多欄、文獻引用、表格樣式）、PowerPoint（主題與版面、動畫與播放）；本地歷史、模板。
- 同步與伺服器：Yjs 同步與多人協作、權限（個人卡片庫與媒體庫、白板分享）、伺服器控制臺。
- AI：伺服器的 MCP，Claude 等 AI 工具讀取、寫入、整理（白板、資料庫、文獻、媒體、文件、Word、PowerPoint）與刪除，AI 的修改與還原、不給 AI 讀。
- 其他：桌面版、網頁試用版、CI、品牌識別與 UI 樣式。

還沒做：AI 用意思找（RAG）。互動畫布（p5.js、Three.js）做過又拿掉了。

## 專案結構與指令

- 前端：React + TypeScript + Vite，在 `src/`。資料用 Yjs（CRDT），存在本機 IndexedDB。
  - `src/store/`：資料層。`doc.ts` 是 Yjs 文件結構與快照，`actions.ts` 是所有修改操作（畫面不直接改 Yjs），`model.ts` 是型別。
  - `src/ui/`：畫面元件。`Canvas.tsx` 是白板畫布，`FloatingBar.tsx` 是下方的 Floating Bar。
  - `src/sync/`：同步與多人協作。`Root.tsx` 決定打開哪個工作區，`session.ts` 是本機副本與連線，`Settings.tsx` 是設定頁（帳號、工作區），`server.ts` 是伺服器 API 與這台裝置記得的清單。
  - `src/admin/`：伺服器控制臺（網址 `/admin`），監控與用戶權限；對應伺服器的 `monitor.ts`、`admin.ts`。
  - `src/ai/`：伺服器的 MCP（Claude 讀資料）。`tools.ts`、`pdf.ts` 是讀資料的工具，`run.ts` 是寫的工具的入口（說明在 `tools.json`），`changes.ts`、`acts.ts`、`batches.ts` 記錄與還原，`npm run build:ai` 把 `node.ts` 打包成 `server/gen/ai.js` 給伺服器用；`Consent.tsx` 是同意畫面（`/oauth/authorize`），`AiSettings.tsx` 是設定 › AI。伺服器那邊是 `oauth.ts`、`mcp.ts`。
- 伺服器：`server/`，Node 24.7+ 直接執行 TypeScript、Hocuspocus、內建 SQLite；有自己的 package.json，安裝見 `server/README.md`。檢視者（`store.readOnly`）的限制由伺服器和 `Store.transact` 把關。
- 桌面版：Tauri 2，在 `src-tauri/`。

```bash
npm run dev          # 網頁版開發伺服器（port 1420）
npm run tauri dev    # 桌面版
npm test             # Vitest 測試
(cd server && npm test)   # 伺服器測試；npm start 啟動（port 8787，vite 會轉送 /api、/sync）
npm run build        # 型別檢查與建置
```

需求以 `Design/spec.md` 為準（還在寫）：

- 技術：Tauri；平台：桌面與網頁。
- 定位：整合任務、知識、想法組織與寫作的工具。
- **Vita**：Notion 風格的所見即所得編輯器，有區塊式編輯、斜線指令、拖曳排序、浮動工具列，可以匯入與匯出檔案。
- **Drawer**：收納外部資料，例如圖片、影片、嵌入的 YouTube、PDF。

spec 沒寫清楚的設計決定先問使用者，不要沿用舊版的做法。

## 工作流程：先寫 spec、畫設計圖，確認後才實作

做任何功能（新功能、改既有功能的行為或外觀）都照這個順序，不可以跳步：

1. **先寫 spec**：把這個功能的規格寫進 `Design/spec.md` 對應的段落（沒有就新增），內容包含要做什麼、怎麼操作、畫面與行為、邊界情況、不做什麼。還沒決定的地方列成待確認問題，不要自己假設。
2. **有畫面就先畫 UI 設計圖**：只要會新增或改變畫面（版面、元件、樣式、互動狀態），就先畫設計圖。設計圖畫在 Penpot（自架在 localhost:9001 的「Banyan」設計檔，透過 Penpot MCP 操作；一個功能一個頁面，例如「Whiteboard」），畫完把每張畫框匯出成 PNG，放在 `Design/ui/<功能>/`（例如 `Design/ui/whiteboard/01-主畫面-沒有選取.png`）。設計圖要畫出主要畫面和重要的狀態（例如選取中、編輯中、空白狀態），方向還沒定的時候畫幾個方案讓使用者選。spec 的對應段落附上 Penpot 頁面與 PNG 的路徑。Penpot MCP 沒連上時先請使用者連線，不要改用別的方式畫。
3. **停下來等確認**：spec 和設計圖完成就結束這一輪，請使用者看過並確認。這一步不寫任何程式碼、不建立專案檔案。
4. **確認後才實作**：使用者明確說可以（例如「確認」、「OK，做吧」）才開始寫程式碼。實作時以 spec 和設計圖為準；途中發現要改，先回去改 spec 或設計圖並再確認一次。

修錯字、修明顯的 bug、調整設定檔這類不改變功能規格與畫面的小事不需要走這個流程。

## 工作紀錄：每次任務都要記

工作紀錄以日報形式存放，一天一個檔案：`Design/worklog/YYYY-MM-DD.md`（檔頭是 `# YYYY-MM-DD 日報`）。每次任務（使用者的每一則指令，包含只寫 spec 或只回答問題的）結束前，在當天的日報最下面新增一筆，當天還沒有檔案就新建：

- 標題：`## 任務名稱`。
- 做了什麼：改了哪些檔案、做了哪些決定，條列簡短寫。
- Token：執行 `scripts/task-tokens.sh`，把輸出原樣貼上。這是從使用者下指令到執行當下的用量，不含最後的回覆與子代理。

## 舊版的參考資料

舊的實作還留在 git 歷史裡，最後一版是 `ac76019`。需要參考時用 `git show ac76019:<路徑>` 或 `git ls-tree -r ac76019 --name-only` 查看，不要整批還原。舊版的 `CLAUDE.md`、`Design/DesignGuide.md` 和 `Design/Conventions.md` 也都在那一版。
