import React from "react";
import ReactDOM from "react-dom/client";
// 設計變數（字級、圓角、圖層）：所有 CSS 之前
import "./ui/tokens.css";
import App from "./App";
import { initMedia, installMediaFallback } from "./editor/media";
import { applyTheme, loadTheme } from "./shell/nav";
import { DemoBanner } from "./demo/DemoBanner";
import { seedDemo } from "./demo/seed";
import { DEMO } from "./shell/platform";
import { loadSharedPrefs } from "./shell/sharedPrefs";

// 網頁 Demo（npm run build:demo）：第一次打開時放入示範資料
if (DEMO) seedDemo(window.localStorage);

// 畫面出來之前先套用主題，深色模式啟動時才不會先閃一下白
applyTheme(loadTheme());

// 本機還沒有的媒體檔（Vault 上有）：畫面用到時才下載
installMediaFallback();

// 先讀三個 App 共用的設定（桌面版，`shell/sharedPrefs.ts`；主題可能不一樣，再套用一次）、
// 取得媒體資料夾位置（文件裡的圖片、影片一開始就能顯示）
void Promise.all([loadSharedPrefs().then(() => applyTheme(loadTheme())), initMedia()]).finally(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
      {DEMO && <DemoBanner />}
    </React.StrictMode>,
  );
});
