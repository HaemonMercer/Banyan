// 工作區的 Yjs 文件存在 SQLite：每個修改先記一筆，累積後合併成一份。
import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { tx } from "./db.ts";

const COMPACT_AT = 200;
/** 工作區最大多少，超過就不能再修改 */
export const MAX_WORKSPACE = 500 * 1024 * 1024;

/** 拆開的工作區的一份文件：名字裡有「/」 */
export const isUnit = (name: string) => name.includes("/");
const wsOf = (name: string) => name.split("/")[0];

/** 一份文件存在哪些資料表 */
function tables(name: string) {
  return isUnit(name)
    ? { snap: "unit_snapshots", ups: "unit_updates", col: "name" }
    : { snap: "doc_snapshots", ups: "doc_updates", col: "workspace_id" };
}

export class Docs {
  private db: DatabaseSync;
  /** 上次寫入失敗的工作區：下次要整份重寫 */
  private broken = new Set<string>();

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  append(ws: string, update: Uint8Array) {
    try {
      if (isUnit(ws)) this.db.prepare("INSERT INTO unit_updates (name, workspace_id, data) VALUES (?, ?, ?)").run(ws, wsOf(ws), update);
      else this.db.prepare("INSERT INTO doc_updates (workspace_id, data) VALUES (?, ?)").run(ws, update);
    } catch (e) {
      this.broken.add(ws);
      throw e;
    }
  }

  load(ws: string, into = new Y.Doc()): Y.Doc {
    const t = tables(ws);
    const snap = this.db.prepare(`SELECT state FROM ${t.snap} WHERE ${t.col} = ?`).get(ws) as { state: Uint8Array } | undefined;
    const ups = this.db.prepare(`SELECT data FROM ${t.ups} WHERE ${t.col} = ? ORDER BY seq`).all(ws) as { data: Uint8Array }[];
    into.transact(() => {
      if (snap) Y.applyUpdate(into, snap.state);
      for (const u of ups) Y.applyUpdate(into, u.data);
    }, "load");
    return into;
  }

  /** 更新紀錄夠多（或上次寫入失敗）就合併成一份 */
  compact(ws: string, doc: Y.Doc, force = false) {
    const t = tables(ws);
    const { n } = this.db.prepare(`SELECT count(*) n FROM ${t.ups} WHERE ${t.col} = ?`).get(ws) as { n: number };
    if (!force && n < COMPACT_AT && !this.broken.has(ws)) return;
    this.replace(ws, Y.encodeStateAsUpdate(doc));
    this.broken.delete(ws);
  }

  replace(ws: string, state: Uint8Array) {
    tx(this.db, () => this.replaceIn(ws, state));
  }

  /** 已經在 transaction 裡的時候用 */
  replaceIn(ws: string, state: Uint8Array) {
    if (isUnit(ws)) {
      this.db.prepare("INSERT INTO unit_snapshots VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at").run(ws, wsOf(ws), state, Date.now());
      this.db.prepare("DELETE FROM unit_updates WHERE name = ?").run(ws);
    } else {
      this.db.prepare("INSERT INTO doc_snapshots VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at").run(ws, state, Date.now());
      this.db.prepare("DELETE FROM doc_updates WHERE workspace_id = ?").run(ws);
    }
  }

  /** 一份文件，或整個工作區（拆開的話是所有文件加起來）的大小 */
  size(ws: string): number {
    const q = (sql: string) => (this.db.prepare(sql).get(ws) as { n: number | null }).n ?? 0;
    if (isUnit(ws)) return q("SELECT sum(length(state)) n FROM unit_snapshots WHERE name = ?") + q("SELECT sum(length(data)) n FROM unit_updates WHERE name = ?");
    return (
      q("SELECT sum(length(state)) n FROM doc_snapshots WHERE workspace_id = ?") +
      q("SELECT sum(length(data)) n FROM doc_updates WHERE workspace_id = ?") +
      q("SELECT sum(length(state)) n FROM unit_snapshots WHERE workspace_id = ?") +
      q("SELECT sum(length(data)) n FROM unit_updates WHERE workspace_id = ?")
    );
  }

  /** 拆開的工作區的所有文件名字 */
  units(ws: string): string[] {
    return (this.db.prepare("SELECT name FROM units WHERE workspace_id = ? ORDER BY created_at, name").all(ws) as { name: string }[]).map((r) => r.name);
  }

  remove(name: string) {
    if (!isUnit(name)) return;
    this.db.prepare("DELETE FROM unit_snapshots WHERE name = ?").run(name);
    this.db.prepare("DELETE FROM unit_updates WHERE name = ?").run(name);
  }
}
