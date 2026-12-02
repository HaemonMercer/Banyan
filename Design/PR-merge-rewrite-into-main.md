# 重構：理順流程、共用介面元件、各平台一致

## 為什麼

使用者要「重構整個桌面版的程式，重新理順流程、UI、UX，確保每一個平台上的一致性」（Windows 桌面版、Docker／Vault 網頁版、手機與平板、網頁 Demo）。先盤點（`Design/RefactorAudit.md`），再照盤點的順序分六步做，每一步一個 commit。

## 改了什麼

**盤點前的工作**：`01d94ed` 把分支上進行中的工作（Docker 版與 Vault 同步、Tasks 小組件、搜尋…）先存起來。這個分支另外還有 10 個還沒進 `main` 的舊 commit（`5ce2b2e`…`9e631c8`）。

1. **修錯**：Desk 檔案的 Dock 分頁開著文件時，頂端列的刪除按鈕沒有作用。
2. **平台**（`51387aa`）
   - `shell/platform.ts` 集中平台判斷（`isDesktop`、`WEB`、`DEMO`、`touchOnly`）。
   - `shell/fileDrop.ts` 的 `useFileDrop`：編輯器、白板、Drawer 拖檔案進來在網頁版也能用（原本只有 Tauri）；網頁版放在空白處不會離開 App。
   - `shell/longPress.ts`：觸控長按＝右鍵，所有右鍵選單在手機、平板上都打得開。
   - 滑過才出現的按鈕在觸控時顯示（一條 `(hover: none)` 規則涵蓋 20 種）。
3. **確認框與 Undo**（`3523073`）
   - `ui/dialogs.tsx`：App 自己的確認框、提示、輸入框與底部提示，取代 23 個瀏覽器原生的 `confirm`／`alert`／`prompt`。
   - 刪除日記、頁面、Desk 檔案統一成 `deleteTargets`：能復原就不問、底部給 Undo。
4. **導覽**（`c32cdbd`）
   - `shell/views.ts`：所有「打開」（側邊欄、白板卡片、關聯圖、Tasks 視窗、搜尋、連結、Card Library）先換成同一種 `View`；要選取的卡片放進畫面，上一頁也帶著。
   - 頂端列拆成 `TopBar.tsx`、瀏覽紀錄到 `useHistoryNav.ts`；App.tsx 1,383 → 1,166 行。
5. **設計變數**（`9d1b4b6`）
   - `ui/tokens.css`：字級、圓角、圖層。字級 539 處、圓角 398 處換成變數；半號字級併到大一號、相近的圓角併成一級（差 0.5–1px）。
   - 圖層：選單統一在對話框上面（有的原本在對話框、窄視窗的側邊欄下面）；拖曳影子與框選框統一在最上層。
   - 斷點 720／640px 併到 760。
6. **選單**（`8d8cbb6`）
   - `ui/popover.ts`：`usePopoverClose`、`useMenuPosition`；`ui/Menu.tsx`。25 處各自寫的「點外面、Esc 關選單」換成共用的。
   - 開著的選單疊成一疊：子選單裡按下不關母選單，Esc 只關最上層、不再往下傳（Editor 的選單按 Esc 不會連編輯一起結束）。

## 測試

- `tsc` 通過、`vite build` 通過、2350 個 Vitest 測試通過（新增：`longPress`、`dialogs`、`views`、`popover`）。
- 瀏覽器預覽（只有前端）實測：網頁版拖圖片到編輯器與白板、長按開右鍵選單、Dock 分頁刪除、刪除後 Undo、確認框淺色／深色、Card Library 點卡片打開白板並選取、白板與區塊選單按 Esc。

## 審查時請注意

- **桌面版（Tauri）還沒實際跑過**：原生拖檔案（換成 `useFileDrop`）、選單、確認框需要在 `npm run tauri dev` 裡試。
- Dock、Excel、Drawer 的選單只靠型別檢查與單元測試，沒有在畫面上逐一點。
- 字級、圓角差 0.5–1px 的地方沒有逐一截圖比對。
- 刪除不再先問（改成 Undo）；登入 Vault、還沒讀進來的文件才先問。
- 沒做：App.tsx 裡的資料、同步、連結改寫還沒拆開（見盤點的第 4、6 步）。

🤖 Generated with [Claude Code](https://claude.com/claude-code)
