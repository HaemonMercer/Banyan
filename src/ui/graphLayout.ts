// 關係圖的自動排列（spec「卡片庫：關係圖」）：力導向，有關係的靠近、沒關係的推開。
// 一次走一步（step），畫面那邊每一幀走幾步，排好（alpha 夠小）就停。純函式，不碰畫面。

export interface GNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 點的半徑，跟著連結數 */
  r: number;
  /** 正在被拖：位置不動 */
  fixed?: boolean;
}

export interface GEdge {
  a: string;
  b: string;
}

/** 點的大小：沒有連結最小，越多越大，有上限 */
export function radiusOf(degree: number): number {
  return Math.min(16, 4 + 2.2 * Math.sqrt(degree));
}

const LINK = 110; // 連線的理想長度
const REPEL = 8000; // 推開的強度
const CUT = 260; // 超過這個距離不算推開（用格子找鄰居，點很多也不會太慢）

/**
 * 排好點的起始位置：已經有位置的（prev）照舊；新的點放在相連的點旁邊。
 * 互不相連的幾群各自放在一個位置（從中間往外繞圈），一開始就分開，排列時才不會纏在一起。
 */
export function placeNodes(ids: string[], edges: GEdge[], degree: Map<string, number>, prev: Map<string, { x: number; y: number }>): GNode[] {
  const has = new Set(ids);
  const nbr = new Map<string, string[]>();
  for (const e of edges) {
    if (!has.has(e.a) || !has.has(e.b)) continue;
    (nbr.get(e.a) ?? nbr.set(e.a, []).get(e.a)!).push(e.b);
    (nbr.get(e.b) ?? nbr.set(e.b, []).get(e.b)!).push(e.a);
  }
  // 分群：每一群照廣度優先的順序，連結多的先
  const seen = new Set<string>();
  const groups: string[][] = [];
  const byDegree = [...ids].sort((p, q) => (degree.get(q) ?? 0) - (degree.get(p) ?? 0));
  for (const start of byDegree) {
    if (seen.has(start)) continue;
    const g: string[] = [];
    const queue = [start];
    seen.add(start);
    while (queue.length) {
      const id = queue.shift()!;
      g.push(id);
      for (const n of nbr.get(id) ?? []) if (!seen.has(n)) (seen.add(n), queue.push(n));
    }
    groups.push(g);
  }
  groups.sort((p, q) => q.length - p.length);
  const at = new Map(prev);
  const placed = new Map<string, GNode>();
  let k = at.size;
  let slot = 0;
  for (const g of groups) {
    // 這一群還沒有任何點有位置：找一個新的位置當中心
    let center: { x: number; y: number } | null = null;
    if (!g.some((id) => at.has(id))) {
      const angle = slot * 2.399963;
      const dist = slot ? 140 * Math.sqrt(slot) + 20 * Math.sqrt(g.length) : 0;
      center = { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist };
      slot++;
    }
    for (const id of g) {
      let p = at.get(id);
      if (!p) {
        const near = (nbr.get(id) ?? []).map((n) => at.get(n)).find(Boolean);
        const angle = k * 2.399963; // 黃金角，繞圈放不會疊在一起
        const base = near ?? center ?? { x: 0, y: 0 };
        const dist = near || center ? 40 : 30 * Math.sqrt(k + 1);
        p = { x: base.x + Math.cos(angle) * dist, y: base.y + Math.sin(angle) * dist };
        if (!near && center) center = null; // 第一個點放在中心附近，之後跟著鄰居
        k++;
        at.set(id, p);
      }
      placed.set(id, { id, x: p.x, y: p.y, vx: 0, vy: 0, r: radiusOf(degree.get(id) ?? 0) });
    }
  }
  return ids.map((id) => placed.get(id)!);
}

/** 走一步。alpha 是現在的「溫度」，越小動得越少 */
export function step(nodes: GNode[], edges: GEdge[], alpha: number) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // 推開：格子裡找附近的點
  const grid = new Map<string, GNode[]>();
  const cell = (v: number) => Math.floor(v / CUT);
  for (const n of nodes) {
    const key = `${cell(n.x)},${cell(n.y)}`;
    (grid.get(key) ?? grid.set(key, []).get(key)!).push(n);
  }
  for (const n of nodes) {
    const cx = cell(n.x);
    const cy = cell(n.y);
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const m of grid.get(`${cx + i},${cy + j}`) ?? []) {
          if (m.id <= n.id) continue;
          let dx = n.x - m.x;
          let dy = n.y - m.y;
          let d2 = dx * dx + dy * dy;
          if (d2 > CUT * CUT) continue;
          if (d2 < 0.01) {
            // 疊在一起：往固定的方向推開
            dx = 0.1 * ((n.id.charCodeAt(0) % 7) - 3) || 0.1;
            dy = 0.1;
            d2 = dx * dx + dy * dy;
          }
          const d = Math.sqrt(d2);
          const f = (REPEL * alpha) / Math.max(d2, 100);
          const fx = (dx / d) * f;
          const fy = (dy / d) * f;
          n.vx += fx;
          n.vy += fy;
          m.vx -= fx;
          m.vy -= fy;
        }
  }
  // 連線像彈簧
  for (const e of edges) {
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 0.01;
    const f = ((d - LINK - a.r - b.r) / d) * 0.08 * alpha;
    a.vx += dx * f;
    a.vy += dy * f;
    b.vx -= dx * f;
    b.vy -= dy * f;
  }
  // 往中間拉一點，沒有連結的點才不會飄走
  for (const n of nodes) {
    n.vx -= n.x * 0.003 * alpha;
    n.vy -= n.y * 0.003 * alpha;
  }
  for (const n of nodes) {
    if (n.fixed) {
      n.vx = n.vy = 0;
      continue;
    }
    n.vx *= 0.6;
    n.vy *= 0.6;
    n.x += n.vx;
    n.y += n.vy;
  }
}

/** 每一步降溫；小於這個值就算排好了 */
export const COOL = 0.985;
export const SETTLED = 0.02;

/** 所有點的範圍（全部放進畫面用） */
export function boundsOf(nodes: GNode[]): { x: number; y: number; w: number; h: number } | null {
  if (!nodes.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const n of nodes) {
    x0 = Math.min(x0, n.x - n.r);
    y0 = Math.min(y0, n.y - n.r);
    x1 = Math.max(x1, n.x + n.r);
    y1 = Math.max(y1, n.y + n.r + 20); // 名字在點的下面
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
