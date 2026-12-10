import { expect, test } from "vitest";
import { layoutFor } from "./layout";

test("視窗寬度的界線", () => {
  expect([480, 799, 800, 1099, 1100, 1920].map(layoutFor)).toEqual(["narrow", "narrow", "mid", "mid", "wide", "wide"]);
});
