// 看主程式裡有什麼（`Design/Mobile.md` 第 3 步：每個 App 只載入自己的部分）：
// node scripts/bundle-report.mjs <journal|desk|drawer> [輸出資料夾] → 列出啟動時就載入的程式（入口＋它靜態 import 的 chunk）依資料夾、檔案的大小（壓縮前）。
import { build } from "vite";
import path from "node:path";
import os from "node:os";

// --why 檔名片段：印出啟動時是誰（靜態 import）把它拉進來的
const args = process.argv.slice(2);
const whyAt = args.indexOf("--why");
const why = whyAt >= 0 ? args.splice(whyAt, 2)[1] : null;
const app = args[0] ?? "journal";
const outDir = args[1] ?? path.join(os.tmpdir(), `banyan-bundle-${app}`);
const chains = [];
process.env.VITE_APP = app;
const files = new Map();
const dirs = new Map();
let entry = 0;
await build({
  logLevel: "warn",
  build: { outDir, emptyOutDir: true },
  plugins: [
    {
      name: "bundle-report",
      generateBundle(_, bundle) {
        if (why) {
          const rel = (id) => path.relative(process.cwd(), id).split(path.sep).join("/");
          const target = [...this.getModuleIds()].find((id) => rel(id).includes(why));
          // 從目標往上找靜態 importer，直到入口（廣度優先，找最短的一條）
          const prev = new Map([[target, null]]);
          const queue = [target];
          let found = null;
          while (queue.length && !found) {
            const id = queue.shift();
            const info = this.getModuleInfo(id);
            if (info?.isEntry) found = id;
            for (const imp of info?.importers ?? []) if (!prev.has(imp)) (prev.set(imp, id), queue.push(imp));
          }
          for (let id = found; id; id = prev.get(id)) chains.push(rel(id));
        }
        // 啟動時就載入的：入口與它靜態 import 的 chunk（動態 import 的不算）
        const initial = new Set();
        const walk = (name) => {
          if (initial.has(name)) return;
          initial.add(name);
          for (const i of bundle[name]?.imports ?? []) walk(i);
        };
        for (const [name, c] of Object.entries(bundle)) if (c.type === "chunk" && c.isEntry) walk(name);
        for (const name of initial) {
          const c = bundle[name];
          if (!c || c.type !== "chunk") continue;
          entry += c.code.length;
          for (const [id, m] of Object.entries(c.modules)) {
            const rel = path.relative(process.cwd(), id).split(path.sep).join("/");
            const dir = rel.startsWith("node_modules/") ? rel.split("/").slice(0, rel.split("/")[1].startsWith("@") ? 3 : 2).join("/") : rel.split("/").slice(0, 2).join("/");
            files.set(rel, (files.get(rel) ?? 0) + m.renderedLength);
            dirs.set(dir, (dirs.get(dir) ?? 0) + m.renderedLength);
          }
        }
      },
    },
  ],
});
const kb = (n) => `${(n / 1024).toFixed(0).padStart(6)} kB`;
console.log(`${app}: loaded at start ${kb(entry)}`);
for (const [d, n] of [...dirs].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`${kb(n)}  ${d}`);
console.log("--- files");
for (const [f, n] of [...files].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`${kb(n)}  ${f}`);
if (why) console.log(`--- why ${why}:\n  ${chains.join("\n  → ") || "(not statically imported from the entry)"}`);
