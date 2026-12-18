// Word 的表格樣式（設計圖 100b）：六種寫成檔案裡的表格樣式（w:tblStyle），開關是 w:tblLook，
// 自己改過的寫在格子上（w:tcPr），所以換樣式時自然會留著。
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CellSelection, tableEditing, TableMap } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import type { Dash, LineNow, Swatch } from "../slides/paint";
import { one, stepped, type Anchor, type Step } from "../tables";
import { edgeKind, freshFlags, isTableStyle, mergeLines, nextStyle, partsOf, SIDES, TABLE_STYLES, type Area, type Base, type Cell, type Flags, type GridKind, type Ink, type Rule, type Shape, type Side, type TableChange, type TableNow, type TableStyleId } from "../tables";
import { attr, child, el, els, parseBit, setChild, withAttrs, withKids, xmlText, type El } from "../xml";
import { paint } from "./blocks";
import { PLAIN } from "./changes";
import { tableLook } from "./editor";
import type { WordFile } from "./file";
import { rprOf } from "./schema";
import { PPR_ORDER, RPR_ORDER } from "./styles";
import { editTable, pctOf, putSizes, realCols, rowH, TBLPR, withTr, type Op, type Spot } from "./tableEdit";
import { TCPR } from "./write";

const BANYAN = ["#000000", "#448361", "#337ea9", "#d9730d", "#9065b0", "#c14c8a"];
/** 檔案的主題色；檔案沒有主題時用 Banyan 的 */
export function tableColors(f: WordFile): Swatch[] {
  const { colors, none } = f.look.styles.theme;
  const list = none ? BANYAN : ["dk1", "accent1", "accent2", "accent3", "accent4", "accent5"].map((k) => `#${colors[k].toLowerCase()}`);
  return list.map((key) => ({ key, css: key }));
}
export const baseOf = (f: WordFile): Base => {
  const [text, accent] = tableColors(f);
  return { text: text.key, paper: "#ffffff", accent: accent.key };
};

// ---------- 檔案裡的樣式 ----------

/** Word 沒有透明的底色：先和白紙混好 */
function hexOf(i: Ink): string {
  const k = (i.a ?? 100) / 100;
  return [1, 3, 5].map((n) => Math.round(parseInt(i.key.slice(n, n + 2), 16) * k + 255 * (1 - k)).toString(16).padStart(2, "0")).join("").toUpperCase();
}
const line = (side: string, r: Rule) => el(`w:${side}`, { "w:val": "single", "w:sz": Math.max(2, Math.round(r.pt * 8)), "w:space": 0, "w:color": hexOf(r.ink) });
const shd = (i: Ink) => el("w:shd", { "w:val": "clear", "w:color": "auto", "w:fill": hexOf(i) });

