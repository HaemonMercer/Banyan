// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { booleanPaths } from "./boolean";
import { addEdge, addShape, booleanSources, emptyDiagram, replaceWithPath } from "./draw";
import { pathBounds, type VPath } from "./vector";

// paper.js 載入時要一個 2D 畫布（jsdom 沒有）：給它一個什麼都不做的
beforeAll(() => {
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, k) => (k in t ? t[k as string] : k === "getImageData" ? () => ({ data: [0, 0, 0, 0] }) : () => undefined),
    set: (t, k, v) => ((t[k as string] = v), true),
  });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

const square = (x: number, y: number, s: number): VPath => [
  {
    nodes: [
      { x, y },
      { x: x + s, y },
      { x: x + s, y: y + s },
      { x, y: y + s },
    ],
    closed: true,
  },
];

const area = (p: VPath) => {
  // 多邊形面積（測試用的都是直線）；洞的方向相反，所以相加就是實際面積
  let a = 0;
  for (const sp of p) {
    const n = sp.nodes;
    for (let i = 0; i < n.length; i++) {
      const q = n[(i + 1) % n.length];
      a += n[i].x * q.y - q.x * n[i].y;
    }
  }
  return Math.abs(a / 2);
};

describe("布林運算", () => {
  const a = square(0, 0, 100);
  const b = square(50, 50, 100);

  it("Union：範圍是兩個加起來，面積扣掉重疊", async () => {
    const r = (await booleanPaths([a, b], "union"))!;
    expect(pathBounds(r)).toEqual({ x: 0, y: 0, w: 150, h: 150 });
    expect(area(r)).toBeCloseTo(17500, 3);
  });

  it("Subtract：最下面的減掉上面的", async () => {
    const r = (await booleanPaths([a, b], "subtract"))!;
    expect(pathBounds(r)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    expect(area(r)).toBeCloseTo(7500, 3);
  });

  it("Intersect：只剩重疊的部分；沒有重疊是 null", async () => {
    const r = (await booleanPaths([a, b], "intersect"))!;
    expect(pathBounds(r)).toEqual({ x: 50, y: 50, w: 50, h: 50 });
    expect(await booleanPaths([a, square(300, 300, 10)], "intersect")).toBeNull();
  });

  it("Exclude：重疊的地方挖掉", async () => {
    const r = (await booleanPaths([a, b], "exclude"))!;
    expect(pathBounds(r)).toEqual({ x: 0, y: 0, w: 150, h: 150 });
  });

  it("洞：大方塊減掉中間的小方塊，變成兩段子路徑", async () => {
    const r = (await booleanPaths([square(0, 0, 100), square(25, 25, 50)], "subtract"))!;
    expect(r).toHaveLength(2);
  });

  it("曲線保留成曲線（圓減掉方塊）", async () => {
    const k = 0.5523 * 50;
    const circle: VPath = [
      {
        nodes: [
          { x: 50, y: 0, in: { x: -k, y: 0 }, out: { x: k, y: 0 } },
          { x: 100, y: 50, in: { x: 0, y: -k }, out: { x: 0, y: k } },
          { x: 50, y: 100, in: { x: k, y: 0 }, out: { x: -k, y: 0 } },
          { x: 0, y: 50, in: { x: 0, y: k }, out: { x: 0, y: -k } },
        ],
        closed: true,
      },
    ];
    const r = (await booleanPaths([circle, square(50, -10, 120)], "subtract"))!;
    expect(r[0].nodes.some((n) => n.in || n.out)).toBe(true);
    const bb = pathBounds(r)!;
    expect(bb.x).toBeCloseTo(0, 2);
    expect(bb.x + bb.w).toBeCloseTo(50, 2);
  });
});

describe("Draw 的布林運算", () => {
  it("準備：轉成路徑、照上下層順序；結果放在最下面那個的位置，連線改接", async () => {
    let d = emptyDiagram();
    const r1 = addShape(d, "rect", 0, 0, { w: 100, h: 100, text: "A" });
    d = r1.diagram;
    const r2 = addShape(d, "ellipse", 50, 50, { w: 100, h: 100 });
    d = r2.diagram;
    const r3 = addShape(d, "rect", 400, 0);
    d = r3.diagram;
    d = addEdge(d, { shape: r2.id, side: null }, { shape: r3.id, side: null }).diagram;
    expect(booleanSources(d, [r1.id])).toBeNull();
    const src = booleanSources(d, [r2.id, r1.id])!;
    expect(src.ids).toEqual([r1.id, r2.id]);
    // 文字留下來變成文字方塊
    expect(src.diagram.shapes.some((s) => s.kind === "text" && s.text === "A")).toBe(true);
    const res = (await booleanPaths(src.paths, "union"))!;
    const out = replaceWithPath(src.diagram, src.ids, res);
    const shape = out.diagram.shapes.find((s) => s.id === out.id)!;
    expect(shape.kind).toBe("path");
    expect(out.diagram.shapes[0].id).toBe(out.id);
    expect(out.diagram.shapes.some((s) => s.id === r1.id || s.id === r2.id)).toBe(false);
    expect(out.diagram.edges[0].from).toEqual({ shape: out.id, side: null });
    expect(shape.w).toBeCloseTo(150, 1);
  });
});
