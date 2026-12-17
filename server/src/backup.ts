// 每天備份、保留 30 天（spec「備份與還原」）。
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import type { Manifest, Permissions } from "./access.ts";

const KEEP = 30;
const DAY = 86400_000;
const FILE = /^(\d{4}-\d{2}-\d{2})_(\d+)\.ybin\.gz$/;
const DB_FILE = /^\d{4}-\d{2}-\d{2}\.sqlite$/;

export const localDate = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export class Backups {
  private dir: string;
  private db: DatabaseSync;
  private perms: Permissions;
  private timer?: NodeJS.Timeout;
  /** 最近一次備份失敗了 */
  failed = false;
  private onResult: (ok: boolean) => void;

  constructor(dataDir: string, db: DatabaseSync, perms: Permissions, onResult: (ok: boolean) => void = () => {}) {
    this.dir = join(dataDir, "backups");
    this.db = db;
    this.perms = perms;
    this.onResult = onResult;
  }

  /** 今天還沒備份就備份，之後每小時檢查一次（3 點以後才做當天的） */
  start() {
    const tick = () => {
      if (new Date().getHours() >= 3) this.tryRun();
    };
    tick();
    this.timer = setInterval(tick, 3600_000);
    this.timer.unref();
  }
  stop = () => clearInterval(this.timer);

  /** 備份並回報結果；force 是今天備份過也重做 */
  tryRun(force = false): boolean {
    try {
      const wrote = this.run(localDate(), force);
      this.failed = false;
      if (wrote) this.onResult(true);
      return true;
    } catch (e) {
      console.error("備份失敗", e);
      this.failed = true;
      this.onResult(false);
      return false;
    }
  }

  /** 最後一次成功備份的時間；資料庫那份是最後寫的 */
  last(): number {
    const dir = join(this.dir, "database");
    if (!existsSync(dir)) return 0;
    return Math.max(0, ...readdirSync(dir).filter((f) => DB_FILE.test(f)).map((f) => statSync(join(dir, f)).mtimeMs));
  }

  run(date = localDate(), force = false): boolean {
    this.db.prepare("DELETE FROM workspaces WHERE deleted_at < ?").run(Date.now() - 30 * DAY);
    const list = this.db.prepare("SELECT id FROM workspaces WHERE deleted_at IS NULL").all() as { id: string }[];
    for (const { id } of list) {
      const dir = join(this.dir, id);
      mkdirSync(dir, { recursive: true });
      const files = readdirSync(dir).filter((f) => FILE.test(f)).sort();
      const today = files.filter((f) => f.startsWith(date));
      if (today.length && !force) continue;
      const doc = this.perms.merged(id);
      const name = `${date}_${doc.getMap("cards").size}.ybin.gz`;
      write(join(dir, name), gzipSync(Y.encodeStateAsUpdate(doc)));
      // 拆開的工作區：另外記下每份文件放了哪些東西、誰的、分享給誰，還原時照原樣拆回去
      const manifest = join(dir, `${date}.units.json.gz`);
      if (this.perms.isSplit(id)) write(manifest, gzipSync(JSON.stringify(this.perms.manifest(id))));
      else rmSync(manifest, { force: true });
      for (const f of today) if (f !== name) rmSync(join(dir, f));
      const old = files.filter((f) => !today.includes(f));
      for (const f of old.slice(0, Math.max(0, old.length + 1 - KEEP))) {
        rmSync(join(dir, f));
        rmSync(join(dir, `${FILE.exec(f)![1]}.units.json.gz`), { force: true });
      }
    }
    // 整個資料庫（帳號、成員）也備份一份，伺服器壞掉時可以整份搬回去
    const dir = join(this.dir, "database");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${date}.sqlite`);
    if (existsSync(file) && !force) return false;
    // 上次寫到一半留下的
    rmSync(`${file}.tmp`, { force: true });
    this.db.prepare("VACUUM INTO ?").run(`${file}.tmp`);
    renameSync(`${file}.tmp`, file);
    for (const f of readdirSync(dir).filter((f) => DB_FILE.test(f)).sort().slice(0, -7)) rmSync(join(dir, f));
    return true;
  }

  list(ws: string): { date: string; cards: number }[] {
    const dir = join(this.dir, ws);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .map((f) => FILE.exec(f))
      .filter((m) => m !== null)
      .map((m) => ({ date: m[1], cards: +m[2] }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  read(ws: string, date: string): Uint8Array | null {
    const b = this.list(ws).find((x) => x.date === date);
    return b ? gunzipSync(readFileSync(join(this.dir, ws, `${b.date}_${b.cards}.ybin.gz`))) : null;
  }

  /** 拆開的工作區那天的分法；拆開前的備份沒有 */
  manifest(ws: string, date: string): Manifest | null {
    const f = join(this.dir, ws, `${date}.units.json.gz`);
    if (!existsSync(f)) return null;
    try {
      return JSON.parse(gunzipSync(readFileSync(f)).toString("utf8")) as Manifest;
    } catch {
      return null;
    }
  }
}

function write(file: string, data: Uint8Array) {
  writeFileSync(`${file}.tmp`, data);
  renameSync(`${file}.tmp`, file);
}
