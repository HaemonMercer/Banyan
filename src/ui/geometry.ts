import type { Arrow, EdgeStyle, Rect, Side } from "../store/model";

export interface Point {
  x: number;
  y: number;
}

export interface Camera {
  x: number;
  y: number;
  z: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export const toWorld = (cam: Camera, p: Point): Point => ({ x: (p.x - cam.x) / cam.z, y: (p.y - cam.y) / cam.z });

export const center = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const hits = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

export function rectFrom(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function bounds(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const r of rects) {
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w);
    y2 = Math.max(y2, r.y + r.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** 讓 rect 完整出現在 w×h 的視窗中央 */
export function fitCamera(r: Rect, w: number, h: number, pad = 60): Camera {
  const z = clampZoom(Math.min((w - pad * 2) / Math.max(r.w, 1), (h - pad * 2) / Math.max(r.h, 1), 1));
  return { z, x: w / 2 - (r.x + r.w / 2) * z, y: h / 2 - (r.y + r.h / 2) * z };
}

/** 從 rect 中心往 toward 的方向，和邊框的交點 */
function borderPoint(r: Rect, toward: Point, gap: number): { p: Point; side: Side } {
  const c = center(r);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return { p: c, side: "right" };
  const sx = dx === 0 ? Infinity : (r.w / 2 + gap) / Math.abs(dx);
  const sy = dy === 0 ? Infinity : (r.h / 2 + gap) / Math.abs(dy);
  const s = Math.min(sx, sy);
  const side: Side = sx < sy ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top";
  return { p: { x: c.x + dx * s, y: c.y + dy * s }, side };
}

const normal: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

/** 一邊正中間往外 gap 的點 */
export function sidePoint(r: Rect, side: Side, gap = 0): Point {
  const c = center(r);
  const n = normal[side];
  return { x: c.x + n.x * (r.w / 2 + gap), y: c.y + n.y * (r.h / 2 + gap) };
}

/** 離 p 最近的連接點在哪一邊 */
export function nearestSide(r: Rect, p: Point): Side {
  const d = (s: Side) => {
    const q = sidePoint(r, s);
    return Math.hypot(q.x - p.x, q.y - p.y);
  };
  return (["left", "right", "top", "bottom"] as const).reduce((a, b) => (d(b) < d(a) ? b : a));
}

export interface EdgeGeom {
  d: string;
  mid: Point;
  /** 箭頭的三角形，SVG polygon 的 points */
  heads: string[];
}

function head(tip: Point, from: Point, size = 10): string {
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  const a1 = ang + Math.PI * 0.85;
  const a2 = ang - Math.PI * 0.85;
  return [
    `${tip.x},${tip.y}`,
    `${tip.x + Math.cos(a1) * size},${tip.y + Math.sin(a1) * size}`,
    `${tip.x + Math.cos(a2) * size},${tip.y + Math.sin(a2) * size}`,
  ].join(" ");
}

/** 兩個 rect 之間的連線。to 可以是一個點（拖曳建立連線時）。 */
export function edgeGeom(
  a: Rect,
  b: Rect | Point,
  style: EdgeStyle,
  arrow: Arrow,
  sides: { fromSide?: Side; toSide?: Side } = {},
): EdgeGeom {
  const bIsRect = "w" in b;
  const bc = bIsRect ? center(b) : b;
  const at = (r: Rect, side: Side) => ({ p: sidePoint(r, side, 4), side });
  const s = sides.fromSide ? at(a, sides.fromSide) : borderPoint(a, bc, 4);
  const t = bIsRect ? (sides.toSide ? at(b, sides.toSide) : borderPoint(b, center(a), 4)) : { p: b, side: oppositeSide(s.side) };
  let d: string;
  let mid: Point;
  let fromS: Point; // 起點箭頭指向的方向來源
  let fromT: Point;
  if (style === "curve" && bIsRect && sides.fromSide && sides.toSide && isBackward(s, t)) {
    ({ d, mid, c1: fromS, c2: fromT } = detour(a, b, s, t));
  } else if (style === "curve") {
    const dist = Math.hypot(t.p.x - s.p.x, t.p.y - s.p.y);
    const k = Math.min(Math.max(dist * 0.4, 30), 200);
    const c1 = { x: s.p.x + normal[s.side].x * k, y: s.p.y + normal[s.side].y * k };
    const c2 = { x: t.p.x + normal[t.side].x * k, y: t.p.y + normal[t.side].y * k };
    d = `M${s.p.x},${s.p.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${t.p.x},${t.p.y}`;
    mid = {
      x: 0.125 * s.p.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * t.p.x,
      y: 0.125 * s.p.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * t.p.y,
    };
    fromS = c1;
    fromT = c2;
  } else {
    d = `M${s.p.x},${s.p.y} L${t.p.x},${t.p.y}`;
    mid = { x: (s.p.x + t.p.x) / 2, y: (s.p.y + t.p.y) / 2 };
    fromS = t.p;
    fromT = s.p;
  }
  const heads: string[] = [];
  if (arrow === "end" || arrow === "both") heads.push(head(t.p, fromT));
  if (arrow === "start" || arrow === "both") heads.push(head(s.p, fromS));
  return { d, mid, heads };
}

interface End {
  p: Point;
  side: Side;
}

/** 左右（或上下）相對的兩點，目標卻在背後：例如右點接左點，卡片二在左邊 */
function isBackward(s: End, t: End): boolean {
  if (t.side !== oppositeSide(s.side)) return false;
  const n = normal[s.side];
  return (t.p.x - s.p.x) * n.x + (t.p.y - s.p.y) * n.y <= 0;
}

/** 目標在背後時，從兩個物件中間的空隙繞過去；沒有空隙就繞到外面（設計圖 24b） */
function detour(a: Rect, b: Rect, s: End, t: End) {
  const bend = 40;
  const horizontal = normal[s.side].x !== 0;
  const out = horizontal ? normal[s.side].x : normal[s.side].y;
  // u：連接點朝外的方向；v：和它垂直的方向
  const pt = (u: number, v: number): Point => (horizontal ? { x: u, y: v } : { x: v, y: u });
  const u = (p: Point) => (horizontal ? p.x : p.y);
  const v = (p: Point) => (horizontal ? p.y : p.x);
  const range = (r: Rect) => (horizontal ? [r.y, r.y + r.h] : [r.x, r.x + r.w]);
  const [a1, a2] = range(a);
  const [b1, b2] = range(b);
  const lane = a2 <= b1 ? (a2 + b1) / 2 : b2 <= a1 ? (b2 + a1) / 2 : Math.max(a2, b2) + 30;
  const su = u(s.p);
  const tu = u(t.p);
  const c1 = pt(su + out * bend, v(s.p));
  const c2 = pt(tu - out * bend, v(t.p));
  const c1b = pt(su + out * bend, lane);
  const c2b = pt(tu - out * bend, lane);
  const l1 = pt(su, lane);
  const l2 = pt(tu, lane);
  const f = (p: Point) => `${p.x},${p.y}`;
  return {
    d: `M${f(s.p)} C${f(c1)} ${f(c1b)} ${f(l1)} L${f(l2)} C${f(c2b)} ${f(c2)} ${f(t.p)}`,
    mid: pt((su + tu) / 2, lane),
    c1,
    c2,
  };
}

function oppositeSide(s: Side): Side {
  return s === "left" ? "right" : s === "right" ? "left" : s === "top" ? "bottom" : "top";
}
