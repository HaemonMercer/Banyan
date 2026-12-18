// 同步的表格（Design/office-spec.md「同步的表格」，設計圖 103～103c）：
// 資料庫放進 Word、PowerPoint 的表格記得來源，資料庫改了跟著更新。來源寫在表格的「替代文字」，
// 表格複製到別的檔案、下載後再加回來都還認得。
import type { Store } from "../store/doc";
import type { DatabaseItem, DbView } from "../store/model";
import { dbTable, type DbTable } from "./dbTable";

export interface SyncSrc {
  /** 工作區的代號（Store.workspace）；別的工作區的表格當成一般的表格 */
  ws: string;
  board: string;
  db: string;
  view: string;
  /** 上次寫進去的字（每一格）的指紋：不一樣就是在別的地方改過 */
  sig: string;
  /** PowerPoint 的字級：「縮小字」之後照這個 */
  pt?: number;
}

const TAG = /\[banyan-sync ([^\]]*)\]/;
const KEYS = ["ws", "board", "db", "view", "sig", "pt"] as const;

/** 替代文字：第一行給人看，第二行是 Banyan 認得的來源 */
export function syncText(src: SyncSrc, title: string, viewName: string): string {
  const parts = KEYS.filter((k) => src[k] !== undefined && src[k] !== "").map((k) => `${k}=${encodeURIComponent(String(src[k]))}`);
  return `Banyan 同步表格：${title}（${viewName}）\n[banyan-sync ${parts.join(" ")}]`;
}
export function readSync(text: string | null | undefined): SyncSrc | null {
  const m = text && TAG.exec(text);
  if (!m) return null;
  const o: Record<string, string> = {};
  for (const p of m[1].split(" ")) {
    const i = p.indexOf("=");
    if (i > 0) o[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1));
  }
  if (!o.board || !o.db || !o.view) return null;
  return { ws: o.ws ?? "", board: o.board, db: o.db, view: o.view, sig: o.sig ?? "", ...(o.pt && { pt: Number(o.pt) }) };
}
/** 是這個工作區的同步表格；別的工作區的、沒有標記的是 null */
export const syncHere = (store: Store, text: string | null | undefined): SyncSrc | null => {
  const s = readSync(text);
  return s && (!s.ws || !store.workspace || s.ws === store.workspace) ? s : null;
};

/** 表格每一格的字：分組列只有一格（合併的） */
export const gridOf = (t: DbTable): string[][] => [t.head, ...t.rows.map((r) => (r.kind === "group" ? [r.text] : r.cells.map((c) => c.text)))];
export function sigOf(grid: string[][]): string {
  const s = JSON.stringify(grid.map((r) => r.map((c) => c.trim())));
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
  return (h >>> 0).toString(36) + s.length.toString(36);
}

export type SyncState =
  | { kind: "ok"; table: DbTable; db: DatabaseItem; view: DbView }
  | { kind: "deleted"; title: string }
  | { kind: "view"; db: DatabaseItem }
  | { kind: "hidden" };

/** 照現在的資料庫算出表格；資料庫、檢視不見了，或看不到那個白板 */
export function resolveSync(store: Store, src: SyncSrc): SyncState {
  const snap = store.getSnapshot();
  const items = snap.items[src.board];
  if (!items) return { kind: "hidden" };
  const db = items[src.db];
  if (db?.type !== "database") return { kind: "deleted", title: "" };
  const view = db.views.find((v) => v.id === src.view);
  if (!view) return { kind: "view", db };
  return { kind: "ok", table: dbTable(snap, src.board, db, view), db, view };
}

/** 標籤上的字 */
export function syncLabel(st: SyncState): { text: string; tone: "ok" | "warn" | "lock" } {
  if (st.kind === "ok") return { text: `${st.table.title}・${st.view.name}`, tone: "ok" };
  if (st.kind === "deleted") return { text: "資料庫已刪除", tone: "warn" };
  if (st.kind === "view") return { text: "檢視已刪除", tone: "warn" };
  return { text: "看不到來源", tone: "lock" };
}