const ID = /^Banyan(grid|color|soft|rows|three|band)([0-9A-F]{6})$/;
interface Mark {
  style: TableStyleId;
  color: string;
}
export const idOf = (m: Mark) => `Banyan${m.style}${m.color.slice(1).toUpperCase()}`;
function readId(id: string | undefined): Mark | null {
  const m = ID.exec(id ?? "");
  return m && isTableStyle(m[1]) ? { style: m[1], color: `#${m[2].toLowerCase()}` } : null;
}
function styleEl(m: Mark, base: Base): El {
  const p = partsOf(m.style, m.color, base);
  const name = TABLE_STYLES.find((s) => s.id === m.style)!.name;
  const border = (list: [string, Rule | undefined][]) => list.flatMap(([k, r]) => (r ? [line(k, r)] : []));
  const around = p.ends ?? p.out;
  const part = (type: string, o: { fill?: Ink; ink?: Ink; b?: boolean; lines?: El[] }) =>
    el("w:tblStylePr", { "w:type": type }, [
      (o.b || o.ink) && el("w:rPr", {}, [o.b && el("w:b"), o.b && el("w:bCs"), o.ink && el("w:color", { "w:val": hexOf(o.ink) })]),
      (!!o.fill || !!o.lines?.length) && el("w:tcPr", {}, [!!o.lines?.length && el("w:tcBorders", {}, o.lines), o.fill && shd(o.fill)]),
    ]);
  return el("w:style", { "w:type": "table", "w:customStyle": 1, "w:styleId": idOf(m) }, [
    el("w:name", { "w:val": `Banyan ${name} ${m.color.slice(1).toUpperCase()}` }),
    el("w:uiPriority", { "w:val": 99 }),
    el("w:tblPr", {}, [
      el("w:tblStyleRowBandSize", { "w:val": 1 }),
      el("w:tblBorders", {}, border([["top", around], ["left", p.out], ["bottom", around], ["right", p.out], ["insideH", p.h], ["insideV", p.v]])),
      el("w:tblCellMar", {}, [["top", 40], ["left", 108], ["bottom", 40], ["right", 108]].map(([k, w]) => el(`w:${k}`, { "w:w": w, "w:type": "dxa" }))),
    ]),
    part("firstRow", { ...p.head, b: true, lines: border([["bottom", p.under]]) }),
    part("lastRow", { ...p.foot, b: true, lines: border([["top", p.above]]) }),
    part("firstCol", { ...p.col, b: true }),
    part("band1Horz", { fill: p.band }),
  ]);
}
/** 用到才加進檔案的樣式；回傳 id */
function ensure(f: WordFile, m: Mark): string {
  const id = idOf(m);
  if (!f.look.styles.list.has(id)) f.look.styles.add(styleEl(m, baseOf(f)));
  return id;
}
/** 文件裡用到的、原檔沒有的表格樣式（存檔用） */
export function usedStyles(f: WordFile, doc: PMNode): El[] {
  const ids = new Set<string>();
  doc.descendants((n) => {
    if (n.type.name !== "table") return !n.isTextblock;
    const m = markOf(n);
    if (m) ids.add(ensure(f, m));
    return true;
  });
  return [...ids].map((id) => f.look.styles.list.get(id)!.el);
}

// ---------- 表格的屬性 ----------

const BORDERS = "w:top w:start w:left w:bottom w:end w:right w:insideH w:insideV w:tl2br w:tr2bl".split(" ");
const bit = (n: PMNode, name: string) => (n.attrs.pr ? parseBit(n.attrs.pr as string) : el(name));
const text = (e: El) => (e.kids.length ? xmlText(e) : "");
const markOf = (t: PMNode) => readId(/<w:tblStyle w:val="([^"]+)"/.exec((t.attrs.pr as string) ?? "")?.[1]);
export function flagsOf(pr: El | undefined): Flags {
  const look = child(pr, "w:tblLook");
  const bits = parseInt(attr(look, "w:val") ?? "04A0", 16);
  const on = (k: string, b: number) => (attr(look, k) !== undefined ? ["1", "true"].includes(attr(look, k)!) : !!(bits & b));
  return { head: on("w:firstRow", 0x20), foot: on("w:lastRow", 0x40), col: on("w:firstColumn", 0x80), band: !on("w:noHBand", 0x200) };
}
function withLook(pr: El, f: Flags): El {
  const val = (f.head ? 0x20 : 0) | (f.foot ? 0x40 : 0) | (f.col ? 0x80 : 0) | (f.band ? 0 : 0x200) | 0x400;
  const n = (v: boolean) => (v ? 1 : 0);
  return setChild(pr, "w:tblLook", el("w:tblLook", { "w:val": val.toString(16).toUpperCase().padStart(4, "0"), "w:firstRow": n(f.head), "w:lastRow": n(f.foot), "w:firstColumn": n(f.col), "w:lastColumn": 0, "w:noHBand": n(!f.band), "w:noVBand": 1 }), TBLPR);
}
const withStyle = (f: WordFile, pr: El, m: Mark, flags: Flags) => withLook(setChild(pr, "w:tblStyle", el("w:tblStyle", { "w:val": ensure(f, m) }), TBLPR), flags);

