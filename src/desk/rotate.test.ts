import { describe, expect, it } from "vitest";
import {
  addEdge,
  addShape,
  boxOf,
  convertToPath,
  diagramData,
  diagramFrom,
  edgeGeometry,
  emptyDiagram,
  itemsIn,
  normRot,
  resizeRotated,
  rotateItems,
  rotatePt,
  setRotation,
  shapeMap,
  sidePoint,
  type Shape,
} from "./draw";
import { toHtml, toSvg } from "./drawExport";
import { toAbs } from "./vector";
import { createComponent, instanceShapes, instantiate, syncComponents } from "../sketch/sketch";

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 1);
const box = (d: ReturnType<typeof emptyDiagram>, id: string) => d.shapes.find((s) => s.id === id)!;

describe("Draw：旋轉", () => {
  it("角度整理到 -180～180、只留小數點後兩位，0 不寫；畫板與路徑讀檔時沒有角度", () => {
    expect(normRot(370)).toBe(10);
    expect(normRot(12.3456)).toBe(12.35);
    expect(normRot(-0.004)).toBe(0);
    expect(normRot(359.994)).toBe(-0.01);
    expect(normRot(-180)).toBe(180);
    expect(diagramFrom({ shapes: [{ id: "a", kind: "rect", rot: 46.123456 }] }).shapes[0].rot).toBe(46.12);
    expect(normRot(-190)).toBe(170);
    expect(normRot(180)).toBe(180);
    expect(normRot(360)).toBe(0);
    const a = addShape(emptyDiagram(), "rect", 0, 0);
    const d = setRotation(a.diagram, [a.id], 30);
    expect(diagramFrom(JSON.parse(JSON.stringify(diagramData(d)))).shapes[0].rot).toBe(30);
    expect(diagramFrom({ shapes: [{ id: "f", kind: "frame", rot: 30 }] }).shapes[0].rot).toBeUndefined();
    expect(setRotation(d, [a.id], 0).shapes[0].rot).toBeUndefined();
  });

  it("繞自己的中心轉：位置不變；一起轉時繞共同的中心", () => {
    const a = addShape(emptyDiagram(), "rect", 0, 0, { w: 100, h: 50 });
    const b = addShape(a.diagram, "rect", 200, 0, { w: 100, h: 50 });
    let d = rotateItems(b.diagram, [a.id], 90);
    expect(box(d, a.id)).toMatchObject({ x: 0, y: 0, rot: 90 });
    d = rotateItems(b.diagram, [a.id, b.id], 180, { x: 150, y: 25 });
    close(box(d, a.id).x, 200);
    close(box(d, b.id).x, 0);
    expect(box(d, b.id).rot).toBe(180);
  });

  it("轉 90 度的範圍是直的；框選看實際範圍", () => {
    const a = addShape(emptyDiagram(), "rect", 0, 0, { w: 100, h: 20 });
    const d = rotateItems(a.diagram, [a.id], 90);
    const b = boxOf(box(d, a.id));
    close(b.x, 40);
    close(b.y, -40);
    close(b.w, 20);
    close(b.h, 100);
    expect(itemsIn(d, { x: 35, y: -45, w: 30, h: 110 })).toEqual([a.id]);
  });

  it("連線接在轉過的圖形上：邊的中點跟著轉", () => {
    const a = addShape(emptyDiagram(), "rect", 0, 0, { w: 100, h: 50 });
    const d = rotateItems(a.diagram, [a.id], 90);
    const p = sidePoint(box(d, a.id), "right");
    close(p.x, 50);
    close(p.y, 75);
    const e = addEdge(d, { shape: a.id, side: "right" }, { x: 50, y: 200 });
    const g = edgeGeometry(e.diagram.edges[0], shapeMap(e.diagram))!;
    close(g.start.tip.y, 75);
  });

  it("轉過的圖形改大小：對面的角留在原位", () => {
    const r = { x: 0, y: 0, w: 100, h: 50, rot: 90 };
    // 轉 90 度後，圖形的右邊朝下；往下拖 20 = 寬度多 20
    const n = resizeRotated(r, "e", 0, 20);
    expect(n.w).toBeCloseTo(120);
    const before = rotatePt({ x: 0, y: 25 }, { x: 50, y: 25 }, 90);
    const after = rotatePt({ x: n.x, y: n.y + n.h / 2 }, { x: n.x + n.w / 2, y: n.y + n.h / 2 }, 90);
    close(after.x, before.x);
    close(after.y, before.y);
  });

  it("向量路徑轉的時候直接轉節點，不留角度；轉成路徑時角度轉進節點", () => {
    const path = [{ closed: false, nodes: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }] }];
    const a = addShape(emptyDiagram(), "path", 0, 0, { w: 100, h: 10, path });
    const d = rotateItems(a.diagram, [a.id], 90);
    const s = box(d, a.id) as Shape;
    expect(s.rot).toBeUndefined();
    expect(s.h).toBeCloseTo(100);
    const r = addShape(emptyDiagram(), "rect", 0, 0, { w: 100, h: 20, rot: 90 });
    const c = convertToPath(r.diagram, [r.id]);
    const p = c.diagram.shapes[0];
    expect(p.rot).toBeUndefined();
    expect(p.w).toBeCloseTo(20);
    expect(toAbs(p.path!, p).length).toBe(1);
  });

  it("匯出：SVG 與網頁帶著角度", () => {
    const a = addShape(emptyDiagram(), "rect", 0, 0, { w: 100, h: 50, rot: 30 });
    expect(toSvg(a.diagram).svg).toContain("rotate(30 50 25)");
    expect(toHtml(a.diagram, "t")).toContain("transform:rotate(30deg)");
  });

  it("Sketch：本體轉了，實例跟著轉", () => {
    const a = addShape(emptyDiagram(), "rect", 0, 0, { w: 100, h: 50 });
    const c = createComponent(a.diagram, [a.id])!;
    const i = instantiate(c.diagram, c.comp, { x: 0, y: 200 })!;
    const d = syncComponents(i.diagram, rotateItems(i.diagram, [a.id], 45));
    expect(instanceShapes(d, i.inst)[0].rot).toBe(45);
  });
});
