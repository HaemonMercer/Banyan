// 資料庫 → PowerPoint 的表格（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」，設計圖 102b、102c）：
// 放在內容區；欄太多時字縮小（最小 10 pt）；一張放不下時先問，可以分成好幾張，每張都有標題列。
import type { DbCell, DbRow, DbTable } from "../dbTable";
import { attr, el, textOf, withAttrs, withKids, isEl, type El } from "../xml";
import { isBody, layOut } from "./cards";
import { addShape, boxOf, editShape, nv, placeholder, PX, setBox, shapesOf, type Slide, type SlideFile } from "./file";
import type { Rect } from "./insert";
import { gridOf, sigOf, syncText, type SyncSrc } from "../syncTable";
import { dbTableLook, type markOf } from "./tableStyle";

const TABLE = "http://schemas.openxmlformats.org/drawingml/2006/table";
const PT = 96 / 72;
const PAD_X = 9.6;
const PAD_Y = 4.8;
const MAX_PT = 18;
const MIN_PT = 10;

type Look = ReturnType<typeof markOf>;

/** 替代文字（同步表格的來源）放在 p:cNvPr 的 descr */
const withDescr = (nvPr: El, desc: string | undefined) => (desc ? withKids(nvPr, nvPr.kids.map((k) => (isEl(k) && k.name === "p:cNvPr" ? withAttrs(k, { descr: desc }) : k))) : nvPr);

/** 列高：字的大小加上下內距 */
export const rowHeight = (pt: number) => Math.ceil(pt * PT * 1.25 + PAD_Y * 2);

/** 字級和欄寬：放得下的最大字級，最小 10 pt；再放不下就讓格子換行 */
export function fitTable(t: DbTable, w: number): { pt: number; widths: number[] } {
  const need = (pt: number) => t.widths.map((x) => Math.max(2, x) * pt * PT + PAD_X * 2);
  let pt = MAX_PT;
  while (pt > MIN_PT && need(pt).reduce((a, b) => a + b, 0) > w) pt--;
  const want = need(pt);
  const sum = want.reduce((a, b) => a + b, 0);
  return { pt, widths: want.map((x) => (x / sum) * w) };
}

/** 一張放得下幾列（含標題列） */
export const rowsFit = (t: DbTable, area: Rect) => Math.max(2, Math.floor(area.h / rowHeight(fitTable(t, area.w).pt)));

const empty = (e: El) => !textOf(e).trim();

/** 這張投影片的內容區：版面上「內文」框的範圍（空的框拿掉）；沒有就是標題下面，上下左右各留 5% */
export function contentArea(f: SlideFile, s: Slide): { slide: Slide; area: Rect } {
  const l = f.layoutOf(s);
  const list = shapesOf(s.root);
  const body = list.find(({ e }) => isBody(e) && empty(e));
  if (body) {
    const b = boxOf(body.e, l);
    return { slide: { ...s, root: editShape(s.root, body.id, () => null) }, area: { x: b.x, y: b.y, w: b.w, h: b.h } };
  }
  const kind = (e: El) => attr(placeholder(e), "type") ?? "";
  const title = list.find(({ e }) => /^(title|ctrTitle)$/.test(kind(e)));
  // 標題投影片：空的副標題拿掉，表格接在標題下面（放不下就照常問要不要分成好幾張）
  const sub = list.find(({ e }) => kind(e) === "subTitle" && empty(e));
  const root = sub ? editShape(s.root, sub.id, () => null) : s.root;
  const top = title ? Math.min(f.h * 0.8, boxOf(title.e, l).y + boxOf(title.e, l).h + f.h * 0.03) : f.h * 0.05;
  return { slide: sub ? { ...s, root } : s, area: { x: f.w * 0.05, y: top, w: f.w * 0.9, h: f.h * 0.95 - top } };
}

function cell(c: DbCell, pt: number, right: boolean, o: { b?: boolean; span?: number; merged?: boolean } = {}): El {
  const rpr = { lang: "zh-TW", sz: pt * 100, ...(o.b && { b: 1 }), dirty: 0 };
  const p = el("a:p", {}, [...(right ? [el("a:pPr", { algn: "r" })] : []), ...(c.text ? [el("a:r", {}, [el("a:rPr", rpr), el("a:t", {}, [c.text])])] : []), el("a:endParaRPr", { lang: "zh-TW", sz: pt * 100, dirty: 0 })]);
  return el("a:tc", { ...(o.span && { gridSpan: o.span }), ...(o.merged && { hMerge: 1 }) }, [el("a:txBody", {}, [el("a:bodyPr"), el("a:lstStyle"), p]), el("a:tcPr", { anchor: "ctr" })]);
}

