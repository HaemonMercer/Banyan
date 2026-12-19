// 媒體庫的檔案（spec「媒體庫（Drawer）與貼上圖片」「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）。
// 檔案放在 DATA_DIR/media/<工作區>/<id 前兩碼>/<id>，縮圖（封面）是 <id>.thumb；id 是內容的 SHA-256。
// 網頁書籤和嵌入影片沒有檔案，只有封面：id 是網址的雜湊，類型記成 link。
// 用到的資料（名字、尺寸…）在工作區的 Yjs 文件裡；這裡只記檔案的大小與類型，用來算空間和回應下載。
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, copyFileSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ServerResponse } from "node:http";
import type { Permissions } from "./access.ts";

const DAY = 86400_000;
const MB = 1024 * 1024;
/** 一次送來的內容上限：小檔案整個送，大檔案分段（每段 8 MB） */
export const MAX_MEDIA = 20 * MB;
export const CHUNK = 8 * MB;
export const MAX_THUMB = 2 * MB;
/** 單一檔案上限：圖片 20 MB、影片 1 GB、其他 200 MB */
export const limitOf = (type: string) => (type.startsWith("image/") ? 20 * MB : type.startsWith("video/") ? 1024 * MB : 200 * MB);
export const limitText = (type: string) => (type.startsWith("image/") ? "圖片太大（上限 20 MB）" : type.startsWith("video/") ? "影片太大（上限 1 GB）" : "檔案太大（上限 200 MB）");
/** 在瀏覽器裡直接顯示也安全的類型；其他的（HTML、SVG…）一律當下載，不讓它在伺服器的網址下執行 */
const INLINE = /^(image\/(png|jpeg|gif|webp|avif)|video\/[\w.+-]+|audio\/[\w.+-]+|application\/pdf)$/;
const TYPE = /^[\w.+-]+\/[\w.+-]+$/;
const cleanType = (t: string) => (TYPE.test(t) && t.length < 100 ? t.toLowerCase() : "application/octet-stream");
/** 沒有用到多久之後真的刪掉：比備份留的 30 天多一天，還原舊備份時圖片還在 */
export const KEEP_UNUSED = 31 * DAY;
const ID = /^[0-9a-f]{64}$/;

