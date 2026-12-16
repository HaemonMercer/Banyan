import { EDGE_HEAD, type Arrow, type EdgeStyle, type EdgeWeight, type Rect, type Side } from "../store/model";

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

/** 範圍 r 的物件算不算在區塊 s 裡：看中心點；區塊要整個在裡面才算 */
export const inSection = (s: Rect, r: Rect, isSection: boolean) => (isSection ? contains(s, r) : hits(s, center(r)));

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

/** 兩個鏡頭之間的一格（t 從 0 到 1）：畫面中央走直線，縮放等比例變化 */
export function glide(a: Camera, b: Camera, t: number, w: number, h: number): Camera {
  const mid = { x: w / 2, y: h / 2 };
  const pa = toWorld(a, mid);
  const pb = toWorld(b, mid);
  const z = a.z * (b.z / a.z) ** t;
  return { z, x: mid.x - (pa.x + (pb.x - pa.x) * t) * z, y: mid.y - (pa.y + (pb.y - pa.y) * t) * z };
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
  /** 兩端接在哪裡 */
  ends: { from: Point; to: Point };
}

const HEAD_ANGLE = Math.PI * 0.85;

/** 箭頭的三角形，以及線該停在哪裡（箭頭底部，往裡一點點免得有縫） */
function head(tip: Point, from: Point, size: number): { points: string; base: Point } {
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
  const at = (a: number, len: number): Point => ({ x: tip.x + Math.cos(a) * len, y: tip.y + Math.sin(a) * len });
  const p1 = at(ang + HEAD_ANGLE, size);
  const p2 = at(ang - HEAD_ANGLE, size);
  const len = size * -Math.cos(HEAD_ANGLE) - 1;
  return { points: [tip, p1, p2].map(f).join(" "), base: at(ang + Math.PI, len) };
}

const f = (p: Point) => `${+p.x.toFixed(3)},${+p.y.toFixed(3)}`;

/** 線的中間一段：body 接在起點與終點座標之間，fromS／fromT 是兩端箭頭的方向來源 */
interface Route {
  body: string;
  mid: Point;
  fromS: Point;
  fromT: Point;
}

/** 兩個 rect 之間的連線。to 可以是一個點（拖曳建立連線時）。 */
export function edgeGeom(
  a: Rect,
  b: Rect | Point,
  style: EdgeStyle,
  arrow: Arrow,
  opts: { fromSide?: Side; toSide?: Side; weight?: EdgeWeight } = {},
): EdgeGeom {
  const bIsRect = "w" in b;
  const bc = bIsRect ? center(b) : b;
  const at = (r: Rect, side: Side) => ({ p: sidePoint(r, side, 4), side });
  const s = opts.fromSide ? at(a, opts.fromSide) : borderPoint(a, bc, 4);
  const t = bIsRect ? (opts.toSide ? at(b, opts.toSide) : borderPoint(b, center(a), 4)) : { p: b, side: oppositeSide(s.side) };
  let r: Route;
  if (style === "elbow") r = elbow(a, bIsRect ? b : { ...b, w: 0, h: 0 }, s, t);
  else if (style === "curve" && bIsRect && opts.fromSide && opts.toSide && isBackward(s, t)) r = detour(a, b, s, t);
  // 要轉回頭的：一條曲線會折出尖角，改用大圓角繞出去
  else if (style === "curve" && bIsRect && opts.fromSide && opts.toSide && !(inFront(s, t.p) && inFront(t, s.p)))
    r = elbow(a, b, s, t, 40, 60);
  else if (style === "curve") {
    const dist = Math.hypot(t.p.x - s.p.x, t.p.y - s.p.y);
    const k = Math.max(dist * 0.42, Math.min(dist * 0.5, 30)); // 很近時不能太長，線會打結
    const c1 = { x: s.p.x + normal[s.side].x * k, y: s.p.y + normal[s.side].y * k };
    const c2 = { x: t.p.x + normal[t.side].x * k, y: t.p.y + normal[t.side].y * k };
    r = {
      body: `C${f(c1)} ${f(c2)} `,
      mid: {
        x: 0.125 * s.p.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * t.p.x,
        y: 0.125 * s.p.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * t.p.y,
      },
      fromS: c1,
      fromT: c2,
    };
  } else r = { body: "L", mid: { x: (s.p.x + t.p.x) / 2, y: (s.p.y + t.p.y) / 2 }, fromS: t.p, fromT: s.p };

  const size = EDGE_HEAD[opts.weight ?? "thin"];
  const end = arrow === "end" || arrow === "both" ? head(t.p, r.fromT, size) : null;
  const start = arrow === "start" || arrow === "both" ? head(s.p, r.fromS, size) : null;
  return {
    d: `M${f(start?.base ?? s.p)} ${r.body}${f(end?.base ?? t.p)}`,
    mid: r.mid,
    ends: { from: s.p, to: t.p },
    heads: [end, start].flatMap((h) => (h ? [h.points] : [])),
  };
}

interface End {
  p: Point;
  side: Side;
}

/** 對方在這個連接點的前方（不用轉回頭） */
const inFront = (e: End, p: Point) => (p.x - e.p.x) * normal[e.side].x + (p.y - e.p.y) * normal[e.side].y > 0;

