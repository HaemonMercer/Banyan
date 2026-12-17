// 表格樣式（Design/office-spec.md「表格樣式」，設計圖 100）：六種樣式的定義，Word 和 PowerPoint 共用。
// 這裡只算「這一格該長什麼樣子」；寫進檔案在 slides/tableStyle.ts 和 word/tableStyle.ts。
import type { Dash, LineNow, Swatch } from "./slides/paint";

export type TableStyleId = "grid" | "color" | "soft" | "rows" | "three" | "band";
/** base：沒有自己選顏色時用文字的顏色還是主色 */
export const TABLE_STYLES: { id: TableStyleId; name: string; base: "text" | "accent" }[] = [
  { id: "grid", name: "格線", base: "text" },
  { id: "color", name: "彩色標題", base: "accent" },
  { id: "soft", name: "淡色", base: "accent" },
  { id: "rows", name: "橫線", base: "text" },
  { id: "three", name: "三線表", base: "text" },
  { id: "band", name: "交替", base: "text" },
];
export const isTableStyle = (s: string | undefined): s is TableStyleId => TABLE_STYLES.some((x) => x.id === s);

/** 標題列、標題欄、合計列、交替底色 */
export interface Flags {
  head: boolean;
  col: boolean;
  foot: boolean;
  band: boolean;
}
/** 顏色。a：濃度（百分比），沒有是 100 */
export interface Ink {
  key: string;
  a?: number;
}
export interface Rule {
  ink: Ink;
  pt: number;
}
/** 文字、紙、主色的代號：PowerPoint 是主題色的名字，Word 是 #rrggbb */
export interface Base {
  text: string;
  paper: string;
  accent: string;
}
export interface Parts {
  head: { fill?: Ink; ink?: Ink };
  col: { fill?: Ink; ink?: Ink };
  foot: { fill?: Ink };
  band: Ink;
  /** 內文的橫線、直線，外框 */
  h?: Rule;
  v?: Rule;
  out?: Rule;
  /** 只有最上、最下的粗線 */
  ends?: Rule;
  /** 標題列下面、合計列上面 */
  under?: Rule;
  above?: Rule;
}

export const baseColor = (id: TableStyleId, b: Base) => b[TABLE_STYLES.find((s) => s.id === id)!.base];

export function partsOf(id: TableStyleId, color: string, b: Base): Parts {
  const c = (a?: number): Ink => ({ key: color, ...(a && { a }) });
  const rule = (ink: Ink, pt: number): Rule => ({ ink, pt });
  const gray = rule({ key: b.text, a: 18 }, 0.75);
  const strong = rule(c(), 1);
  const paper: Ink = { key: b.paper };
  switch (id) {
    case "grid": {
      const line = rule(c(28), 0.75);
      return { head: { fill: c(18) }, col: { fill: c(8) }, foot: { fill: c(8) }, band: c(4), h: line, v: line, out: line, under: rule(c(75), 1), above: rule(c(75), 1) };
    }
    case "color": {
      const line = rule(c(25), 0.75);
      return { head: { fill: c(), ink: paper }, col: { fill: c(14) }, foot: { fill: c(14) }, band: c(6), h: line, v: line, out: line, above: strong };
    }
    case "soft":
      return { head: { fill: c(14), ink: c() }, col: { fill: c(14), ink: c() }, foot: { fill: c(14) }, band: c(6), h: gray, under: strong, above: strong };
    case "rows":
      return { head: {}, col: {}, foot: {}, band: c(5), h: gray, under: strong, above: strong };
    case "three":
      return { head: {}, col: {}, foot: {}, band: c(5), ends: rule(c(), 1.5), under: rule(c(), 0.75), above: rule(c(), 0.75) };
    case "band":
      return { head: { fill: c(), ink: paper }, col: {}, foot: {}, band: c(7), above: strong };
  }
}

/** 一格的位置；rs、cs 是合併了幾列、幾欄 */
export interface Cell {
  y: number;
  x: number;
  rs: number;
  cs: number;
}
export interface Shape extends Flags {
  rows: number;
  cols: number;
}
export const SIDES = ["top", "right", "bottom", "left"] as const;
export type Side = (typeof SIDES)[number];
export interface CellLook extends Partial<Record<Side, Rule>> {
  fill?: Ink;
  ink?: Ink;
  b: boolean;
}
/** 標題列和合計列是同一列時，標題列優先 */
const footAt = (s: Shape) => (s.foot && !(s.head && s.rows === 1) ? s.rows - 1 : -1);

