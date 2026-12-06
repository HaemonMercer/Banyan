// `npm run tauri dev` 的 beforeDevCommand 先跑這支：`node scripts/free-port.mjs 1420 && npm run dev`。
// 關掉 App 視窗時 Vite 有時不會跟著結束（macOS 上變成 launchd 的子程序），一直佔著 port，下一次 `tauri dev`
// 就因為 strictPort 失敗。這裡只結束「這個專案的 Vite」（命令列含本專案的 node_modules 與 vite，
// Claude 的預覽也是），別的程式佔著 port 就印出是誰、失敗，不動它。
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port <= 0) {
  console.error("Usage: node scripts/free-port.mjs <port>");
  process.exit(1);
}
const WIN = process.platform === "win32";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const norm = (s) => s.replaceAll("\\", "/").toLowerCase();
const modules = norm(path.join(root, "node_modules"));

const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (e) {
    return e.stdout ?? ""; // lsof 沒找到時 exit 1
  }
};

/** 在 port 上 LISTEN 的程序 */
function listeners() {
  if (WIN) {
    // netstat 的狀態文字會跟著系統語言翻譯，改用 PowerShell 的 Get-NetTCPConnection（狀態是固定的 Listen）
    const out = run("powershell", [
      "-NoProfile",
      "-Command",
      `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`,
    ]);
    return [...new Set(out.split(/\s+/).filter(Boolean).map(Number).filter((n) => n > 0))];
  }
  return [...new Set(run("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]).split(/\s+/).filter(Boolean).map(Number))];
}

function commandOf(pid) {
  if (WIN) {
    return run("powershell", [
      "-NoProfile",
      "-Command",
      `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`,
    ]).trim();
  }
  return run("ps", ["-o", "command=", "-p", String(pid)]).trim();
}

const isOurVite = (cmd) => {
  const c = norm(cmd);
  return c.includes(modules) && c.includes("vite");
};

function kill(pid) {
  if (WIN) run("taskkill", ["/PID", String(pid), "/T", "/F"]);
  else {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // 已經結束
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pids = listeners();
if (pids.length === 0) process.exit(0);
for (const pid of pids) {
  const cmd = commandOf(pid);
  if (!isOurVite(cmd)) {
    console.error(`Port ${port} is in use by another program (PID ${pid}): ${cmd || "unknown"}`);
    console.error("Stop it, then run the command again.");
    process.exit(1);
  }
}
for (const pid of pids) {
  console.log(`Stopping the leftover Vite on port ${port} (PID ${pid})`);
  kill(pid);
}
// 等 port 放開；SIGTERM 3 秒還沒結束就 SIGKILL
for (let i = 0; i < 30 && listeners().length; i++) await sleep(100);
if (!WIN) for (const pid of listeners()) {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // 已經結束
  }
}
for (let i = 0; i < 20 && listeners().length; i++) await sleep(100);
if (listeners().length) {
  console.error(`Port ${port} is still in use.`);
  process.exit(1);
}
