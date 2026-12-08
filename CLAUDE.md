# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 目前狀態：從頭重寫

`rewrite` 分支在 `0b67f54`（"Initi"）刪掉了整個舊程式碼，Banyan 正從零開始重寫。現在還沒有任何程式碼、`package.json` 或 Cargo 專案，所以也還沒有建置、測試或 lint 指令；等專案建立後再把指令補進這份文件。

需求以 `Design/spec.md` 為準（還在寫）：

- 技術：Tauri；平台：桌面與網頁。
- 定位：整合任務、知識、想法組織與寫作的工具。
- **Vita**：Notion 風格的所見即所得編輯器，有區塊式編輯、斜線指令、拖曳排序、浮動工具列，可以匯入與匯出檔案。
- **Drawer**：收納外部資料，例如圖片、影片、嵌入的 YouTube、PDF。

spec 沒寫清楚的設計決定先問使用者，不要沿用舊版的做法。

## 舊版的參考資料

舊的實作還留在 git 歷史裡，最後一版是 `ac76019`。需要參考時用 `git show ac76019:<路徑>` 或 `git ls-tree -r ac76019 --name-only` 查看，不要整批還原。舊版的 `CLAUDE.md`、`Design/DesignGuide.md` 和 `Design/Conventions.md` 也都在那一版。

下面這些設定檔是舊版留下來的，還指向已經不存在的指令與資料夾。新專案建好之後，要嘛改成新的結構，要嘛刪掉：

- `.claude/launch.json`：`npm run dev`（port 1420）、demo、web 模式，還有 `../banyan-vault` 的 PowerShell 腳本。
- `.github/workflows/demo.yml`：手動觸發，用 `npm run build:demo` 把 `dist-demo` 發佈到 GitHub Pages。
- `.env.demo`（`VITE_DEMO`）、`.env.web`（`VITE_WEB`）：舊版網頁 Demo 與 Docker 版的 Vite 模式旗標。
- `.gitignore`、`.dockerignore`：裡面有 `core/`、`server/`、`station/`、`src-tauri/` 等舊路徑。
- `.vite/deps/`：Vite 的快取，不小心提交進來了。
