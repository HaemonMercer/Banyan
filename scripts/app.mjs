// Android 的三個 App（Journal、Desk、Drawer）的 Tauri 指令：`npm run desk -- android dev`、`npm run journal -- android build`。
// 設 VITE_APP（前端 `src/shell/apps.ts`）、疊上 `src-tauri/apps/<app>.conf.json`（名稱、識別碼、深層連結、開發用的 port），
// 每個 App 用自己的 Rust target 資料夾，三個可以同時 `dev`。Windows 的 npm 指令不能寫 `VITE_APP=… `，所以用這支程式。
import { spawn } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const APPS = ["journal", "desk", "drawer", "git"];
const [app, cmd = "dev", ...rest] = process.argv.slice(2);
if (!APPS.includes(app)) {
  console.error(`Usage: node scripts/app.mjs <${APPS.join("|")}> <dev|build|…> [tauri options]`);
  process.exit(1);
}
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const env = {
  ...process.env,
  VITE_APP: app,
  CARGO_TARGET_DIR: path.join(root, "src-tauri", "target", `app-${app}`),
};
// 桌面版（Windows、macOS）是一個整合的 Banyan（使用者 2026-12-05 決定）：`npm run tauri dev`／`build`，不再分開打包。
// 這支程式只剩 Android（Git 只有桌面版，所以沒有 Android 的 Git）。
if (cmd !== "android") {
  console.error("The desktop app is one integrated Banyan: run  npm run tauri dev  or  npm run tauri build");
  process.exit(1);
}
if (app === "git") {
  console.error("Banyan Git is desktop only (it is part of the integrated desktop app).");
  process.exit(1);
}
// Android：Tauri 只有一個 `src-tauri/gen/android`，套件名稱（識別碼）是 init 時決定的。三個 App 各留一份
// （`gen/android-<app>`），執行前把這個 App 的換到 `gen/android`（只改名、不刪除；`.banyan-app` 記是哪一個）。
if (cmd === "android") {
  const gen = path.join(root, "src-tauri", "gen");
  const live = path.join(gen, "android");
  const mark = path.join(live, ".banyan-app");
  const current = fs.existsSync(mark) ? fs.readFileSync(mark, "utf8").trim() : fs.existsSync(live) ? "journal" : null;
  if (current !== app) {
    if (current) {
      const park = path.join(gen, `android-${current}`);
      if (fs.existsSync(park)) {
        console.error(`Both ${live} and ${park} exist; move one away first.`);
        process.exit(1);
      }
      fs.renameSync(live, park);
    }
    const mine = path.join(gen, `android-${app}`);
    if (fs.existsSync(mine)) fs.renameSync(mine, live);
    else if (rest[0] !== "init") {
      console.error(`No Android project for ${app} yet: run  npm run ${app} -- android init`);
      process.exit(1);
    }
  }
  process.on("exit", () => {
    if (fs.existsSync(live)) fs.writeFileSync(mark, app);
  });
}

// `android dev`、`android build`：子指令在 --config 前面
const sub = cmd === "android" || cmd === "ios" ? [cmd, rest.shift() ?? "dev"] : [cmd];
const args = ["tauri", ...sub, "--config", path.join("src-tauri", "apps", `${app}.conf.json`), ...rest];
const child = spawn("npx", args, { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
child.on("exit", (code) => process.exit(code ?? 1));
