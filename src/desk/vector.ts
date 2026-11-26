/**
 * Draw 的向量路徑（參考 Figma／Illustrator 的鋼筆與節點編輯）。這裡都是純函式。
 *
 * - 路徑存在圖形（`kind: "path"`）的 `path`：好幾段子路徑（`SubPath`），每段是一串節點（`VNode`），
 *   可以是封閉的。節點的位置與兩個控制把手（`in`／`out`，相對於節點的位移）都是 0～1 的比例，
 *   相對於圖形的外框（x、y、w、h）。所以改大小、對齊、輸入 W／H 都不用另外處理，路徑跟著縮放。
 * - 兩個節點之間：兩邊都沒有把手是直線，否則是三次貝茲曲線（控制點是 p0＋out0、p1＋in1）。
 * - 編輯時先用 `toAbs` 換成畫布座標，改完用 `fromAbs` 換回來（重新算外框：曲線真正的範圍，不是控制點）。
 */

export interface Pt {
  x: number;
  y: number;
}

export interface VNode {
  x: number;
  y: number;
  /** 進來的把手（相對於節點） */
  in?: Pt;
  /** 出去的把手（相對於節點） */
  out?: Pt;
  /** 平滑節點：拖一邊的把手，另一邊跟著轉（Alt 拖曳變成尖角） */
  smooth?: boolean;
}

export interface SubPath {
  nodes: VNode[];
  closed: boolean;
}

export type VPath = SubPath[];

/** 外框最小的寬高（水平或垂直的直線也有一點範圍可以點） */
export const MIN_BOX = 10;

const r4 = (v: number) => Math.round(v * 10000) / 10000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/* ─── 讀寫 ─── */

function parsePt(v: unknown): Pt | undefined {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || !finite(o.x) || !finite(o.y)) return undefined;
  return { x: o.x, y: o.y };
}

/** 從存檔讀回路徑（壞掉的節點丟掉，少於兩個節點的子路徑丟掉）；沒有可用的就是 null。 */
export function parseVPath(v: unknown): VPath | null {
  if (!Array.isArray(v)) return null;
  const out: VPath = [];
  for (const sp of v) {
    const o = sp as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || !Array.isArray(o.nodes)) continue;
    const nodes: VNode[] = [];
    for (const n of o.nodes) {
      const p = parsePt(n);
      if (!p) continue;
      const node: VNode = { x: p.x, y: p.y };
      const nn = n as Record<string, unknown>;
      const i = parsePt(nn.in);
      const ou = parsePt(nn.out);
      if (i && (i.x || i.y)) node.in = i;
      if (ou && (ou.x || ou.y)) node.out = ou;
      if (nn.smooth === true) node.smooth = true;
      nodes.push(node);
    }
    if (nodes.length >= 2) out.push({ nodes, closed: o.closed === true });
  }
  return out.length ? out : null;
}

const mapNodes = (p: VPath, fn: (n: VNode) => VNode): VPath => p.map((sp) => ({ ...sp, nodes: sp.nodes.map(fn) }));

/* ─── 座標換算 ─── */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 比例座標 → 畫布座標 */
export function toAbs(p: VPath, b: Box): VPath {
  return mapNodes(p, (n) => {
    const o: VNode = { x: b.x + n.x * b.w, y: b.y + n.y * b.h };
    if (n.in) o.in = { x: n.in.x * b.w, y: n.in.y * b.h };
    if (n.out) o.out = { x: n.out.x * b.w, y: n.out.y * b.h };
    if (n.smooth) o.smooth = true;
    return o;
  });
}

/** 畫布座標 → 外框與比例座標（外框是曲線真正的範圍，太窄的撐到 MIN_BOX）。 */
export function fromAbs(p: VPath): Box & { path: VPath } {
  const b = pathBounds(p) ?? { x: 0, y: 0, w: 0, h: 0 };
  let { x, y, w, h } = b;
  if (w < MIN_BOX) {
    x -= (MIN_BOX - w) / 2;
    w = MIN_BOX;
  }
  if (h < MIN_BOX) {
    y -= (MIN_BOX - h) / 2;
    h = MIN_BOX;
  }
  const path = mapNodes(p, (n) => {
    const o: VNode = { x: r4((n.x - x) / w), y: r4((n.y - y) / h) };
    if (n.in && (n.in.x || n.in.y)) o.in = { x: r4(n.in.x / w), y: r4(n.in.y / h) };
    if (n.out && (n.out.x || n.out.y)) o.out = { x: r4(n.out.x / w), y: r4(n.out.y / h) };
    if (n.smooth) o.smooth = true;
    return o;
  });
  return { x: r2(x), y: r2(y), w: r2(w), h: r2(h), path };
}

