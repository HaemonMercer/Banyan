// 心智圖（spec「心智圖（Mind Map）」）：節點是白板上的文字節點或卡片，用 mindParent 接成一棵樹。
// 這裡只有純計算：樹的結構、自動排列、拖放要接在哪裡。下層的位置不存檔，每次由這裡算出來。
import { isBox, type BoxItem, type Color, type Item, type MindPalette, type Rect } from "./model";

export type MindSide = "left" | "right";

/** 配色：第一層分支輪流用的線條顏色（spec「心智圖的配色」） */
export const MIND_PALETTES: Record<MindPalette, string[]> = {
  vivid: ["#337ea9", "#448361", "#d9730d", "#9065b0", "#c14c8a", "#d44c47"],
  soft: ["#7fa8c9", "#8fb89a", "#d9a77a", "#b09ac8", "#d094ae", "#cf8f8a"],
  cool: ["#2f6f9f", "#3a8f8f", "#5a6fb5", "#4d9a6a", "#7a68b0", "#4a87c5"],
  warm: ["#d9730d", "#cb912f", "#d44c47", "#c14c8a", "#9f6b53", "#e08a5b"],
  gray: Array(6).fill("#9b9a97"),
};
/** 一組配色有幾個顏色 */
export const HUES = 6;
/** 同層的垂直間距、層與層的水平間距 */
const GAP_Y = 16;
const GAP_X = 56;

type Items = Record<string, Item>;

export interface Mind {
  /** 節點 → 上層節點 */
  parent: Map<string, string>;
  /** 節點 → 下層節點，依順序 */
  kids: Map<string, string[]>;
}

const canJoin = (it: Item | undefined): it is BoxItem => it?.type === "node" || it?.type === "card";

export function buildMind(items: Items): Mind {
  const parent = new Map<string, string>();
  for (const it of Object.values(items)) if (canJoin(it) && it.mindParent && canJoin(items[it.mindParent])) parent.set(it.id, it.mindParent);
  // 兩台裝置同時搬移可能接成一圈：從圈裡 id 最小的那個斷開
  for (const start of [...parent.keys()]) {
    const path: string[] = [];
    let cur: string | undefined = start;
    while (cur !== undefined && !path.includes(cur)) {
      path.push(cur);
      cur = parent.get(cur);
    }
    if (cur !== undefined) parent.delete(path.slice(path.indexOf(cur)).sort()[0]);
  }
  const kids = new Map<string, string[]>();
  for (const [id, p] of parent) kids.set(p, [...(kids.get(p) ?? []), id]);
  const ord = (id: string) => (items[id] as BoxItem).mindOrder ?? 0;
  for (const list of kids.values()) list.sort((a, b) => ord(a) - ord(b) || (a < b ? -1 : 1));
  return { parent, kids };
}

export const kidsOf = (m: Mind, id: string) => m.kids.get(id) ?? [];

/** 是不是心智圖的一部分：文字節點，或接在心智圖裡的卡片 */
export const inMind = (m: Mind, it: Item) => it.type === "node" || m.parent.has(it.id) || m.kids.has(it.id);

export function mindRoot(m: Mind, id: string): string {
  let p = m.parent.get(id);
  while (p !== undefined) {
    id = p;
    p = m.parent.get(id);
  }
  return id;
}

/** 自己與所有的下層 */
export function mindTree(m: Mind, id: string): string[] {
  return [id, ...kidsOf(m, id).flatMap((k) => mindTree(m, k))];
}

export interface MindSpot {
  rect: Rect;
  /** 0 是中心主題 */
  depth: number;
  side: MindSide;
  /** 分支自己設的顏色（上層設的也算）；default 是跟著配色 */
  color: Color;
  /** 跟著配色時的線條顏色；自己設了顏色就沒有 */
  stroke?: string;
}