/** 這份檔案最後一次選的樣式；還沒選過就照最後面的表格，都沒有是「格線」 */
const picked = new WeakMap<WordFile, Mark>();
function lastMark(f: WordFile, doc: PMNode): Mark {
  let m = picked.get(f);
  if (!m) doc.descendants((n) => (n.type.name === "table" && (m = markOf(n) ?? m), !n.isTextblock));
  return m ?? { style: "grid", color: baseOf(f).text };
}
/** 新的表格的屬性：佔滿內文寬度 */
export function freshPr(f: WordFile, doc: PMNode): string {
  const m = lastMark(f, doc);
  return xmlText(withStyle(f, el("w:tblPr", {}, [el("w:tblW", { "w:w": 5000, "w:type": "pct" })]), m, freshFlags(m.style)));
}
/** 資料庫放進來的表格：佔滿內文寬度，標題列，沒有標題欄；有計算時開合計列（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」） */
export function dbTablePr(f: WordFile, doc: PMNode, foot: boolean): string {
  const m = lastMark(f, doc);
  return xmlText(withStyle(f, el("w:tblPr", {}, [el("w:tblW", { "w:w": 5000, "w:type": "pct" })]), m, { ...freshFlags(m.style), col: false, foot }));
}
/** 貼進來的表格：本來有樣式的留著，沒有的用這份檔案的；我們的六種補上定義 */
export function dressSlice(f: WordFile, doc: PMNode, slice: Slice): Slice {
  const dress = (t: PMNode): PMNode => {
    const m = markOf(t);
    if (m) return ensure(f, m), t;
    const pr = bit(t, "w:tblPr");
    const id = attr(child(pr, "w:tblStyle"), "w:val");
    if (t.attrs.pr && (!id || f.look.styles.list.has(id))) return t;
    let own = false;
    t.descendants((c) => void (own ||= c.type.name === "table_cell" && !!c.attrs.pr));
    // 從網頁來的、格子自己有底色或框線
    const plain = withLook(el("w:tblPr", {}, [el("w:tblW", { "w:w": 5000, "w:type": "pct" })]), { head: false, col: false, foot: false, band: false });
    return t.type.create({ ...t.attrs, pr: own ? xmlText(plain) : freshPr(f, doc) }, t.content);
  };
  const walk = (list: Fragment): Fragment => {
    const out: PMNode[] = [];
    list.forEach((n) => void out.push(n.type.name === "table" ? dress(n) : n.isTextblock || n.isLeaf || n.type.name === "frame" ? n : n.copy(walk(n.content))));
    return Fragment.from(out);
  };
  return new Slice(walk(slice.content), slice.openStart, slice.openEnd);
}

// ---------- 選到的表格 ----------

export function tableAt(state: EditorState): Spot | null {
  const { selection: s } = state;
  const $p = s instanceof CellSelection ? s.$anchorCell : s.$from;
  for (let d = $p.depth; d > 0; d--) {
    const t = $p.node(d);
    if (t.type.name !== "table") continue;
    const map = TableMap.get(t);
    const r = s instanceof CellSelection ? map.rectBetween(s.$anchorCell.pos - $p.start(d), s.$headCell.pos - $p.start(d)) : null;
    // 選取超出這個表格的不算
    if (!r && s.to > $p.end(d)) return null;
    return { t, pos: $p.before(d), map, area: r && { t: r.top, l: r.left, b: r.bottom, r: r.right } };
  }
  return null;
}
function cells(s: Spot): { c: PMNode; at: number; cell: Cell }[] {
  return [...new Set(s.map.map)].map((at) => {
    const r = s.map.findCell(at);
    return { c: s.t.nodeAt(at)!, at, cell: { y: r.top, x: r.left, rs: r.bottom - r.top, cs: r.right - r.left } };
  });
}
const shapeOf = (s: Spot): Shape => ({ rows: s.map.height, cols: s.map.width, ...flagsOf(bit(s.t, "w:tblPr")) });
const inArea = (c: Cell, a: Area) => c.y < a.b && c.y + c.rs > a.t && c.x < a.r && c.x + c.cs > a.l;
/** 沒有選格子時，底色不含標題列 */
const filled = (c: Cell, s: Shape, a: Area | null) => (a ? inArea(c, a) : !(s.head && !c.y && s.rows > 1));

