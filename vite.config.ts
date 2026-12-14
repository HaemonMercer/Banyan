/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// 桌面版（tauri dev）結束時，上層程式會先消失，Vite 卻可能留在背景佔住 1420 埠；
// 發現上層程式換人就跟著結束。直接執行 npm run dev 不受影響。
const exitWithTauri = {
  name: "exit-with-tauri",
  configureServer() {
    if (!process.env.TAURI_ENV_PLATFORM) return;
    const parent = process.ppid;
    setInterval(() => {
      if (process.ppid !== parent) process.exit(0);
    }, 500);
  },
};

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  // 網頁試用版放在 GitHub Pages 的 /Banyan-Website/ 底下（HaemonMercer/Banyan-Website）（spec「網頁試用版」）
  base: mode === "demo" ? "/Banyan-Website/" : "/",
  plugins: [react(), exitWithTauri],
  test: { include: ["src/**/*.test.ts"] },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    // 開發時的伺服器（server/）；同一個網址，登入的 cookie 才有用
    proxy: { "/api": "http://localhost:8787", "/sync": { target: "ws://localhost:8787", ws: true } },
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
