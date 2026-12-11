import { describe, expect, it } from "vitest";
import { gridLevels, linesAt } from "./grid";

describe("白板背景的方格", () => {
  it("100% 時小格 24px、大格 96px", () => {
    expect(gridLevels(1).slice(0, 2).map((l) => l.gap)).toEqual([24, 96]);
  });

  it("10% 到 400% 最細的格子都在 12–48px，線越粗越深", () => {
    for (let z = 0.1; z <= 4; z *= 1.07) {
      const ls = gridLevels(z);
      expect(ls[0].gap).toBeGreaterThan(12);
      expect(ls[0].gap).toBeLessThanOrEqual(48.001);
      expect(ls[ls.length - 1].alpha).toBe(1);
      for (let i = 1; i < ls.length; i++) expect(ls[i].alpha).toBeGreaterThan(ls[i - 1].alpha);
    }
  });

  it("換層前後不會跳：新的一層從看不見開始", () => {
    expect(gridLevels(0.5001)[0].alpha).toBeLessThan(0.01);
    expect(gridLevels(0.5)[0].alpha).toBeCloseTo(gridLevels(0.5001)[1].alpha, 2);
  });

  it("粗線的位置不重畫；平移後線釘在白板上", () => {
    expect(linesAt(10, 24, 130, true)).toEqual([34, 58, 82]);
    expect(linesAt(-38, 24, 60, false)).toEqual([10, 34, 58]);
  });
});
