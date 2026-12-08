import { describe, expect, it } from "vitest";
import { clampValue, scrubFactor, scrubValue, SCRUB_PX } from "./scrub";
import { beginGesture, endGesture, sameGesture } from "./gesture";

describe("scrubValue", () => {
  it("每 SCRUB_PX 像素一級，往右變大、往左變小", () => {
    expect(scrubValue(10, SCRUB_PX * 3, {})).toBe(13);
    expect(scrubValue(10, -SCRUB_PX * 4, {})).toBe(6);
    expect(scrubValue(10, SCRUB_PX - 1, {})).toBe(10);
  });
  it("step、倍數、範圍", () => {
    expect(scrubValue(1, SCRUB_PX * 2, { step: 0.05 })).toBe(1.1);
    expect(scrubValue(0, SCRUB_PX * 2, { step: 0.5 }, 10)).toBe(10);
    expect(scrubValue(5, -SCRUB_PX * 20, { min: 0 })).toBe(0);
    expect(scrubValue(95, SCRUB_PX * 20, { max: 100 })).toBe(100);
  });
  it("四捨五入到 digits 位（沒有浮點雜訊）", () => {
    expect(scrubValue(0.1, SCRUB_PX * 2, { step: 0.1 })).toBe(0.3);
    expect(clampValue(12.6, { digits: 0 })).toBe(13);
  });
  it("修飾鍵：Shift 十倍、Alt 十分之一", () => {
    expect(scrubFactor({ shiftKey: true })).toBe(10);
    expect(scrubFactor({ altKey: true })).toBe(0.1);
    expect(scrubFactor({})).toBe(1);
  });
});

describe("gesture", () => {
  it("同一次拖曳只記一次復原點", () => {
    const h: { gesture?: number } = {};
    expect(sameGesture(h)).toBe(false);
    expect(sameGesture(h)).toBe(false);
    beginGesture();
    expect(sameGesture(h)).toBe(false);
    expect(sameGesture(h)).toBe(true);
    expect(sameGesture(h)).toBe(true);
    endGesture();
    expect(sameGesture(h)).toBe(false);
    beginGesture();
    expect(sameGesture(h)).toBe(false);
    endGesture();
  });
});
