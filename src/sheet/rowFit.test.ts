import { describe, expect, it } from "vitest";
import { newWorkbook, patchTable, rowHeight, setCell, setRowHeights, styleRange, type Workbook } from "./model";
import { fitRows, lineCount } from "./rowFit";

// 每個字 7px，方便算
const w7 = (s: string) => s.length * 7;
const m7 = (s: string) => s.length * 7;
const first = (wb: Workbook) => wb.sheets[0].tables[0];

describe("自動換行的列高", () => {
  it("在空白處斷行、太長的字硬斷、中文逐字斷", () => {
    expect(lineCount("hello world", 100, w7)).toBe(1);
    expect(lineCount("hello world", 50, w7)).toBe(2);
    expect(lineCount("abcdefghijkl", 35, w7)).toBe(3); // 5＋5＋2 個字
    expect(lineCount("一二三四五六", 21, w7)).toBe(2);
    expect(lineCount("a\nb", 100, w7)).toBe(2);
  });

  it("設了 Wrap text 的格子超出欄寬時加高列，沒設的不動", () => {
    const wb0 = newWorkbook();
    const tid = first(wb0).id;
    const long = "the quick brown fox jumps over the lazy dog";
    let before = setCell(wb0, tid, 1, 0, long);
    expect(rowHeight(first(fitRows(before, wb0, m7)), 1)).toBe(rowHeight(first(wb0), 1));
    const wrapped = styleRange(before, tid, { r0: 1, c0: 0, r1: 1, c1: 0 }, { wrap: true });
    const fit = fitRows(wrapped, before, m7);
    expect(rowHeight(first(fit), 1)).toBeGreaterThan(rowHeight(first(wb0), 1));
    // 欄寬加大後不用那麼高，但不會自動變矮；欄寬變窄再加高
    before = fit;
    const narrow = patchTable(fit, tid, { colW: first(fit).colW.map((w, i) => (i === 0 ? 60 : w)) });
    expect(rowHeight(first(fitRows(narrow, before, m7)), 1)).toBeGreaterThan(rowHeight(first(fit), 1));
  });

  it("使用者自己改列高的那次不加高", () => {
    const wb0 = newWorkbook();
    const tid = first(wb0).id;
    const w1 = styleRange(setCell(wb0, tid, 1, 0, "a b c d e f g h i j k l m n o p"), tid, { r0: 1, c0: 0, r1: 1, c1: 0 }, { wrap: true });
    const fit = fitRows(w1, wb0, m7);
    const shrunk = setRowHeights(fit, tid, [1], 28);
    expect(rowHeight(first(fitRows(shrunk, fit, m7)), 1)).toBe(28);
  });
});