const NONE: LineNow = { color: { key: "none", css: "none" }, width: null, dash: null };
function lineNow(css: string | undefined): LineNow {
  const m = /^([\d.]+)pt (\w+) (#\w+)$/.exec(css ?? "");
  const key = m?.[3].toLowerCase();
  return m && key ? { color: { key: key === "#000" ? "#000000" : key, css: key }, width: Number(m[1]), dash: m[2] === "dashed" ? "dash" : m[2] === "dotted" ? "sysDot" : m[2] === "solid" ? "solid" : "" } : NONE;
}

function sizes(s: Spot, f: WordFile): Set<number> {
  const out = new Set<number>();
  let first: number | undefined;
  s.t.descendants((p) => {
    if (p.type.name !== "paragraph") return true;
    const own = f.look.styles.paraOf(p.attrs.ppr as string | null).r.size ?? 10;
    first ??= f.look.styles.readRun(child(p.attrs.ppr ? parseBit(p.attrs.ppr as string) : undefined, "w:rPr")).size ?? own;
    p.forEach((n) => void (n.isText && out.add(f.look.styles.runOf(rprOf(n.marks)).size ?? own)));
    return false;
  });
  return out.size ? out : new Set([first ?? 10]);
}

/** 游標在哪一格（沒有選格子的時候） */
export function cellHere(state: EditorState, spot: Spot): Area | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name !== "table_cell" || $from.before(d - 2) !== spot.pos) continue;
    const r = spot.map.findCell($from.before(d) - spot.pos - 1);
    return { t: r.top, l: r.left, b: r.bottom, r: r.right };
  }
  return null;
}
const some = (list: number[], a: number, b: number) => one(list.slice(a, b));

/** rows：畫面上每一列多高 */
export function tableNow(state: EditorState, f: WordFile, rows?: number[]): TableNow | null {
  const spot = tableAt(state);
  if (!spot) return null;
  const s = shapeOf(spot);
  const m = markOf(spot.t);
  const looks = tableLook(spot.t, f);
  const fills: string[] = [];
  const grid: TableNow["grid"] = {};
  /** 共用的一條邊兩格各有一份：畫面上是比較粗的那一條 */
  const edges = new Map<string, { k: GridKind | "rule"; now: LineNow }>();
  let own = false;
  const anchors = new Set<Anchor>();
  const padX: number[] = [];
  const padY: number[] = [];
  for (const { c, at, cell } of cells(spot)) {
    const l = looks.get(at)!;
    if (!spot.area || inArea(cell, spot.area)) {
      anchors.add(l.va);
      padY.push(l.pad[0], l.pad[2]);
      padX.push(l.pad[1], l.pad[3]);
    }
    if (filled(cell, s, spot.area)) fills.push(l.shade?.toLowerCase() ?? "none");
    for (const side of SIDES) {
      const k = edgeKind(side, cell, s, spot.area);
      if (!k) continue;
      const now = lineNow(l.b[side]);
      const flat = side === "top" || side === "bottom";
      const at = { top: cell.y, bottom: cell.y + cell.rs, left: cell.x, right: cell.x + cell.cs }[side];
      for (let i = flat ? cell.x : cell.y, n = i + (flat ? cell.cs : cell.rs); i < n; i++) {
        const key = `${flat}/${at}/${i}`;
        const had = edges.get(key);
        if (!had || (now.width ?? 0) > (had.now.width ?? 0)) edges.set(key, { k, now });
      }
    }
    if (!m || own) continue;
    const pr = bit(c, "w:tcPr");
    own = !!child(pr, "w:shd") || !!child(pr, "w:tcBorders");
    c.descendants((n) => void (n.isText && (own ||= !!f.look.styles.runOf(rprOf(n.marks)).color)));
  }
  for (const { k, now } of edges.values()) if (k !== "rule") grid[k] = (grid[k] ?? true) && now !== NONE;
  const size = sizes(spot, f);
  const row = spot.t.firstChild!;
  const at = spot.area ?? cellHere(state, spot) ?? { t: 0, l: 0, b: s.rows, r: s.cols };
  const high: number[] = rows ?? [];
  if (!rows) spot.t.forEach((r) => void high.push(rowH(r)));
  const jc = attr(child(bit(spot.t, "w:tblPr"), "w:jc"), "w:val");
  return {
    style: m?.style ?? null,
    color: m?.color ?? null,
    flags: flagsOf(bit(spot.t, "w:tblPr")),
    can: { head: true, col: true, foot: true, band: true },
    size: size.size === 1 ? [...size][0] : null,
    own,
    fill: fills.length && fills.every((x) => x === fills[0]) ? { key: fills[0], css: fills[0] } : null,
    grid,
    line: mergeLines([...edges.values()].map((e) => e.now)),
    part: !!spot.area,
    repeat: repeats(row),
    box: {
      w: some(realCols(state.doc, spot.pos), at.l, at.r),
      h: some(high, at.t, at.b) || null,
      anchor: anchors.size === 1 ? [...anchors][0] : null,
      padX: one(padX),
      padY: one(padY),
      wide: pctOf(spot.t) === 1,
      place: jc === "center" ? "center" : jc === "right" || jc === "end" ? "right" : "left",
    },
  };
}

