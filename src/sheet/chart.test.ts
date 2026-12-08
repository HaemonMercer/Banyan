// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Calc } from "./calc";
import { addChartCells, axisName, axisRoles, dropSeriesColor, isChartPart, legendCell, partLabel, partSeries, removePart, seriesColor, withSeriesColor, axisScale, axisStyle, axisText, barPath, chartData, chartRange, chartRefs, CHART_STYLES, plotBy, removeChartSeries, labelsOf, logAxis, lookPatch, minorTicks, scatterOf, smoothPath, stackRanges, styleOf, valueAxis, valueText, xGridOf, yLineOf } from "./chart";
import { parseRange } from "./ChartMenu";
import { chartBgClass, Plot } from "./ChartView";
import { addChart, deleteCols, insertCols, moveLines, newWorkbook, parseWorkbook, setCell, styleRange, type Chart, type Workbook } from "./model";

/** 圖表的設定（參考 Numbers）：種類、配色、數值標籤、圖例、格線、數值軸（chart.ts、ChartView、ChartMenu） */

function sample(): { wb: Workbook; tid: string } {
  let wb = newWorkbook();
  const tid = wb.sheets[0].tables[0].id;
  const rows = [
    ["", "A", "B"],
    ["Jan", "10", "-4"],
    ["Feb", "20", "6"],
  ];
  rows.forEach((row, r) => row.forEach((v, c) => (wb = setCell(wb, tid, r, c, v))));
  return { wb, tid };
}

const chart = (tid: string, more: Partial<Chart> = {}): Omit<Chart, "id"> => ({
  type: "column",
  title: "",
  x: 0,
  y: 0,
  w: 400,
  h: 260,
  table: tid,
  r0: 0,
  c0: 0,
  r1: 2,
  c1: 2,
  legend: true,
  byRow: false,
  ...more,
});

describe("資料", () => {
  it("座標軸照第一個數字格的資料格式", () => {
    let { wb, tid } = sample();
    wb = styleRange(wb, tid, { r0: 1, r1: 2, c0: 1, c1: 2 }, { fmt: "currency", cur: "NT$" });
    const t = wb.sheets[0].tables[0];
    const d = chartData({ id: "c", ...chart(tid) }, t, new Calc(wb));
    expect(d.style?.fmt).toBe("currency");
    expect(axisText(25000, d.style)).toBe("NT$25K");
    expect(axisText(-5, d.style)).toBe("-NT$5");
    expect(axisText(0.25, { fmt: "percent" })).toBe("25%");
    expect(axisText(1500)).toBe("1500");
    expect(valueText(1234.5, d.style)).toBe("NT$1,234.50");
    expect(valueText(1234.5)).toBe("1234.5");
  });
  it("堆疊：正數往上、負數往下", () => {
    const r = stackRanges([
      { name: "A", values: [10, 20] },
      { name: "B", values: [-4, 6] },
      { name: "C", values: [3, null] },
    ]);
    expect(r[0]).toEqual([
      [0, 10],
      [0, 20],
    ]);
    expect(r[1]).toEqual([
      [0, -4],
      [20, 26],
    ]);
    expect(r[2]).toEqual([
      [10, 13],
      [26, 26],
    ]);
  });
  it("散佈圖：第一組是 x", () => {
    const d = { categories: ["1", "2"], series: [{ name: "X", values: [1, 3] }, { name: "Y", values: [5, 7] }] };
    expect(scatterOf(d)).toEqual({ xs: [1, 3], series: [{ name: "Y", values: [5, 7] }] });
    expect(scatterOf({ categories: ["a", "b"], series: [{ name: "Y", values: [5, 7] }] }).xs).toEqual([1, 2]);
  });
  it("數值軸：自動含 0、可以指定最小最大", () => {
    expect(valueAxis([3, 17])).toMatchObject({ t0: 0, t1: 20 });
    const a = valueAxis([3, 17], 5, 15);
    expect(a.t0).toBe(5);
    expect(a.t1).toBe(15);
    expect(a.ticks[0]).toBe(5);
    expect(a.ticks[a.ticks.length - 1]).toBe(15);
    expect(valueAxis([3, 17], undefined, 50).t1).toBe(50);
  });
  it("數值標籤的預設：圓的是百分比、其他不寫；百分比只給圓的", () => {
    expect(labelsOf({ type: "pie" })).toBe("percent");
    expect(labelsOf({ type: "column" })).toBe("none");
    expect(labelsOf({ type: "line", labels: "percent" })).toBe("value");
    expect(labelsOf({ type: "donut", labels: "none" })).toBe("none");
  });
  it("資料範圍的文字", () => {
    expect(parseRange("A1:C5")).toEqual({ r0: 0, c0: 0, r1: 4, c1: 2 });
    expect(parseRange(" c5 : a1 ")).toEqual({ r0: 0, c0: 0, r1: 4, c1: 2 });
    expect(parseRange("$B$2")).toEqual({ r0: 1, c0: 1, r1: 1, c1: 1 });
    expect(parseRange("A0:B2")).toBeNull();
    expect(parseRange("hello")).toBeNull();
  });
});