/* ─── 線段 ─── */

/** 一段：起點、兩個控制點、終點（直線的控制點就是兩端） */
export type Seg = [Pt, Pt, Pt, Pt];

export function segments(sp: SubPath): Seg[] {
  const n = sp.nodes;
  const out: Seg[] = [];
  const count = sp.closed ? n.length : n.length - 1;
  for (let i = 0; i < count; i++) {
    const a = n[i];
    const b = n[(i + 1) % n.length];
    out.push([
      { x: a.x, y: a.y },
      { x: a.x + (a.out?.x ?? 0), y: a.y + (a.out?.y ?? 0) },
      { x: b.x + (b.in?.x ?? 0), y: b.y + (b.in?.y ?? 0) },
      { x: b.x, y: b.y },
    ]);
  }
  return out;
}

const isLine = (s: Seg) => s[1].x === s[0].x && s[1].y === s[0].y && s[2].x === s[3].x && s[2].y === s[3].y;

export function bezierAt(s: Seg, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * s[0].x + b * s[1].x + c * s[2].x + d * s[3].x, y: a * s[0].y + b * s[1].y + c * s[2].y + d * s[3].y };
}

/** 三次曲線在一個軸上的極值位置（0～1 之間的 t） */
function extrema(p0: number, p1: number, p2: number, p3: number): number[] {
  // B'(t) = 3[(−p0+3p1−3p2+p3)t² + 2(p0−2p1+p2)t + (p1−p0)]
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const ts: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) ts.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const q = Math.sqrt(disc);
      ts.push((-b + q) / (2 * a), (-b - q) / (2 * a));
    }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

/** 整條路徑的範圍（曲線真正碰到的地方） */
export function pathBounds(p: VPath): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (q: Pt) => {
    x0 = Math.min(x0, q.x);
    y0 = Math.min(y0, q.y);
    x1 = Math.max(x1, q.x);
    y1 = Math.max(y1, q.y);
  };
  for (const sp of p) {
    for (const n of sp.nodes) add(n);
    for (const s of segments(sp)) {
      if (isLine(s)) continue;
      for (const t of [...extrema(s[0].x, s[1].x, s[2].x, s[3].x), ...extrema(s[0].y, s[1].y, s[2].y, s[3].y)]) add(bezierAt(s, t));
    }
  }
  if (!Number.isFinite(x0)) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/* ─── SVG ─── */

/** 局部座標（0..w × 0..h）的 SVG 路徑 */
export function vpathD(p: VPath, w: number, h: number): string {
  return absD(toAbs(p, { x: 0, y: 0, w, h }));
}

/** 畫布座標的路徑畫成 SVG（開放的不加 Z） */
export function absD(p: VPath): string {
  const c = (q: Pt) => `${r2(q.x)} ${r2(q.y)}`;
  let d = "";
  for (const sp of p) {
    if (!sp.nodes.length) continue;
    d += `M${c(sp.nodes[0])}`;
    const segs = segments(sp);
    segs.forEach((s, i) => {
      // 封閉路徑回到起點的直線交給 Z 畫（轉角才接得起來）
      if (sp.closed && i === segs.length - 1 && isLine(s)) return;
      d += isLine(s) ? `L${c(s[3])}` : `C${c(s[1])} ${c(s[2])} ${c(s[3])}`;
    });
    if (sp.closed) d += "Z";
  }
  return d;
}

/* ─── 點選 ─── */

