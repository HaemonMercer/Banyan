// Word 的同步表格（Design/office-spec.md「同步的表格」）：來源寫在表格的替代文字（w:tblDescription），
// 格子的字不能直接改，更新時保留樣式、欄寬和自己改的格子設定。
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Store } from "../../store/doc";
import type { DbTable } from "../dbTable";
import { gridOf, sigOf, syncHere, syncText, type SyncSrc } from "../syncTable";
import { attr, child, el, parseBit, setChild, withAttrs, xmlText } from "../xml";
import type { WordFile } from "./file";
import type { PageSetup } from "./schema";
import { TBLPR } from "./tableEdit";
import { wordTable } from "./dbTable";

const prEl = (pr: string) => (pr ? parseBit(pr) : el("w:tblPr"));
/** 表格的替代文字 */
export const descOf = (pr: string): string | null => (pr.includes("tblDescription") ? (attr(child(prEl(pr), "w:tblDescription"), "w:val") ?? null) : null);
export const withDesc = (pr: string, text: string | null) => xmlText(setChild(prEl(pr), "w:tblDescription", text === null ? null : el("w:tblDescription", { "w:val": text }), TBLPR));

/** 表格每一格的字，照列 */
export const nodeGrid = (t: PMNode): string[][] => {
  const out: string[][] = [];
  t.forEach((r) => {
    const row: string[] = [];
    r.forEach((c) => void row.push(c.textContent));
    out.push(row);
  });
  return out;
};

export interface Synced {
  pos: number;
  node: PMNode;
  src: SyncSrc;
}
/** 檔案裡的同步表格（格子裡的表格不算） */
export function syncedIn(store: Store, doc: PMNode): Synced[] {
  const out: Synced[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name === "table") {
      const src = syncHere(store, descOf(n.attrs.pr as string));
      if (src) out.push({ pos, node: n, src });
      return false;
    }
    return n.type.name === "section" || n.type.name === "doc";
  });
  return out;
}

/** 這次修改改到了同步表格的字（或欄列）：要擋下來。整個表格刪掉、貼上沒改過的同步表格可以 */
export function editsSynced(store: Store, before: PMNode, after: PMNode): Synced | null {
  const was = syncedIn(store, before);
  if (!was.length) return null;
  const seen = new Set(was.map((s) => `${descOf(s.node.attrs.pr as string)}\u0000${sigOf(nodeGrid(s.node))}`));
  for (const s of syncedIn(store, after)) {
    const sig = sigOf(nodeGrid(s.node));
    if (!seen.has(`${descOf(s.node.attrs.pr as string)}\u0000${sig}`) && sig !== s.src.sig) return s;
  }
  return null;
}

/** 照新的資料重做表格：保留樣式（tblPr）、欄一樣時的欄寬和每一格的設定（底色等） */
export async function rebuild(f: WordFile, doc: PMNode, old: PMNode | null, t: DbTable, src: Omit<SyncSrc, "sig">, viewName: string, page: PageSetup): Promise<PMNode> {
  const fresh = await wordTable(f, doc, t, page);
  const sig = sigOf(gridOf(t));
  const desc = syncText({ ...src, sig }, t.title, viewName);
  if (!old) return fresh.type.create({ ...fresh.attrs, pr: withDesc(fresh.attrs.pr as string, desc) }, fresh.content);
  // 合計列有沒有：照新的開關
  const foot = t.rows[t.rows.length - 1]?.kind === "total";
  let pr = prEl(old.attrs.pr as string);
  const look = child(pr, "w:tblLook");
  if (look) pr = setChild(pr, "w:tblLook", withAttrs(look, { "w:lastRow": foot ? 1 : 0 }), TBLPR);
  const oldHead = old.firstChild ? nodeGrid(old)[0] : [];
  const same = oldHead.length === t.head.length && oldHead.every((h, i) => h === t.head[i]);
  // 每一格的設定：同一列（第一格的字）同一欄
  const keyOf = (r: PMNode, i: number) => `${r.childCount === 1 && t.head.length > 1 ? "g:" : ""}${r.firstChild?.textContent ?? ""}\u0000${i}`;
  const cells = new Map<string, PMNode>();
  if (same) old.forEach((r) => r.forEach((c, _, i) => void cells.set(keyOf(r, i), c)));
  const widths = same ? (old.firstChild?.content.content.map((c) => c.attrs.colwidth as number[] | null) ?? []) : [];
  const rows: PMNode[] = [];
  fresh.forEach((r) => {
    const kids: PMNode[] = [];
    r.forEach((c, _, i) => {
      const was = cells.get(keyOf(r, i));
      const colwidth = r.childCount === 1 && t.head.length > 1 ? (same ? widths.flatMap((w) => w ?? []) : c.attrs.colwidth) : same && widths[i] ? widths[i] : c.attrs.colwidth;
      kids.push(c.type.create({ ...c.attrs, colwidth, ...(was && { pr: was.attrs.pr }) }, c.content));
    });
    rows.push(r.type.create(r.attrs, kids));
  });
  return fresh.type.create({ ...fresh.attrs, pr: withDesc(xmlText(pr), desc) }, rows);
}