describe("存檔", () => {
  it("新的設定讀回來、不合法的丟掉、預設的不寫", () => {
    const { wb, tid } = sample();
    const { wb: w2 } = addChart(wb, wb.sheets[0].id, chart(tid, { type: "donut", palette: "earth", legendAt: "right", grid: false, labels: "value", yMin: -5, yMax: 30 }));
    const raw = JSON.parse(JSON.stringify(w2));
    expect(parseWorkbook(JSON.stringify(raw)).sheets[0].charts[0]).toMatchObject({ type: "donut", palette: "earth", legendAt: "right", grid: false, labels: "value", yMin: -5, yMax: 30 });
    Object.assign(raw.sheets[0].charts[0], { type: "radar", palette: "neon", legendAt: "left", labels: "all", yMin: "x", grid: true });
    const back = parseWorkbook(JSON.stringify(raw)).sheets[0].charts[0];
    expect(back.type).toBe("column");
    for (const k of ["palette", "legendAt", "labels", "yMin", "grid"]) expect(back).not.toHaveProperty(k);
  });
});

describe("畫出來", () => {
  const render = (more: Partial<Chart>) => {
    const { wb, tid } = sample();
    const ch = { id: "c", ...chart(tid, more) };
    const d = chartData(ch, wb.sheets[0].tables[0], new Calc(wb));
    return renderToStaticMarkup(createElement(Plot, { data: d, chart: ch, w: 400, h: 240 }));
  };
  it("配色、格線、數值標籤", () => {
    const html = render({ palette: "gray", labels: "value" });
    expect(html).toContain('fill="#3d4650"');
    expect(html).toContain('class="sc-grid"');
    expect(html.match(/class="sc-val"/g)).toHaveLength(4);
    expect(render({ grid: false })).not.toContain('class="sc-grid"');
  });
  it("圖例的位置、沒有圖例", () => {
    expect(render({ legendAt: "right" })).toContain("sc-plotbox lg-right");
    expect(render({ legendAt: "top" }).indexOf("sc-legend")).toBeLessThan(render({ legendAt: "top" }).indexOf("<svg"));
    expect(render({ legend: false })).not.toContain("sc-legend");
  });
  it("堆疊、環圈、散佈圖都畫得出來", () => {
    expect(render({ type: "column-stack" }).match(/<g clip-path[^>]*>(.*?)<\/g>/)?.[1].match(/<path /g)).toHaveLength(4);
    expect(render({ type: "area-stack" })).toContain("<path");
    const donut = render({ type: "donut" });
    expect(donut).toContain('fill-rule="evenodd"');
    expect(donut).toContain("%</text>");
    expect(render({ type: "scatter" }).match(/<circle /g)).toHaveLength(2);
  });
  it("指定數值軸的範圍：超出的部分裁掉", () => {
    const html = render({ yMin: 0, yMax: 15 });
    expect(html).toContain("clip-path");
    expect(html).toContain(">15</text>");
  });
});

