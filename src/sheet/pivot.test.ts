// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Calc } from "./calc";
import { gridTable, key, serializeWorkbook, type Table } from "./model";
import { areasOf, defaultPivot, fieldItems, isPivot, moveInArea, pivotTable, placeField, removeField, type PivotSpec } from "./pivot";
import { formatLook, parseLook, renderSheetObject } from "./sheetEmbed";

function sales(): Table {
  const t = gridTable("Sales", ["Region", "Rep", "Q", "Amount"], [
    ["North", "Ann", "Q1", "10"],
    ["South", "Bo", "Q1", "20"],
    ["North", "Cy", "Q2", "30"],
    ["North", "Ann", "Q2", "5"],
    ["South", "Bo", "Q2", ""],
  ]);
  t.id = "t1";
  return t;
}
const wbOf = (t: Table) => ({ sheets: [{ id: "s1", name: "Sheet 1", tables: [t], charts: [] }] });
const body = [1, 2, 3, 4, 5];
const names = ["Region", "Rep", "Q", "Amount"];
/** 輸出的表格 → 每一列的文字（數字照值） */
const grid = (t: Table) => {
  const calc = new Calc(wbOf(t));
  return Array.from({ length: t.rows }, (_x, r) =>
    Array.from({ length: t.cols }, (_y, c) => {
      if (!t.cells[key(r, c)]) return "";
      const v = calc.value(t.id, r, c);
      return v.t === "n" ? String(Math.round(v.n * 1000) / 1000) : t.cells[key(r, c)].v;
    }),
  );
};

describe("樞紐分析", () => {
  const t = sales();
  const calc = new Calc(wbOf(t));
  const run = (spec: PivotSpec, rows = body) => pivotTable(t, calc, rows, spec, names);

  it("照一欄分組、加總，最後是 Grand Total", () => {
    const res = run({ rows: [0], values: [{ col: 3, fn: "sum" }] });
    expect(grid(res.table)).toEqual([
      ["Region", "Sum of Amount"],
      ["North", "45"],
      ["South", "20"],
      ["Grand Total", "65"],
    ]);
    expect(res.table.hc).toBe(1);
    expect(res.table.fr).toBe(1);
    expect(res.rowFieldAt).toEqual([0, -1]);
    expect(res.groups).toEqual([]);
  });

  it("欄欄位展開、總計欄；個數算列數（包括空的值）", () => {
    expect(grid(run({ rows: [0], col: 2, values: [{ col: 3, fn: "count" }] }).table)).toEqual([
      ["Region", "Q1", "Q2", "Grand Total"],
      ["North", "1", "2", "3"],
      ["South", "1", "1", "2"],
      ["Grand Total", "2", "3", "5"],
    ]);
  });

  it("兩層列欄位：外層只寫在第一列、每組有小計，可以收起來", () => {
    const res = run({ rows: [0, 1], values: [{ col: 3, fn: "sum" }] });
    expect(grid(res.table)).toEqual([
      ["Region", "Rep", "Sum of Amount"],
      ["North", "Ann", "15"],
      ["", "Cy", "30"],
      ["North Total", "", "45"],
      ["South", "Bo", "20"],
      ["South Total", "", "20"],
      ["Grand Total", "", "65"],
    ]);
    expect(res.subRows).toEqual([3, 5]);
    expect(res.groups).toEqual([
      { row: 1, key: "North", collapsed: false },
      { row: 4, key: "South", collapsed: false },
    ]);
    const shut = run({ rows: [0, 1], values: [{ col: 3, fn: "sum" }], collapsed: ["North"], noSub: true });
    expect(grid(shut.table)).toEqual([
      ["Region", "Rep", "Sum of Amount"],
      ["North", "", "45"],
      ["South", "Bo", "20"],
      ["Grand Total", "", "65"],
    ]);
    expect(shut.groups[0]).toEqual({ row: 1, key: "North", collapsed: true });
  });

  it("平均、不要總計；只用篩選後的列；藏起來的項目不算", () => {
    expect(grid(run({ rows: [0], values: [{ col: 3, fn: "avg" }], noTotals: true }).table)).toEqual([
      ["Region", "Average of Amount"],
      ["North", "15"],
      ["South", "20"],
    ]);
    expect(grid(run({ rows: [0], values: [{ col: 3, fn: "max" }] }, [1, 2]).table).slice(1)).toEqual([
      ["North", "10"],
      ["South", "20"],
      ["Grand Total", "20"],
    ]);
    // Filters 區的 Rep 藏起 Cy；Rows 的 Region 藏起 South
    expect(grid(run({ rows: [0], values: [{ col: 3, fn: "sum" }], filterCols: [1], hide: { 1: ["Cy"], 0: ["South"] } }).table).slice(1)).toEqual([
      ["North", "15"],
      ["Grand Total", "15"],
    ]);
  });

  it("值顯示成百分比；由大到小；照值排分組", () => {
    const pct = run({ rows: [0], values: [{ col: 3, fn: "sum", show: "pctTotal" }] });
    expect(grid(pct.table)[0][1]).toBe("Sum of Amount (% of grand total)");
    expect(grid(pct.table).slice(1).map((r) => r[1])).toEqual(["0.692", "0.308", "1"]);
    expect(pct.table.cells[key(1, 1)].s?.fmt).toBe("percent");
    expect(grid(run({ rows: [0], values: [{ col: 3, fn: "sum" }], desc: [0] }).table).map((r) => r[0])).toEqual(["Region", "South", "North", "Grand Total"]);
    expect(grid(run({ rows: [1], values: [{ col: 3, fn: "sum" }], sortBy: { value: 0, desc: true } }).table).map((r) => r[0])).toEqual(["Rep", "Cy", "Bo", "Ann", "Grand Total"]);
  });

  it("一開始的設定、項目清單", () => {
    expect(defaultPivot(t, calc, body)).toEqual({ rows: [0], values: [{ col: 3, fn: "sum" }] });
    expect(fieldItems(t, calc, body, 1)).toEqual(["Ann", "Bo", "Cy"]);
    expect(isPivot({})).toBe(false);
    expect(isPivot({ col: 1, filterCols: [0] })).toBe(false);
  });
});

