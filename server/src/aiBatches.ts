// AI 的修改（spec「伺服器的 MCP 第二批」）：一批一列存在 ai_batches，內容是前端共用的 Batch（src/ai/batches.ts）。
// 留 30 天；清單只給這個工作區的成員看（api.ts 把關）。
import type { DatabaseSync } from "node:sqlite";

const KEEP = 30 * 86400_000;

/** 和 src/ai/batches.ts 的 Batch 一樣；伺服器只看這幾個欄位，其他原樣存回去 */
export interface StoredBatch {
  id: string;
  ws: string;
  grant: string;
  user: string;
  client: string;
  at: number;
  undone?: number;
  cards: { undone?: number }[];
  [k: string]: unknown;
}

export function createAiLog(db: DatabaseSync) {
  const purge = () => db.prepare("DELETE FROM ai_batches WHERE at < ?").run(Date.now() - KEEP);
  const parse = (r: { data: string } | undefined) => (r ? (JSON.parse(r.data) as StoredBatch) : null);
  return {
    /** 這個連線在這個工作區最近的一批（看能不能接著用由呼叫的人決定） */
    latest: (grant: string, ws: string) =>
      parse(db.prepare("SELECT data FROM ai_batches WHERE grant_id = ? AND workspace_id = ? ORDER BY at DESC LIMIT 1").get(grant, ws) as { data: string } | undefined),
    get: (ws: string, id: string) => parse(db.prepare("SELECT data FROM ai_batches WHERE id = ? AND workspace_id = ?").get(id, ws) as { data: string } | undefined),
    save(b: StoredBatch) {
      db.prepare(
        `INSERT INTO ai_batches (id, workspace_id, grant_id, user_id, client, at, undone, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET at = excluded.at, undone = excluded.undone, data = excluded.data`,
      ).run(b.id, b.ws, b.grant, b.user, b.client, b.at, b.undone ?? null, JSON.stringify(b));
      if (Math.random() < 0.02) purge();
    },
    /** 新的在前 */
    list(ws: string, limit = 200): StoredBatch[] {
      return (db.prepare("SELECT data FROM ai_batches WHERE workspace_id = ? AND at > ? ORDER BY at DESC LIMIT ?").all(ws, Date.now() - KEEP, limit) as { data: string }[]).map(
        (r) => JSON.parse(r.data) as StoredBatch,
      );
    },
    /** 幾個工作區今天的批數和最近一批（設定 › AI） */
    since(wsList: string[], t: number): { ws: string; data: StoredBatch }[] {
      if (!wsList.length) return [];
      const q = wsList.map(() => "?").join(", ");
      return (db.prepare(`SELECT workspace_id ws, data FROM ai_batches WHERE workspace_id IN (${q}) AND at > ? ORDER BY at DESC`).all(...wsList, t) as { ws: string; data: string }[]).map((r) => ({
        ws: r.ws,
        data: JSON.parse(r.data) as StoredBatch,
      }));
    },
    purge,
  };
}
export type AiLog = ReturnType<typeof createAiLog>;
