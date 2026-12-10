import { describe, expect, it } from "vitest";
import { snapMove, snapResize } from "./snap";

const R = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

describe("輔助對齊", () => {
  it("靠近別人的左邊時吸過去，並畫出對齊線", () => {
    const s = snapMove(R(104, 300, 200, 80), [R(100, 0, 240, 100)], { zoom: 1 });
    expect(s.dx).toBe(-4);
    expect(s.dy).toBe(0);
    expect(s.guides.some((g) => g.kind === "line" && g.a.x === 100 && g.b.x === 100)).toBe(true);
  });

  it("吸附距離以螢幕像素計算：放大兩倍時畫布上 4 就超過", () => {
    expect(snapMove(R(104, 300, 200, 80), [R(100, 0, 240, 100)], { zoom: 2 }).dx).toBe(0);
  });

  it("中線對中線", () => {
    // 別人中線 220；自己 w=100，左邊 172 → 中線 222
    const s = snapMove(R(172, 300, 100, 80), [R(100, 0, 240, 100)], { zoom: 1 });
    expect(s.dx).toBe(-2);
  });

  it("夾在兩個物件中間時左右間距相同，標出兩段間距", () => {
    const s = snapMove(R(343, 0, 200, 100), [R(0, 0, 260, 100), R(620, 0, 220, 100)], { zoom: 1, threshold: 6 });
    expect(s.dx).toBe(-3); // (620-260-200)/2=80 → 左邊 340
    const labels = s.guides.filter((g) => g.kind === "measure").map((g) => (g.kind === "measure" ? g.label : ""));
    expect(labels).toEqual(["80", "80"]);
  });

  it("接在一排的旁邊時跟著同樣的間距", () => {
    const s = snapMove(R(502, 0, 100, 100), [R(0, 0, 200, 100), R(240, 0, 220, 100)], { zoom: 1 });
    // 間距 40，Q 的右邊 460 → 500
    expect(s.dx).toBe(-2);
  });

  it("沒有可以吸的就不動、沒有參考線", () => {
    const s = snapMove(R(500, 500, 100, 100), [R(0, 0, 100, 100)], { zoom: 1 });
    expect(s).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  it("調整大小：右邊吸到別人的右邊，寬度相同時加上尺寸標記", () => {
    const s = snapResize(R(160, 280, 284, 120), "se", [R(160, 80, 280, 100)], { zoom: 1 });
    expect(s.rect.w).toBe(280);
    expect(s.guides.some((g) => g.kind === "measure" && g.label === "280")).toBe(true);
  });

  it("調整大小：從左邊拉時右邊不動", () => {
    const s = snapResize(R(103, 300, 197, 80), "sw", [R(100, 0, 50, 50)], { zoom: 1 });
    expect(s.rect.x).toBe(100);
    expect(s.rect.x + s.rect.w).toBe(300);
  });
});