describe("外觀（參考 Numbers、Excel、Google 試算表）", () => {
  const render = (more: Partial<Chart>, mini = false) => {
    const { wb, tid } = sample();
    const ch = { id: "c", ...chart(tid, more) };
    const d = chartData(ch, wb.sheets[0].tables[0], new Calc(wb));
    return renderToStaticMarkup(createElement(Plot, { data: d, chart: ch, w: 400, h: 240, mini }));
  };
  it("套用樣式換掉整組外觀、認得現在是哪一個", () => {
    const rounded = CHART_STYLES.find((s) => s.id === "rounded")!;
    const patch = lookPatch(rounded.look);
    expect(patch).toMatchObject({ corners: 100, gap: 90, smooth: true, fill: undefined, bg: undefined, labels: undefined });
    expect(Object.keys(patch)).toHaveLength(8);
    expect(styleOf({ ...chart("t"), ...patch })).toBe("rounded");
    expect(styleOf(chart("t"))).toBe("simple");
    expect(styleOf({ ...chart("t"), ...patch, corners: 40 })).toBeNull();
    expect(new Set(CHART_STYLES.map((s) => s.id)).size).toBe(CHART_STYLES.length);
  });
  it("長條外端圓角、基準線那端直角", () => {
    expect(barPath(0, 0, 10, 40, 0, "up")).toBe("M0,0h10v40h-10Z");
    const up = barPath(0, 0, 10, 40, 5, "up");
    expect(up.startsWith("M0,40V5A5,5")).toBe(true);
    expect(up.endsWith("V40Z")).toBe(true);
    // 圓角不超過寬度一半、也不超過長度
    expect(barPath(0, 0, 10, 2, 99, "up")).toContain("A2,2");
    expect(barPath(0, 0, 40, 10, 5, "right")).toContain("A5,5");
  });
  it("平滑曲線：兩點以下是直線", () => {
    expect(smoothPath([[0, 0], [10, 10]])).toBe("M0,0L10,10");
    const d = smoothPath([[0, 0], [10, 10], [20, 0]]);
    expect(d.match(/C/g)).toHaveLength(2);
    expect(d.endsWith("20,0")).toBe(true);
  });
  it("填色：外框、漸層", () => {
    expect(render({ fill: "outline" })).toContain('fill-opacity="0.25"');
    const g = render({ fill: "gradient" });
    expect(g).toContain("<linearGradient");
    expect(g).toMatch(/fill="url\(#scc[a-zA-Z0-9]+g0\)"/);
  });
  it("圓角、間距、資料點、平滑", () => {
    expect(render({ corners: 100 })).toMatch(/<path (?:data-part="s\d+" )?d="M[^"]*A/);
    expect(render({})).not.toMatch(/<g clip-path[^>]*><path (?:data-part="s\d+" )?d="M[^"]*A/);
    // 直角的長條是「M x,y h 寬 v 高 …」：間距越大長條越窄
    const wide = (html: string) => Number(/<path (?:data-part="s\d+" )?d="M[\d.]+,[\d.]+h([\d.]+)v/.exec(html)?.[1] ?? 0);
    expect(wide(render({ gap: 0 }))).toBeGreaterThan(wide(render({})));
    expect(wide(render({}))).toBeGreaterThan(wide(render({ gap: 300 })));
    expect(render({ type: "line" }).match(/<circle /g)).toHaveLength(4);
    expect(render({ type: "line", points: false })).not.toContain("<circle");
    // 平滑要三個點以上
    const three = { categories: ["a", "b", "c"], series: [{ name: "S", values: [1, 5, 2] }] };
    const line = (smooth: boolean) => renderToStaticMarkup(createElement(Plot, { data: three, chart: { ...chart("t"), type: "line", smooth }, w: 300, h: 200 }));
    expect(line(true)).toMatch(/d="M[^"]*C/);
    expect(line(false)).not.toMatch(/d="M[^"]*C/);
  });
  it("縮圖沒有刻度、標籤、圖例；背景的 class", () => {
    const mini = render({ labels: "value" }, true);
    expect(mini).not.toContain("sc-axis");
    expect(mini).not.toContain("sc-val");
    expect(mini).not.toContain("sc-legend");
    expect(chartBgClass({ bg: "dark" })).toBe(" bg-dark");
    expect(chartBgClass({})).toBe("");
  });
  it("存檔：外觀的設定讀回來、不合法或預設的不寫", () => {
    const { wb, tid } = sample();
    const { wb: w2 } = addChart(wb, wb.sheets[0].id, chart(tid, { fill: "gradient", bg: "dark", corners: 40, gap: 120, points: false, smooth: true }));
    const raw = JSON.parse(JSON.stringify(w2));
    expect(parseWorkbook(JSON.stringify(raw)).sheets[0].charts[0]).toMatchObject({ fill: "gradient", bg: "dark", corners: 40, gap: 120, points: false, smooth: true });
    Object.assign(raw.sheets[0].charts[0], { fill: "solid", bg: "neon", corners: 0, gap: 9999, points: true, smooth: "yes" });
    const back = parseWorkbook(JSON.stringify(raw)).sheets[0].charts[0];
    expect(back.gap).toBe(500);
    for (const k of ["fill", "bg", "corners", "points", "smooth"]) expect(back).not.toHaveProperty(k);
  });
});

