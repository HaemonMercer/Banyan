// 工作區的 Yjs 文件存在 SQLite：每個修改先記一筆，累積後合併成一份。
import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { tx } from "./db.ts";

const COMPACT_AT = 200;
/** 工作區最大多少，超過就不能再修改 */
export const MAX_WORKSPACE = 500 * 1024 * 1024;

export class Docs {
  private db: DatabaseSync;
  /** 上次寫入失敗的工作區：下次要整份重寫 */
  private broken = new Set<string>();

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  append(ws: string, update: Uint8Array) {
    try {
      this.db.prepare("INSERT INTO doc_updates (workspace_id, data) VALUES (?, ?)").run(ws, update);
    } catch (e) {
      this.broken.add(ws);
      throw e;
    }
  }

  load(ws: string, into = new Y.Doc()): Y.Doc {
    const snap = this.db.prepare("SELECT state FROM doc_snapshots WHERE workspace_id = ?").get(ws) as { state: Uint8Array } | undefined;
    const ups = this.db.prepare("SELECT data FROM doc_updates WHERE workspace_id = ? ORDER BY seq").all(ws) as { data: Uint8Array }[];
    into.transact(() => {
      if (snap) Y.applyUpdate(into, snap.state);
      for (const u of ups) Y.applyUpdate(into, u.data);
    }, "load");
    return into;
  }

  /** 更新紀錄夠多（或上次寫入失敗）就合併成一份 */
  compact(ws: string, doc: Y.Doc, force = false) {
    const { n } = this.db.prepare("SELECT count(*) n FROM doc_updates WHERE workspace_id = ?").get(ws) as { n: number };
    if (!force && n < COMPACT_AT && !this.broken.has(ws)) return;
    this.replace(ws, Y.encodeStateAsUpdate(doc));
    this.broken.delete(ws);
  }

  replace(ws: string, state: Uint8Array) {
    tx(this.db, () => {
      this.db.prepare("INSERT INTO doc_snapshots VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at").run(ws, state, Date.now());
      this.db.prepare("DELETE FROM doc_updates WHERE workspace_id = ?").run(ws);
    });
  }

  size(ws: string): number {
    const q = (sql: string) => (this.db.prepare(sql).get(ws) as { n: number | null }).n ?? 0;
    return q("SELECT sum(length(state)) n FROM doc_snapshots WHERE workspace_id = ?") + q("SELECT sum(length(data)) n FROM doc_updates WHERE workspace_id = ?");
  }
}