/** 路徑上離 q 最近的點：第幾段子路徑、第幾段線、t 與距離。 */
export function nearestOnPath(p: VPath, q: Pt): { sub: number; seg: number; t: number; pt: Pt; dist: number } | null {
  let best: { sub: number; seg: number; t: number; pt: Pt; dist: number } | null = null;
  p.forEach((sp, si) =>
    segments(sp).forEach((s, gi) => {
      const N = isLine(s) ? 1 : 32;
      // 先取樣，再在最近的一格裡細分
      let bt = 0;
      let bd = Infinity;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const pt = isLine(s) ? lerp(s[0], s[3], t) : bezierAt(s, t);
        const dd = Math.hypot(pt.x - q.x, pt.y - q.y);
        if (dd < bd) {
          bd = dd;
          bt = t;
        }
      }
      if (isLine(s)) {
        const dx = s[3].x - s[0].x;
        const dy = s[3].y - s[0].y;
        const l2 = dx * dx + dy * dy;
        bt = l2 ? Math.max(0, Math.min(1, ((q.x - s[0].x) * dx + (q.y - s[0].y) * dy) / l2)) : 0;
      } else {
        let lo = Math.max(0, bt - 1 / N);
        let hi = Math.min(1, bt + 1 / N);
        for (let k = 0; k < 20; k++) {
          const m1 = lo + (hi - lo) / 3;
          const m2 = hi - (hi - lo) / 3;
          const d1 = dist(bezierAt(s, m1), q);
          const d2 = dist(bezierAt(s, m2), q);
          if (d1 < d2) hi = m2;
          else lo = m1;
        }
        bt = (lo + hi) / 2;
      }
      const pt = isLine(s) ? lerp(s[0], s[3], bt) : bezierAt(s, bt);
      const dd = dist(pt, q);
      if (!best || dd < best.dist) best = { sub: si, seg: gi, t: bt, pt, dist: dd };
    }),
  );
  return best;
}

const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/* ─── 節點編輯（畫布座標） ─── */

/** 節點的鍵：「子路徑:第幾個」 */
export const nodeKey = (sub: number, i: number) => `${sub}:${i}`;
export function parseNodeKey(k: string): [number, number] {
  const [a, b] = k.split(":").map(Number);
  return [a, b];
}

/** 在一段線的 t 處加一個節點（曲線用 de Casteljau 切開，形狀不變）；回傳新節點的位置。 */
export function insertNode(p: VPath, sub: number, seg: number, t: number): { path: VPath; index: number } {
  const sp = p[sub];
  if (!sp) return { path: p, index: -1 };
  const s = segments(sp)[seg];
  if (!s) return { path: p, index: -1 };
  const nodes = sp.nodes.map((n) => ({ ...n }));
  const ia = seg;
  const ib = (seg + 1) % nodes.length;
  let node: VNode;
  if (isLine(s)) {
    node = { ...lerp(s[0], s[3], t) };
  } else {
    const p01 = lerp(s[0], s[1], t);
    const p12 = lerp(s[1], s[2], t);
    const p23 = lerp(s[2], s[3], t);
    const p012 = lerp(p01, p12, t);
    const p123 = lerp(p12, p23, t);
    const m = lerp(p012, p123, t);
    nodes[ia] = { ...nodes[ia], out: { x: p01.x - s[0].x, y: p01.y - s[0].y } };
    nodes[ib] = { ...nodes[ib], in: { x: p23.x - s[3].x, y: p23.y - s[3].y } };
    node = { x: m.x, y: m.y, in: { x: p012.x - m.x, y: p012.y - m.y }, out: { x: p123.x - m.x, y: p123.y - m.y }, smooth: true };
    if (!nodes[ia].out!.x && !nodes[ia].out!.y) delete nodes[ia].out;
    if (!nodes[ib].in!.x && !nodes[ib].in!.y) delete nodes[ib].in;
  }
  nodes.splice(seg + 1, 0, node);
  return { path: p.map((x, i) => (i === sub ? { ...x, nodes } : x)), index: seg + 1 };
}

/** 刪掉節點（少於兩個節點的子路徑整段拿掉）；全部刪光是 null。 */
export function removeNodes(p: VPath, keys: Iterable<string>): VPath | null {
  const set = new Set(keys);
  const out: VPath = [];
  p.forEach((sp, si) => {
    const nodes = sp.nodes.filter((_, i) => !set.has(nodeKey(si, i)));
    if (nodes.length >= 2) out.push({ ...sp, nodes, closed: sp.closed && nodes.length >= 3 });
  });
  return out.length ? out : null;
}