/** 算出每個看得到的節點的位置；收合起來的不在裡面 */
export function layoutMind(items: Items, m: Mind, sizeOf: (it: BoxItem) => { w: number; h: number }): Map<string, MindSpot> {
  const spots = new Map<string, MindSpot>();
  const heights = new Map<string, number>();
  const box = (id: string) => items[id] as BoxItem;
  const open = (id: string) => (box(id).mindCollapsed && m.parent.has(id) ? [] : kidsOf(m, id));
  const stack = (ids: string[]) => ids.reduce((n, id) => n + tall(id), 0) + GAP_Y * Math.max(0, ids.length - 1);
  /** 節點連同下層的高度 */
  function tall(id: string): number {
    let h = heights.get(id);
    if (h === undefined) heights.set(id, (h = Math.max(sizeOf(box(id)).h, stack(open(id)))));
    return h;
  }
  const place = (ids: string[], side: MindSide, pr: Rect, depth: number, inherit: { color: Color; stroke?: string }, palette: string[]) => {
    let y = pr.y + pr.h / 2 - stack(ids) / 2;
    for (const id of ids) {
      const { w, h } = sizeOf(box(id));
      const x = side === "right" ? pr.x + pr.w + GAP_X : pr.x - GAP_X - w;
      const rect = { x, y: y + (tall(id) - h) / 2, w, h };
      const own = box(id).color;
      const ink: { color: Color; stroke?: string } =
        own !== "default"
          ? { color: own }
          : depth === 1
            ? { color: "default", stroke: palette[(box(id).mindHue ?? kidsOf(m, m.parent.get(id)!).indexOf(id)) % HUES] }
            : inherit;
      spots.set(id, { rect, depth, side, ...ink });
      place(open(id), side, rect, depth + 1, ink, palette);
      y += tall(id) + GAP_Y;
    }
  };
  for (const it of Object.values(items)) {
    if (!isBox(it) || !inMind(m, it) || m.parent.has(it.id)) continue;
    const rect = { x: it.x, y: it.y, ...sizeOf(it) };
    spots.set(it.id, { rect, depth: 0, side: "right", color: it.color });
    const left = it.mindLayout === "both" ? kidsOf(m, it.id).filter((k) => box(k).mindSide === "left") : [];
    const palette = MIND_PALETTES[it.mindPalette ?? "vivid"];
    place(kidsOf(m, it.id).filter((k) => !left.includes(k)), "right", rect, 1, { color: "default" }, palette);
    place(left, "left", rect, 1, { color: "default" }, palette);
  }
  return spots;
}

/** 接到哪裡：parent 的下層；有 ref 時排在它的前面或後面，沒有就排最後 */
export interface MindPlace {
  parent: string;
  ref?: string;
  where?: "before" | "after";
  side?: MindSide;
}
export interface MindTarget extends MindPlace {
  /** 要插入時藍線的位置；沒有就是接到 parent 底下（parent 亮起來） */
  line?: { x: number; y: number; w: number };
}

/** 拖到 p 這個位置放開會接到哪裡；exclude 是正在拖的節點 */
export function mindTarget(m: Mind, spots: Map<string, MindSpot>, p: { x: number; y: number }, exclude: string[] = []): MindTarget | null {
  let best: MindTarget | null = null;
  let dist = Infinity;
  for (const [id, { rect: r, depth, side }] of spots) {
    if (exclude.includes(id) || p.x < r.x - 8 || p.x > r.x + r.w + 8) continue;
    // 上下邊緣是插到同層之間，中間是成為它的下層
    const edge = depth ? Math.min(r.h / 4, 10) : 0;
    if (p.y >= r.y + edge && p.y <= r.y + r.h - edge) return { parent: id };
    if (!depth) continue;
    const before = p.y < r.y + edge;
    const d = Math.abs(p.y - (before ? r.y : r.y + r.h));
    if (d > 20 || d >= dist) continue;
    dist = d;
    best = {
      parent: m.parent.get(id)!,
      ref: id,
      where: before ? "before" : "after",
      side,
      line: { x: r.x, y: before ? r.y - GAP_Y / 2 : r.y + r.h + GAP_Y / 2, w: r.w },
    };
  }
  return best;
}
