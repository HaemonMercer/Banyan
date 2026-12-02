import type { Commit } from "./model";

/**
 * 提交圖（參考 Fork 的 commit graph；純函式）：照提交清單的順序（`--date-order`，子在父前面）把每個提交放到一條「線道」，
 * 每一列記住進來（上半）與出去（下半）時每條線道在等哪個提交，畫的時候兩兩連起來（`GraphCell`）。
 * 線道不壓縮（只拿掉最後面空的），所以同一條分支的線一直在同一欄；顏色在線道建立時決定，跟著線道走。
 */

export interface Lane {
  /** 這條線道在等的提交 */
  sha: string;
  /** 顏色編號（`GRAPH_COLORS` 輪流） */
  color: number;
}

export interface GraphRow {
  /** 這個提交在第幾欄 */
  col: number;
  color: number;
  /** 進來時的線道（上半） */
  lanesIn: (Lane | null)[];
  /** 出去時的線道（下半） */
  lanesOut: (Lane | null)[];
  /** 從提交連到下半的哪些線道（父提交） */
  joins: number[];
}

export function layoutGraph(commits: Commit[]): GraphRow[] {
  const rows: GraphRow[] = [];
  let lanes: (Lane | null)[] = [];
  let nextColor = 0;
  const freeSlot = (ls: (Lane | null)[]) => {
    const i = ls.indexOf(null);
    return i < 0 ? ls.length : i;
  };
  for (const c of commits) {
    const lanesIn = lanes.slice();
    let col = lanes.findIndex((l) => l?.sha === c.sha);
    const next = lanes.slice();
    if (col < 0) {
      // 分支的最新提交：開一條新的線道
      col = freeSlot(next);
      next[col] = { sha: c.sha, color: nextColor++ };
    }
    const color = next[col]!.color;
    // 其他也在等這個提交的線道（分支在這裡分出去的）合進來
    for (let i = 0; i < next.length; i++) if (i !== col && next[i]?.sha === c.sha) next[i] = null;
    const joins: number[] = [];
    const [first, ...rest] = c.parents;
    if (!first) {
      next[col] = null;
    } else {
      const j = next.findIndex((l, i) => i !== col && l?.sha === first);
      if (j >= 0 && j < col) {
        // 第一個父提交已經有線道在左邊等：接過去，這條結束
        next[col] = null;
        joins.push(j);
      } else {
        // 第一個父提交留在這條（主線靠左）；右邊等同一個提交的線道併過來
        if (j >= 0) next[j] = null;
        next[col] = { sha: first, color };
        joins.push(col);
      }
    }
    for (const p of rest) {
      let j = next.findIndex((l) => l?.sha === p);
      if (j < 0) {
        j = freeSlot(next);
        next[j] = { sha: p, color: nextColor++ };
      }
      joins.push(j);
    }
    while (next.length && next[next.length - 1] === null) next.pop();
    rows.push({ col, color, lanesIn, lanesOut: next, joins });
    lanes = next;
  }
  return rows;
}

/** 這一列畫圖要的寬度（欄數） */
export const graphWidth = (r: GraphRow) => Math.max(r.lanesIn.length, r.lanesOut.length, r.col + 1);

/** 一列要畫的線：[x1 欄, y1（0 上、1 中、2 下）, x2 欄, y2, 顏色] */
export type Segment = [number, 0 | 1 | 2, number, 0 | 1 | 2, number];

export function rowSegments(r: GraphRow, sha: string): Segment[] {
  const segs: Segment[] = [];
  r.lanesIn.forEach((l, i) => {
    if (!l) return;
    if (l.sha === sha) {
      segs.push([i, 0, r.col, 1, l.color]);
      return;
    }
    // 經過這一列的線：找下半同一個提交的線道（優先同一欄）
    const j = r.lanesOut[i]?.sha === l.sha ? i : r.lanesOut.findIndex((o) => o?.sha === l.sha);
    if (j >= 0) segs.push([i, 0, j, 2, l.color]);
  });
  for (const j of r.joins) segs.push([r.col, 1, j, 2, r.lanesOut[j]?.color ?? r.color]);
  return segs;
}

/** 線道的顏色：文字色盤（`--tc-*`，淺色、深色各有一組） */
export const GRAPH_COLORS = ["blue", "orange", "purple", "green", "pink", "yellow", "red", "brown"].map((c) => `var(--tc-${c})`);
export const graphColor = (n: number) => GRAPH_COLORS[n % GRAPH_COLORS.length];