export function cellLook(p: Parts, s: Shape, c: Cell): CellLook {
  const foot = footAt(s);
  const isHead = s.head && c.y === 0;
  const isFoot = !isHead && foot >= 0 && c.y + c.rs > foot;
  const isCol = !isHead && !isFoot && s.col && c.x === 0;
  const odd = s.band && (c.y - (s.head ? 1 : 0)) % 2 === 0;
  const h = (at: number) => (at === 0 || at === s.rows ? (p.ends ?? p.out) : s.head && at === 1 ? (p.under ?? p.h) : at === foot ? (p.above ?? p.h) : p.h);
  const v = (at: number) => (at === 0 || at === s.cols ? p.out : p.v);
  return {
    fill: isHead ? p.head.fill : isFoot ? p.foot.fill : ((isCol ? p.col.fill : undefined) ?? (odd ? p.band : undefined)),
    ink: isHead ? p.head.ink : isCol ? p.col.ink : undefined,
    b: isHead || isFoot || isCol,
    top: h(c.y),
    bottom: h(c.y + c.rs),
    left: v(c.x),
    right: v(c.x + c.cs),
  };
}

// ---------- 框線的選單 ----------

/** 外框；內文橫線、直線；標題列直線、標題欄橫線、合計列直線 */
export type GridKind = "out" | "h" | "v" | "headV" | "colH" | "footV";
export const GRID_KINDS: { id: Exclude<GridKind, "out">; name: string }[] = [
  { id: "h", name: "內文橫線" },
  { id: "v", name: "內文直線" },
  { id: "headV", name: "標題列直線" },
  { id: "colH", name: "標題欄橫線" },
  { id: "footV", name: "合計列直線" },
];
/** 選到的格子；下、右不含 */
export interface Area {
  t: number;
  l: number;
  b: number;
  r: number;
}
/** 這一格的這一邊是哪一種線。rule：標題列下面、合計列上面的線，不屬於五個按鈕；null：不在選取範圍 */
export function edgeKind(side: Side, c: Cell, s: Shape, area: Area | null): GridKind | "rule" | null {
  const flat = side === "top" || side === "bottom";
  const at = { top: c.y, bottom: c.y + c.rs, left: c.x, right: c.x + c.cs }[side];
  if (area) {
    const [lo, hi, from, to, a, z] = flat ? [c.x, c.x + c.cs, area.l, area.r, area.t, area.b] : [c.y, c.y + c.rs, area.t, area.b, area.l, area.r];
    if (lo >= to || hi <= from || at < a || at > z) return null;
    return at === a || at === z ? "out" : flat ? "h" : "v";
  }
  if (at === 0 || at === (flat ? s.rows : s.cols)) return "out";
  const foot = footAt(s);
  if (flat) return (s.head && at === 1) || at === foot ? "rule" : s.col && c.x === 0 ? "colH" : "h";
  return s.head && c.y === 0 ? "headV" : foot >= 0 && c.y + c.rs > foot ? "footV" : "v";
}

// ---------- 選單要的資料 ----------

export interface TableNow {
  /** 不是我們的六種：檔案原本的樣子 */
  style: TableStyleId | null;
  color: string | null;
  flags: Flags;
  /** 檔案原本的表格只有一部分開關有用 */
  can: Partial<Flags>;
  /** 點；好幾個不一樣是 null */
  size: number | null;
  /** 有自己改過的格子 */
  own: boolean;
  fill: Swatch | null;
  /** 沒有這種線的位置就沒有 */
  grid: Partial<Record<GridKind, boolean>>;
  line: LineNow;
  /** 選了幾格，不是整個表格 */
  part: boolean;
  /** 每頁重複標題列（Word） */
  repeat?: boolean;
  box: BoxNow;
}
/** 「大小」選單：px；好幾個不一樣是 null */
export interface BoxNow {
  w: number | null;
  h: number | null;
  anchor: Anchor | null;
  padX: number | null;
  padY: number | null;
  /** 和內文一樣寬、表格位置（Word） */
  wide?: boolean;
  place?: Place;
}
export type Anchor = "t" | "ctr" | "b";
export type Place = "left" | "center" | "right";
export type Axis = "col" | "row";
export type Sizes = Partial<Record<Axis, number[]>>;
/** to：改成多少；by：各自加減 */
export type Step = { to: number } | { by: number };
export interface TableChange {
  style?: TableStyleId;
  color?: string;
  flags?: Partial<Flags>;
  size?: 1 | -1;
  clear?: true;
  fill?: string;
  grid?: { kind: GridKind; on: boolean };
  /** null：沒有框線；"style"：換回樣式的框線 */
  line?: { color?: string; width?: number; dash?: Dash } | null | "style";
  repeat?: boolean;
  w?: Step;
  h?: Step;
  /** 平均分配欄寬、列高 */
  even?: Axis;
  /** 配合內容 */
  fit?: true;
  /** 算好的每一欄寬、每一列高（見 sizing） */
  sizes?: Sizes;
  anchor?: Anchor;
  padX?: Step;
  padY?: Step;
  wide?: boolean;
  place?: Place;
}

