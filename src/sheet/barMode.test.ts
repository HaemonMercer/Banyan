import { describe, expect, it } from "vitest";
import { barMode, formatTarget, key, newWorkbook, setCell, styleSelection } from "./model";
import { bodyRows, ruleTarget } from "./Panels";

const t = { rows: 10, cols: 5 };

describe("barMode：Excel 樣式列跟著選取換內容", () => {
  it("圖表優先", () => expect(barMode(t, { r0: 0, c0: 0, r1: 0, c1: 0 }, true)).toBe("chart"));
  it("沒有表格", () => expect(barMode(null, null, false)).toBeNull());
  it("選了表格（沒有格子）是整張表格", () => expect(barMode(t, null, false)).toBe("table"));
  it("整列", () => expect(barMode(t, { r0: 2, c0: 0, r1: 4, c1: 4 }, false)).toBe("rows"));
  it("整欄", () => expect(barMode(t, { r0: 0, c0: 1, r1: 9, c1: 1 }, false)).toBe("cols"));
  it("一般的格子", () => expect(barMode(t, { r0: 1, c0: 1, r1: 3, c1: 2 }, false)).toBe("cells"));
  it("所有格子（Ctrl＋A）算格子", () => expect(barMode(t, { r0: 0, c0: 0, r1: 9, c1: 4 }, false)).toBe("cells"));
});

describe("條件式醒目提示套用在哪裡", () => {
  const tb = { rows: 10, cols: 5, hr: 1, fr: 1 };
  it("內文列是標題列、表尾列以外", () => expect(bodyRows(tb)).toEqual({ r0: 1, r1: 8 }));
  it("沒有內文列就是整張表格", () => expect(bodyRows({ rows: 2, hr: 1, fr: 1 })).toEqual({ r0: 0, r1: 1 }));
  it("整張表格的內文", () => expect(ruleTarget(tb, { r0: 1, r1: 8, c0: 0, c1: 4 })).toBe("all"));
  it("某一欄", () => expect(ruleTarget(tb, { r0: 1, r1: 8, c0: 2, c1: 2 })).toBe(2));
  it("舊版照選取範圍存的", () => expect(ruleTarget(tb, { r0: 2, r1: 3, c0: 1, c1: 2 })).toBe("custom"));
});

describe("資料格式不改標題、表尾", () => {
  const tb = { rows: 10, cols: 5, hr: 1, hc: 1, fr: 0 };
  it("整欄跳過標題列", () => expect(formatTarget(tb, { r0: 0, r1: 9, c0: 2, c1: 2 })).toEqual({ r0: 1, r1: 9, c0: 2, c1: 2 }));
  it("整列跳過標題欄", () => expect(formatTarget(tb, { r0: 3, r1: 4, c0: 0, c1: 4 })).toEqual({ r0: 3, r1: 4, c0: 1, c1: 4 }));
  it("一般的格子照舊", () => expect(formatTarget(tb, { r0: 0, r1: 2, c0: 0, c1: 1 })).toEqual({ r0: 0, r1: 2, c0: 0, c1: 1 }));
  it("整欄也跳過表尾列", () => expect(formatTarget({ ...tb, fr: 2 }, { r0: 0, r1: 9, c0: 2, c1: 3 })).toEqual({ r0: 1, r1: 7, c0: 2, c1: 3 }));
  it("只選表尾的格子照樣套用", () => expect(formatTarget({ ...tb, fr: 2 }, { r0: 8, r1: 9, c0: 2, c1: 2 })).toEqual({ r0: 8, r1: 9, c0: 2, c1: 2 }));
  it("全部都是標題、表尾就沒有", () => expect(formatTarget({ rows: 2, cols: 5, hr: 1, hc: 0, fr: 1 }, { r0: 0, r1: 1, c0: 1, c1: 1 })).toBeNull());
  it("全部都是標題就沒有", () => expect(formatTarget({ rows: 1, cols: 5, hr: 1, hc: 0, fr: 0 }, { r0: 0, r1: 0, c0: 1, c1: 1 })).toBeNull());
  it("styleSelection：格式不套到標題，粗體照樣套", () => {
    let wb = newWorkbook();
    const t = wb.sheets[0].tables[0];
    wb = setCell(wb, t.id, 0, 2, "Price");
    wb = styleSelection(wb, t.id, { r0: 0, r1: t.rows - 1, c0: 2, c1: 2 }, { fmt: "currency", b: true });
    const cells = wb.sheets[0].tables[0].cells;
    expect(cells[key(0, 2)].s).toEqual({ b: true });
    expect(cells[key(1, 2)].s).toEqual({ fmt: "currency", b: true });
    expect(cells[key(t.rows - 1, 2)].s?.fmt).toBe("currency");
  });
  it("styleSelection：有表尾列時整欄的格式不套到表尾", () => {
    let wb = newWorkbook();
    const t0 = wb.sheets[0].tables[0];
    wb = { sheets: wb.sheets.map((sh) => ({ ...sh, tables: sh.tables.map((x) => (x.id === t0.id ? { ...x, fr: 1 } : x)) })) };
    const t = wb.sheets[0].tables[0];
    wb = styleSelection(wb, t.id, { r0: 0, r1: t.rows - 1, c0: 2, c1: 2 }, { fmt: "percent" });
    const cells = wb.sheets[0].tables[0].cells;
    expect(cells[key(t.rows - 1, 2)]?.s?.fmt).toBeUndefined();
    expect(cells[key(t.rows - 2, 2)].s?.fmt).toBe("percent");
  });
});
