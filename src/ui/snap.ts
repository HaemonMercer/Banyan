// 輔助對齊：共用的吸附計算，不綁在白板上（spec「輔助對齊」）。
// 輸入正在動的框與可以對齊的框，輸出吸附後的位移和要畫的參考線。座標都是同一個座標系（白板上是畫布座標）。
import type { Rect } from "../store/model";

export interface Point {
  x: number;
  y: number;
}

/** 參考線：line 是對齊線；measure 是兩端有短線、中間有數字的標記（等距、尺寸相同） */
export type Guide = { kind: "line"; a: Point; b: Point } | { kind: "measure"; a: Point; b: Point; label: string };

export interface SnapOptions {
  /** 目前縮放比例；吸附距離與參考線延伸都以螢幕像素為準 */
  zoom: number;
  /** 吸附距離（螢幕像素），預設 6 */
  threshold?: number;
  /** 要不要算等距，預設要 */
  gaps?: boolean;
}

type Axis = "x" | "y";
const other = (ax: Axis): Axis => (ax === "x" ? "y" : "x");
const lo = (r: Rect, ax: Axis) => (ax === "x" ? r.x : r.y);
const size = (r: Rect, ax: Axis) => (ax === "x" ? r.w : r.h);
const hi = (r: Rect, ax: Axis) => lo(r, ax) + size(r, ax);
const lines = (r: Rect, ax: Axis) => [lo(r, ax), lo(r, ax) + size(r, ax) / 2, hi(r, ax)];
const shift = (r: Rect, ax: Axis, d: number): Rect => (ax === "x" ? { ...r, x: r.x + d } : { ...r, y: r.y + d });
const pt = (ax: Axis, along: number, across: number): Point => (ax === "x" ? { x: along, y: across } : { x: across, y: along });
const EPS = 0.5;

/** 在交叉軸上有重疊＝同一排 */
const sameRow = (a: Rect, b: Rect, ax: Axis) => {
  const c = other(ax);
  return lo(a, c) < hi(b, c) && hi(a, c) > lo(b, c);
};
/** 兩個框在交叉軸重疊部分的中間，畫間距標記用 */
const midAcross = (a: Rect, b: Rect, ax: Axis) => {
  const c = other(ax);
  const s = Math.max(lo(a, c), lo(b, c));
  const e = Math.min(hi(a, c), hi(b, c));
  return s <= e ? (s + e) / 2 : (lo(a, c) + hi(a, c)) / 2;
};

type GapHit = { kind: "between"; A: Rect; B: Rect } | { kind: "after" | "before"; P: Rect; Q: Rect };

