// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  clearColWidths,
  clearRange,
  colName,
  fillRange,
  fillSeries,
  insertCols,
  insertRows,
  parseTable,
  parseTsv,
  pasteCells,
  removeCols,
  removeRows,
  MIN_COL_W,
  setColWidths,
  resizeTable,
  sortRows,
  tableHtml,
  toTsv,
  type TableData,
} from "./table";

const t = (rows: string[][], header = true, headerCol?: boolean): TableData => ({ rows, header, ...(headerCol ? { headerCol } : {}) });

describe("表格的 HTML", () => {
  it("標題欄寫成 th scope=row，讀回來分得開標題列", () => {
    const d = t([["", "Q1"], ["North", "1"], ["South", "2"]], true, true);
    const html = tableHtml(d);
    expect(html).toBe(
      ["<table>", "<tr><th></th><th>Q1</th></tr>", '<tr><th scope="row">North</th><td>1</td></tr>', '<tr><th scope="row">South</th><td>2</td></tr>', "</table>"].join("\n"),
    );
    expect(parseTable(html)).toEqual(d);
  });

  it("只有標題欄、沒有標題列", () => {
    const d = t([["a", "1"], ["b", "2"]], false, true);
    expect(parseTable(tableHtml(d))).toEqual(d);
  });

  it("沒有標題欄的舊表格照舊", () => {
    const html = "<table>\n<tr><th>A</th><th>B</th></tr>\n<tr><td>1</td><td>2</td></tr>\n</table>";
    expect(parseTable(html)).toEqual(t([["A", "B"], ["1", "2"]]));
  });
});

describe("Excel 式編輯", () => {
  const d = t([["H1", "H2"], ["a", "1"], ["b", "2"]]);

  it("欄名", () => {
    expect([0, 1, 25, 26, 27].map(colName)).toEqual(["A", "B", "Z", "AA", "AB"]);
  });

  it("加減列欄", () => {
    expect(insertRows(d, 1, 2).rows).toEqual([["H1", "H2"], ["", ""], ["", ""], ["a", "1"], ["b", "2"]]);
    expect(insertCols(d, 1).rows[0]).toEqual(["H1", "", "H2"]);
    expect(removeRows(d, 1, 2).rows).toEqual([["H1", "H2"]]);
    expect(removeRows(d, 0, 3)).toBe(d); // 至少留一列
    expect(removeRows(d, 0, 1).header).toBe(false);
    expect(removeCols(d, 0, 2)).toBe(d);
    expect(removeCols({ ...d, headerCol: true }, 0).headerCol).toBeUndefined();
  });

  it("改大小：多的補空格、少的拿掉", () => {
    expect(resizeTable(d, 2, 3).rows).toEqual([["H1", "H2", ""], ["a", "1", ""]]);
  });

  it("清除、填滿、排序（標題列不動，數字照大小，空格最後）", () => {
    expect(clearRange(d, { r0: 1, c0: 0, r1: 2, c1: 0 }).rows).toEqual([["H1", "H2"], ["", "1"], ["", "2"]]);
    expect(fillRange(d, { r0: 1, c0: 0, r1: 2, c1: 1 }, "down").rows).toEqual([["H1", "H2"], ["a", "1"], ["a", "1"]]);
    expect(fillRange(d, { r0: 1, c0: 0, r1: 1, c1: 1 }, "right").rows[1]).toEqual(["a", "a"]);
    const n = t([["n"], ["10"], [""], ["9"], ["1,000"]]);
    expect(sortRows(n, 0).rows.map((r) => r[0])).toEqual(["n", "9", "10", "1,000", ""]);
    expect(sortRows(n, 0, true).rows.map((r) => r[0])).toEqual(["n", "1,000", "10", "9", ""]);
  });

  it("Tab 分隔的複製貼上（引號裡的換行、Tab）", () => {
    const x = t([["a\nb", "c\td", 'say "hi"']], false);
    const tsv = toTsv(x, { r0: 0, c0: 0, r1: 0, c1: 2 });
    expect(tsv).toBe('"a\nb"\t"c\td"\t"say ""hi"""');
    expect(parseTsv(tsv)).toEqual([["a\nb", "c\td", 'say "hi"']]);
    expect(parseTsv("1\t2\r\n3\t4\r\n")).toEqual([["1", "2"], ["3", "4"]]);
  });

  it("貼上超出表格時撐大", () => {
    const out = pasteCells(d, 2, 1, [["x", "y"], ["z", "w"]]);
    expect(out.data.rows).toEqual([["H1", "H2", ""], ["a", "1", ""], ["b", "x", "y"], ["", "z", "w"]]);
    expect(out.rect).toEqual({ r0: 2, c0: 1, r1: 3, c1: 2 });
  });
});

describe("填滿控點", () => {
  it("數字照差值、文字結尾的數字遞增、其他重複", () => {
    const d: TableData = { rows: [["1", "Item 1", "a", "1,000"], ["3", "", "", ""], ["", "", "", ""], ["", "", "", ""]], header: false };
    const out = fillSeries(d, { r0: 0, c0: 0, r1: 1, c1: 0 }, { r0: 0, c0: 0, r1: 3, c1: 0 });
    expect(out.rows.map((r) => r[0])).toEqual(["1", "3", "5", "7"]);
    const one = fillSeries(d, { r0: 0, c0: 1, r1: 0, c1: 3 }, { r0: 0, c0: 1, r1: 2, c1: 3 });
    expect(one.rows.map((r) => r.slice(1))).toEqual([["Item 1", "a", "1,000"], ["Item 2", "a", "1,000"], ["Item 3", "a", "1,000"], ["", "", ""]]);
  });

  it("往右填", () => {
    const d: TableData = { rows: [["Jan 1", "", ""]], header: false };
    expect(fillSeries(d, { r0: 0, c0: 0, r1: 0, c1: 0 }, { r0: 0, c0: 0, r1: 0, c1: 2 }).rows[0]).toEqual(["Jan 1", "Jan 2", "Jan 3"]);
  });
});

describe("欄寬", () => {
  it("寫成 colgroup，讀回來一樣", () => {
    const d: TableData = { rows: [["A", "B"], ["1", "2"]], header: true, widths: [120, 80] };
    const html = tableHtml(d);
    expect(html.split("\n")[1]).toBe('<colgroup><col style="width: 120px"><col style="width: 80px"></colgroup>');
    expect(parseTable(html)).toEqual(d);
  });

  it("第一次調欄寬用畫面上量到的寬度補齊其他欄，並限制範圍", () => {
    const d = t([["A", "B", "C"]]);
    expect(setColWidths(d, 1, [10], [100, 110, 96.4]).widths).toEqual([100, MIN_COL_W, 96]);
    expect(clearColWidths({ ...d, widths: [1, 2, 3] })).toEqual(d);
  });

  it("加減欄跟著改欄寬", () => {
    const d: TableData = { rows: [["a", "b", "c"]], header: false, widths: [100, 200, 300] };
    expect(insertCols(d, 1).widths).toEqual([100, 200, 200, 300]);
    expect(removeCols(d, 0, 2).widths).toEqual([300]);
    expect(resizeTable(d, 1, 4).widths).toEqual([100, 200, 300, 300]);
    expect(pasteCells(d, 0, 2, [["x", "y"]]).data.widths).toEqual([100, 200, 300, 300]);
  });
});