// ---------- 每頁重複標題列 ----------

const rowBits = (r: PMNode) => (r.attrs.pr ? els(parseBit(`<x>${r.attrs.pr as string}</x>`)) : []);
const headOf = (r: PMNode) => child(rowBits(r).find((x) => x.name === "w:trPr"), "w:tblHeader");
export const repeats = (r: PMNode) => !!headOf(r) && !["0", "false", "off"].includes(attr(headOf(r), "w:val") ?? "1");
const withRepeat = (r: PMNode, on: boolean) => withTr(r.attrs.pr as string, "w:tblHeader", on ? el("w:tblHeader") : null);

// ---------- 修改 ----------

const VAL: Record<Dash, string> = { solid: "single", dash: "dashed", sysDot: "dotted" };
const setSide = (pr: El, side: Side, b: El | null): El => {
  const was = child(pr, "w:tcBorders") ?? el("w:tcBorders");
  const alias = { left: "w:start", right: "w:end" }[side as string];
  const next = setChild(alias ? setChild(was, alias, null) : was, `w:${side}`, b, BORDERS);
  return setChild(pr, "w:tcBorders", next.kids.length ? next : null, TCPR);
};
const nil = (side: Side) => el(`w:${side}`, { "w:val": "nil" });

/** 標題的字重來：顏色和粗體都交給樣式 */
const plainRun = (e: El, bold: boolean) => withKids(e, e.kids.filter((k) => typeof k === "string" || !["w:color", ...(bold ? ["w:b", "w:bCs"] : [])].includes(k.name)));

