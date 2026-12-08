import { describe, expect, it } from "vitest";
import { baseText, Calc, dateText, durationText, fractionText, literal, parseDuration, parseFraction, sciText, show } from "./calc";
import type { Value } from "./formula";
import { newWorkbook, parseWorkbook, setCell, styleRange, type Style } from "./model";
import { toXlsx } from "./xlsx";

/** 資料格式的細項：小數位數、千分位、負數、日期時間、星等、分數、數系、科學記號、時間長度、滑桿、步進器（FormatMenu.tsx） */

const n = (x: number): Value => ({ t: "n", n: x });
const text = (x: number, s: Style) => show(n(x), s).text;

describe("數字、貨幣、百分比", () => {
  it("小數位數與千分位", () => {
    expect(text(1234.5678, { fmt: "number", dec: 2 })).toBe("1234.57");
    expect(text(1234.5678, { fmt: "number", dec: 0, sep: true })).toBe("1,235");
    expect(text(0.1234, { fmt: "percent", dec: 1 })).toBe("12.3%");
    expect(text(1234.5, { fmt: "currency", cur: "NT$", dec: 0 })).toBe("NT$1,235");
  });
  it("貨幣的千分位可以關掉", () => expect(text(1234.5, { fmt: "currency", sep: false })).toBe("$1234.50"));
  it("負數的寫法", () => {
    expect(show(n(-1234.5), { fmt: "number", dec: 1 })).toMatchObject({ text: "-1234.5", red: undefined });
    expect(show(n(-1234.5), { fmt: "number", dec: 1, neg: "paren" })).toMatchObject({ text: "(1234.5)", red: undefined });
    expect(show(n(-1234.5), { fmt: "number", dec: 1, neg: "red" })).toMatchObject({ text: "-1234.5", red: true });
    expect(show(n(-0.05), { fmt: "percent", neg: "redparen" })).toMatchObject({ text: "(5%)", red: true });
  });
  it("貨幣的負數沒設定是紅色、可以改成括號", () => {
    expect(show(n(-3), { fmt: "currency" })).toMatchObject({ text: "-$3.00", red: true });
    expect(show(n(-3), { fmt: "currency", neg: "paren" })).toMatchObject({ text: "($3.00)", red: undefined });
  });
  it("正數不受負數的寫法影響", () => expect(show(n(3), { fmt: "number", neg: "redparen" })).toMatchObject({ text: "3", red: undefined }));
});

describe("日期與時間", () => {
  const day = 46364; // 2026-12-08（星期二）
  it("日期的寫法", () => {
    expect(dateText(day)).toBe("Dec 8, 2026");
    expect(dateText(day, "short")).toBe("Dec 8");
    expect(dateText(day, "long")).toBe("Tuesday, December 8, 2026");
    expect(dateText(day, "iso")).toBe("2026-12-08");
    expect(dateText(day, "us")).toBe("12/8/2026");
    expect(dateText(day, "eu")).toBe("8/12/2026");
  });
  it("時間：沒設定時有時間才寫", () => {
    expect(dateText(day + 0.5625)).toBe("Dec 8, 2026 13:30");
    expect(dateText(day + 0.5625, "iso", "12")).toBe("2026-12-08 1:30 PM");
    expect(dateText(day + 0.5625, "medium", "none")).toBe("Dec 8, 2026");
    expect(dateText(day, "medium", "24")).toBe("Dec 8, 2026 0:00");
    expect(dateText(day + 0.5625, "time")).toBe("13:30");
    expect(dateText(day + 0.5625, "time", "12")).toBe("1:30 PM");
  });
});

describe("星等", () => {
  it("最多幾顆", () => {
    expect(show(n(8), { fmt: "stars" })).toMatchObject({ stars: 5, starMax: 5 });
    expect(show(n(8), { fmt: "stars", max: 10 })).toMatchObject({ stars: 8, starMax: 10 });
  });
});

describe("分數", () => {
  it("精確度", () => {
    expect(fractionText(1.3125)).toBe("1 1/3");
    expect(fractionText(1.3125, "2d")).toBe("1 5/16");
    expect(fractionText(0.75, "4")).toBe("3/4");
    expect(fractionText(0.5, "4")).toBe("2/4");
    expect(fractionText(-2.5, "2")).toBe("-2 1/2");
    expect(fractionText(2.99, "4")).toBe("3");
    expect(fractionText(0.333, "100")).toBe("33/100");
  });
  it("輸入", () => {
    expect(parseFraction("3/4")).toBe(0.75);
    expect(parseFraction("-1 1/2")).toBe(-1.5);
    expect(parseFraction("1/0")).toBeNull();
    expect(literal("1 1/2", { fmt: "fraction" })).toMatchObject({ t: "n", n: 1.5 });
    expect(show(literal("3/4", { fmt: "fraction" }), { fmt: "fraction" }).text).toBe("3/4");
  });
});

describe("數系、科學記號", () => {
  it("幾進位、補 0", () => {
    expect(baseText(255, 16)).toBe("FF");
    expect(baseText(5, 2, 8)).toBe("00000101");
    expect(baseText(-10, 2)).toBe("-1010");
    expect(text(10, { fmt: "base" })).toBe("1010");
  });
  it("科學記號", () => {
    expect(sciText(1234.5678)).toBe("1.23E+03");
    expect(sciText(0.00012, 1)).toBe("1.2E-04");
    expect(text(1234.5678, { fmt: "scientific", dec: 0 })).toBe("1E+03");
  });
});