/** 編輯資料參照（Numbers 的 Edit Data References）：拿掉數列、加入不相連的欄、改範圍、換方向 */
describe("資料參照", () => {
  /** 類別＋四欄數字：Q、North、South、East、West */
  function wide(): { wb: Workbook; tid: string } {
    let wb = newWorkbook();
    const tid = wb.sheets[0].tables[0].id;
    const rows = [
      ["Q", "North", "South", "East", "West"],
      ["Q1", "1", "2", "3", "4"],
      ["Q2", "5", "6", "7", "8"],
    ];
    rows.forEach((row, r) => row.forEach((v, c) => (wb = setCell(wb, tid, r, c, v))));
    return { wb, tid };
  }
  const ch = (tid: string, more: Partial<Chart> = {}): Chart => ({ id: "c", ...chart(tid, { c1: 4, ...more }) });
  const names = (wb: Workbook, c: Chart) => chartData(c, wb.sheets[0].tables[0], new Calc(wb)).series.map((s) => s.name);

  it("chartRefs：類別、每組數列（含名稱那格）", () => {
    const { wb, tid } = wide();
    const r = chartRefs(ch(tid, { skip: [2] }), wb.sheets[0].tables[0], new Calc(wb));
    expect(r.axis).toBe("col");
    expect(r.cats).toEqual({ r0: 1, r1: 2, c0: 0, c1: 0 });
    expect(r.series.map((s) => s.line)).toEqual([1, 3, 4]);
    expect(r.series[0].rect).toEqual({ r0: 0, r1: 2, c0: 1, c1: 1 });
  });
  it("拿掉的數列不畫，最後一組拿不掉", () => {
    const { wb, tid } = wide();
    const t = wb.sheets[0].tables[0];
    const calc = new Calc(wb);
    let c = ch(tid);
    const p = removeChartSeries(c, chartRefs(c, t, calc), 2);
    expect(p).toEqual({ skip: [2] });
    c = { ...c, ...p };
    expect(names(wb, c)).toEqual(["North", "East", "West"]);
    c = ch(tid, { c1: 1 });
    expect(removeChartSeries(c, chartRefs(c, t, calc), 1)).toBeNull();
  });
  it("拖過不相連的欄：加進來，中間沒拖到的不畫；拖過拿掉的那欄＝加回來", () => {
    const { wb, tid } = wide();
    let c = ch(tid, { c1: 1 });
    c = { ...c, ...addChartCells(c, { r0: 0, r1: 2, c0: 4, c1: 4 }) };
    expect([c.c0, c.c1, c.skip]).toEqual([0, 4, [2, 3]]);
    expect(names(wb, c)).toEqual(["North", "West"]);
    c = { ...c, ...addChartCells(c, { r0: 1, r1: 2, c0: 3, c1: 3 }) };
    expect(c.skip).toEqual([2]);
    expect(names(wb, c)).toEqual(["North", "East", "West"]);
  });
  it("拖角落改範圍：範圍外的 skip 忘掉；換方向清掉 skip", () => {
    const { tid } = wide();
    const c = ch(tid, { skip: [2, 4] });
    expect(chartRange(c, { r0: 0, c0: 0, r1: 2, c1: 3 })).toEqual({ r0: 0, c0: 0, r1: 2, c1: 3, skip: [2] });
    expect(plotBy(true)).toEqual({ byRow: true, skip: undefined });
  });
  it("插入、刪除、搬動欄時 skip 跟著走；存檔讀回", () => {
    let { wb, tid } = wide();
    wb = addChart(wb, wb.sheets[0].id, chart(tid, { c1: 4, skip: [2] })).wb;
    wb = insertCols(wb, tid, 1, 1);
    expect(wb.sheets[0].charts[0].skip).toEqual([3]);
    wb = deleteCols(wb, tid, 3, 1);
    expect(wb.sheets[0].charts[0].skip).toBeUndefined();
    wb = addChart(wb, wb.sheets[0].id, chart(tid, { c1: 4, skip: [2] })).wb;
    wb = moveLines(wb, tid, "col", 1, 1, 3);
    expect(wb.sheets[0].charts[1].skip).toEqual([1]);
    const back = parseWorkbook(JSON.stringify(wb));
    expect(back.sheets[0].charts[1].skip).toEqual([1]);
    // 讀檔：範圍外、全部都不畫的不算
    const raw = JSON.parse(JSON.stringify(wb));
    raw.sheets[0].charts[1].skip = [99, 3, 3];
    expect(parseWorkbook(JSON.stringify(raw)).sheets[0].charts[1].skip).toEqual([3]);
    raw.sheets[0].charts[1].skip = [0, 1, 2, 3, 4];
    expect(parseWorkbook(JSON.stringify(raw)).sheets[0].charts[1].skip).toBeUndefined();
  });
});