/** 搬移節點（把手跟著一起動） */
export function moveNodes(p: VPath, keys: Iterable<string>, dx: number, dy: number): VPath {
  const set = new Set(keys);
  return p.map((sp, si) => ({ ...sp, nodes: sp.nodes.map((n, i) => (set.has(nodeKey(si, i)) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) }));
}

/**
 * 拖曳把手：which 那一邊放到 to（畫布座標）。平滑節點另一邊跟著轉到相反方向、長度不變；
 * breakIt（Alt）把節點變成尖角，另一邊不動。
 */
export function dragHandle(p: VPath, key: string, which: "in" | "out", to: Pt, breakIt = false): VPath {
  const [si, ni] = parseNodeKey(key);
  return p.map((sp, s) => {
    if (s !== si) return sp;
    return {
      ...sp,
      nodes: sp.nodes.map((n, i) => {
        if (i !== ni) return n;
        const h = { x: to.x - n.x, y: to.y - n.y };
        const o: VNode = { ...n, [which]: h };
        if (breakIt) delete o.smooth;
        const other = which === "in" ? "out" : "in";
        if (o.smooth) {
          const len = Math.hypot(h.x, h.y);
          const cur = n[other];
          const l2 = cur ? Math.hypot(cur.x, cur.y) : len;
          if (len > 0) o[other] = { x: (-h.x / len) * l2, y: (-h.y / len) * l2 };
        }
        if (!h.x && !h.y) delete o[which];
        return o;
      }),
    };
  });
}

/**
 * 切換尖角／平滑（連按兩下節點）：尖角變平滑時，把手照前後節點的方向拉出來（長度是到鄰居的三分之一）；
 * 平滑變尖角時拿掉把手。
 */
export function toggleSmooth(p: VPath, key: string): VPath {
  const [si, ni] = parseNodeKey(key);
  return p.map((sp, s) => {
    if (s !== si) return sp;
    const nodes = sp.nodes;
    const n = nodes[ni];
    if (!n) return sp;
    const hasHandles = !!(n.in || n.out);
    let o: VNode;
    if (hasHandles) {
      o = { x: n.x, y: n.y };
    } else {
      const prev = ni > 0 ? nodes[ni - 1] : sp.closed ? nodes[nodes.length - 1] : null;
      const next = ni < nodes.length - 1 ? nodes[ni + 1] : sp.closed ? nodes[0] : null;
      const a = prev ?? n;
      const b = next ?? n;
      let tx = b.x - a.x;
      let ty = b.y - a.y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;
      const lp = prev ? dist(prev, n) / 3 : 0;
      const ln = next ? dist(next, n) / 3 : 0;
      o = { x: n.x, y: n.y, smooth: true };
      if (lp) o.in = { x: -tx * lp, y: -ty * lp };
      if (ln) o.out = { x: tx * ln, y: ty * ln };
    }
    return { ...sp, nodes: nodes.map((x, i) => (i === ni ? o : x)) };
  });
}

/** 封閉或打開子路徑（全部） */
export const setClosed = (p: VPath, closed: boolean): VPath => p.map((sp) => ({ ...sp, closed: closed && sp.nodes.length >= 3 }));

/** 左右或上下翻轉（比例座標：x → 1 − x） */
export function flipPath(p: VPath, axis: "x" | "y"): VPath {
  return mapNodes(p, (n) => {
    const o: VNode = { ...n };
    if (axis === "x") {
      o.x = r4(1 - n.x);
      if (n.in) o.in = { x: -n.in.x, y: n.in.y };
      if (n.out) o.out = { x: -n.out.x, y: n.out.y };
    } else {
      o.y = r4(1 - n.y);
      if (n.in) o.in = { x: n.in.x, y: -n.in.y };
      if (n.out) o.out = { x: n.out.x, y: -n.out.y };
    }
    return o;
  });
}

/** 角度鎖在 45° 的倍數（Shift） */
export function constrain45(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
}

/* ─── 鉛筆：手繪的點變成平滑曲線 ─── */

/** Ramer–Douglas–Peucker：去掉偏離不到 tol 的點 */
export function simplifyPoints(pts: Pt[], tol: number): Pt[] {
  if (pts.length <= 2) return pts.slice();
  const keep = new Array(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1;
    let fd = tol;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(pts[i], pts[a], pts[b]);
      if (d > fd) {
        fd = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = true;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (!l2) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return dist(p, { x: a.x + dx * t, y: a.y + dy * t });
}

/**
 * 手繪的點（畫布座標）→ 平滑的子路徑：先簡化，再用 Catmull-Rom 算每個節點的把手。
 * 終點靠近起點（closeTol 以內）就封閉。
 */
export function fitStroke(raw: Pt[], tol: number, closeTol = 0): SubPath | null {
  const pts = raw.filter((p, i) => i === 0 || dist(p, raw[i - 1]) > 0.01);
  if (pts.length < 2) return null;
  let closed = false;
  if (closeTol > 0 && pts.length > 4 && dist(pts[0], pts[pts.length - 1]) <= closeTol) {
    const b = pathBounds([{ nodes: pts.map((p) => ({ ...p })), closed: false }]);
    if (b && Math.max(b.w, b.h) > closeTol * 3) {
      closed = true;
      pts[pts.length - 1] = { ...pts[0] };
    }
  }
  let s = simplifyPoints(pts, tol);
  if (closed && s.length > 2) s = s.slice(0, -1);
  if (s.length < 2) return null;
  if (s.length === 2 && !closed) return { nodes: s.map((p) => ({ x: p.x, y: p.y })), closed: false };
  const n = s.length;
  const at = (i: number) => (closed ? s[(i + n) % n] : s[Math.max(0, Math.min(n - 1, i))]);
  const nodes: VNode[] = s.map((p, i) => {
    const prev = at(i - 1);
    const next = at(i + 1);
    const t = { x: (next.x - prev.x) / 6, y: (next.y - prev.y) / 6 };
    const o: VNode = { x: p.x, y: p.y, smooth: true };
    const first = !closed && i === 0;
    const last = !closed && i === n - 1;
    if (!first) o.in = { x: -t.x, y: -t.y };
    if (!last) o.out = { x: t.x, y: t.y };
    if (first || last) delete o.smooth;
    return o;
  });
  return { nodes, closed };
}

/* ─── 圖形轉成路徑：把 SVG 路徑（M L H V C Q A Z，絕對座標）讀成節點 ─── */

/** 讀 SVG 路徑（只有絕對座標的指令：M L H V C S Q A Z）成畫布座標的路徑 */
export function parseSvgD(d: string): VPath {
  const tokens = d.match(/[MLHVCSQAZmlhvcsqaz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const out: VPath = [];
  let cur: SubPath | null = null;
  let i = 0;
  let cmd = "";
  let pen: Pt = { x: 0, y: 0 };
  let start: Pt = { x: 0, y: 0 };
  const num = () => Number(tokens[i++]);
  const more = () => i < tokens.length && !/^[A-Za-z]$/.test(tokens[i]);
  const last = () => cur!.nodes[cur!.nodes.length - 1];
  const lineTo = (p: Pt) => {
    if (!cur) {
      cur = { nodes: [{ x: pen.x, y: pen.y }], closed: false };
      out.push(cur);
    }
    cur.nodes.push({ x: p.x, y: p.y });
    pen = p;
  };
  const curveTo = (c1: Pt, c2: Pt, p: Pt) => {
    if (!cur) {
      cur = { nodes: [{ x: pen.x, y: pen.y }], closed: false };
      out.push(cur);
    }
    const a = last();
    a.out = { x: c1.x - a.x, y: c1.y - a.y };
    if (!a.out.x && !a.out.y) delete a.out;
    const nn: VNode = { x: p.x, y: p.y, in: { x: c2.x - p.x, y: c2.y - p.y } };
    if (!nn.in!.x && !nn.in!.y) delete nn.in;
    cur.nodes.push(nn);
    pen = p;
  };
  let lastC2: Pt | null = null;
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) cmd = tokens[i++];
    const C = cmd.toUpperCase();
    if (C === "Z") {
      if (cur) {
        const c: SubPath = cur;
        const f = c.nodes[0];
        const l = c.nodes[c.nodes.length - 1];
        // 最後一點和起點重合：併成一個節點（保留進來的把手）
        if (c.nodes.length > 1 && Math.abs(f.x - l.x) < 0.01 && Math.abs(f.y - l.y) < 0.01) {
          if (l.in) f.in = l.in;
          c.nodes.pop();
        }
        c.closed = true;
      }
      cur = null;
      pen = start;
      lastC2 = null;
      continue;
    }
    if (!more()) {
      i++;
      continue;
    }
    if (C === "M") {
      pen = { x: num(), y: num() };
      start = pen;
      cur = { nodes: [{ ...pen }], closed: false };
      out.push(cur);
      cmd = cmd === "m" ? "l" : "L";
      lastC2 = null;
      continue;
    }
    if (C === "L") lineTo({ x: num(), y: num() });
    else if (C === "H") lineTo({ x: num(), y: pen.y });
    else if (C === "V") lineTo({ x: pen.x, y: num() });
    else if (C === "C") {
      const c1 = { x: num(), y: num() };
      const c2 = { x: num(), y: num() };
      curveTo(c1, c2, { x: num(), y: num() });
      lastC2 = c2;
      continue;
    } else if (C === "S") {
      const c1 = lastC2 ? { x: 2 * pen.x - lastC2.x, y: 2 * pen.y - lastC2.y } : { ...pen };
      const c2 = { x: num(), y: num() };
      curveTo(c1, c2, { x: num(), y: num() });
      lastC2 = c2;
      continue;
    } else if (C === "Q") {
      const q = { x: num(), y: num() };
      const p = { x: num(), y: num() };
      const p0 = pen;
      curveTo({ x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) }, { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) }, p);
    } else if (C === "A") {
      const rx = num();
      const ry = num();
      const rot = num();
      const large = num();
      const sweep = num();
      const p = { x: num(), y: num() };
      for (const [c1, c2, e] of arcToCubics(pen, rx, ry, rot, !!large, !!sweep, p)) curveTo(c1, c2, e);
    } else i++;
    lastC2 = null;
  }
  return out.filter((sp) => sp.nodes.length >= 2);
}

/** SVG 的弧線換成幾段三次曲線（SVG 規格 F.6.5 的中心參數化） */
function arcToCubics(p0: Pt, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean, p1: Pt): [Pt, Pt, Pt][] {
  if (!rx || !ry || (p0.x === p1.x && p0.y === p1.y)) return [[p0, p1, p1]];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const phi = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (p0.x - p1.x) / 2;
  const dy = (p0.y - p1.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (p0.x + p1.x) / 2;
  const cy = sin * cx1 + cos * cy1 + (p0.y + p1.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-6));
  const step = dt / n;
  const kk = (4 / 3) * Math.tan(step / 4);
  const pt = (t: number): Pt => {
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    return { x: cx + cos * x - sin * y, y: cy + sin * x + cos * y };
  };
  const dv = (t: number): Pt => {
    const x = -rx * Math.sin(t);
    const y = ry * Math.cos(t);
    return { x: cos * x - sin * y, y: sin * x + cos * y };
  };
  const out: [Pt, Pt, Pt][] = [];
  for (let i = 0; i < n; i++) {
    const a = t1 + step * i;
    const b = a + step;
    const pa = pt(a);
    const pb = i === n - 1 ? p1 : pt(b);
    const da = dv(a);
    const db = dv(b);
    out.push([
      { x: pa.x + kk * da.x, y: pa.y + kk * da.y },
      { x: pb.x - kk * db.x, y: pb.y - kk * db.y },
      pb,
    ]);
  }
  return out;
}

/** 對稱的把手（兩邊方向相反、長度差不多）標成平滑節點，拖起來才會一起轉 */
export function markSmooth(p: VPath): VPath {
  return mapNodes(p, (n) => {
    if (!n.in || !n.out) return n;
    const li = Math.hypot(n.in.x, n.in.y);
    const lo = Math.hypot(n.out.x, n.out.y);
    const cross = Math.abs(n.in.x * n.out.y - n.in.y * n.out.x) / (li * lo || 1);
    const dot = n.in.x * n.out.x + n.in.y * n.out.y;
    return cross < 0.02 && dot < 0 ? { ...n, smooth: true } : n;
  });
}