describe("時間長度", () => {
  const h = 1 / 24;
  it("寫法", () => {
    expect(durationText(1.5 * h)).toBe("1h 30m");
    expect(durationText(1.5 * h, "long")).toBe("1 hour 30 minutes");
    expect(durationText(1.5 * h, "clock")).toBe("1:30");
    expect(durationText(1.5 * h + 15 / 86400, "clock")).toBe("1:30:15");
    expect(durationText(2 + 3 * h, "short")).toBe("2d 3h");
    expect(durationText(0)).toBe("0s");
  });
  it("單位範圍", () => {
    expect(durationText(1.5 * h, "short", "m", "m")).toBe("90m");
    expect(durationText(2 + 3 * h, "clock", "h", "m")).toBe("51:00");
    expect(durationText(1.5 * h + 40 / 86400, "short", "h", "m")).toBe("1h 31m");
  });
  it("輸入", () => {
    expect(parseDuration("1:30")).toBeCloseTo(1.5 * h);
    expect(parseDuration("1h 30m")).toBeCloseTo(1.5 * h);
    expect(parseDuration("2 days 4 hours")).toBeCloseTo(2 + 4 * h);
    expect(parseDuration("90", "m")).toBeCloseTo(1.5 * h);
    expect(parseDuration("2")).toBeCloseTo(2 * h);
    expect(parseDuration("soon")).toBeNull();
    expect(show(literal("45m", { fmt: "duration" }), { fmt: "duration" }).text).toBe("45m");
  });
});

describe("滑桿、步進器", () => {
  it("位置與文字", () => {
    expect(show(n(25), { fmt: "slider" })).toMatchObject({ text: "25", slider: 0.25 });
    expect(show(n(15), { fmt: "slider", lo: 10, hi: 20, dec: 1 })).toMatchObject({ text: "15.0", slider: 0.5 });
    expect(show(n(500), { fmt: "slider" })).toMatchObject({ slider: 1 });
    expect(show(n(3), { fmt: "stepper" })).toMatchObject({ text: "3", stepper: true });
  });
  it("空的格子也畫控制項，文字照 Automatic", () => {
    expect(show({ t: "empty" }, { fmt: "slider" })).toMatchObject({ text: "", slider: 0 });
    expect(show({ t: "s", s: "n/a" }, { fmt: "stepper" })).toEqual({ text: "n/a", align: "left" });
  });
});

describe("存檔與匯出", () => {
  it("讀回來保留設定、不合法的丟掉（幾進位超出範圍是夾到 2–36）", () => {
    let wb = newWorkbook();
    const tid = wb.sheets[0].tables[0].id;
    wb = setCell(wb, tid, 1, 0, "5");
    wb = styleRange(wb, tid, { r0: 1, r1: 1, c0: 0, c1: 0 }, { fmt: "currency", sep: false, neg: "paren", df: "iso", tf: "12", max: 7, frac: "8", base: 16, places: 4, dur: "long", dmax: "h", dmin: "m", lo: -5, hi: 5, step: 0.5 });
    const raw = JSON.parse(JSON.stringify(wb));
    raw.sheets[0].tables[0].cells["1,0"].s.neg = "weird";
    raw.sheets[0].tables[0].cells["1,0"].s.base = 99;
    const back = parseWorkbook(JSON.stringify(raw)).sheets[0].tables[0].cells["1,0"].s;
    expect(back).toEqual({ fmt: "currency", sep: false, df: "iso", tf: "12", max: 7, frac: "8", base: 36, places: 4, dur: "long", dmax: "h", dmin: "m", lo: -5, hi: 5, step: 0.5 });
  });
  it(".xlsx 的格式碼", () => {
    let wb = newWorkbook();
    const tid = wb.sheets[0].tables[0].id;
    wb = setCell(wb, tid, 1, 0, "-5");
    wb = setCell(wb, tid, 2, 0, "46364");
    wb = styleRange(wb, tid, { r0: 1, r1: 1, c0: 0, c1: 0 }, { fmt: "number", dec: 1, neg: "redparen" });
    wb = styleRange(wb, tid, { r0: 2, r1: 2, c0: 0, c1: 0 }, { fmt: "date", df: "iso" });
    wb = setCell(wb, tid, 3, 0, "0.75");
    wb = setCell(wb, tid, 4, 0, "1234");
    wb = setCell(wb, tid, 5, 0, "0.0625");
    wb = styleRange(wb, tid, { r0: 3, r1: 3, c0: 0, c1: 0 }, { fmt: "fraction", frac: "4" });
    wb = styleRange(wb, tid, { r0: 4, r1: 4, c0: 0, c1: 0 }, { fmt: "scientific" });
    wb = styleRange(wb, tid, { r0: 5, r1: 5, c0: 0, c1: 0 }, { fmt: "duration", dur: "clock" });
    const xml = new TextDecoder().decode(toXlsx(wb, new Calc(wb, new Date(2026, 11, 8))));
    expect(xml).toContain('formatCode="0.0;[Red](0.0)"');
    expect(xml).toContain('formatCode="yyyy-mm-dd"');
    expect(xml).toContain('formatCode="# ?/4"');
    expect(xml).toContain('formatCode="0.00E+00"');
    expect(xml).toContain('formatCode="[h]:mm:ss"');
  });
});
