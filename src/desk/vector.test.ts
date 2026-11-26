import { describe, expect, it } from "vitest";
import {
  absD,
  dragHandle,
  fitStroke,
  flipPath,
  fromAbs,
  insertNode,
  markSmooth,
  moveNodes,
  nearestOnPath,
  parseSvgD,
  parseVPath,
  pathBounds,
  removeNodes,
  segments,
  bezierAt,
  simplifyPoints,
  toAbs,
  toggleSmooth,
  vpathD,
  type VPath,
} from "./vector";
import { addShape, convertToPath, diagramFrom, emptyDiagram, serializeDiagram, setRect, parseDiagram } from "./draw";
import { toDrawio, toHtml, toSvg } from "./drawExport";

const tri: VPath = [
  {
    nodes: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 50, y: 80 },
    ],
    closed: true,
  },
];

describe("座標換算", () => {
  it("fromAbs 算外框，toAbs 換回來", () => {
    const f = fromAbs(tri);
    expect(f).toMatchObject({ x: 0, y: 0, w: 100, h: 80 });
    expect(f.path[0].nodes[2]).toEqual({ x: 0.5, y: 1 });
    expect(toAbs(f.path, f)).toEqual(tri);
  });

  it("外框是曲線真正的範圍，不是控制點", () => {
    // 往上鼓起的曲線：控制點在 y = -100，曲線最高到 y = -75
    const p: VPath = [{ nodes: [{ x: 0, y: 0, out: { x: 0, y: -100 } }, { x: 100, y: 0, in: { x: 0, y: -100 } }], closed: false }];
    const b = pathBounds(p)!;
    expect(b.y).toBeCloseTo(-75, 5);
    expect(b.h).toBeCloseTo(75, 5);
  });

  it("水平的直線外框撐到最小高度，線在中間", () => {
    const f = fromAbs([{ nodes: [{ x: 0, y: 50 }, { x: 200, y: 50 }], closed: false }]);
    expect(f).toMatchObject({ x: 0, y: 45, w: 200, h: 10 });
    expect(f.path[0].nodes[0].y).toBe(0.5);
  });

  it("改大小時路徑跟著縮放（比例座標）", () => {
    const f = fromAbs(tri);
    expect(vpathD(f.path, 100, 80)).toBe("M0 0L100 0L50 80Z");
    expect(vpathD(f.path, 200, 40)).toBe("M0 0L200 0L100 40Z");
  });
});

describe("SVG", () => {
  it("直線用 L、曲線用 C，封閉加 Z", () => {
    const p: VPath = [{ nodes: [{ x: 0, y: 0, out: { x: 10, y: 0 } }, { x: 20, y: 20, in: { x: 0, y: -10 } }, { x: 40, y: 20 }], closed: false }];
    expect(absD(p)).toBe("M0 0C10 0 20 10 20 20L40 20");
    expect(absD(tri)).toBe("M0 0L100 0L50 80Z");
  });

  it("讀 SVG 路徑：直線、H、V、曲線、弧線與 Z", () => {
    const p = parseSvgD("M0 0H10V10L0 10Z");
    expect(p).toHaveLength(1);
    expect(p[0].closed).toBe(true);
    expect(p[0].nodes.map((n) => [n.x, n.y])).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]);
    // 橢圓的兩段弧線變成四段曲線，範圍不變
    const e = parseSvgD("M0 50A50 50 0 1 0 100 50A50 50 0 1 0 0 50Z");
    const b = pathBounds(e)!;
    expect(b.x).toBeCloseTo(0, 3);
    expect(b.y).toBeCloseTo(0, 3);
    expect(b.w).toBeCloseTo(100, 3);
    expect(b.h).toBeCloseTo(100, 3);
    // 曲線上的點離圓心 50
    for (const s of segments(e[0])) expect(Math.hypot(bezierAt(s, 0.5).x - 50, bezierAt(s, 0.5).y - 50)).toBeCloseTo(50, 0);
    expect(markSmooth(e)[0].nodes.every((n) => n.smooth)).toBe(true);
  });

  it("讀存檔：壞掉的節點與太短的子路徑丟掉", () => {
    expect(parseVPath("x")).toBeNull();
    expect(parseVPath([{ nodes: [{ x: 0, y: 0 }] }])).toBeNull();
    const p = parseVPath([{ nodes: [{ x: 0, y: 0, out: { x: 0, y: 0 } }, { x: "a" }, { x: 1, y: 1, smooth: true }], closed: true }]);
    expect(p).toEqual([{ nodes: [{ x: 0, y: 0 }, { x: 1, y: 1, smooth: true }], closed: true }]);
  });
});

