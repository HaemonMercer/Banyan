import { expect, it } from "vitest";
import { chartTop, chartX, segments } from "./chart-math";

it("縱軸取好讀的整數", () => {
  expect(chartTop(0, 10)).toBe(10);
  expect(chartTop(15.6, 10)).toBe(20);
  expect(chartTop(180, 100)).toBe(200);
  expect(chartTop(210, 100)).toBe(400);
  expect(chartTop(101, 10)).toBe(200);
  expect(chartTop(5, 2, true)).toBe(6);
});

it("停過的時段斷開", () => {
  expect(segments([], 10)).toEqual([]);
  expect(segments([[0, 1], [10, 1], [30, 1], [60, 1]], 10)).toEqual([[[0, 1], [10, 1], [30, 1]], [[60, 1]]]);
});

it("橫軸", () => {
  expect([chartX(0, 100, 100, 50), chartX(100, 100, 100, 50), chartX(-5, 100, 100, 50)]).toEqual([0, 50, 0]);
});