/** 改游標所在的表格；沒有在表格裡是 null */
export function changeTable(state: EditorState, f: WordFile, ch: TableChange): Transaction | null {
  const spot = tableAt(state);
  if (!spot) return null;
  // 表格的樣子不記成修訂（規格「邊界情況」）
  const tr = state.tr.setMeta(PLAIN, true);
  const { r } = state.schema.marks;
  const start = spot.pos + 1;
  const was = markOf(spot.t);
  let s = shapeOf(spot);
  const setCell = (at: number, f: (pr: El) => El) => {
    const n = tr.doc.nodeAt(start + at)!;
    const next = text(f(bit(n, "w:tcPr")));
    if (next !== n.attrs.pr) tr.setNodeAttribute(start + at, "pr", next);
  };
  /** 這一格的字拿掉自己的顏色（和粗體） */
  const bare = (at: number, bold: boolean) =>
    tr.doc.nodeAt(start + at)!.descendants((n, o) => {
      const pos = start + at + 1 + o;
      if (n.type.name === "paragraph") {
        const ppr = n.attrs.ppr ? parseBit(n.attrs.ppr as string) : undefined;
        const mark = child(ppr, "w:rPr");
        if (ppr && mark) {
          const next = plainRun(mark, bold);
          const all = setChild(ppr, "w:rPr", next.kids.length ? next : null, PPR_ORDER);
          tr.setNodeAttribute(pos, "ppr", all.kids.length ? xmlText(all) : null);
        }
      }
      const rpr = n.isInline ? rprOf(n.marks) : null;
      if (!rpr) return;
      const next = plainRun(parseBit(rpr), bold);
      if (next.kids.length) tr.addMark(pos, pos + n.nodeSize, r.create({ rpr: xmlText(next) }));
      else tr.removeMark(pos, pos + n.nodeSize, r);
    });
  const wipe = (pr: El) => setChild(setChild(pr, "w:shd", null), "w:tcBorders", null);

  if (ch.style || ch.color || ch.flags) {
    const pr = bit(spot.t, "w:tblPr");
    const next = nextStyle(was, flagsOf(pr), ch, baseOf(f), s.rows);
    if (next) {
      const m = { style: next.style, color: next.color.toLowerCase() };
      if (ch.style || ch.color) picked.set(f, m);
      const clean = was ? pr : ["w:tblBorders", "w:shd", "w:tblCellMar"].reduce((e, k) => setChild(e, k, null), pr);
      tr.setNodeAttribute(spot.pos, "pr", xmlText(withStyle(f, clean, m, next.flags)));
      s = { ...s, ...next.flags };
      if (!was) for (const { at, cell } of cells(spot)) {
        setCell(at, wipe);
        if (!cell.y) bare(at, true);
      }
    } else tr.setNodeAttribute(spot.pos, "pr", xmlText(withLook(pr, { ...flagsOf(pr), ...ch.flags })));
  }
  if (ch.clear) for (const { at } of cells(spot)) setCell(at, wipe), bare(at, false);
  if (ch.repeat !== undefined) {
    const row = spot.t.firstChild!;
    tr.setNodeAttribute(start, "pr", withRepeat(row, ch.repeat));
  }
  if (ch.size) {
    const by = ch.size;
    const { styles } = f.look;
    const step = (n: number) => Math.min(400, Math.max(1, n + by));
    tr.doc.nodeAt(spot.pos)!.descendants((n, o) => {
      if (n.type.name !== "paragraph") return true;
      const pos = start + o;
      const ppr = n.attrs.ppr as string | null;
      const own = styles.paraOf(ppr).r.size ?? 10;
      paint(tr, f, pos + 1, pos + n.nodeSize - 1, (rpr) => ({ size: step(styles.runOf(rpr).size ?? own) }));
      // 段落記號的字級：空的段落、接著打的字照它
      const e = ppr ? parseBit(ppr) : el("w:pPr");
      let mark = child(e, "w:rPr") ?? el("w:rPr");
      const size = step(styles.readRun(mark).size ?? own) * 2;
      for (const k of ["w:sz", "w:szCs"]) mark = setChild(mark, k, el(k, { "w:val": size }), RPR_ORDER);
      tr.setNodeAttribute(pos, "ppr", xmlText(setChild(e, "w:rPr", mark, PPR_ORDER)));
      return false;
    });
  }
  if (ch.fill !== undefined) {
    const fill = ch.fill === "none" ? el("w:shd", { "w:val": "clear", "w:color": "auto", "w:fill": "auto" }) : shd({ key: ch.fill });
    for (const { at, cell } of cells(spot)) if (filled(cell, s, spot.area)) setCell(at, (pr) => setChild(pr, "w:shd", fill, TCPR));
  }
  /** 共用的一條邊兩格都寫，才不會互相蓋掉 */
  const edges = (g: (side: Side, kind: GridKind | "rule", now: LineNow) => El | null | undefined) => {
    const looks = tableLook(spot.t, f);
    for (const { at, cell } of cells(spot))
      for (const side of SIDES) {
        const k = edgeKind(side, cell, s, spot.area);
        const b = k && g(side, k, lineNow(looks.get(at)!.b[side]));
        if (k && b !== undefined) setCell(at, (pr) => setSide(pr, side, b));
      }
  };
  if (ch.grid) {
    const { kind, on } = ch.grid;
    const p = was && partsOf(was.style, was.color, baseOf(f));
    const rule = (kind === "out" ? (p?.ends ?? p?.out ?? p?.h) : (p?.h ?? p?.out)) ?? { ink: { key: baseOf(f).text, a: 25 }, pt: 0.75 };
    edges((side, k, now) => (k !== kind || (on && now !== NONE) ? undefined : on ? line(side, rule) : nil(side)));
  }
  if (ch.line === null) edges((side) => nil(side));
  else if (ch.line === "style") edges(() => null);
  else if (ch.line) {
    const { color, width, dash } = ch.line;
    let any = false;
    edges((_, __, now) => ((any ||= now !== NONE), undefined));
    edges((side, _, now) => {
      if (any && now === NONE) return undefined;
      const b = line(side, { ink: { key: color ?? now.color?.key.replace(/^none$/, "") ?? "" }, pt: width ?? now.width ?? 1 });
      const hex = color ?? (now === NONE ? baseOf(f).text : now.color!.key);
      return withAttrs(b, { "w:color": hex.slice(1).toUpperCase(), "w:val": VAL[(dash ?? now.dash) || "solid"] });
    });
  }
  if (ch.sizes) putSizes(tr, spot.pos, ch.sizes);
  const each = (g: (pr: El, at: number) => El) => {
    for (const { at, cell } of cells(spot)) if (!spot.area || inArea(cell, spot.area)) setCell(at, (pr) => g(pr, at));
  };
  if (ch.anchor) each((pr) => setChild(pr, "w:vAlign", el("w:vAlign", { "w:val": VA[ch.anchor!] }), TCPR));
  const looks = tableLook(spot.t, f);
  const pad = (step: Step, sides: readonly (readonly [string, number])[]) =>
    each((pr, at) => {
      const mar = sides.reduce((m, [k, i]) => setChild(setChild(m, { left: "w:start", right: "w:end" }[k] ?? "", null), `w:${k}`, el(`w:${k}`, { "w:w": Math.round(stepped(looks.get(at)!.pad[i], step, 0) * 15), "w:type": "dxa" }), MAR), child(pr, "w:tcMar") ?? el("w:tcMar"));
      return setChild(pr, "w:tcMar", mar, TCPR);
    });
  if (ch.padX) pad(ch.padX, [["left", 3], ["right", 1]]);
  if (ch.padY) pad(ch.padY, [["top", 0], ["bottom", 2]]);
  if (ch.wide !== undefined || ch.place) {
    // 自己的寬度要和每一欄加起來一樣
    if (ch.wide === false) putSizes(tr, spot.pos, { col: realCols(state.doc, spot.pos) });
    let pr = bit(tr.doc.nodeAt(spot.pos)!, "w:tblPr");
    const full = el("w:tblW", { "w:w": 5000, "w:type": "pct" });
    if (ch.wide !== undefined) {
      const now = realCols(state.doc, spot.pos).reduce((a, b) => a + b, 0);
      pr = setChild(pr, "w:tblW", ch.wide ? full : el("w:tblW", { "w:w": Math.round(now * 15), "w:type": "dxa" }), TBLPR);
    }
    if (ch.place) pr = setChild(setChild(pr, "w:jc", ch.place === "left" ? null : el("w:jc", { "w:val": ch.place }), TBLPR), "w:tblInd", null);
    tr.setNodeAttribute(spot.pos, "pr", xmlText(pr));
  }
  return tr.docChanged ? tr : null;
}
const VA: Record<Anchor, string> = { t: "top", ctr: "center", b: "bottom" };
const MAR = ["w:top", "w:start", "w:left", "w:bottom", "w:end", "w:right"];