/** 找最接近的對齊位移（任一條線對任一條線） */
function alignDelta(m: Rect, others: Rect[], ax: Axis, thr: number, mine = lines(m, ax), theirs = lines) {
  let best: number | null = null;
  for (const o of others)
    for (const v of theirs(o, ax))
      for (const mv of mine) {
        const d = v - mv;
        if (Math.abs(d) <= thr && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
  return best;
}

/** 找最接近的等距位移 */
function gapDelta(m: Rect, others: Rect[], ax: Axis, thr: number): { d: number; hit: GapHit } | null {
  const row = others.filter((o) => sameRow(o, m, ax)).sort((a, b) => lo(a, ax) - lo(b, ax));
  let best: { d: number; hit: GapHit } | null = null;
  const consider = (d: number, hit: GapHit) => {
    if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, hit };
  };
  const mid = lo(m, ax) + size(m, ax) / 2;
  // 夾在兩個物件中間：左右間距相同
  const before = row.filter((o) => hi(o, ax) <= mid);
  const after = row.filter((o) => lo(o, ax) >= mid);
  if (before.length && after.length) {
    const A = before.reduce((p, o) => (hi(o, ax) > hi(p, ax) ? o : p));
    const B = after.reduce((p, o) => (lo(o, ax) < lo(p, ax) ? o : p));
    const space = lo(B, ax) - hi(A, ax) - size(m, ax);
    if (space > 0) consider(hi(A, ax) + space / 2 - lo(m, ax), { kind: "between", A, B });
  }
  // 接在一排的旁邊：和相鄰兩個的間距相同
  for (let i = 0; i + 1 < row.length; i++) {
    const P = row[i];
    const Q = row[i + 1];
    const g = lo(Q, ax) - hi(P, ax);
    if (g <= 0) continue;
    consider(hi(Q, ax) + g - lo(m, ax), { kind: "after", P, Q });
    consider(lo(P, ax) - g - size(m, ax) - lo(m, ax), { kind: "before", P, Q });
  }
  return best;
}

/** 對齊線：m 的哪條線和別人的線重合，就畫一條跨過它們的線 */
function alignGuides(m: Rect, others: Rect[], ax: Axis, ext: number, mine = lines(m, ax), theirs = lines): Guide[] {
  const c = other(ax);
  const out: Guide[] = [];
  for (const v of mine) {
    const matched = others.filter((o) => theirs(o, ax).some((t) => Math.abs(t - v) < EPS));
    if (!matched.length) continue;
    const all = [m, ...matched];
    const s = Math.min(...all.map((r) => lo(r, c))) - ext;
    const e = Math.max(...all.map((r) => hi(r, c))) + ext;
    out.push({ kind: "line", a: pt(ax, v, s), b: pt(ax, v, e) });
  }
  return out;
}

const measure = (ax: Axis, from: number, to: number, across: number): Guide => ({
  kind: "measure",
  a: pt(ax, from, across),
  b: pt(ax, to, across),
  label: String(Math.round(to - from)),
});

function gapGuides(m: Rect, hit: GapHit, ax: Axis): Guide[] {
  if (hit.kind === "between")
    return [
      measure(ax, hi(hit.A, ax), lo(m, ax), midAcross(hit.A, m, ax)),
      measure(ax, hi(m, ax), lo(hit.B, ax), midAcross(m, hit.B, ax)),
    ];
  const { P, Q } = hit;
  const pair = measure(ax, hi(P, ax), lo(Q, ax), midAcross(P, Q, ax));
  return hit.kind === "after"
    ? [pair, measure(ax, hi(Q, ax), lo(m, ax), midAcross(Q, m, ax))]
    : [measure(ax, hi(m, ax), lo(P, ax), midAcross(m, P, ax)), pair];
}

/** 拖曳移動：回傳要再加上的位移和參考線 */
export function snapMove(moving: Rect, others: Rect[], opts: SnapOptions): { dx: number; dy: number; guides: Guide[] } {
  const thr = (opts.threshold ?? 6) / opts.zoom;
  const ext = 8 / opts.zoom;
  const delta: Record<Axis, number> = { x: 0, y: 0 };
  const gaps: Partial<Record<Axis, GapHit>> = {};
  for (const ax of ["x", "y"] as const) {
    const a = alignDelta(moving, others, ax, thr);
    const g = opts.gaps === false ? null : gapDelta(moving, others, ax, thr);
    if (g && (a === null || Math.abs(g.d) < Math.abs(a))) {
      delta[ax] = g.d;
      gaps[ax] = g.hit;
    } else if (a !== null) delta[ax] = a;
  }
  const m = shift(shift(moving, "x", delta.x), "y", delta.y);
  const guides: Guide[] = [];
  for (const ax of ["x", "y"] as const) {
    guides.push(...alignGuides(m, others, ax, ext));
    const hit = gaps[ax];
    if (hit) guides.push(...gapGuides(m, hit, ax));
  }
  return { dx: delta.x, dy: delta.y, guides };
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** 調整大小：拖動的邊吸到別人的邊；寬度和別人相同時也吸過去 */
export function snapResize(
  rect: Rect,
  corner: Corner,
  others: Rect[],
  opts: SnapOptions & { minW?: number; minH?: number },
): { rect: Rect; guides: Guide[] } {
  const thr = (opts.threshold ?? 6) / opts.zoom;
  const ext = 8 / opts.zoom;
  const edges = (r: Rect, ax: Axis) => [lo(r, ax), hi(r, ax)];
  let r = { ...rect };
  const guides: Guide[] = [];
  for (const ax of ["x", "y"] as const) {
    const atHi = ax === "x" ? corner.endsWith("e") : corner.startsWith("s");
    const min = ax === "x" ? (opts.minW ?? 0) : (opts.minH ?? 0);
    const edge = atHi ? hi(r, ax) : lo(r, ax);
    let d = alignDelta(r, others, ax, thr, [edge], edges);
    let sameAs: Rect | null = null;
    if (ax === "x")
      for (const o of others) {
        // 寬度相同：拖動的邊要動多少，寬度才會剛好一樣
        const sd = atHi ? o.w - r.w : r.w - o.w;
        if (Math.abs(sd) <= thr && (d === null || Math.abs(sd) < Math.abs(d))) {
          d = sd;
          sameAs = o;
        }
      }
    if (d === null) continue;
    const next = atHi
      ? ax === "x" ? { ...r, w: r.w + d } : { ...r, h: r.h + d }
      : ax === "x" ? { ...r, x: r.x + d, w: r.w - d } : { ...r, y: r.y + d, h: r.h - d };
    if (size(next, ax) < min) continue;
    r = next;
    const newEdge = atHi ? hi(r, ax) : lo(r, ax);
    guides.push(...alignGuides(r, others, ax, ext, [newEdge], edges));
    if (sameAs || others.some((o) => Math.abs(o.w - r.w) < EPS && ax === "x")) {
      const match = sameAs ?? others.find((o) => Math.abs(o.w - r.w) < EPS)!;
      const off = 12 / opts.zoom;
      guides.push(measure("x", r.x, r.x + r.w, r.y + r.h + off), measure("x", match.x, match.x + match.w, match.y - off));
    }
  }
  return { rect: r, guides };
}
