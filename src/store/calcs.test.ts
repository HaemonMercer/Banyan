// 計算列的計算（spec「計算列與資訊列（Footer）」）
import { describe, expect, it } from "vitest";
import { calc, calcLabel, calcOf, calcOut, calcsOf, CALC_GENERAL } from "./database";
import type { Card, DbView, PropDef } from "./model";

const prop = (type: PropDef["type"], extra: Partial<PropDef> = {}): PropDef => ({ id: type, name: type, type, options: [], order: 0, ...extra }) as PropDef;
const card = (name: string, props: Record<string, unknown>): Card => ({ id: name, name, body: "", rest: "", createdAt: 0, updatedAt: 0, props }) as unknown as Card;

const num = prop("number");
const check = prop("check");
const sel = prop("select", { options: [{ id: "a", name: "完成", color: "green" }, { id: "b", name: "取消", color: "red" }, { id: "c", name: "進行中", color: "blue" }] });
const multi = prop("multi", { options: sel.options });
const date = prop("date", { dateFormat: "ymd" });
const cards = [
  card("甲", { number: 1, check: true, select: "a", multi: ["a", "c"], date: "2026-12-01" }),
  card("乙", { number: 4, check: false, select: "b", multi: ["c"], date: "2026-12-20" }),
  card("丙", { number: 10, select: "c", date: "2026-12-05" }),
  card("甲", {}),
];

describe("計算方式", () => {
  it("每種類型能用哪些；選單上半段每種都有", () => {
    expect(calcsOf("name")).toEqual(["count", "unique"]);
    expect(calcsOf("number")).toEqual([...CALC_GENERAL, "sum", "avg", "median", "min", "max", "range"]);
    expect(calcsOf("check")).toEqual(["count", "checkedCount", "uncheckedCount", "checked", "uncheckedPct"]);
    expect(calcsOf("select")).toContain("optPct");
    expect(calcsOf("date")).toEqual([...CALC_GENERAL, "earliest", "latest", "dateRange", "span"]);
    expect(calcsOf("created")).toContain("span");
  });

  it("比例：一位小數，給進度條用的 pct", () => {
    expect(calcOut("filledPct", num, cards)).toEqual({ text: "75%", pct: 0.75 });
    expect(calc("emptyPct", num, cards)).toBe("25%");
    expect(calc("checked", check, cards.slice(0, 3))).toBe("33.3%");
    expect(calc("uncheckedPct", check, cards)).toBe("75%");
    expect(calc("checkedCount", check, cards)).toBe("1");
    expect(calc("uncheckedCount", check, cards)).toBe("3");
    expect(calc("filledPct", num, [])).toBe("—");
  });

  it("數字：中位數、範圍；照數字格式", () => {
    expect(calc("median", num, cards)).toBe("4");
    expect(calc("median", num, cards.slice(0, 2))).toBe("2.5");
    expect(calc("range", num, cards)).toBe("9");
    expect(calc("sum", prop("number", { numFormat: { thousands: true } }), [card("x", { number: 12300 })])).toBe("12,300");
    expect(calc("avg", num, [])).toBe("—");
  });

  it("不重複的值：名稱、多選拆開來算", () => {
    expect(calc("unique", undefined, cards)).toBe("3");
    expect(calc("unique", multi, cards)).toBe("2");
    expect(calc("unique", sel, cards)).toBe("3");
  });

  it("某個選項的張數、比例：可以選幾個加在一起", () => {
    expect(calc("optCount", sel, cards, { opts: ["a", "b"] })).toBe("2");
    expect(calc("optPct", sel, cards, { opts: ["a", "b"] })).toBe("50%");
    expect(calc("optCount", multi, cards, { opts: ["c"] })).toBe("2");
    expect(calcLabel("optPct", sel, { opts: ["a", "b"] })).toBe("「完成、取消」比例");
  });

  it("日期：範圍、跨幾天", () => {
    expect(calc("dateRange", date, cards)).toBe("2026/12/01～2026/12/20");
    expect(calc("span", date, cards)).toBe("20 天");
    expect(calc("span", date, [])).toBe("—");
  });

  it("設定不能用時當成沒有：換了類型、選項都刪了", () => {
    const view = { calcs: { number: "checked", select: "optPct" }, calcOpts: { select: { opts: ["gone"] } } } as unknown as DbView;
    expect(calcOf(view, "number", num, "number")).toBeNull();
    expect(calcOf(view, "select", sel, "select")).toBeNull();
    const ok = { calcs: { select: "optPct" }, calcOpts: { select: { opts: ["gone", "a"], bar: true } } } as unknown as DbView;
    expect(calcOf(ok, "select", sel, "select")).toEqual({ kind: "optPct", opt: { opts: ["a"], bar: true } });
  });
});
