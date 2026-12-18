// PowerPoint 的表格樣式（設計圖 100）：底色、框線、標題的字直接寫在格子裡，每個軟體看到的才一樣。
// 用的是哪一種記在表格的 extLst；格子和樣式算出來的不一樣，就是自己改過的，換樣式時留著。
import { one, stepped, type Anchor, type Step } from "../tables";
import { baseColor, cellLook, edgeKind, freshFlags, isTableStyle, mergeLines, nextStyle, partsOf, SIDES, type Area, type Base, type Cell, type CellLook, type Flags, type GridKind, type Ink, type Rule, type Shape, type Side, type TableChange, type TableNow, type TableStyleId } from "../tables";
import { attr, child, el, els, setChild, withAttrs, withKids, type El } from "../xml";
import { changeLine, fillEl, isPlain, LN, lineNow, mapCells, PLAIN, RPR, setFill, swatch, TC, tcPr } from "./paint";
import { PX } from "./file";
import { fillOf, type Ctx } from "./style";
import { countOf, insertLines, removeLines, setSizes, sizesOf, tableOf, type Axis } from "./table";

export const BASE: Base = { text: "tx1", paper: "bg1", accent: "accent1" };
export const TABLE_COLORS = ["tx1", "accent1", "accent2", "accent3", "accent4", "accent5"];
const PT = 12700;
const URI = "{3D0C5C62-7B8E-4F0B-9E44-5A1F6B7C2D90}";
const NS = "https://banyan.app/pptx/table";

interface Mark {
  style: TableStyleId;
  color: string;
}
const yes = (e: El | undefined, k: string) => ["1", "true"].includes(attr(e, k) ?? "");
const prOf = (e: El) => child(tableOf(e), "a:tblPr");
const flagsOf = (pr: El | undefined): Flags => ({ head: yes(pr, "firstRow"), col: yes(pr, "firstCol"), foot: yes(pr, "lastRow"), band: yes(pr, "bandRow") });
export function markOf(e: El): Mark | null {
  const m = child(els(child(prOf(e), "a:extLst"), "a:ext").find((x) => attr(x, "uri") === URI), "bn:table");
  const style = attr(m, "style");
  return m && isTableStyle(style) ? { style, color: attr(m, "color") || baseColor(style, BASE) } : null;
}
const shapeOf = (e: El): Shape => ({ rows: countOf(e, "row"), cols: countOf(e, "col"), ...flagsOf(prOf(e)) });
const cellOf = (tc: El, y: number, x: number): Cell => ({ y, x, rs: Number(attr(tc, "rowSpan") ?? 1), cs: Number(attr(tc, "gridSpan") ?? 1) });
const hidden = (tc: El) => yes(tc, "hMerge") || yes(tc, "vMerge");

// ---------- 比對與寫入 ----------