/** 座標軸（Numbers 的 Axis：Value／Category）：名稱、標籤、角度、格線、軸線、分幾格、格式 */
describe("座標軸", () => {
  const draw = (more: Partial<Chart>) => {
    const { wb, tid } = sample();
    const ch = { id: "c", ...chart(tid, more) };
    const d = chartData(ch, wb.sheets[0].tables[0], new Calc(wb));
    return renderToStaticMarkup(createElement(Plot, { data: d, chart: ch, w: 400, h: 240 }));
  };
  const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
  it("分幾格：兩端照舊、中間平均分", () => {
    expect(valueAxis([3, 17], 0, 20, true, 4).ticks).toEqual([0, 5, 10, 15, 20]);
    expect(valueAxis([3, 17], undefined, undefined, true, 2).ticks).toEqual([0, 10, 20]);
  });
  it("格式與小數：蓋過來源的格式；沒設跟來源一樣", () => {
    expect(axisStyle({}, { fmt: "currency", cur: "NT$" })).toEqual({ fmt: "currency", cur: "NT$" });
    expect(axisText(0.25, axisStyle({ yFmt: "percent", yDec: 1 }))).toBe("25.0%");
    expect(axisText(1500, axisStyle({ yFmt: "number", yDec: 0 }))).toBe("1,500");
    expect(axisText(20, axisStyle({ yFmt: "currency" }, { fmt: "currency", cur: "€" }))).toBe("€20");
  });
  it("哪條軸是什麼：橫條圖的數值在 X、散佈圖兩條都是數值", () => {
    expect(axisRoles("column")).toEqual({ x: "category", y: "value" });
    expect(axisRoles("bar-stack")).toEqual({ x: "value", y: "category" });
    expect(axisRoles("scatter")).toEqual({ x: "xvalue", y: "value" });
  });
  it("名稱、藏起標籤、斜的標籤", () => {
    const named = draw({ yTitle: "Sales", xTitle: "Month" });
    expect(count(named, /class="sc-axis-title"/g)).toBe(2);
    expect(named).toContain("Sales");
    expect(named).toContain('transform="rotate(-90)"');
    const plain = draw({});
    expect(count(plain, /class="sc-axis"/g)).toBeGreaterThan(2);
    expect(count(draw({ yLabels: false, xLabels: false }), /class="sc-axis"/g)).toBe(0);
    expect(draw({ xAngle: 45 })).toMatch(/text-anchor="end" transform="rotate\(-45 /);
  });
  it("格線與軸線：次要格線、類別格線、數值軸的線、拿掉基準線", () => {
    const base = draw({});
    expect(count(base, /sc-grid minor/g)).toBe(0);
    expect(count(draw({ yMinor: true }), /sc-grid minor/g)).toBe(count(base, /class="sc-grid"/g) - 1);
    // 兩個類別：三條類別格線
    expect(count(draw({ xGrid: true }), /class="sc-grid"/g)).toBe(count(base, /class="sc-grid"/g) + 3);
    expect(count(base, /class="sc-zero"/g)).toBe(1);
    expect(count(draw({ yLine: true }), /class="sc-zero"/g)).toBe(2);
    expect(count(draw({ xLine: false }), /class="sc-zero"/g)).toBe(0);
    // 散佈圖預設兩條軸線、x 的格線跟著 grid
    expect(xGridOf({ type: "scatter" })).toBe(true);
    expect(xGridOf({ type: "scatter", grid: false })).toBe(false);
    expect(yLineOf({ type: "scatter" })).toBe(true);
    expect(yLineOf({ type: "line" })).toBe(false);
  });
  it("存檔讀回：跟預設一樣的不寫，超出的夾住", () => {
    let { wb, tid } = sample();
    const more = { yTitle: "Sales", xTitle: "  ", yLabels: false, xLine: false, yMinor: true, xGrid: true, ySteps: 50, yFmt: "percent", yDec: 9, xAngle: 45, xMin: 1 } as Partial<Chart>;
    wb = addChart(wb, wb.sheets[0].id, chart(tid, more)).wb;
    const back = parseWorkbook(JSON.stringify(wb)).sheets[0].charts[0];
    expect(back).toMatchObject({ yTitle: "Sales", yLabels: false, xLine: false, yMinor: true, xGrid: true, ySteps: 20, yFmt: "percent", yDec: 6, xAngle: 45, xMin: 1 });
    expect(back.xTitle).toBeUndefined();
    const raw = JSON.parse(JSON.stringify(wb));
    Object.assign(raw.sheets[0].charts[0], { xAngle: 30, yFmt: "date", yLabels: true, xLine: true });
    const b2 = parseWorkbook(JSON.stringify(raw)).sheets[0].charts[0];
    expect([b2.xAngle, b2.yFmt, b2.yLabels, b2.xLine]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

/** 對數刻度與刻度記號（Numbers 的 Axis Scale: Logarithmic、Tick Marks） */
describe("對數刻度與刻度記號", () => {
  const draw = (more: Partial<Chart>) => {
    const { wb, tid } = sample();
    const ch = { id: "c", ...chart(tid, more) };
    const d = chartData(ch, wb.sheets[0].tables[0], new Calc(wb));
    return renderToStaticMarkup(createElement(Plot, { data: d, chart: ch, w: 400, h: 240 }));
  };
  const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
  it("對數軸：10 的次方，指定的兩端照用", () => {
    expect(logAxis([3, 250])).toEqual({ ticks: [1, 10, 100, 1000], t0: 1, t1: 1000 });
    expect(logAxis([0.05, 8])).toEqual({ ticks: [0.01, 0.1, 1, 10], t0: 0.01, t1: 10 });
    expect(logAxis([3, 250], 2, 500).ticks).toEqual([2, 10, 100, 500]);
    expect(logAxis([-5, 0]).ticks).toEqual([1, 10]);
  });
  it("比例：線性與對數；對數時 0 與負數在最下面", () => {
    expect(axisScale(0, 200)(50)).toBe(0.25);
    const f = axisScale(1, 1000, true);
    expect(f(10)).toBeCloseTo(1 / 3);
    expect(f(100)).toBeCloseTo(2 / 3);
    expect(f(0)).toBe(0);
    expect(f(-3)).toBe(0);
  });
  it("次要格線：線性是中點、對數是 2–9 倍", () => {
    expect(minorTicks([0, 10, 20])).toEqual([5, 15]);
    expect(minorTicks([1, 10, 100], true)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 20, 30, 40, 50, 60, 70, 80, 90]);
  });
  it("畫出來：對數刻度的文字、堆疊的不用對數", () => {
    const log = draw({ yLog: true });
    expect(log).toContain(">1<");
    expect(log).toContain(">10<");
    expect(log).toContain(">100<");
    // 堆疊的照舊線性（有 0 的刻度）
    expect(draw({ type: "column-stack", yLog: true })).toContain(">0<");
  });
  it("刻度記號：數值軸每個刻度一條、類別軸在類別之間；沒設不畫", () => {
    const base = draw({});
    expect(count(base, /class="sc-tick"/g)).toBe(0);
    const ticks = count(base, /class="sc-grid"/g);
    expect(count(draw({ yTicks: "out" }), /class="sc-tick"/g)).toBe(ticks);
    // 兩個類別：三條
    expect(count(draw({ xTicks: "cross" }), /class="sc-tick"/g)).toBe(3);
    // 往外：刻度文字讓開
    expect(draw({ yTicks: "out" })).not.toBe(draw({ yTicks: "in" }));
  });
  it("存檔讀回", () => {
    let { wb, tid } = sample();
    wb = addChart(wb, wb.sheets[0].id, chart(tid, { yLog: true, yTicks: "in", xTicks: "none" })).wb;
    const back = parseWorkbook(JSON.stringify(wb)).sheets[0].charts[0];
    expect([back.yLog, back.yTicks, back.xTicks]).toEqual([true, "in", undefined]);
  });
});

/** 圖上的各部分（像 Numbers：每一部分分別選取、修改）：顏色、圖例改名、Delete、名稱 */
describe("圖上的各部分", () => {
  function wide(): { wb: Workbook; tid: string } {
    let wb = newWorkbook();
    const tid = wb.sheets[0].tables[0].id;
    const rows = [
      ["Q", "North", "South", "East"],
      ["Q1", "1", "2", "3"],
      ["Q2", "5", "6", "7"],
    ];
    rows.forEach((row, r) => row.forEach((v, c) => (wb = setCell(wb, tid, r, c, v))));
    return { wb, tid };
  }
  const ch = (tid: string, more: Partial<Chart> = {}): Chart => ({ id: "c", ...chart(tid, { c1: 3, ...more }) });

  it("部分的名稱：s3 是第 3 組", () => {
    expect(partSeries("s3")).toBe(3);
    expect(partSeries("legend")).toBeNull();
    expect(isChartPart("ytitle")).toBe(true);
    expect(isChartPart("s12")).toBe(true);
    expect(isChartPart("plot")).toBe(false);
    expect(isChartPart(null)).toBe(false);
  });
  it("每組自己的顏色：設了用自己的、拿掉回到配色；拿掉一組後面的往前", () => {
    const { tid } = wide();
    let c = ch(tid);
    const pal = seriesColor(c, 1);
    c = { ...c, ...withSeriesColor(c, 1, "#FF0000") };
    expect(c.colors).toEqual({ 1: "#ff0000" });
    expect(seriesColor(c, 1)).toBe("#ff0000");
    expect(seriesColor(c, 0)).not.toBe("#ff0000");
    expect(withSeriesColor(c, 1, null)).toEqual({ colors: undefined });
    expect(seriesColor({ ...c, colors: undefined }, 1)).toBe(pal);
    expect(dropSeriesColor({ colors: { 0: "#000000", 1: "#111111", 2: "#222222" } }, 1)).toEqual({ colors: { 0: "#000000", 1: "#222222" } });
  });
  it("存檔：顏色只留 #rrggbb、圖例的位置是整數", () => {
    const { wb, tid } = wide();
    const added = addChart(wb, wb.sheets[0].id, ch(tid, { colors: { 0: "#ABCDEF", x: "#000000", 2: "red" } as Record<string, string>, legendXY: { x: 12.6, y: -3 } }));
    const back = parseWorkbook(JSON.stringify(added.wb)).sheets[0].charts[0];
    expect(back.colors).toEqual({ 0: "#abcdef" });
    expect(back.legendXY).toEqual({ x: 13, y: 0 });
    const plain = parseWorkbook(JSON.stringify(addChart(wb, wb.sheets[0].id, ch(tid)).wb)).sheets[0].charts[0];
    expect(plain.colors).toBeUndefined();
    expect(plain.legendXY).toBeUndefined();
  });
  it("圖例的名稱在哪一格：數列是標題列、圓餅是標題欄；沒有標題＝不能改", () => {
    const { wb, tid } = wide();
    const t = wb.sheets[0].tables[0];
    const calc = new Calc(wb);
    const c = ch(tid, { skip: [2] });
    const refs = chartRefs(c, t, calc);
    expect(legendCell(c, refs, 0)).toEqual({ r: 0, c: 1 });
    expect(legendCell(c, refs, 1)).toEqual({ r: 0, c: 3 });
    expect(legendCell(c, refs, 5)).toBeNull();
    const pie = ch(tid, { type: "pie" });
    expect(legendCell(pie, chartRefs(pie, t, calc), 1)).toEqual({ r: 2, c: 0 });
    const byRow = ch(tid, { byRow: true });
    expect(legendCell(byRow, chartRefs(byRow, t, calc), 0)).toEqual({ r: 1, c: 0 });
    // 沒有標題列：名稱是自動的 Series 1…
    const bare = ch(tid, { r0: 1 });
    expect(legendCell(bare, chartRefs(bare, t, calc), 0)).toBeNull();
  });
  it("Delete：標題、軸的名稱拿掉，圖例、標籤藏起來，數列不畫（顏色跟著走），最後一組與圓餅的一塊不行", () => {
    const { wb, tid } = wide();
    const t = wb.sheets[0].tables[0];
    const calc = new Calc(wb);
    const c = ch(tid, { title: "Sales", yTitle: "Units", labels: "value", colors: { 2: "#ff0000" }, legendXY: { x: 1, y: 1 } });
    const refs = chartRefs(c, t, calc);
    expect(removePart(c, "title", refs)).toEqual({ title: "" });
    expect(removePart({ ...c, title: "" }, "title", refs)).toBeNull();
    expect(removePart(c, "ytitle", refs)).toEqual({ yTitle: undefined });
    expect(removePart(c, "legend", refs)).toEqual({ legend: false, legendXY: undefined });
    expect(removePart(c, "labels", refs)).toEqual({ labels: undefined });
    expect(removePart({ ...c, type: "pie" }, "labels", refs)).toEqual({ labels: "none" });
    expect(removePart(c, "y", refs)).toEqual({ yLabels: false });
    expect(removePart(c, "s1", refs)).toEqual({ skip: [2], colors: { 1: "#ff0000" } });
    expect(removePart({ ...c, type: "pie" }, "s1", refs)).toBeNull();
    const one = ch(tid, { c1: 1 });
    expect(removePart(one, "s0", chartRefs(one, t, calc))).toBeNull();
  });
  it("樣式列上的名稱：軸照畫的位置（橫條圖的數值軸是 X）、數列用名稱", () => {
    const { wb, tid } = wide();
    const c = ch(tid);
    const data = chartData(c, wb.sheets[0].tables[0], new Calc(wb));
    expect(axisName("column", "y")).toBe("Y Axis");
    expect(axisName("bar", "y")).toBe("X Axis");
    expect(axisName("scatter", "x")).toBe("X Axis");
    expect(partLabel(c, "s1", data)).toBe("South");
    expect(partLabel({ type: "pie" }, "s1", data)).toBe("Q2");
    expect(partLabel({ type: "bar" }, "ytitle", data)).toBe("X Axis Name");
    expect(partLabel(c, "s9", null)).toBe("Series 10");
  });
  it("畫出來：每一部分標 data-part（數列、軸、軸的名稱、數值標籤、圖例），顏色用自己的、拖過的圖例疊在圖上", () => {
    const { wb, tid } = wide();
    const c = ch(tid, { yTitle: "Units", xTitle: "Quarter", labels: "value", colors: { 1: "#ff0000" }, legendXY: { x: 30, y: 10 } });
    const data = chartData(c, wb.sheets[0].tables[0], new Calc(wb));
    const html = renderToStaticMarkup(createElement(Plot, { data, chart: c, w: 400, h: 240 }));
    for (const p of ["s0", "s1", "s2", "x", "y", "xtitle", "ytitle", "labels", "legend"]) expect(html).toContain(`data-part="${p}"`);
    expect(html).toContain('data-legend="2"');
    expect(html).toContain('fill="#ff0000"');
    expect(html).toMatch(/class="sc-legend free"[^>]*style="left:30px;top:10px"/);
    // 圖例在旁邊時不是 free
    const docked = renderToStaticMarkup(createElement(Plot, { data, chart: { ...c, legendXY: undefined }, w: 400, h: 240 }));
    expect(docked).not.toContain("sc-legend free");
  });
});
