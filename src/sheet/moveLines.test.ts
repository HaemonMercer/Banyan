import { describe, expect, it } from "vitest";
import { addRule, key, lineMover, moveLines, movesLines, newWorkbook, setCell, setHidden, setRowHeights, type Workbook } from "./model";

function book(cells: Record<string, string>): { wb: Workbook; tid: string } {
  let wb = newWorkbook();
  const tid = wb.sheets[0].tables[0].id;
  for (const [ref, v] of Object.entries(cells)) {
    const m = /^([A-Z])(\d+)$/.exec(ref)!;
    wb = setCell(wb, tid, Number(m[2]) - 1, m[1].charCodeAt(0) - 65, v);
  }
  return { wb, tid };
}
const tbl = (wb: Workbook) => wb.sheets[0].tables[0];
const v = (wb: Workbook, ref: string) => {
  const m = /^([A-Z])(\d+)$/.exec(ref)!;
  return tbl(wb).cells[key(Number(m[2]) - 1, m[1].charCodeAt(0) - 65)]?.v ?? "";
};

describe("lineMover：搬動後的位置", () => {
  it("往下搬", () => {
    const f = lineMover(1, 2, 5); // 1,2 搬到原本第 5 列前面
    expect([0, 1, 2, 3, 4, 5].map(f)).toEqual([0, 3, 4, 1, 2, 5]);
  });
  it("往上搬", () => {
    const f = lineMover(3, 1, 0);
    expect([0, 1, 2, 3, 4].map(f)).toEqual([1, 2, 3, 0, 4]);
  });
  it("放回自己的範圍裡不算動", () => {
    expect(movesLines(2, 2, 2)).toBe(false);
    expect(movesLines(2, 2, 3)).toBe(false);
    expect(movesLines(2, 2, 4)).toBe(false);
    expect(movesLines(2, 2, 5)).toBe(true);
    expect(movesLines(2, 2, 1)).toBe(true);
  });
});

describe("moveLines：搬動列欄", () => {
  it("列的內容、列高、藏起來的跟著走", () => {
    let { wb, tid } = book({ A2: "a", A3: "b", A4: "c" });
    wb = setRowHeights(wb, tid, [1], 50);
    wb = setHidden(wb, tid, "row", [2], true);
    wb = moveLines(wb, tid, "row", 1, 1, 4); // a 搬到 c 後面
    expect([v(wb, "A2"), v(wb, "A3"), v(wb, "A4")]).toEqual(["b", "c", "a"]);
    expect(tbl(wb).rowH[3]).toBe(50);
    expect(tbl(wb).hideR).toEqual([1]);
  });

  it("公式參照跟著搬過去的格子", () => {
    let { wb, tid } = book({ A2: "1", A3: "2", B2: "=A3*10" });
    wb = moveLines(wb, tid, "row", 2, 1, 1); // 第 3 列搬到第 2 列前面
    expect(v(wb, "A2")).toBe("2");
    expect(v(wb, "B3")).toBe("=A2*10");
  });

  it("範圍的兩端各自搬", () => {
    let { wb, tid } = book({ E1: "=SUM(A2:A4)" });
    wb = moveLines(wb, tid, "row", 1, 3, 6); // 2–4 列整塊往下搬到第 7 列前面
    expect(v(wb, "E1")).toBe("=SUM(A4:A6)");
  });

  it("欄：欄寬、篩選、醒目提示跟著走", () => {
    let { wb, tid } = book({ A1: "x", C1: "y" });
    const t = tbl(wb);
    wb = { sheets: [{ ...wb.sheets[0], tables: [{ ...t, colW: [10, 20, 30, 40, 50], filters: [{ col: 0, op: "contains", value: "x" }] }] }] };
    wb = addRule(wb, tid, { r0: 1, r1: 8, c0: 0, c1: 0, op: "gt", value: "0", look: "green" }).wb;
    wb = moveLines(wb, tid, "col", 0, 1, 3); // A 搬到 C 後面
    expect([v(wb, "A1"), v(wb, "B1"), v(wb, "C1")]).toEqual(["", "y", "x"]);
    expect(tbl(wb).colW).toEqual([20, 30, 10, 40, 50]);
    expect(tbl(wb).filters[0].col).toBe(2);
    expect(tbl(wb).rules[0]).toMatchObject({ c0: 2, c1: 2 });
  });

  it("沒動就是同一份", () => {
    const { wb, tid } = book({ A2: "a" });
    expect(moveLines(wb, tid, "row", 1, 1, 2)).toBe(wb);
  });
});