/** 改游標所在表格的結構 */
export const edited = (state: EditorState, spot: Spot, op: Op) => editTable(state, spot, op, !!markOf(spot.t) && flagsOf(bit(spot.t, "w:tblPr")).foot);
/** 在最後一格按 Tab：新增一列 */
export const addRow: Command = (state, dispatch) => {
  const spot = tableAt(state);
  const cell = spot && !spot.area && cellHere(state, spot);
  if (!spot || !cell || cell.b < spot.map.height || cell.r < spot.map.width) return false;
  if (!dispatch) return true;
  const tr = edited(state, spot, { kind: "insert", axis: "row", at: spot.map.height, n: 1 });
  const s = tr.selection as unknown as CellSelection;
  dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(s.$anchorCell.pos, s.$headCell.pos) + 1))).scrollIntoView());
  return true;
};

/** 拖曳選幾格。只拿「選格子」的部分：它的自動修表格會改到檔案原本的內容，貼上照 Word 自己的 */
export function cellPlugin(): Plugin {
  const { spec } = tableEditing();
  const { handleKeyDown, handleDOMEvents, createSelectionBetween, decorations } = spec.props!;
  const down = handleDOMEvents!.mousedown as (v: EditorView, e: MouseEvent) => boolean | void;
  const mousedown = (v: EditorView, e: MouseEvent) => (v.editable ? down(v, e) : false);
  return new Plugin({ key: spec.key, state: spec.state, props: { handleKeyDown, handleDOMEvents: { mousedown }, createSelectionBetween, decorations } } as ConstructorParameters<typeof Plugin>[0]);
}
