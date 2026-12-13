// 媒體庫的圖片檔（spec「媒體庫（Drawer）與貼上圖片」）。
// 檔案放在 DATA_DIR/media/<工作區>/<id 前兩碼>/<id>，縮圖是 <id>.thumb；id 是內容的 SHA-256。
// 用到的資料（名字、尺寸…）在工作區的 Yjs 文件裡；這裡只記檔案的大小與類型，用來算空間和回應下載。
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ServerResponse } from "node:http";
import type { Docs } from "./docs.ts";

const DAY = 86400_000;
/** 單一圖片上限 */
export const MAX_MEDIA = 20 * 1024 * 1024;
export const MAX_THUMB = 2 * 1024 * 1024;
/** 沒有用到多久之後真的刪掉：比備份留的 30 天多一天，還原舊備份時圖片還在 */
export const KEEP_UNUSED = 31 * DAY;
export const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const ID = /^[0-9a-f]{64}$/;

export const isMediaId = (id: string) => ID.test(id);
export const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export class MediaFiles {
  readonly dir: string;
  /** 每個工作區預設的空間上限（位元組）；控制臺可以個別改（quotaOf） */
  quota: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private db: DatabaseSync;
  private docs: Docs;

  constructor(dataDir: string, db: DatabaseSync, docs: Docs, quotaGb = Number(process.env.MEDIA_QUOTA_GB ?? 5)) {
    this.db = db;
    this.docs = docs;
    this.dir = join(dataDir, "media");
    this.quota = quotaGb * 1024 * 1024 * 1024;
    db.exec(`
      CREATE TABLE IF NOT EXISTS media (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        id TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, thumb INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, unused_since INTEGER,
        PRIMARY KEY (workspace_id, id)
      );
    `);
  }

  private path(ws: string, id: string, thumb = false) {
    return join(this.dir, ws, id.slice(0, 2), thumb ? `${id}.thumb` : id);
  }

  private row(ws: string, id: string) {
    return this.db.prepare("SELECT type, size, thumb FROM media WHERE workspace_id = ? AND id = ?").get(ws, id) as { type: string; size: number; thumb: number } | undefined;
  }

  used(ws: string): number {
    return (this.db.prepare("SELECT coalesce(sum(size + thumb), 0) n FROM media WHERE workspace_id = ?").get(ws) as { n: number }).n;
  }

  /** 這個工作區的空間上限：控制臺設過就用設的，不然用預設 */
  quotaOf(ws: string): number {
    const r = this.db.prepare("SELECT media_quota q FROM workspaces WHERE id = ?").get(ws) as { q: number | null } | undefined;
    return r?.q ?? this.quota;
  }

  /** 改上限；null 是改回預設。比已經用的小也可以：之後不能再加，已經有的不動 */
  setQuota(ws: string, bytes: number | null) {
    this.db.prepare("UPDATE workspaces SET media_quota = ? WHERE id = ?").run(bytes, ws);
  }

  /** 伺服器上還沒有的 */
  missing(ws: string, ids: string[]): string[] {
    return ids.filter((id) => isMediaId(id) && !this.row(ws, id));
  }

  /** 存原圖；已經有就不動。回傳錯誤訊息或 null */
  put(ws: string, id: string, type: string, data: Buffer): string | null {
    if (!isMediaId(id)) return "id 不對";
    if (!TYPES.includes(type)) return "不支援這種圖片格式";
    if (data.length > MAX_MEDIA) return "圖片太大（上限 20 MB）";
    if (sha256(data) !== id) return "內容和 id 不合";
    if (this.row(ws, id)) return null;
    if (this.used(ws) + data.length > this.quotaOf(ws)) return "伺服器空間不夠";
    write(this.path(ws, id), data);
    this.db.prepare("INSERT INTO media (workspace_id, id, type, size, created_at) VALUES (?, ?, ?, ?, ?)").run(ws, id, type, data.length, Date.now());
    return null;
  }

  /** 存縮圖：原圖要先在 */
  putThumb(ws: string, id: string, data: Buffer): string | null {
    if (!this.row(ws, id)) return "還沒有原圖";
    if (data.length > MAX_THUMB) return "縮圖太大";
    write(this.path(ws, id, true), data);
    this.db.prepare("UPDATE media SET thumb = ? WHERE workspace_id = ? AND id = ?").run(data.length, ws, id);
    return null;
  }

  /** 回應下載；沒有就是 false。要縮圖但沒有縮圖時給原圖 */
  send(res: ServerResponse, ws: string, id: string, thumb: boolean): boolean {
    const r = isMediaId(id) ? this.row(ws, id) : undefined;
    if (!r) return false;
    const useThumb = thumb && r.thumb > 0;
    const file = this.path(ws, id, useThumb);
    if (!existsSync(file)) return false;
    res.writeHead(200, {
      "Content-Type": useThumb ? "image/webp" : r.type,
      "Content-Length": useThumb ? r.thumb : r.size,
      // 內容不會變（id 就是內容的雜湊）
      "Cache-Control": "private, max-age=31536000, immutable",
    });
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
    return true;
  }

  /** 整理：文件裡沒有用到的檔案記下時間，超過 KEEP_UNUSED 就刪掉 */
  sweep(now = Date.now()) {
    // 已經永久刪除的工作區：資料表的紀錄跟著消失了，檔案在這裡清掉
    if (existsSync(this.dir))
      for (const ws of readdirSync(this.dir))
        if (!this.db.prepare("SELECT 1 FROM workspaces WHERE id = ?").get(ws)) rmSync(join(this.dir, ws), { recursive: true, force: true });
    const wss = this.db.prepare("SELECT DISTINCT workspace_id ws FROM media").all() as { ws: string }[];
    for (const { ws } of wss) {
      const doc = this.docs.load(ws);
      const live = new Set(doc.getMap("media").keys());
      doc.destroy();
      const rows = this.db.prepare("SELECT id, unused_since FROM media WHERE workspace_id = ?").all(ws) as { id: string; unused_since: number | null }[];
      for (const r of rows) {
        if (live.has(r.id)) {
          if (r.unused_since) this.db.prepare("UPDATE media SET unused_since = NULL WHERE workspace_id = ? AND id = ?").run(ws, r.id);
        } else if (!r.unused_since) this.db.prepare("UPDATE media SET unused_since = ? WHERE workspace_id = ? AND id = ?").run(now, ws, r.id);
        else if (now - r.unused_since > KEEP_UNUSED) {
          rmSync(this.path(ws, r.id), { force: true });
          rmSync(this.path(ws, r.id, true), { force: true });
          this.db.prepare("DELETE FROM media WHERE workspace_id = ? AND id = ?").run(ws, r.id);
        }
      }
    }
  }

  /** 備份還原成新的工作區：圖片檔也複製一份過去（原本工作區刪掉之後還看得到） */
  copyWorkspace(from: string, to: string) {
    const rows = this.db.prepare("SELECT id, type, size, thumb FROM media WHERE workspace_id = ?").all(from) as { id: string; type: string; size: number; thumb: number }[];
    for (const r of rows) {
      if (!existsSync(this.path(from, r.id))) continue;
      write(this.path(to, r.id), readFileSync(this.path(from, r.id)));
      if (r.thumb && existsSync(this.path(from, r.id, true))) write(this.path(to, r.id, true), readFileSync(this.path(from, r.id, true)));
      this.db.prepare("INSERT OR IGNORE INTO media (workspace_id, id, type, size, thumb, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(to, r.id, r.type, r.size, r.thumb, Date.now());
    }
  }

  /** 工作區永久刪除時一起清掉 */
  removeWorkspace(ws: string) {
    rmSync(join(this.dir, ws), { recursive: true, force: true });
    this.db.prepare("DELETE FROM media WHERE workspace_id = ?").run(ws);
  }

  start() {
    const run = () => {
      try {
        this.sweep();
      } catch (e) {
        console.error("整理圖片失敗", e);
      }
    };
    this.timer = setInterval(run, DAY);
    this.timer.unref();
    setTimeout(run, 60_000).unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}

/** 先寫到暫存檔再改名，寫到一半當掉也不會留下壞掉的檔案 */
function write(file: string, data: Buffer) {
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}
