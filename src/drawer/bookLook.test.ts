import { describe, expect, it } from "vitest";
import {
  bookProgress,
  chapterWeights,
  DEFAULT_LOOK,
  formatPos,
  fractionOfPage,
  pageCount,
  pageOfFraction,
  parseLook,
  parsePos,
  seekBook,
  spreadLayout,
  stepSize,
} from "./bookLook";

describe("閱讀外觀", () => {
  it("缺的、不認得的用預設，字級找最接近的一級", () => {
    expect(parseLook(null)).toEqual(DEFAULT_LOOK);
    expect(parseLook("not json")).toEqual(DEFAULT_LOOK);
    expect(parseLook(JSON.stringify({ theme: "sepia", font: "kai", size: 19, spacing: 2, margin: 9, justify: false, layout: "scroll" }))).toEqual({
      theme: "sepia",
      font: "kai",
      size: 18,
      spacing: 2,
      margin: DEFAULT_LOOK.margin,
      justify: false,
      layout: "scroll",
    });
  });

  it("字級一級一級調，到頭不變", () => {
    expect(stepSize(18, 1)).toBe(20);
    expect(stepSize(18, -1)).toBe(16);
    expect(stepSize(14, -1)).toBe(14);
    expect(stepSize(32, 1)).toBe(32);
  });
});

describe("讀到哪裡", () => {
  it("讀舊版的章節號碼與新版的 { ch, at }，超出範圍拉回來", () => {
    expect(parsePos(null, 5)).toEqual({ ch: 0, at: 0 });
    expect(parsePos("3", 5)).toEqual({ ch: 3, at: 0 });
    expect(parsePos("9", 5)).toEqual({ ch: 4, at: 0 });
    expect(parsePos(formatPos({ ch: 2, at: 0.123456 }), 5)).toEqual({ ch: 2, at: 0.1235 });
    expect(parsePos('{"ch":1,"at":7}', 5)).toEqual({ ch: 1, at: 1 });
  });

  it("整本書的進度依每一章的字數算，進度條拖到的比例換回章節", () => {
    const w = chapterWeights(["<h1>A</h1><p>12345</p>", "<p>1234567890</p>", "<p><img src=x></p>"]);
    expect(w).toEqual([6, 10, 300]);
    expect(bookProgress([10, 30, 60], { ch: 1, at: 0.5 })).toBeCloseTo(0.25);
    expect(seekBook([10, 30, 60], 0.25)).toEqual({ ch: 1, at: 0.5 });
    expect(seekBook([10, 30, 60], 1)).toEqual({ ch: 2, at: 1 });
    expect(seekBook([10, 30, 60], 0)).toEqual({ ch: 0, at: 0 });
  });
});

describe("翻頁", () => {
  it("夠寬就兩頁並排，一欄不超過最寬", () => {
    expect(spreadLayout(500, 600, 40, 300)).toEqual({ columns: 1, colWidth: 500, pageWidth: 500 });
    expect(spreadLayout(1400, 600, 40, 300)).toEqual({ columns: 2, colWidth: 600, pageWidth: 1240 });
    expect(spreadLayout(900, 600, 40, 300)).toEqual({ columns: 2, colWidth: 430, pageWidth: 900 });
  });

  it("內容寬度 → 頁數；比例與頁碼互換", () => {
    expect(pageCount(1, 500, 40)).toBe(1);
    expect(pageCount(500, 500, 40)).toBe(1);
    expect(pageCount(541, 500, 40)).toBe(2);
    expect(pageCount(1081, 500, 40)).toBe(3);
    expect(pageOfFraction(0.5, 5)).toBe(2);
    expect(pageOfFraction(1, 5)).toBe(4);
    expect(pageOfFraction(0.7, 1)).toBe(0);
    expect(fractionOfPage(2, 5)).toBe(0.5);
    expect(pageOfFraction(fractionOfPage(3, 7), 7)).toBe(3);
  });
});