export const isMediaId = (id: string) => ID.test(id);
export const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export class MediaFiles {
  readonly dir: string;
  /** 每個工作區預設的空間上限（位元組）；控制臺可以個別改（quotaOf） */
  quota: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private db: DatabaseSync;
  private perms: Permissions;

  constructor(dataDir: string, db: DatabaseSync, perms: Permissions, quotaGb = Number(process.env.MEDIA_QUOTA_GB ?? 5)) {
    this.db = db;
    this.perms = perms;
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

  /** 伺服器上有的檔案的路徑；沒有（還在上傳或已經刪掉）是 null */
  fileOf(ws: string, id: string): string | null {
    if (!isMediaId(id) || !this.row(ws, id)) return null;
    const f = this.path(ws, id);
    return existsSync(f) ? f : null;
  }

  /** 縮圖（封面）的路徑；沒有是 null */
  thumbOf(ws: string, id: string): string | null {
    if (!isMediaId(id) || !this.row(ws, id)?.thumb) return null;
    const f = this.path(ws, id, true);
    return existsSync(f) ? f : null;
  }

  /** 伺服器自己存的檔案（AI 改的 Word、PowerPoint）記成這個人的，他才下載得到 */
  claim(ws: string, id: string, user: string) {
    this.db.prepare("INSERT OR IGNORE INTO media_owners (workspace_id, id, user_id) VALUES (?, ?, ?)").run(ws, id, user);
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

  /** 整個檔案一次存（小檔案）；已經有就不動。回傳錯誤訊息或 null */
  put(ws: string, id: string, rawType: string, data: Buffer): string | null {
    if (!isMediaId(id)) return "id 不對";
    const type = cleanType(rawType);
    if (data.length > limitOf(type)) return limitText(type);
    if (sha256(data) !== id) return "內容和 id 不合";
    if (this.row(ws, id)) return null;
    if (this.used(ws) + data.length > this.quotaOf(ws)) return "伺服器空間不夠";
    write(this.path(ws, id), data);
    this.db.prepare("INSERT INTO media (workspace_id, id, type, size, created_at) VALUES (?, ?, ?, ?, ?)").run(ws, id, type, data.length, Date.now());
    return null;
  }

  /**
   * 分段上傳的一段（大檔案）：從 start 接下去寫，收齊 total 就核對雜湊、存起來。
   * 回傳已經收到多少；start 和伺服器收到的對不上時回傳 offset 錯誤和正確的位置，前端從那裡接著傳（斷線後續傳）。
   */
  putPart(ws: string, id: string, rawType: string, data: Buffer, start: number, total: number): { err?: string; received: number } {
    if (!isMediaId(id)) return { err: "id 不對", received: 0 };
    if (this.row(ws, id)) return { received: total };
    const type = cleanType(rawType);
    if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(start) || start < 0) return { err: "範圍不對", received: 0 };
    if (total > limitOf(type)) return { err: limitText(type), received: 0 };
    if (this.used(ws) + total > this.quotaOf(ws)) return { err: "伺服器空間不夠", received: 0 };
    const part = `${this.path(ws, id)}.part`;
    const have = existsSync(part) ? statSync(part).size : 0;
    if (start === 0) {
      mkdirSync(join(part, ".."), { recursive: true });
      writeFileSync(part, data);
    } else if (start !== have) return { err: "offset", received: have };
    else appendFileSync(part, data);
    const received = start + data.length;
    if (received > total) {
      rmSync(part, { force: true });
      return { err: "範圍不對", received: 0 };
    }
    if (received < total) return { received };
    if (hashFile(part) !== id) {
      rmSync(part, { force: true });
      return { err: "內容和 id 不合", received: 0 };
    }
    renameSync(part, this.path(ws, id));
    this.db.prepare("INSERT OR IGNORE INTO media (workspace_id, id, type, size, created_at) VALUES (?, ?, ?, ?, ?)").run(ws, id, type, total, Date.now());
    return { received };
  }

  /** 存縮圖（封面）：原檔要先在；網頁書籤和嵌入影片（link）沒有原檔，直接記一筆 */
  putThumb(ws: string, id: string, data: Buffer, link = false): string | null {
    if (!isMediaId(id)) return "id 不對";
    if (!this.row(ws, id)) {
      if (!link) return "還沒有原圖";
      if (this.used(ws) + data.length > this.quotaOf(ws)) return "伺服器空間不夠";
      this.db.prepare("INSERT INTO media (workspace_id, id, type, size, created_at) VALUES (?, ?, 'link', 0, ?)").run(ws, id, Date.now());
    }
    if (data.length > MAX_THUMB) return "縮圖太大";
    write(this.path(ws, id, true), data);
    this.db.prepare("UPDATE media SET thumb = ? WHERE workspace_id = ? AND id = ?").run(data.length, ws, id);
    return null;
  }

  /** 回應下載；沒有就是 false。要縮圖但沒有縮圖時給原檔。range 是 Range 標頭（影片拖進度用） */
  send(res: ServerResponse, ws: string, id: string, thumb: boolean, range?: string): boolean {
    const r = isMediaId(id) ? this.row(ws, id) : undefined;
    if (!r) return false;
    const useThumb = thumb && r.thumb > 0;
    // 沒有封面時只有圖片給原檔（影片、PDF 不要整個傳過去當縮圖）
    if (thumb && !useThumb && !r.type.startsWith("image/")) return false;
    if (!useThumb && r.type === "link") return false;
    const file = this.path(ws, id, useThumb);
    if (!existsSync(file)) return false;
    const size = useThumb ? r.thumb : r.size;
    const type = useThumb ? "image/webp" : r.type;
    const inline = useThumb || INLINE.test(type);
    const head: Record<string, string | number> = {
      "Content-Type": inline ? type : "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      // 內容不會變（id 就是內容的雜湊）
      "Cache-Control": "private, max-age=31536000, immutable",
      ...(inline ? {} : { "Content-Disposition": "attachment" }),
    };
    const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
        return true;
      }
      start = Math.max(0, start);
      end = Math.max(start, end);
      res.writeHead(206, { ...head, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
      createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
      return true;
    }
    res.writeHead(200, { ...head, "Content-Length": size });
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
    return true;
  }

  /** 整理：文件裡沒有用到的檔案記下時間，超過 KEEP_UNUSED 就刪掉 */
  sweep(now = Date.now()) {
    // 已經永久刪除的工作區：資料表的紀錄跟著消失了，檔案在這裡清掉
    if (existsSync(this.dir))
      for (const ws of readdirSync(this.dir))
        if (!this.db.prepare("SELECT 1 FROM workspaces WHERE id = ?").get(ws)) rmSync(join(this.dir, ws), { recursive: true, force: true });
    this.sweepParts(now);
    const wss = this.db.prepare("SELECT DISTINCT workspace_id ws FROM media").all() as { ws: string }[];
    for (const { ws } of wss) {
      const doc = this.perms.merged(ws);
      const live = new Set<string>();
      doc.getMap("media").forEach((m, id) => {
        live.add(id);
        // Word、PowerPoint 改過的內容與版本（Design/office-spec.md「伺服器要改的」）
        const media = m as { get?(k: string): unknown };
        if (typeof media.get !== "function") return;
        const content = media.get("content");
        if (typeof content === "string") live.add(content);
        const revs = media.get("revs") as { forEach?(f: (r: { content?: unknown }) => void): void } | undefined;
        if (typeof revs?.forEach === "function") revs.forEach((r) => void (typeof r?.content === "string" && live.add(r.content)));
      });
      // 「我的主題」的版面
      doc.getMap("slideThemes").forEach((t) => {
        const sheet = (t as { get?(k: string): unknown }).get?.("sheet");
        if (typeof sheet === "string") live.add(sheet);
      });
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

  /** 傳到一半、兩天沒有接著傳的分段檔清掉 */
  private sweepParts(now: number) {
    if (!existsSync(this.dir)) return;
    for (const ws of readdirSync(this.dir))
      for (const sub of readdirSync(join(this.dir, ws)))
        for (const f of readdirSync(join(this.dir, ws, sub)))
          if (f.endsWith(".part")) {
            const file = join(this.dir, ws, sub, f);
            if (now - statSync(file).mtimeMs > 2 * DAY) rmSync(file, { force: true });
          }
  }

  /** 備份還原成新的工作區：圖片檔也複製一份過去（原本工作區刪掉之後還看得到） */
  copyWorkspace(from: string, to: string) {
    const rows = this.db.prepare("SELECT id, type, size, thumb FROM media WHERE workspace_id = ?").all(from) as { id: string; type: string; size: number; thumb: number }[];
    const copy = (a: string, b: string) => {
      mkdirSync(join(b, ".."), { recursive: true });
      copyFileSync(a, b);
    };
    for (const r of rows) {
      const link = r.type === "link";
      if (!link && !existsSync(this.path(from, r.id))) continue;
      if (!link) copy(this.path(from, r.id), this.path(to, r.id));
      if (r.thumb && existsSync(this.path(from, r.id, true))) copy(this.path(from, r.id, true), this.path(to, r.id, true));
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

/** 一段一段讀檔案算雜湊（影片可能很大，不整個讀進記憶體） */
function hashFile(file: string): string {
  const h = createHash("sha256");
  const buf = Buffer.alloc(4 * MB);
  const fd = openSync(file, "r");
  try {
    for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0; ) h.update(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return h.digest("hex");
}

/** 先寫到暫存檔再改名，寫到一半當掉也不會留下壞掉的檔案 */
function write(file: string, data: Buffer) {
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}