const LNS: Record<Side, string> = { top: "a:lnT", right: "a:lnR", bottom: "a:lnB", left: "a:lnL" };
const inkSig = (i: Ink | undefined) => (i ? fillSig(inkEl(i)) : "none");
function fillSig(f: El | undefined): string {
  if (!f || f.name === "a:noFill") return "none";
  const c = els(f)[0];
  const odd = els(c).filter((k) => k.name !== "a:alpha");
  if (f.name !== "a:solidFill" || !c || odd.length) return JSON.stringify([f.name, f.attrs, els(f).map((k) => [k.attrs, els(k).map((q) => [q.name, q.attrs])])]);
  const key = c.name === "a:srgbClr" ? `#${attr(c, "val")}` : (attr(c, "val") ?? "");
  return `${key.toLowerCase()}/${Number(attr(child(c, "a:alpha"), "val") ?? 100000) / 1000}`;
}
const ruleSig = (r: Rule | undefined) => (r ? `${inkSig(r.ink)}/${Math.round(r.pt * PT)}/solid` : "none");
const lineSig = (ln: El | undefined) => {
  const f = fillSig(fillEl(ln));
  return f === "none" ? f : `${f}/${attr(ln, "w") ?? 9525}/${attr(child(ln, "a:prstDash"), "val") ?? "solid"}`;
};
/** 文字色的淡色用底色往反方向調亮度：深淺的主題都對，也不用透明（有些軟體不認，會變成全黑） */
const inkEl = (i: Ink) => {
  if (i.a && i.key === BASE.text) {
    const near = i.a > 50;
    const mix = near ? 100 - i.a : i.a;
    return el("a:solidFill", {}, [el("a:schemeClr", { val: near ? BASE.text : BASE.paper }, [el("a:lumMod", { val: (100 - 2 * mix) * 1000 }), el("a:lumOff", { val: mix * 1000 })])]);
  }
  const alpha = i.a ? [el("a:alpha", { val: i.a * 1000 })] : [];
  return el("a:solidFill", {}, [i.key.startsWith("#") ? el("a:srgbClr", { val: i.key.slice(1).toUpperCase() }, alpha) : el("a:schemeClr", { val: i.key }, alpha)]);
};
const ruleEl = (name: string, r: Rule) => el(name, { w: Math.round(r.pt * PT), cap: "flat", cmpd: "sng", algn: "ctr" }, [inkEl(r.ink), el("a:prstDash", { val: "solid" })]);

/** 一格裡每一段字的屬性 */
function mapRuns(tc: El, f: (r: El) => El): El {
  const tx = child(tc, "a:txBody");
  if (!tx) return tc;
  return setChild(tc, "a:txBody", withKids(tx, tx.kids.map((p) => {
    if (typeof p === "string" || p.name !== "a:p") return p;
    const kids = p.kids.map((k) => {
      if (typeof k === "string") return k;
      if (k.name === "a:endParaRPr") return f(k);
      if (!["a:r", "a:fld", "a:br"].includes(k.name)) return k;
      const had = child(k, "a:rPr");
      return had ? setChild(k, "a:rPr", f(had)) : withKids(k, [f(el("a:rPr")), ...k.kids]);
    });
    return withKids(p, child(p, "a:endParaRPr") ? kids : [...kids, f(el("a:endParaRPr"))]);
  })));
}
function eachRun(tc: El, f: (r: El | undefined) => void) {
  for (const p of els(child(tc, "a:txBody"), "a:p")) for (const k of els(p)) if (["a:r", "a:fld"].includes(k.name)) f(child(k, "a:rPr"));
}
const isBold = (r: El | undefined) => yes(r, "b");
/** 沒有設定顏色的字就是文字的顏色 */
const runSig = (r: El | undefined) => {
  const s = fillSig(fillEl(r));
  return s === "none" ? "tx1/100" : s;
};
const wantSig = (l: CellLook) => (l.ink ? inkSig(l.ink) : "tx1/100");
const dropFill = (e: El) => withKids(e, e.kids.filter((k) => k !== fillEl(e)));

