// 把資料庫、API、同步、網頁檔案組成一個伺服器。
import { randomInt } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { createApi } from "./api.ts";
import { Backups } from "./backup.ts";
import { openDb } from "./db.ts";
import { Docs } from "./docs.ts";
import { Permissions } from "./access.ts";
import { MediaFiles } from "./media.ts";
import { Monitor } from "./monitor.ts";
import { createSync, desktopOrigin, sameOrigin } from "./sync.ts";

export interface AppOpts {
  dataDir: string;
  publicUrl: string;
  webDir?: string;
  trustProxy?: boolean;
}

/** 好認的設定碼：不含容易看錯的字 */
const code = () => Array.from({ length: 12 }, (_, i) => (i && i % 4 === 0 ? "-" : "") + "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[randomInt(31)]).join("");

export function createBanyan(o: AppOpts) {
  const db = openDb(o.dataDir);
  const docs = new Docs(db);
  // 監控要問同步誰在線上，同步要告訴監控有人修改：監控先建立，晚一點才問
  const monitor: Monitor = new Monitor(o.dataDir, () => new Set(sync.online().map((c) => c.user)).size);
  const perms = new Permissions(db, docs);
  // 白板用到的東西變了：等一下再一起通知（連續修改不用每次都算）
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  const accessChanged = (ws: string) => {
    if (pending.has(ws)) return;
    pending.set(ws, setTimeout(() => (pending.delete(ws), sync.accessChanged(ws)), 300));
  };
  const sync = createSync(db, docs, perms, { edited: (ws) => monitor.edit(ws), writeFailed: () => monitor.log("bad", "write", "有資料寫不進去"), accessChanged });
  const backups = new Backups(o.dataDir, db, perms, (ok) => monitor.log(ok ? "ok" : "bad", "backup", ok ? "備份成功" : "備份失敗"));
  const media = new MediaFiles(o.dataDir, db, perms);
  const setupCode = code();
  const api = createApi({ db, docs, perms, sync, backups, monitor, media, setupCode, publicUrl: o.publicUrl, trustProxy: !!o.trustProxy });

  const http = sync.server.httpServer;
  http.removeAllListeners("request");
  http.on("request", (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://x");
    } catch {
      return void res.writeHead(400).end();
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    // 邀請與重設連結的代碼在網址裡，不能跟著連結流出去
    res.setHeader("Referrer-Policy", "no-referrer");
    if (url.pathname.startsWith("/api/")) void api(req, res, url);
    else serveFile(o.webDir, req, res, url.pathname);
  });

  // WebSocket：只收 /sync，而且要是自己的網頁或桌面版
  const upgrades = http.listeners("upgrade") as ((...a: unknown[]) => void)[];
  http.removeAllListeners("upgrade");
  http.on("upgrade", (req, socket, head) => {
    const origin = req.headers.origin;
    const ok = (req.url ?? "").split("?")[0] === "/sync" && (sameOrigin(origin, req.headers.host) || desktopOrigin(origin, req.headers.host, o.publicUrl));
    if (!ok) return void socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    upgrades.forEach((f) => f(req, socket, head));
  });

  return {
    db,
    docs,
    perms,
    sync,
    backups,
    monitor,
    media,
    setupCode,
    needsSetup: () => !db.prepare("SELECT 1 FROM users LIMIT 1").get(),
    async listen(port: number): Promise<number> {
      await sync.server.listen(port || undefined);
      return sync.server.address.port;
    },
    async close() {
      pending.forEach((t) => clearTimeout(t));
      backups.stop();
      media.stop();
      await sync.server.destroy();
      http.closeAllConnections();
      monitor.stop();
      db.close();
    },
  };
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".json": "application/json",
};

function serveFile(dir: string | undefined, req: IncomingMessage, res: ServerResponse, path: string) {
  if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405).end();
  if (!dir) return void res.writeHead(404).end();
  let rel: string;
  try {
    rel = normalize(decodeURIComponent(path));
  } catch {
    return void res.writeHead(400).end();
  }
  let file = join(dir, rel);
  const isFile = (f: string) => {
    try {
      return statSync(f).isFile();
    } catch {
      return false;
    }
  };
  // 不是檔案的網址（例如 /i/…）都給首頁，由前端處理
  if (rel.includes("\0") || !file.startsWith(dir.endsWith(sep) ? dir : dir + sep) || !isFile(file)) {
    if (extname(rel)) return void res.writeHead(404).end();
    file = join(dir, "index.html");
    if (!isFile(file)) return void res.writeHead(404).end();
  }
  const hashed = rel.startsWith(`${sep}assets${sep}`);
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-cache" });
  if (req.method === "HEAD") return void res.end();
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
}