/** 左右（或上下）相對的兩點，目標卻在背後：例如右點接左點，卡片二在左邊 */
function isBackward(s: End, t: End): boolean {
  if (t.side !== oppositeSide(s.side)) return false;
  const n = normal[s.side];
  return (t.p.x - s.p.x) * n.x + (t.p.y - s.p.y) * n.y <= 0;
}

/** 沿著連接點方向（u）與垂直方向（v）的座標換算，左右與上下的走線共用 */
function axes(side: Side) {
  const horizontal = normal[side].x !== 0;
  return {
    out: horizontal ? normal[side].x : normal[side].y,
    pt: (u: number, v: number): Point => (horizontal ? { x: u, y: v } : { x: v, y: u }),
    u: (p: Point) => (horizontal ? p.x : p.y),
    v: (p: Point) => (horizontal ? p.y : p.x),
    range: (r: Rect) => (horizontal ? [r.y, r.y + r.h] : [r.x, r.x + r.w]),
  };
}

/** 兩個物件中間空隙的位置；沒有空隙就在外側 */
function laneOf(a: Rect, b: Rect, side: Side): number {
  const { range } = axes(side);
  const [a1, a2] = range(a);
  const [b1, b2] = range(b);
  return a2 <= b1 ? (a2 + b1) / 2 : b2 <= a1 ? (b2 + a1) / 2 : Math.max(a2, b2) + 30;
}

/** 目標在背後時，從兩個物件中間的空隙繞過去；沒有空隙就繞到外面（設計圖 24b） */
function detour(a: Rect, b: Rect, s: End, t: End): Route {
  const { out, pt, u, v } = axes(s.side);
  const lane = laneOf(a, b, s.side);
  // 彎的高度的 2/3 剛好接近半圓
  const bendOf = (e: End) => Math.min(Math.max((Math.abs(lane - v(e.p)) * 2) / 3, 40), 200);
  const bs = bendOf(s);
  const bt = bendOf(t);
  const su = u(s.p);
  const tu = u(t.p);
  const c1 = pt(su + out * bs, v(s.p));
  const c2 = pt(tu - out * bt, v(t.p));
  return {
    body: `C${f(c1)} ${f(pt(su + out * bs, lane))} ${f(pt(su, lane))} L${f(pt(tu, lane))} C${f(pt(tu - out * bt, lane))} ${f(c2)} `,
    mid: pt((su + tu) / 2, lane),
    fromS: c1,
    fromT: c2,
  };
}

/** 折線：只走水平與垂直，從連接點垂直離開、垂直進入（設計圖 26b） */
function elbow(a: Rect, b: Rect, s: End, t: End, stub = 24, radius = 8): Route {
  const push = (e: End): Point => ({ x: e.p.x + normal[e.side].x * stub, y: e.p.y + normal[e.side].y * stub });
  const s1 = push(s);
  const t1 = push(t);
  const { out, pt, u, v } = axes(s.side);
  let mids: Point[];
  if (t.side === oppositeSide(s.side)) {
    if (isBackward(s, t)) {
      const lane = laneOf(a, b, s.side);
      mids = [s1, pt(u(s1), lane), pt(u(t1), lane), t1];
    } else {
      const m = (u(s.p) + u(t.p)) / 2;
      mids = [pt(m, v(s.p)), pt(m, v(t.p))];
    }
  } else if (t.side === s.side) {
    const m = out > 0 ? Math.max(u(s1), u(t1)) : Math.min(u(s1), u(t1));
    mids = [pt(m, v(s.p)), pt(m, v(t.p))];
  } else {
    // 一個水平、一個垂直：轉一次；轉角不在兩邊的前面就多繞一段
    const c = pt(u(t.p), v(s.p));
    const front = (e: End) => (c.x - e.p.x) * normal[e.side].x + (c.y - e.p.y) * normal[e.side].y > 0;
    mids = front(s) && front(t) ? [c] : [s1, pt(u(s1), v(t1)), t1];
  }
  const pts = [s.p, ...mids, t.p];
  return { body: roundCorners(pts, radius), mid: halfway(pts), fromS: s1, fromT: t1 };
}

/** 折線中間各點的路徑，最後停在等著接終點座標的「L」 */
function roundCorners(pts: Point[], radius: number): string {
  let d = "";
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, c, n] = [pts[i - 1], pts[i], pts[i + 1]];
    const l1 = Math.hypot(p.x - c.x, p.y - c.y);
    const l2 = Math.hypot(n.x - c.x, n.y - c.y);
    const r = Math.min(radius, i === 1 ? l1 : l1 / 2, i === pts.length - 2 ? l2 : l2 / 2);
    if (r < 0.5) {
      d += `L${f(c)} `;
      continue;
    }
    const to = (q: Point, l: number): Point => ({ x: c.x + ((q.x - c.x) / l) * r, y: c.y + ((q.y - c.y) / l) * r });
    d += `L${f(to(p, l1))} Q${f(c)} ${f(to(n, l2))} `;
  }
  return `${d}L`;
}

/** 沿著折線走到一半的點（放標籤） */
function halfway(pts: Point[]): Point {
  const len = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let left = len.reduce((x, y) => x + y, 0) / 2;
  for (let i = 0; i < len.length; i++) {
    if (left <= len[i] && len[i] > 0) {
      const k = left / len[i];
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k };
    }
    left -= len[i];
  }
  return pts[0];
}

function oppositeSide(s: Side): Side {
  return s === "left" ? "right" : s === "right" ? "left" : s === "top" ? "bottom" : "top";
}