const looker = (e: El, m: Mark) => {
  const p = partsOf(m.style, m.color, BASE);
  const s = shapeOf(e);
  return (tc: El, y: number, x: number) => cellLook(p, s, cellOf(tc, y, x));
};
/** 拿掉樣式給的，只留自己改過的 */
function strip(e: El): El {
  const m = markOf(e);
  if (!m) return e;
  const look = looker(e, m);
  return mapCells(e, (tc, y, x) => {
    const l = look(tc, y, x);
    const next = tcPr(tc, (p) => {
      let q = p;
      for (const s of SIDES) if (child(q, LNS[s]) && lineSig(child(q, LNS[s])) === ruleSig(l[s])) q = setChild(q, LNS[s], null);
      return fillEl(q) && fillSig(fillEl(q)) === inkSig(l.fill) ? dropFill(q) : q;
    });
    return mapRuns(next, (r) => {
      const q = isBold(r) === l.b ? withAttrs(r, { b: null }) : r;
      return fillEl(q) && runSig(q) === wantSig(l) ? dropFill(q) : q;
    });
  });
}
/** 沒有自己改過的地方，寫上樣式給的 */
function dress(e: El): El {
  const m = markOf(e);
  if (!m) return e;
  const look = looker(e, m);
  return mapCells(e, (tc, y, x) => {
    const l = look(tc, y, x);
    const next = tcPr(tc, (p) => {
      let q = p;
      for (const s of SIDES) if (!child(q, LNS[s]) && l[s]) q = setChild(q, LNS[s], ruleEl(LNS[s], l[s]!), TC);
      return !fillEl(q) && l.fill ? setChild(q, "a:solidFill", inkEl(l.fill), TC) : q;
    });
    return mapRuns(next, (r) => {
      const q = attr(r, "b") === undefined && l.b ? withAttrs(r, { b: 1 }) : r;
      return !fillEl(q) && l.ink ? setChild(q, "a:solidFill", inkEl(l.ink), RPR) : q;
    });
  });
}
const write = (e: El, m: Mark, f: Flags) =>
  mapCells(e, (tc) => tc, (pr) => {
    const on = (v: boolean) => (v ? 1 : null);
    const next = withAttrs(pr, { firstRow: on(f.head), firstCol: on(f.col), lastRow: on(f.foot), bandRow: on(f.band) });
    const exts = els(child(next, "a:extLst")).filter((x) => attr(x, "uri") !== URI);
    const order = ["a:tableStyle", "a:tableStyleId", "a:extLst"];
    const bare = setChild(next, "a:tableStyle", null);
    return setChild(setChild(bare, "a:tableStyleId", el("a:tableStyleId", {}, [PLAIN[0]]), order), "a:extLst", el("a:extLst", {}, [...exts, el("a:ext", { uri: URI }, [el("bn:table", { "xmlns:bn": NS, style: m.style, color: m.color })])]), order);
  });
/** 底色、框線、字的顏色都拿掉。heads：字只管標題列 */
const wipe = (e: El, headsOnly: boolean) =>
  mapCells(e, (tc, y) => {
    const next = tcPr(tc, (p) => dropFill(SIDES.reduce((q, s) => setChild(q, LNS[s], null), p)));
    return headsOnly && y ? next : mapRuns(next, (r) => (headsOnly ? withAttrs(dropFill(r), { b: null }) : dropFill(r)));
  });

// ---------- 給外面用的 ----------

/** 新的表格 */
export const freshTable = (e: El, m: Mark | null): El => {
  const s = m ?? { style: "color" as const, color: BASE.accent };
  return dress(write(e, s, freshFlags(s.style)));
};
/** 資料庫放進來的表格：這份簡報最後選的樣式，沒選過是「格線」；沒有標題欄，有計算時開合計列 */
export const dbTableLook = (e: El, m: Mark | null, foot: boolean): El => {
  const s = m ?? { style: "grid" as const, color: baseColor("grid", BASE) };
  return dress(write(e, s, { ...freshFlags(s.style), col: false, foot }));
};
/** 加減欄列、搬動、合併：自己改過的跟著格子走，樣式照新的位置重新算 */
export function keeping(e: El, f: (e: El) => El): El;
export function keeping(e: El, f: (e: El) => El | null): El | null;
export function keeping(e: El, f: (e: El) => El | null): El | null {
  const next = f(strip(e));
  return next && dress(next);
}
/** 合計列永遠在最後：加在它下面的改放上面 */
export const rowSpot = (e: El, axis: Axis, at: number) => (axis === "row" && markOf(e) && flagsOf(prOf(e)).foot && at > 1 && at === countOf(e, "row") ? at - 1 : at);
/** 新的欄、列照哪一個：標題列下面的新列照內容的樣式 */
export const likeOf = (e: El, axis: Axis, at: number) => (axis === "row" && at === 1 && countOf(e, "row") > 1 ? 1 : Math.max(0, at - 1));
export const addLinesTo = (e: El, axis: Axis, at: number, n = 1, like = likeOf(e, axis, at), max?: number) => keeping(e, (x) => insertLines(x, axis, at, n, like, max));
export const dropLinesFrom = (e: El, axis: Axis, a: number, b: number) => keeping(e, (x) => removeLines(x, axis, a, b));