describe("節點編輯", () => {
  it("在曲線上加節點，形狀不變", () => {
    const p: VPath = [{ nodes: [{ x: 0, y: 0, out: { x: 0, y: -60 } }, { x: 100, y: 0, in: { x: 0, y: -60 } }], closed: false }];
    const before = bezierAt(segments(p[0])[0], 0.25);
    const r = insertNode(p, 0, 0, 0.5);
    expect(r.index).toBe(1);
    expect(r.path[0].nodes).toHaveLength(3);
    expect(r.path[0].nodes[1].smooth).toBe(true);
    const after = bezierAt(segments(r.path[0])[0], 0.5);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("在直線上加節點", () => {
    const r = insertNode(tri, 0, 0, 0.5);
    expect(r.path[0].nodes[1]).toEqual({ x: 50, y: 0 });
    // 封閉路徑最後一段（回到起點）
    const r2 = insertNode(tri, 0, 2, 0.5);
    expect(r2.path[0].nodes[3]).toEqual({ x: 25, y: 40 });
  });

  it("最近的點：直線與曲線", () => {
    const n = nearestOnPath(tri, { x: 30, y: -5 })!;
    expect(n).toMatchObject({ sub: 0, seg: 0 });
    expect(n.t).toBeCloseTo(0.3, 5);
    expect(n.dist).toBeCloseTo(5, 5);
  });

  it("搬節點、刪節點（少於兩個點的子路徑拿掉）", () => {
    expect(moveNodes(tri, ["0:1"], 5, 5)[0].nodes[1]).toEqual({ x: 105, y: 5 });
    const r = removeNodes(tri, ["0:2"])!;
    expect(r[0].nodes).toHaveLength(2);
    expect(r[0].closed).toBe(false);
    expect(removeNodes(tri, ["0:0", "0:1"])).toBeNull();
  });

  it("平滑節點：拖一邊的把手，另一邊轉到相反方向、長度不變；Alt 變尖角", () => {
    const p: VPath = [{ nodes: [{ x: 0, y: 0 }, { x: 50, y: 0, in: { x: -10, y: 0 }, out: { x: 20, y: 0 }, smooth: true }, { x: 100, y: 0 }], closed: false }];
    const n = dragHandle(p, "0:1", "out", { x: 50, y: 30 })[0].nodes[1];
    expect(n.out).toEqual({ x: 0, y: 30 });
    expect(n.in!.x).toBeCloseTo(0, 6);
    expect(n.in!.y).toBeCloseTo(-10, 6);
    const b = dragHandle(p, "0:1", "out", { x: 50, y: 30 }, true)[0].nodes[1];
    expect(b.smooth).toBeUndefined();
    expect(b.in).toEqual({ x: -10, y: 0 });
  });

  it("切換尖角與平滑", () => {
    const s = toggleSmooth(tri, "0:1")[0].nodes[1];
    expect(s.smooth).toBe(true);
    expect(s.in && s.out).toBeTruthy();
    // 把手方向是前後節點的連線
    expect(s.in!.x * s.out!.y - s.in!.y * s.out!.x).toBeCloseTo(0, 6);
    const back = toggleSmooth(toggleSmooth(tri, "0:1"), "0:1")[0].nodes[1];
    expect(back).toEqual({ x: 100, y: 0 });
  });

  it("翻轉", () => {
    const f = fromAbs(tri);
    expect(flipPath(f.path, "y")[0].nodes.map((n) => n.y)).toEqual([1, 1, 0]);
  });
});

describe("鉛筆", () => {
  it("簡化：直線上的點去掉", () => {
    const pts = Array.from({ length: 11 }, (_, i) => ({ x: i * 10, y: 0 }));
    expect(simplifyPoints(pts, 1)).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  });

  it("手繪變成平滑曲線，終點靠近起點就封閉", () => {
    const circle = Array.from({ length: 60 }, (_, i) => ({ x: 50 + 50 * Math.cos((i / 59) * Math.PI * 2), y: 50 + 50 * Math.sin((i / 59) * Math.PI * 2) }));
    const sp = fitStroke(circle, 1.5, 10)!;
    expect(sp.closed).toBe(true);
    expect(sp.nodes.length).toBeGreaterThan(3);
    expect(sp.nodes.every((n) => n.smooth && n.in && n.out)).toBe(true);
    const open = fitStroke(circle.slice(0, 30), 1.5, 10)!;
    expect(open.closed).toBe(false);
    expect(open.nodes[0].in).toBeUndefined();
    expect(fitStroke([{ x: 0, y: 0 }], 1)).toBeNull();
  });
});

describe("Draw 的向量圖形", () => {
  const withPath = () => {
    const f = fromAbs(tri);
    return addShape(emptyDiagram(), "path", 10 + f.x, 20 + f.y, { w: f.w, h: f.h, path: f.path, text: "" });
  };

  it("存檔再讀回來；沒有路徑的向量圖形丟掉", () => {
    const { diagram } = withPath();
    const back = parseDiagram(serializeDiagram(diagram));
    expect(back.shapes[0].path).toEqual(diagram.shapes[0].path);
    expect(back.shapes[0].style.cap).toBe("round");
    expect(diagramFrom({ shapes: [{ id: "a", kind: "path", x: 0, y: 0, w: 10, h: 10 }] }).shapes).toHaveLength(0);
  });

  it("改大小用同一份比例座標", () => {
    const { diagram, id } = withPath();
    const d2 = setRect(diagram, id, { x: 0, y: 0, w: 200, h: 160 });
    expect(toAbs(d2.shapes[0].path!, d2.shapes[0])[0].nodes[2]).toEqual({ x: 100, y: 160 });
  });

  it("轉成路徑：外框照舊，文字變成同一個群組的文字方塊", () => {
    const r0 = addShape(emptyDiagram(), "rect", 0, 0, { w: 120, h: 60, text: "Hi" });
    const r = convertToPath(r0.diagram, [r0.id]);
    const [p, t] = r.diagram.shapes;
    expect(p.kind).toBe("path");
    expect(p).toMatchObject({ x: 0, y: 0, w: 120, h: 60, text: "" });
    expect(p.path![0].closed).toBe(true);
    expect(t).toMatchObject({ kind: "text", text: "Hi" });
    expect(t.group).toBe(p.group);
    expect(r.ids).toEqual([p.id, t.id]);
    // 橢圓的範圍不變
    const e0 = addShape(emptyDiagram(), "ellipse", 10, 10, { w: 100, h: 50 });
    const e = convertToPath(e0.diagram, [e0.id]).diagram.shapes[0];
    expect(e.x).toBeCloseTo(10, 1);
    expect(e.w).toBeCloseTo(100, 1);
    expect(e.h).toBeCloseTo(50, 1);
    // 文字、圖片不轉
    const t0 = addShape(emptyDiagram(), "text", 0, 0);
    expect(convertToPath(t0.diagram, [t0.id]).diagram).toBe(t0.diagram);
  });

  it("匯出：SVG、網頁、draw.io（SVG 圖片）", () => {
    const { diagram } = withPath();
    expect(toSvg(diagram).svg).toContain('d="M0 0L100 0L50 80Z"');
    expect(toSvg(diagram).svg).toContain('stroke-linecap="round"');
    expect(toHtml(diagram, "T")).toContain("M0 0L100 0L50 80Z");
    const x = toDrawio(diagram, "T");
    expect(x).toContain("shape=image;");
    expect(x).toContain("image=data:image/svg+xml,");
  });
});