/** 一個表格：標題列＋這些列 */
export function tableFrame(t: DbTable, rows: DbRow[], b: Rect, like: Look, o: { pt?: number; widths?: number[]; desc?: string } = {}): (id: number) => El {
  const fit = fitTable(t, b.w);
  const pt = o.pt ?? fit.pt;
  const widths = o.widths ?? fit.widths;
  const h = rowHeight(pt);
  const n = t.head.length;
  const tr = (cells: El[]) => el("a:tr", { h: Math.round(h * PX) }, cells);
  const list = [
    tr(t.head.map((x, i) => cell({ text: x }, pt, t.right[i]))),
    ...rows.map((r) => (r.kind === "group" ? tr([cell({ text: r.text }, pt, false, { b: true, span: n }), ...Array.from({ length: n - 1 }, () => cell({ text: "" }, pt, false, { merged: true }))]) : tr(r.cells.map((c, i) => cell(c, pt, t.right[i]))))),
  ];
  const box = { ...b, h: h * list.length };
  const foot = rows[rows.length - 1]?.kind === "total";
  return (id) => {
    const frame = el("p:graphicFrame", {}, [
      withDescr(nv("p:nvGraphicFramePr", id, `表格 ${id}`, el("p:cNvGraphicFramePr", {}, [el("a:graphicFrameLocks", { noGrp: 1 })])), o.desc),
      el("p:xfrm"),
      el("a:graphic", {}, [el("a:graphicData", { uri: TABLE }, [el("a:tbl", {}, [el("a:tblPr", { firstRow: 1 }), el("a:tblGrid", {}, widths.map((w) => el("a:gridCol", { w: Math.round(w * PX) }))), ...list])])]),
    ]);
    return dbTableLook(setBox(frame, box), like, foot);
  };
}

/** 分成幾張：每張的列（標題列另外加）；合計列在最後一張 */
export function pagesOf(t: DbTable, per: number): DbRow[][] {
  const total = t.rows[t.rows.length - 1]?.kind === "total" ? t.rows[t.rows.length - 1] : null;
  const body = total ? t.rows.slice(0, -1) : t.rows;
  const room = Math.max(1, per - 1);
  const out: DbRow[][] = [];
  for (let i = 0; i < body.length; i += room) out.push(body.slice(i, i + room));
  if (!out.length) out.push([]);
  if (total) {
    const last = out[out.length - 1];
    if (last.length < room) last.push(total);
    else out.push([total]);
  }
  return out;
}

export type DbAt = number | { key?: string };
export type Choice = "split" | "first";

/**
 * 放進簡報：at 是數字時在那裡新增一張（標題是資料庫名稱），不然放進那一張。
 * 一張放不下時先 ask；回傳 null 是取消
 */
export async function putDbTable(f: SlideFile, slides: Slide[], at: DbAt, t: DbTable, like: Look, ask: (pages: number, per: number) => Promise<Choice | null>, sync?: { src: Omit<SyncSrc, "sig">; viewName: string }): Promise<Slide[] | null> {
  const fresh = typeof at === "number";
  const i = fresh ? Math.min(at, slides.length) : slides.findIndex((s) => s.key === at.key);
  if (i < 0) return null;
  const target = fresh ? await layOut(f, slides[i - 1] ?? slides[0], t.title, [], []) : slides[i];
  const first = contentArea(f, target);
  const per = rowsFit(t, first.area);
  let pages = pagesOf(t, per);
  // 同步的表格只有一張；分成好幾張、只放前幾列的是一般的表格（Design/office-spec.md「同步的表格」）
  const desc = sync && pages.length === 1 ? syncText({ ...sync.src, sig: sigOf(gridOf(t)) }, t.title, sync.viewName) : undefined;
  if (pages.length > 1) {
    const c = await ask(pages.length, per - 1);
    if (!c) return null;
    if (c === "first") pages = [pages[0].filter((r) => r.kind !== "total")];
  }
  const place = (s: Slide, area: Rect, rows: DbRow[], middle: boolean) => {
    const h = rowHeight(fitTable(t, area.w).pt) * (rows.length + 1);
    const b = { x: area.x, y: middle ? area.y + Math.max(0, (area.h - h) / 2) : area.y, w: area.w, h };
    return { ...s, root: addShape(s.root, tableFrame(t, rows, b, like, { desc })).root };
  };
  const made = [place(first.slide, first.area, pages[0], pages.length === 1)];
  for (let k = 1; k < pages.length; k++) {
    const s = await layOut(f, made[0], `${t.title}（${k + 1}/${pages.length}）`, [], []);
    const c = contentArea(f, s);
    made.push(place(c.slide, c.area, pages[k], false));
  }
  const out = [...slides];
  out.splice(i, fresh ? 0 : 1, ...made);
  return out;
}
