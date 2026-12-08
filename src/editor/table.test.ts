// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { parseDoc } from "./markdown";
import {
  clearColWidths,
  isPipeTable,
  joinPipeTables,
  newTable,
  toAdvancedTable,
  toSimpleTable,
  isTableBlock,
  pipeRowToTable,
  setAlign,
  setCell,
  tableSource,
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

describe("Markdown 表格（| 表格）", () => {
  const src = "| 名稱 | 數量 | 備註 |\n| :--- | ---: | :-: |\n| `a\\|b` | 3 | **粗** |\n| 少一格 | 1 |";

  it("認得出來、讀出格子與對齊", () => {
    expect(isTableBlock(src)).toBe(true);
    expect(isPipeTable("| a | b |\n| c | d |")).toBe(false); // 沒有分隔列
    expect(isPipeTable("| a | b |\n| --- |")).toBe(false); // 格子數對不上
    const d = parseTable(src)!;
    expect(d.md).toBe(true);
    expect(d.header).toBe(true);
    expect(d.align).toEqual(["left", "right", "center"]);
    expect(d.rows).toEqual([
      ["名稱", "數量", "備註"],
      ["`a|b`", "3", "**粗**"],
      ["少一格", "1", ""],
    ]);
  });

  it("照 Markdown 寫回去：| 跳脫、換行寫成 <br>，讀回來一樣", () => {
    const d = setCell(parseTable(src)!, 2, 2, "第一行\n第二行");
    const out = tableSource(d);
    expect(out).toBe("|名稱|數量|備註|\n|:---|---:|:---:|\n|`a\\|b`|3|**粗**|\n|少一格|1|第一行<br>第二行|");
    expect(parseTable(out)).toEqual(d);
  });

  it("markdown-it 渲染成表格，是一個區塊", () => {
    const doc = parseDoc(`前\n\n${src}\n\n後\n`);
    expect(doc.blocks.map((b) => [b.kind, b.start, b.end])).toEqual([
      ["paragraph", 0, 1],
      ["html", 2, 6],
      ["paragraph", 7, 8],
    ]);
    expect(doc.blocks[1].html).toContain('<th style="text-align:left">名稱</th>');
    expect(doc.blocks[1].html).toContain("<code>a|b</code>");
  });

  it("加減欄時對齊跟著搬；刪掉標題列時下一列變成標題列", () => {
    const d = parseTable(src)!;
    expect(insertCols(d, 1).align).toEqual(["left", "", "right", "center"]);
    expect(removeCols(d, 0).align).toEqual(["right", "center"]);
    expect(resizeTable(d, 2, 4).align).toEqual(["left", "right", "center", ""]);
    expect(setAlign(d, 0, 2, "").align).toBeUndefined();
    expect(setAlign(d, 1, 1, "center").align).toEqual(["left", "center", "center"]);
    const r = removeRows(d, 0);
    expect(r.header).toBe(true);
    expect(tableSource(r).split("\n")[0]).toBe("|`a\\|b`|3|**粗**|");
  });

  it("一行 | 標題 | 按 Enter 變成表格", () => {
    expect(pipeRowToTable("| a | b |")).toBe("|a|b|\n|---|---|\n| | |");
    // 使用者的寫法，與中文輸入法的全形｜
    expect(pipeRowToTable("|Test｜ff|")).toBe("|Test|ff|\n|---|---|\n| | |");
    expect(pipeRowToTable("a | b")).toBeNull();
    expect(pipeRowToTable("|  |")).toBeNull();
    expect(isPipeTable(pipeRowToTable("| a | b |")!)).toBe(true);
  });
});

describe("進階表格（HTML 表格）的公式", () => {
  const adv = (rows: string[][]) => ({ rows, header: true });

  it("存成公式在 data-f、格子裡是算好的值，讀回來拿公式", () => {
    const d = adv([["Item", "Qty"], ["Tea", "2"], ["Coffee", "3"], ["Total", "=SUM(B2:B3)"]]);
    const html = tableSource(d);
    expect(html).toContain('<td data-f="=SUM(B2:B3)">5</td>');
    expect(parseTable(html)).toEqual(d);
    // 引號、角括號、換行要跳脫
    const q = adv([["a"], ['=IF(1<2,"x<y","")']]);
    expect(parseTable(tableSource(q))).toEqual(q);
  });

  it("錯誤與文字公式", () => {
    const html = tableSource(adv([["a", "b"], ["1", "=A2/0"]]));
    expect(html).toContain(">#DIV/0!</td>");
  });

  it("簡單表格（Markdown）的 = 只是文字", () => {
    const md = "|a|b|\n|---|---|\n|1|=A2*2|";
    expect(tableSource(parseTable(md)!)).toBe(md);
  });

  it("加減列欄時參照跟著改；刪掉參照的格子變成 #REF!", () => {
    let d = adv([["n"], ["1"], ["2"], ["=SUM(A2:A3)"]]);
    d = insertRows(d, 1);
    expect(d.rows[4][0]).toBe("=SUM(A3:A4)");
    d = removeRows(d, 1);
    expect(d.rows[3][0]).toBe("=SUM(A2:A3)");
    let e = adv([["a", "b", "c"], ["1", "2", "=A2+B2"]]);
    e = removeCols(e, 0);
    expect(e.rows[1][1]).toBe("=#REF!+A2");
    e = insertCols(adv([["a", "b"], ["1", "=A2*2"]]), 0);
    expect(e.rows[1][2]).toBe("=B2*2");
  });

  it("填滿與排序時相對參照位移", () => {
    const d = adv([["a", "b"], ["1", "=A2*2"], ["5", ""], ["3", ""]]);
    const filled = fillRange(d, { r0: 1, c0: 1, r1: 3, c1: 1 }, "down");
    expect(filled.rows.map((r) => r[1])).toEqual(["b", "=A2*2", "=A3*2", "=A4*2"]);
    const sorted = sortRows(filled, 1, true);
    expect(sorted.rows.map((r) => r.join(","))).toEqual(["a,b", "5,=A2*2", "3,=A3*2", "1,=A4*2"]);
    const series = fillSeries(d, { r0: 1, c0: 1, r1: 1, c1: 1 }, { r0: 1, c0: 1, r1: 2, c1: 1 });
    expect(series.rows[2][1]).toBe("=A3*2");
  });

  it("兩種互換：進階→簡單時公式變成值", () => {
    const d = { rows: [["x", "y"], ["2", "=A2+1"]], header: true, headerCol: true, widths: [80, 90] };
    expect(toSimpleTable(d)).toEqual({ rows: [["x", "y"], ["2", "3"]], header: true, md: true });
    expect(toAdvancedTable({ rows: [["a"]], header: true, md: true, align: ["center"] })).toEqual({ rows: [["a"]], header: true });
    expect(newTable(true)).toMatch(/^<table>/);
    expect(newTable()).toMatch(/^\| /);
  });
});

describe("貼上時接起隔著空行的 Markdown 表格", () => {
  it("每一列中間有空行（從聊天視窗複製的）→ 接成一個表格", () => {
    const pasted =
      "| 回合階段  | 正在處理什麼 | 能否開始 |\n\n|---------|------------|----------|\n\n| Preparing | 等待 | 否 |\n\n| Ready | 顯示 | 否 |\n\n&nbsp;\n";
    const out = joinPipeTables(pasted);
    expect(out).toBe("| 回合階段  | 正在處理什麼 | 能否開始 |\n|---------|------------|----------|\n| Preparing | 等待 | 否 |\n| Ready | 顯示 | 否 |\n\n&nbsp;\n");
    expect(parseDoc(out).blocks.map((b) => b.kind)).toEqual(["html", "paragraph"]);
  });

  it("不是表格的、下一個表格、程式碼區塊裡的不動", () => {
    expect(joinPipeTables("| a |\n\n| b |")).toBe("| a |\n\n| b |");
    const two = "|a|\n\n|---|\n\n|1|\n\n|b|\n\n|---|\n\n|2|";
    expect(joinPipeTables(two)).toBe("|a|\n|---|\n|1|\n\n|b|\n|---|\n|2|");
    const code = "```\n|a|\n\n|---|\n```";
    expect(joinPipeTables(code)).toBe(code);
    const tight = "|a|b|\n|---|---|\n|1|2|\n\ntext";
    expect(joinPipeTables(tight)).toBe(tight);
  });
});