const inArea = (c: Cell, a: Area) => c.y < a.b && c.y + c.rs > a.t && c.x < a.r && c.x + c.cs > a.l;

const some = <T,>(list: T[], r: [number, number] | null) => (r ? list.slice(...r) : list);
/** 內距：左右 0.1 吋、上下 0.05 吋是格式的預設值 */
const PADS = { padX: ["marL", "marR"], padY: ["marT", "marB"] } as const;
const padOf = (p: El | undefined, k: string) => Number(attr(p, k) ?? (k === "marL" || k === "marR" ? 91440 : 45720)) / PX;
const sizeOf = (r: El | undefined) => Number(attr(r, "sz") ?? 1800) / 100;

export function tableNow(e: El, c: Ctx, area: Area | null): TableNow {
  const m = markOf(e);
  const s = shapeOf(e);
  const look = m && looker(e, m);
  const sizes = new Set<number>();
  const fills: ReturnType<typeof swatch>[] = [];
  const grid: TableNow["grid"] = {};
  const lines: TableNow["line"][] = [];
  let own = false;
  const anchors = new Set<Anchor>();
  const padX: number[] = [];
  const padY: number[] = [];
  els(tableOf(e), "a:tr").forEach((r, y) =>
    els(r, "a:tc").forEach((tc, x) => {
      if (hidden(tc)) return;
      const cell = cellOf(tc, y, x);
      const p = child(tc, "a:tcPr");
      eachRun(tc, (q) => void sizes.add(sizeOf(q)));
      if (!area || inArea(cell, area)) {
        const a = attr(p, "anchor");
        anchors.add(a === "ctr" || a === "b" ? a : "t");
        padX.push(...PADS.padX.map((k) => padOf(p, k)));
        padY.push(...PADS.padY.map((k) => padOf(p, k)));
      }
      if (area ? inArea(cell, area) : !(s.head && !y && s.rows > 1)) fills.push(swatch(p, fillOf(p, c)?.css ?? "none"));
      for (const side of SIDES) {
        const k = edgeKind(side, cell, s, area);
        if (!k) continue;
        const now = lineNow(child(p, LNS[side]) ?? el("a:ln", {}, [el("a:noFill")]), c);
        lines.push(now);
        if (k !== "rule") grid[k] = (grid[k] ?? true) && now.color?.key !== "none";
      }
      if (look && !own) {
        const l = look(tc, y, x);
        own = fillSig(fillEl(p)) !== inkSig(l.fill) || SIDES.some((d) => lineSig(child(p, LNS[d])) !== ruleSig(l[d]));
        eachRun(tc, (q) => void (own ||= runSig(q) !== wantSig(l)));
      }
    }),
  );
  if (!sizes.size) sizes.add(sizeOf(child(els(child(els(els(tableOf(e), "a:tr")[0], "a:tc")[0], "a:txBody"), "a:p")[0], "a:endParaRPr")));
  const styled = !isPlain(e);
  return {
    style: m?.style ?? null,
    color: m?.color ?? null,
    flags: flagsOf(prOf(e)),
    can: m ? { head: true, col: true, foot: true, band: true } : { head: true, band: styled },
    size: sizes.size === 1 ? [...sizes][0] : null,
    own,
    fill: fills.length && fills.every((f) => f.css === fills[0].css && f.key === fills[0].key) ? fills[0] : null,
    grid,
    line: mergeLines(lines),
    part: !!area,
    box: { w: one(some(sizesOf(e, "col"), area && [area.l, area.r])), h: one(some(sizesOf(e, "row"), area && [area.t, area.b])), anchor: anchors.size === 1 ? [...anchors][0] : null, padX: one(padX), padY: one(padY) },
  };
}

