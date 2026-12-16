import { describe, expect, it } from "vitest";
import { place, type Unit, type Zone } from "./flow";

/** n 行，每行高 10；從 top 開始 */
const lines = (n: number, top = 0, more: Record<number, Partial<Unit>> = {}): Unit[] => Array.from({ length: n }, (_, i) => ({ top: top + i * 10, bottom: top + i * 10 + 10, mt: 0, ...more[i] }));
const zone = (from: number, to: number, n: number, cont = true): Zone => ({ from, to, n, cont });
const brief = (r: ReturnType<typeof place>) => r.slots.map((s) => [s.page, s.col, s.from, s.to, s.y]);

describe("多欄的排法", () => {
  it("先排滿左欄，再接右欄，最後才換頁", () => {
    const r = place(lines(25), [zone(0, 25, 2)], 100);
    expect(brief(r)).toEqual([[0, 0, 0, 10, 0], [0, 1, 10, 20, 0], [1, 0, 20, 25, 0]]);
    expect(r.pages).toBe(2);
  });

  it("標題一欄、內文兩欄，內文跨頁", () => {
    const r = place(lines(33), [zone(0, 3, 1), zone(3, 33, 2)], 100);
    expect(brief(r)).toEqual([[0, 0, 0, 3, 0], [0, 0, 3, 10, 30], [0, 1, 10, 17, 30], [1, 0, 17, 27, 0], [1, 1, 27, 33, 0]]);
  });

  it("下面接著別的排法：各欄一樣高，跨頁時只有最後一頁", () => {
    const r = place(lines(31), [zone(0, 28, 2), zone(28, 31, 1)], 100);
    expect(brief(r)).toEqual([[0, 0, 0, 10, 0], [0, 1, 10, 20, 0], [1, 0, 20, 24, 0], [1, 1, 24, 28, 0], [1, 0, 28, 31, 40]]);
  });

  it("換欄、換頁", () => {
    const r = place(lines(6, 0, { 2: { force: "column", mt: 4 }, 4: { force: "page" } }), [zone(0, 6, 3)], 100);
    expect(brief(r)).toEqual([[0, 0, 0, 2, 0], [0, 1, 2, 4, 4], [1, 0, 4, 6, 0]]);
    // 最後一欄的換欄就是換頁
    expect(brief(place(lines(4, 0, { 1: { force: "column" }, 2: { force: "column" } }), [zone(0, 4, 2)], 100)).map((s) => s.slice(0, 2))).toEqual([[0, 0], [0, 1], [1, 0]]);
  });

  it("接在上一段下面時，每一欄的最上面對齊", () => {
    const units = lines(5, 0, { 0: { mb: 6 } }).map((u, i) => (i ? { ...u, top: u.top + 6, bottom: u.bottom + 6 } : u));
    expect(brief(place(units, [zone(0, 1, 1), zone(1, 5, 2)], 36))).toEqual([[0, 0, 0, 1, 0], [0, 0, 1, 3, 16], [0, 1, 3, 5, 16]]);
  });

  it("標題不留在一欄的最下面；剩下的地方放不下就換頁", () => {
    expect(brief(place(lines(12, 0, { 9: { keep: true } }), [zone(0, 12, 2)], 100))).toEqual([[0, 0, 0, 9, 0], [0, 1, 9, 12, 0]]);
    expect(brief(place(lines(12), [zone(0, 10, 1), zone(10, 12, 2)], 100))).toEqual([[0, 0, 0, 10, 0], [1, 0, 10, 12, 0]]);
  });

  it("比一頁高的也放得下，不會停住", () => {
    const big: Unit[] = [{ top: 0, bottom: 500, mt: 0 }, { top: 500, bottom: 510, mt: 0, keep: true }, { top: 510, bottom: 900, mt: 0 }];
    const r = place(big, [zone(0, 3, 2), zone(3, 3, 1)], 100);
    expect(r.slots.map((s) => s.from)).toEqual([0, 1, 2]);
  });

  it("隨便的內容：一行不漏、不重複、不超出紙", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let t = 0; t < 500; t++) {
      let top = 0;
      const units: Unit[] = Array.from({ length: 1 + rnd(80) }, () => {
        const mt = rnd(4) ? 0 : rnd(12);
        const h = 5 + rnd(30);
        const u: Unit = { top: top + mt, bottom: top + mt + h, mt, keep: !rnd(9), force: rnd(15) ? undefined : rnd(2) ? "page" : "column" };
        top = u.bottom;
        return u;
      });
      const zones: Zone[] = [];
      for (let i = 0; i < units.length; ) {
        const to = Math.min(units.length, i + 1 + rnd(40));
        zones.push(zone(i, to, 1 + rnd(3), !!rnd(5)));
        i = to;
      }
      const { slots, pages } = place(units, zones, 200);
      let i = 0;
      for (const s of slots) {
        expect(s.from).toBe(i);
        expect(s.to).toBeGreaterThan(s.from);
        expect(s.y + units[s.to - 1].bottom - units[s.from].top).toBeLessThanOrEqual(201);
        i = s.to;
      }
      expect(i).toBe(units.length);
      expect(Math.max(...slots.map((s) => s.page))).toBe(pages - 1);
    }
  });
});