/** 套用樣式、顏色、開關之後是什麼。was 是 null：還沒用過六種樣式 */
export function nextStyle(was: { style: TableStyleId; color: string } | null, flags: Flags, ch: TableChange, base: Base, rows: number): { style: TableStyleId; color: string; flags: Flags } | null {
  const style = ch.style ?? was?.style ?? (ch.color ? "color" : null);
  if (!style) return null;
  // 自己選過的顏色換樣式時留著
  const color = ch.color ?? (was && was.color !== baseColor(was.style, base) ? was.color : baseColor(style, base));
  const next: Flags = { ...flags, ...(!was && { col: false }), ...(style !== was?.style && { band: style === "band" }), ...ch.flags };
  // 只有一列：標題列、合計列後開的有效
  if (rows === 1 && next.head && next.foot) ch.flags?.foot ? (next.head = false) : (next.foot = false);
  return { style, color, flags: next };
}
/** 新的表格：照上一個用的樣式；標題欄只有「格線」有 */
export const freshFlags = (style: TableStyleId): Flags => ({ head: true, col: style === "grid", foot: false, band: style === "band" });

/** 看得到的線合起來是什麼樣子 */
export function mergeLines(list: LineNow[]): LineNow {
  const seen = list.filter((l) => l.color?.key !== "none");
  if (!seen.length) return { color: { key: "none", css: "none" }, width: null, dash: null };
  const [a] = seen;
  return {
    color: seen.every((l) => l.color?.css === a.color?.css) ? a.color : null,
    width: seen.every((l) => l.width === a.width) ? a.width : null,
    dash: seen.every((l) => l.dash === a.dash) ? a.dash : null,
  };
}

// ---------- 大小 ----------

export const MIN: Record<Axis, number> = { col: 24, row: 16 };
export const stepped = (was: number, s: Step, min: number) => Math.max(min, "to" in s ? s.to : was + s.by);
export const one = (list: number[]): number | null => (list.length && list.every((n) => Math.abs(n - list[0]) < 0.6) ? list[0] : null);
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);

/** 太寬了：右邊的先讓，再來是左邊的，最後才是剛剛改的 */
export function squeeze(list: number[], max: number, keep: number[]): number[] {
  const next = [...list];
  let over = sum(next) - max;
  const end = Math.max(...keep);
  const others = next.map((_, i) => i).filter((i) => !keep.includes(i));
  for (const i of [...others.filter((i) => i > end), ...others.filter((i) => i < end).reverse(), ...[...keep].reverse()]) {
    if (over <= 0) break;
    const give = Math.min(over, Math.max(0, next[i] - MIN.col));
    next[i] -= give;
    over -= give;
  }
  return next;
}
/** 拖一條邊線：at 這幾個改成 size。alone：只移動這條線，總長不變 */
export function dragged(list: number[], axis: Axis, at: number[], size: number, alone: boolean, max = Infinity): number[] {
  const to = Math.max(MIN[axis], size);
  const [i] = at;
  if (alone && at.length === 1 && i < list.length - 1) {
    const by = Math.min(to - list[i], list[i + 1] - MIN[axis]);
    return list.map((n, k) => (k === i ? n + by : k === i + 1 ? n - by : n));
  }
  const next = list.map((n, k) => (at.includes(k) ? to : n));
  return axis === "col" ? squeeze(next, max, at) : next;
}
/** 「大小」選單的動作算成每一欄、每一列多少。cur：沒有選格子時，游標在哪一格；fit：剛好放得下要多少 */
export function sizing(ch: TableChange, now: Record<Axis, number[]>, area: Area | null, cur: Area | null, max: number, fit: (axis: Axis, at: number) => number): Sizes | null {
  const list = (a: Axis, r: Area | null) => {
    const [from, to] = !r ? [0, now[a].length] : a === "col" ? [r.l, r.r] : [r.t, r.b];
    return now[a].map((_, i) => i).filter((i) => i >= from && i < to);
  };
  const set = (a: Axis, at: number[], f: (n: number, i: number) => number) => {
    const next = now[a].map((n, i) => (at.includes(i) ? Math.max(MIN[a], f(n, i)) : n));
    return { [a]: a === "col" ? squeeze(next, max, at) : next };
  };
  const spot = area ?? cur;
  if (ch.w) return set("col", list("col", spot), (n) => stepped(n, ch.w!, MIN.col));
  if (ch.h) return set("row", list("row", spot), (n) => stepped(n, ch.h!, MIN.row));
  if (ch.even) {
    const at = list(ch.even, area);
    const mean = sum(at.map((i) => now[ch.even!][i])) / at.length;
    return set(ch.even, at, () => mean);
  }
  if (ch.fit) return { ...set("col", list("col", area), (_, i) => fit("col", i)), ...set("row", list("row", area), (_, i) => fit("row", i)) };
  return null;
}

/** 整欄還是整列；只選了幾格是 null */
export const axisOf = (a: Area, rows: number, cols: number): Axis | null => (a.t === 0 && a.b === rows ? "col" : a.l === 0 && a.r === cols ? "row" : null);
export const lineArea = (axis: Axis, a: number, b: number, rows: number, cols: number): Area => (axis === "col" ? { t: 0, b: rows, l: a, r: b } : { t: a, b, l: 0, r: cols });
