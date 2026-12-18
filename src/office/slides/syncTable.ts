// PowerPoint 的同步表格（Design/office-spec.md「同步的表格」，設計圖 103b）：來源寫在表格的替代文字（p:cNvPr 的 descr），
// 格子的字不能直接改；更新時保留位置、寬度、樣式和自己改的格子設定，列多了往下長。
import type { Store } from "../../store/doc";
import type { DbTable } from "../dbTable";
import { gridOf, sigOf, syncHere, syncText, type SyncSrc } from "../syncTable";
import { attr, child, els, isEl, path, textOf, withAttrs, withKids, type El } from "../xml";
import { rowHeight, tableFrame } from "./dbTable";
import type { Box, Slide } from "./file";
import { shapesOf } from "./file";
import { sizesOf, tableOf } from "./table";
import { markOf } from "./tableStyle";

export const descrOf = (e: El): string | null => (e.name === "p:graphicFrame" ? (attr(path(e, "p:nvGraphicFramePr", "p:cNvPr"), "descr") ?? null) : null);
/** 換替代文字；null 是拿掉（取消同步） */
export function setDescr(e: El, text: string | null): El {
  const nv = child(e, "p:nvGraphicFramePr");
  if (!nv) return e;
  const next = withKids(nv, nv.kids.map((k) => (isEl(k) && k.name === "p:cNvPr" ? withAttrs(k, { descr: text }) : k)));
  return withKids(e, e.kids.map((k) => (k === nv ? next : k)));
}

/** 每一格的字；合併進去的格子不算 */
export function frameGrid(e: El): string[][] {
  const t = tableOf(e);
  return els(t, "a:tr").map((tr) => els(tr, "a:tc").filter((tc) => !attr(tc, "hMerge") && !attr(tc, "vMerge")).map((tc) => textOf(child(tc, "a:txBody") ?? tc)));
}

export interface SyncedFrame {
  id: string;
  e: El;
  src: SyncSrc;
}
export const syncedFrames = (store: Store, root: El): SyncedFrame[] =>
  shapesOf(root).flatMap(({ id, e }) => {
    const src = tableOf(e) && syncHere(store, descrOf(e));
    return src ? [{ id, e, src }] : [];
  });

/** 這次修改改到了同步表格的字或欄列：要擋下來。刪掉整個表格、貼上沒改過的可以 */
export function editsFrames(store: Store, before: Slide[], after: Slide[]): SyncedFrame | null {
  const was = before.flatMap((s) => syncedFrames(store, s.root));
  if (!was.length) return null;
  const seen = new Set(was.map((f) => `${descrOf(f.e)}\u0000${sigOf(frameGrid(f.e))}`));
  const old = new Map(before.map((s) => [s.key, s.root]));
  for (const s of after) {
    // 沒動到的投影片不用看
    if (old.get(s.key) === s.root) continue;
    for (const f of syncedFrames(store, s.root)) {
      const sig = sigOf(frameGrid(f.e));
      if (!seen.has(`${descrOf(f.e)}\u0000${sig}`) && sig !== f.src.sig) return f;
    }
  }
  return null;
}

/** 表格現在的字級（第一個有字的格子） */
export function ptOf(e: El): number | undefined {
  for (const tr of els(tableOf(e), "a:tr")) for (const tc of els(tr, "a:tc")) for (const p of els(child(tc, "a:txBody"), "a:p")) for (const r of els(p, "a:r")) {
    const sz = Number(attr(child(r, "a:rPr"), "sz") ?? 0) / 100;
    if (sz) return sz;
  }
  return undefined;
}

/** 照新的資料重做：位置、寬度、樣式照舊；欄一樣時欄寬照舊；列高照字級，列多了往下長 */
export function rebuildFrame(old: El, id: string, box: Box, t: DbTable, src: Omit<SyncSrc, "sig">, viewName: string): El {
  const sig = sigOf(gridOf(t));
  const desc = syncText({ ...src, sig }, t.title, viewName);
  const oldGrid = frameGrid(old);
  const same = oldGrid[0]?.length === t.head.length && oldGrid[0].every((h, i) => h === t.head[i]);
  const widths = same ? sizesOf(old, "col") : undefined;
  const scale = widths ? box.w / widths.reduce((a, b) => a + b, 0) : 1;
  // 字級：縮小過的照記下的；不然照表格現在的
  const pt = src.pt ?? ptOf(old);
  const n = Number(id.split(".").pop());
  const made = tableFrame(t, t.rows, box, markOf(old), { pt, widths: widths?.map((w) => w * scale), desc })(Number(attr(path(old, "p:nvGraphicFramePr", "p:cNvPr"), "id") ?? n + 2));
  if (!same) return made;
  // 自己改過的格子設定（底色等）：同一列（第一格的字）同一欄
  const tcs = (e: El) => els(tableOf(e), "a:tr").map((tr) => els(tr, "a:tc"));
  const key = (row: El[], i: number) => `${textOf(child(row[0], "a:txBody") ?? row[0])}\u0000${i}`;
  const pr = new Map<string, El>();
  for (const row of tcs(old)) row.forEach((tc, i) => pr.set(key(row, i), child(tc, "a:tcPr")!));
  const rows = tcs(made).map((row) => row.map((tc, i) => {
    const was = pr.get(key(row, i));
    return was ? withKids(tc, tc.kids.map((k) => (isEl(k) && k.name === "a:tcPr" ? was : k))) : tc;
  }));
  const tbl = tableOf(made)!;
  let r = 0;
  const nextTbl = withKids(tbl, tbl.kids.map((k) => (isEl(k) && k.name === "a:tr" ? withKids(k, rows[r++]) : k)));
  const swap = (e: El): El => (e === tbl ? nextTbl : withKids(e, e.kids.map((k) => (isEl(k) ? swap(k) : k))));
  return swap(made);
}

/** 表格的高：列數乘列高（照現在的字級） */
export const heightOf = (t: DbTable, pt: number) => rowHeight(pt) * (t.rows.length + 1);
