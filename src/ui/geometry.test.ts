import { describe, expect, it, test } from "vitest";
import { edgeGeom, glide, inSection, nearestSide } from "./geometry";

const R = (x: number, y: number, w = 200, h = 100) => ({ x, y, w, h });

describe("連線的連接點", () => {
  it("右點接左點：從右邊中間出來、左邊中間進去", () => {
    const g = edgeGeom(R(0, 0), R(400, 200), "curve", "none", { fromSide: "right", toSide: "left" });
    expect(g.d).toMatch(/^M204,50 C/);
    expect(g.d).toMatch(/ 396,250$/);
    expect(g.ends).toEqual({ from: { x: 204, y: 50 }, to: { x: 396, y: 250 } });
  });

  it("卡片移到背後也不換邊，從兩張卡片中間繞過去", () => {
    const g = edgeGeom(R(400, 0), R(0, 160), "curve", "none", { fromSide: "right", toSide: "left" });
    expect(g.d).toMatch(/^M604,50 /);
    expect(g.d).toMatch(/ -4,210$/);
    expect(g.mid).toEqual({ x: 300, y: 130 });
  });

  it("上下也一樣", () => {
    const g = edgeGeom(R(0, 300), R(300, 0), "curve", "none", { fromSide: "bottom", toSide: "top" });
    expect(g.d).toMatch(/^M100,404 /);
    expect(g.d).toMatch(/ 400,-4$/);
    expect(g.mid.x).toBe(250);
  });

  it("沒有記錄接點的舊連線照位置自動接", () => {
    expect(edgeGeom(R(400, 0), R(0, 0), "straight", "none").d).toBe("M396,50 L204,50");
  });

  it("離游標最近的連接點", () => {
    expect(nearestSide(R(0, 0), { x: 20, y: 60 })).toBe("left");
    expect(nearestSide(R(0, 0), { x: 100, y: 90 })).toBe("bottom");
  });
});

describe("折線與箭頭", () => {
  const RL = { fromSide: "right", toSide: "left" } as const;
  /** 路徑裡所有的點，照順序 */
  const points = (d: string) => [...d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);

  it("右點接左點：只走水平與垂直，中間轉兩次", () => {
    const g = edgeGeom(R(0, 0), R(400, 200), "elbow", "none", RL);
    expect(g.d).toBe("M204,50 L292,50 Q300,50 300,58 L300,242 Q300,250 308,250 L396,250");
    expect(g.mid).toEqual({ x: 300, y: 150 });
  });

  it("各種方向組合都只有水平與垂直的線", () => {
    const sides = ["left", "right", "top", "bottom"] as const;
    for (const fromSide of sides)
      for (const toSide of sides)
        for (const b of [R(400, 300), R(-400, -300), R(400, -300), R(-400, 300)]) {
          const p = points(edgeGeom(R(0, 0), b, "elbow", "none", { fromSide, toSide }).d);
          // Q 的控制點就是轉角，所以相鄰的點一定同 x 或同 y
          p.slice(1).forEach((q, i) => expect(q[0] === p[i][0] || q[1] === p[i][1]).toBe(true));
        }
  });

  it("線停在箭頭底部，粗線的箭頭比較大", () => {
    const end = (weight: "thin" | "thick") => points(edgeGeom(R(0, 0), R(400, 0), "straight", "end", { ...RL, weight }).d)[1][0];
    expect(end("thin")).toBeCloseTo(396 - 7.91, 1);
    expect(end("thick")).toBeLessThan(end("thin"));
  });
});

describe("圓滑的曲線", () => {
  it("要轉回頭時用大圓角繞出去，不折尖角", () => {
    // 右點接上點，目標在左下方：先往右、再轉到兩張卡片中間
    const g = edgeGeom(R(400, 0), R(0, 300), "curve", "none", { fromSide: "right", toSide: "top" });
    expect(g.d).toMatch(/^M604,50 L604,50 Q644,50 /);
    expect(g.d).not.toMatch(/C/);
    expect(g.d).toMatch(/100,296$/);
  });

  it("目標在前方時是一條曲線", () => {
    expect(edgeGeom(R(0, 0), R(400, 300), "curve", "none", { fromSide: "right", toSide: "left" }).d).toMatch(/^M204,50 C\S+ \S+ 396,350$/);
  });
});

describe("在不在區塊裡", () => {
  const s = R(0, 0, 400, 300);
  it("物件看中心點，壓在邊上也算", () => {
    expect(inSection(s, R(290, 50), false)).toBe(true);
    expect(inSection(s, R(310, 50), false)).toBe(false);
  });
  it("區塊要整個在裡面", () => {
    expect(inSection(s, R(290, 50), true)).toBe(false);
    expect(inSection(s, R(100, 50), true)).toBe(true);
  });
});

test("滑動的頭尾就是兩個鏡頭", () => {
  const a = { x: 10, y: -40, z: 0.4 };
  const b = { x: -900, y: 300, z: 1 };
  for (const [t, want] of [[0, a], [1, b]] as const) {
    const c = glide(a, b, t, 1200, 800);
    expect(c.x).toBeCloseTo(want.x);
    expect(c.y).toBeCloseTo(want.y);
    expect(c.z).toBeCloseTo(want.z);
  }
});
