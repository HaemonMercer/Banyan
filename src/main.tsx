import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { initMedia, installMediaFallback } from "./editor/media";
import { applyTheme, loadTheme } from "./shell/nav";
import { DemoBanner } from "./demo/DemoBanner";
import { seedDemo } from "./demo/seed";

// 網頁 Demo（npm run build:demo）：第一次打開時放入示範資料
const DEMO = import.meta.env.VITE_DEMO === "1";
if (DEMO) seedDemo(window.localStorage);

// 畫面出來之前先套用主題，深色模式啟動時才不會先閃一下白
applyTheme(loadTheme());

// 本機還沒有的媒體檔（Vault 上有）：畫面用到時才下載
installMediaFallback();

// 先取得媒體資料夾位置，文件裡的圖片、影片一開始就能顯示
void initMedia().finally(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
      {DEMO && <DemoBanner />}
    </React.StrictMode>,
  );
});