describe("欄位清單的操作", () => {
  it("放進區域：同一個欄位只在 Rows／Columns／Filters 其中一個；Values 可以重複", () => {
    let s: PivotSpec = placeField({}, 0, "rows");
    s = placeField(s, 3, "values");
    s = placeField(s, 3, "values", Infinity, "count");
    expect(s).toEqual({ rows: [0], values: [{ col: 3, fn: "sum" }, { col: 3, fn: "count" }] });
    s = placeField(s, 0, "columns");
    expect(s.rows).toBeUndefined();
    expect(s.col).toBe(0);
    s = placeField(s, 1, "rows");
    s = placeField(s, 2, "rows", 0);
    expect(s.rows).toEqual([2, 1]);
    expect(areasOf(s, 3)).toEqual(["values"]);
    expect(moveInArea(s, "rows", 0, 2).rows).toEqual([1, 2]);
  });

  it("拿掉：藏起來的項目跟著清掉；照值排的索引跟著調整", () => {
    const s: PivotSpec = { rows: [0], filterCols: [1], hide: { 1: ["Cy"] }, values: [{ col: 3, fn: "sum" }, { col: 3, fn: "count" }], sortBy: { value: 1, desc: true } };
    const a = removeField(s, "filters", 0);
    expect(a.filterCols).toBeUndefined();
    expect(a.hide).toBeUndefined();
    const b = removeField(s, "values", 0);
    expect(b.sortBy).toEqual({ value: 0, desc: true });
    expect(removeField(s, "values", 1).sortBy).toBeUndefined();
  });
});

describe("嵌入的樞紐分析表", () => {
  it("選項來回", () => {
    const look = parseLook("prow:0,1 pcol:2 pval:3.sum,3.count.pt ptotal:off psub:off pfa:1 phide:1=Cy,A%2CB pdesc:0 pcoll:North green");
    expect(look.pivot).toEqual({
      rows: [0, 1],
      col: 2,
      values: [{ col: 3, fn: "sum" }, { col: 3, fn: "count", show: "pctTotal" }],
      noTotals: true,
      noSub: true,
      filterCols: [1],
      hide: { 1: ["Cy", "A,B"] },
      desc: [0],
      collapsed: ["North"],
    });
    expect(parseLook(formatLook(look))).toEqual(look);
  });

  it("畫成表格：工具列的排序換成樞紐分析的排序、小計列與收合按鈕、篩選在分組之前", () => {
    const json = serializeWorkbook(wbOf(sales()));
    const el = renderSheetObject(json, "t1", parseLook("prow:0,1 pval:3.sum sort:3-desc green"))!.el;
    expect(el.classList.contains("xe-pivot")).toBe(true);
    const table = el.querySelector("table")!;
    expect(table.className).toContain("theme-green");
    const rows = [...table.querySelectorAll("tr")];
    // 照 Sum of Amount 由大到小：North（45）在前；組裡 Cy（30）在 Ann（15）前；小計留在自己的組
    expect(rows.map((tr) => tr.children[0].textContent?.replace("−", ""))).toEqual(["Region", "North", "", "North Total", "South", "South Total", "Grand Total"]);
    expect([rows[1].children[1].textContent, rows[2].children[1].textContent]).toEqual(["Cy", "Ann"]);
    expect(rows[3].classList.contains("xe-pv-sub")).toBe(true);
    expect([...table.querySelectorAll<HTMLElement>(".xe-pv-toggle")].map((b) => b.dataset.key)).toEqual(["North", "South"]);
    const f = renderSheetObject(json, "t1", parseLook("prow:0 pval:3.sum filter:1:eq:Ann"))!.el.querySelector("table")!;
    expect([...f.querySelectorAll("tr")].map((tr) => tr.textContent)).toEqual(["RegionSum of Amount", "North15", "Grand Total15"]);
  });
});
