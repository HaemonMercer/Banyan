import { describe, expect, it } from "vitest";
import { clampZoom, wheelZoom, ZOOM_MAX, ZOOM_MIN } from "./wheelZoom";

describe("Ctrl＋滾輪縮放", () => {
  it("往上滾放大、往下縮小，一格大約 ×1.22", () => {
    expect(wheelZoom(1, { deltaY: -100, deltaMode: 0 })).toBe(1.22);
    expect(wheelZoom(1, { deltaY: 100, deltaMode: 0 })).toBe(0.82);
  });
  it("觸控板捏合的小量連續變化", () => {
    expect(wheelZoom(1, { deltaY: -5, deltaMode: 0 })).toBe(1.01);
  });
  it("以行為單位的滾輪換算成像素；一次的量有上限", () => {
    expect(wheelZoom(1, { deltaY: -3, deltaMode: 1 })).toBe(1.22);
    expect(wheelZoom(1, { deltaY: -1000, deltaMode: 0 })).toBe(1.27);
  });
  it("不超過上下限", () => {
    expect(wheelZoom(ZOOM_MAX, { deltaY: -100, deltaMode: 0 })).toBe(ZOOM_MAX);
    expect(wheelZoom(ZOOM_MIN, { deltaY: 100, deltaMode: 0 })).toBe(ZOOM_MIN);
    expect(clampZoom(0.1)).toBe(ZOOM_MIN);
    expect(clampZoom(1.2345)).toBe(1.23);
  });
});
