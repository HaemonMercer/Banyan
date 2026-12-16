// 把 Three.js 和滑鼠控制打包成一個檔案（three.min.js），放進隔離的框裡用。升級 three 之後執行：node src/sketch/lib/build-three.mjs
import { build } from "vite";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
const dir = mkdtempSync(join(tmpdir(), "three-"));
const root = new URL("../../..", import.meta.url).pathname;
const entry = join(root, "src/sketch/lib/three-entry.js");
await build({ root, configFile: false, logLevel: "error", publicDir: false, build: { outDir: dir, emptyOutDir: true, minify: true, lib: { entry, formats: ["iife"], name: "THREE", fileName: () => "three.js" } } });
const { version } = JSON.parse(readFileSync(join(root, "node_modules/three/package.json"), "utf8"));
writeFileSync(join(root, "src/sketch/lib/three.min.js"), `/*! three.js ${version} | MIT License | Copyright 2010-2026 three.js authors */\n` + readFileSync(join(dir, "three.js"), "utf8"));
