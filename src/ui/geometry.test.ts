import { describe, expect, it } from "vitest";
import { edgeGeom, nearestSide } from "./geometry";

const R = (x: number, y: number, w = 200, h = 100) => ({ x, y, w, h });

describe("連線的連接點", () => {
  it("右點接左點：從右邊中間出來、左邊中間進去", () => {
    const g = edgeGeom(R(0, 0), R(400, 200), "curve", "end", { fromSide: "right", toSide: "left" });
    expect(g.d).toMatch(/^M204,50 C/);
    expect(g.d).toMatch(/ 396,250$/);
  });

  it("卡片移到背後也不換邊，從兩張卡片中間繞過去", () => {
    const g = edgeGeom(R(400, 0), R(0, 160), "curve", "end", { fromSide: "right", toSide: "left" });
    expect(g.d).toMatch(/^M604,50 /);
    expect(g.d).toMatch(/ -4,210$/);
    expect(g.mid).toEqual({ x: 300, y: 130 });
  });

  it("上下也一樣", () => {
    const g = edgeGeom(R(0, 300), R(300, 0), "curve", "end", { fromSide: "bottom", toSide: "top" });
    expect(g.d).toMatch(/^M100,404 /);
    expect(g.d).toMatch(/ 400,-4$/);
    expect(g.mid.x).toBe(250);
  });

  it("沒有記錄接點的舊連線照位置自動接", () => {
    expect(edgeGeom(R(400, 0), R(0, 0), "straight", "end").d).toBe("M396,50 L204,50");
  });

  it("離游標最近的連接點", () => {
    expect(nearestSide(R(0, 0), { x: 20, y: 60 })).toBe("left");
    expect(nearestSide(R(0, 0), { x: 100, y: 90 })).toBe("bottom");
  });
});
