import { markSmooth, type VPath } from "./vector";

/**
 * Draw 向量的布林運算（參考 Figma：Union、Subtract、Intersect、Exclude）。
 *
 * 曲線的交點、切開、重組交給 paper.js（固定 0.12.18；用到時才動態載入，不進主程式）：
 * 我們的節點（位置＋相對的 in／out 把手）和 paper 的 Segment 是同一種表示法，直接換過去再換回來，
 * 結果仍是曲線，不會變成多邊形。開放的路徑當成封閉的算（和 Figma 一樣）。
 *
 * 參與運算的路徑照上下層順序（陣列前面在下面）：Subtract 是最下面的減掉其他全部，其他是依序合併。
 */

export type BoolOp = "union" | "subtract" | "intersect" | "exclude";
export const BOOL_OPS: BoolOp[] = ["union", "subtract", "intersect", "exclude"];
export const BOOL_LABEL: Record<BoolOp, string> = {
  union: "Union",
  subtract: "Subtract",
  intersect: "Intersect",
  exclude: "Exclude",
};

type Scope = paper.PaperScope;
type Item = paper.PathItem;

let scopeP: Promise<Scope> | null = null;
function scope(): Promise<Scope> {
  scopeP ??= import("paper/dist/paper-core").then((m) => {
    const P = ((m as unknown as { default?: Scope }).default ?? m) as Scope;
    const s = new P.PaperScope();
    s.setup(new s.Size(1, 1));
    return s;
  });
  return scopeP;
}

function toItem(s: Scope, p: VPath): Item {
  const children = p.map(
    (sp) =>
      new s.Path({
        segments: sp.nodes.map(
          (n) =>
            new s.Segment(
              new s.Point(n.x, n.y),
              n.in ? new s.Point(n.in.x, n.in.y) : undefined,
              n.out ? new s.Point(n.out.x, n.out.y) : undefined,
            ),
        ),
        closed: true,
        insert: false,
      }),
  );
  if (children.length === 1) return children[0];
  return new s.CompoundPath({ children, insert: false, fillRule: "nonzero" });
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

function fromItem(s: Scope, item: Item): VPath | null {
  const paths = item instanceof s.CompoundPath ? (item.children as paper.Path[]) : [item as paper.Path];
  const out: VPath = [];
  for (const path of paths) {
    const nodes = path.segments.map((g: paper.Segment) => {
      const n: VPath[number]["nodes"][number] = { x: r3(g.point.x), y: r3(g.point.y) };
      if (!g.handleIn.isZero()) n.in = { x: r3(g.handleIn.x), y: r3(g.handleIn.y) };
      if (!g.handleOut.isZero()) n.out = { x: r3(g.handleOut.x), y: r3(g.handleOut.y) };
      return n;
    });
    if (nodes.length >= 2 && Math.abs(path.area) > 1e-3) out.push({ nodes, closed: path.closed });
  }
  return out.length ? markSmooth(out) : null;
}

/** 對好幾條路徑（畫布座標，照上下層順序）做布林運算；什麼都不剩是 null。 */
export async function booleanPaths(paths: VPath[], op: BoolOp): Promise<VPath | null> {
  if (paths.length < 2) return paths[0] ?? null;
  const s = await scope();
  const items = paths.map((p) => toItem(s, p));
  let acc = items[0];
  if (op === "subtract") {
    const rest = items.slice(1).reduce((a, b) => a.unite(b, { insert: false }));
    acc = acc.subtract(rest, { insert: false });
  } else {
    for (const it of items.slice(1)) {
      acc = op === "union" ? acc.unite(it, { insert: false }) : op === "intersect" ? acc.intersect(it, { insert: false }) : acc.exclude(it, { insert: false });
    }
  }
  return fromItem(s, acc);
}