/** 改符合條件的邊。共用的一條邊兩格都寫，才不會互相蓋掉 */
function mapEdges(e: El, area: Area | null, f: (ln: El, kind: GridKind | "rule") => El | null): El {
  const s = shapeOf(e);
  return mapCells(e, (tc, y, x) => {
    const cell = cellOf(tc, y, x);
    return tcPr(tc, (p) =>
      SIDES.reduce((q, side) => {
        const k = edgeKind(side, cell, s, area);
        if (!k) return q;
        const ln = child(q, LNS[side]) ?? el(LNS[side]);
        const next = f(ln, k);
        return next === ln ? q : setChild(q, LNS[side], next, TC);
      }, p),
    );
  });
}
const visible = (ln: El) => lineSig(ln) !== "none";

/** null：這個表格不是六種樣式，也沒有選樣式（只改開關） */
export function changeStyle(e: El, ch: TableChange): El | null {
  const was = markOf(e);
  const next = nextStyle(was, flagsOf(prOf(e)), ch, BASE, countOf(e, "row"));
  return next && dress(write(was ? strip(e) : wipe(e, true), next, next.flags));
}
export function changeTableStyle(e: El, ch: TableChange, area: Area | null): El {
  let next = e;
  const s = shapeOf(e);
  if (ch.style || ch.color || ch.flags) {
    const done = changeStyle(e, ch);
    if (done) next = done;
    else if (ch.flags?.band !== undefined) next = mapCells(e, (tc) => tc, (pr) => withAttrs(pr, { bandRow: ch.flags!.band ? 1 : null }));
  }
  if (ch.clear) next = dress(wipe(next, false));
  if (ch.size) next = mapCells(next, (tc) => mapRuns(tc, (r) => withAttrs(r, { sz: Math.round(Math.min(400, Math.max(1, sizeOf(r) + ch.size!)) * 100) })));
  if (ch.fill !== undefined) {
    const { fill } = ch;
    next = mapCells(next, (tc, y, x) => ((area ? inArea(cellOf(tc, y, x), area) : !(s.head && !y && s.rows > 1)) ? tcPr(tc, (p) => setFill(p, fill, TC)) : tc));
  }
  if (ch.grid) {
    const { kind, on } = ch.grid;
    const m = markOf(next);
    const p = m && partsOf(m.style, m.color, BASE);
    const rule = (kind === "out" ? (p?.ends ?? p?.out ?? p?.h) : (p?.h ?? p?.out)) ?? { ink: { key: "tx1", a: 25 }, pt: 0.75 };
    next = mapEdges(next, area, (ln, k) => (k !== kind ? ln : on ? (visible(ln) ? ln : ruleEl(ln.name, rule)) : setFill(ln, "none", LN)));
  }
  if (ch.line === null) next = mapEdges(next, area, (ln) => setFill(ln, "none", LN));
  else if (ch.line === "style") next = dress(mapEdges(next, area, () => null));
  else if (ch.line) {
    const { line } = ch;
    // 一條都看不到：全部畫出來
    let any = false;
    mapEdges(next, area, (ln) => ((any ||= visible(ln)), ln));
    next = mapEdges(next, area, (ln) => (any && !visible(ln) ? ln : changeLine(ln, line, visible(ln))));
  }
  if (ch.sizes) for (const axis of ["col", "row"] as const) if (ch.sizes[axis]) next = setSizes(next, axis, ch.sizes[axis]);
  const each = (f: (p: El) => El) => (next = mapCells(next, (tc, y, x) => (!area || inArea(cellOf(tc, y, x), area) ? tcPr(tc, f) : tc)));
  if (ch.anchor) each((p) => withAttrs(p, { anchor: ch.anchor }));
  const pad = (step: Step, keys: readonly string[]) => each((p) => withAttrs(p, Object.fromEntries(keys.map((k) => [k, Math.round(stepped(padOf(p, k), step, 0) * PX)]))));
  if (ch.padX) pad(ch.padX, PADS.padX);
  if (ch.padY) pad(ch.padY, PADS.padY);
  return next;
}
