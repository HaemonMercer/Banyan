import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // 網頁 Demo（npm run build:demo）用相對路徑，放在任何子路徑（例如 GitHub Pages）都能開
  base: mode === "demo" ? "./" : "/",

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    // Docker 版開發（npm run dev:web）：資料指令與媒體檔交給另外跑的 server/（cargo run，port 8080）
    proxy:
      mode === "web"
        ? { "/api": "http://localhost:8080", "/media": "http://localhost:8080" }
        : undefined,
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
