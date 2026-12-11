// 控制臺的監控（spec「伺服器控制臺」）：每分鐘取樣、記錄發生的事、判斷有沒有問題。
// 資料放在另外的 monitor.sqlite；這裡出任何錯都不能影響同步。
import { readdirSync, statfsSync, statSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MAX_WORKSPACE } from "./docs.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const GB = 1024 ** 3;
const MB = 1024 ** 2;

export type Level = "ok" | "info" | "warn" | "bad";
export type Kind = "start" | "backup" | "write" | "error" | "login" | "account" | "workspace" | "access";
export interface Event {
  id: number;
  t: number;
  level: Level;
  text: string;
  n: number;
}
export interface Problem {
  level: "warn" | "bad";
  text: string;
  note?: string;
  at?: number;
}
export const RANGES: Record<string, { span: number; step: number }> = {
  "1h": { span: HOUR, step: MIN },
  "24h": { span: DAY, step: 10 * MIN },
  "7d": { span: 7 * DAY, step: HOUR },
};

const size = (bytes: number) => (bytes >= 10 * GB ? `${Math.round(bytes / GB)} GB` : bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.round(bytes / MB)} MB`);

export class Monitor {
  readonly started = Date.now();
  private db: DatabaseSync;
  private dataDir: string;
  private timer?: NodeJS.Timeout;
  private edits = 0;
  private edited = new Map<string, number>();
  private cpu = { usage: process.cpuUsage(), t: Date.now() };
  private online: () => number;

  constructor(dataDir: string, online: () => number) {
    this.dataDir = dataDir;
    this.online = online;
    try {
      this.db = open(join(dataDir, "monitor.sqlite"));
    } catch (e) {
      // 檔案壞了也要能啟動：這次先記在記憶體
      console.error("監控資料打不開", e);
      this.db = open(":memory:");
    }
  }

  start() {
    this.log("info", "start", "伺服器啟動");
    this.timer = setInterval(() => this.sample(), MIN);
    this.timer.unref();
  }
  stop() {
    clearInterval(this.timer);
    this.flush();
    this.safe(() => this.db.close());
  }

  private safe<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch (e) {
      console.error("監控", e);
      return undefined;
    }
  }

  /** 有人改了東西 */
  edit(ws: string) {
    this.edits++;
    this.edited.set(ws, Date.now());
  }

  /** 記一筆；相同的問題 10 分鐘內合併 */
  log(level: Level, kind: Kind, text: string) {
    this.safe(() => {
      const now = Date.now();
      if (level === "warn" || level === "bad") {
        const r = this.db.prepare("UPDATE events SET n = n + 1, t = ? WHERE kind = ? AND text = ? AND first > ?").run(now, kind, text, now - 10 * MIN);
        if (r.changes) return;
      }
      this.db.prepare("INSERT INTO events (t, first, level, kind, text, n) VALUES (?, ?, ?, ?, ?, 1)").run(now, now, level, kind, text);
    });
  }

  sample() {
    this.safe(() => {
      const now = Date.now();
      const u = process.cpuUsage(this.cpu.usage);
      const cpu = ((u.user + u.system) / 1000 / Math.max(1, now - this.cpu.t)) * 100;
      this.cpu = { usage: process.cpuUsage(), t: now };
      this.db.prepare("INSERT OR REPLACE INTO samples VALUES (?, ?, ?, ?, ?)").run(now, cpu, process.memoryUsage.rss(), this.online(), this.edits);
      this.edits = 0;
      this.db.prepare("DELETE FROM samples WHERE t < ?").run(now - 7 * DAY);
      this.db.prepare("DELETE FROM events WHERE t < ? OR id <= (SELECT max(id) FROM events) - 10000").run(now - 30 * DAY);
    });
    this.flush();
  }
  private flush() {
    this.safe(() => {
      for (const [ws, t] of this.edited) this.db.prepare("INSERT INTO edited VALUES (?, ?) ON CONFLICT DO UPDATE SET t = excluded.t").run(ws, t);
      this.edited.clear();
    });
  }

  editedAt(ws: string): number {
    return this.edited.get(ws) ?? this.safe(() => (this.db.prepare("SELECT t FROM edited WHERE ws = ?").get(ws) as { t: number } | undefined)?.t) ?? 0;
  }
  latest(): { cpu: number; mem: number; edits: number } | null {
    const r = this.safe(() => this.db.prepare("SELECT cpu, mem, edits FROM samples WHERE t > ? ORDER BY t DESC LIMIT 1").get(Date.now() - 3 * MIN));
    return (r as { cpu: number; mem: number; edits: number } | undefined) ?? null;
  }
  /** 每一段時間一個點：[時間, CPU, 記憶體, 在線, 修改] */
  history(range: string): { span: number; step: number; points: number[][] } {
    const { span, step } = RANGES[range] ?? RANGES["24h"];
    const rows = this.safe(() =>
      this.db.prepare("SELECT (t / CAST(? AS INTEGER)) * CAST(? AS INTEGER) bucket, avg(cpu) cpu, avg(mem) mem, max(online) online, avg(edits) edits FROM samples WHERE t > ? GROUP BY bucket ORDER BY bucket").all(step, step, Date.now() - span),
    ) as { bucket: number; cpu: number; mem: number; online: number; edits: number }[] | undefined;
    return { span, step, points: (rows ?? []).map((r) => [r.bucket, r.cpu, r.mem, r.online, r.edits]) };
  }
  events(problems: boolean, limit: number): { events: Event[]; more: boolean } {
    const list = (this.safe(() =>
      this.db.prepare(`SELECT id, t, level, text, n FROM events ${problems ? "WHERE level IN ('warn', 'bad')" : ""} ORDER BY t DESC, id DESC LIMIT ?`).all(limit + 1),
    ) ?? []) as unknown as Event[];
    return { events: list.slice(0, limit), more: list.length > limit };
  }

  disk(): { free: number; total: number } | null {
    return this.safe(() => {
      const s = statfsSync(this.dataDir);
      return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
    }) ?? null;
  }
  dataSize(): number {
    return readdirSync(this.dataDir).filter((f) => f.startsWith("banyan.sqlite")).reduce((n, f) => n + (statSync(join(this.dataDir, f), { throwIfNoEntry: false })?.size ?? 0), 0);
  }

  /** 現在有什麼問題，嚴重的在前面 */
  problems(o: { lastBackup: number; since: number; workspaces: { name: string; size: number }[]; disk?: { free: number; total: number } | null }): Problem[] {
    const now = Date.now();
    const out: Problem[] = [];
    const add = (level: Problem["level"], text: string, more: Omit<Problem, "level" | "text"> = {}) => out.push({ level, text, ...more });

    const disk = o.disk === undefined ? this.disk() : o.disk;
    if (disk && disk.free < 10 * GB) add(disk.free < GB ? "bad" : "warn", `硬碟只剩 ${size(disk.free)}`, { note: `共 ${size(disk.total)}` });

    if (o.workspaces.length && o.since) {
      const age = now - (o.lastBackup || o.since);
      if (age > 27 * HOUR) add(age > 48 * HOUR ? "bad" : "warn", age > 48 * HOUR ? `${Math.floor(age / DAY)} 天沒有成功備份` : "今天還沒有成功備份", o.lastBackup ? { note: "上次", at: o.lastBackup } : { note: "還沒有備份過" });
    }

    const mem = (this.safe(() => this.db.prepare("SELECT t, mem FROM samples WHERE t > ? ORDER BY t DESC").all(now - 5.5 * MIN)) ?? []) as { mem: number }[];
    const low = mem.length >= 5 ? Math.min(...mem.map((m) => m.mem)) / memoryLimit() : 0;
    if (low > 0.85) add(low > 0.95 ? "bad" : "warn", "記憶體快用完了", { note: `${Math.round(low * 100)}%` });

    const recent = (kind: Kind) => this.safe(() => this.db.prepare("SELECT max(t) t, sum(n) n FROM events WHERE kind = ? AND level IN ('warn', 'bad') AND t > ?").get(kind, now - HOUR)) as { t: number | null; n: number } | undefined;
    const write = recent("write");
    if (write?.t) add("bad", "有資料寫不進去", { note: `${write.n} 次`, at: write.t });
    const error = recent("error");
    if (error?.t) add("warn", "伺服器發生錯誤", { note: `${error.n} 次`, at: error.t });
    const login = recent("login");
    if (login?.t) add("warn", "有人試太多次密碼，已擋下", { at: login.t });

    for (const w of o.workspaces) {
      if (w.size > MAX_WORKSPACE) add("bad", `「${w.name}」太大，不能再修改`, { note: size(w.size) });
      else if (w.size > MAX_WORKSPACE * 0.8) add("warn", `「${w.name}」快到大小上限`, { note: size(w.size) });
    }
    return out.sort((a, b) => Number(b.level === "bad") - Number(a.level === "bad"));
  }
}

/** 容器的記憶體上限；沒有限制就是整台機器的 */
export function memoryLimit(): number {
  const limit = process.constrainedMemory();
  return limit && limit < totalmem() ? limit : totalmem();
}

function open(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS samples (t INTEGER PRIMARY KEY, cpu REAL NOT NULL, mem INTEGER NOT NULL, online INTEGER NOT NULL, edits INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, first INTEGER NOT NULL, level TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, n INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS events_t ON events (t);
    CREATE TABLE IF NOT EXISTS edited (ws TEXT PRIMARY KEY, t INTEGER NOT NULL);
  `);
  return db;
}
