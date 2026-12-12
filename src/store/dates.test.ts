import { describe, expect, it } from "vitest";
import { formatDay, inputDay, parseDay } from "./database";

const today = "2026-12-12"; // 星期六

describe("日期格式", () => {
  it("六種格式與星期", () => {
    expect(formatDay("2026-12-20", undefined, today)).toBe("12/20");
    expect(formatDay("2025-12-20", undefined, today)).toBe("2025/12/20");
    expect(formatDay("2026-12-20", { dateFormat: "ymd" }, today)).toBe("2026/12/20");
    expect(formatDay("2026-01-08", { dateFormat: "full" }, today)).toBe("2026年1月8日");
    expect(formatDay("2026-12-20", { dateFormat: "mdy" }, today)).toBe("12/20/2026");
    expect(formatDay("2026-12-20", { dateFormat: "dmy" }, today)).toBe("20/12/2026");
    expect(formatDay("2026-12-20", { dateFormat: "full", weekday: true }, today)).toBe("2026年12月20日（日）");
  });
  it("相對：七天內用文字，超過用簡短", () => {
    const r = (v: string) => formatDay(v, { dateFormat: "relative" }, today);
    expect([r("2026-12-12"), r("2026-12-13"), r("2026-12-11"), r("2026-12-15"), r("2026-12-10"), r("2026-12-19"), r("2026-12-20")]).toEqual(["今天", "明天", "昨天", "3 天後", "2 天前", "7 天後", "12/20"]);
  });
  it("輸入框：相對與簡短用年/月/日", () => {
    expect(inputDay("2026-12-20", { dateFormat: "relative" })).toBe("2026/12/20");
    expect(inputDay("2026-12-20", undefined)).toBe("2026/12/20");
    expect(inputDay("2026-12-20", { dateFormat: "dmy" })).toBe("20/12/2026");
  });
});

describe("打字變成日期", () => {
  const p = (s: string, f?: "dmy" | "mdy") => parseDay(s, f && { dateFormat: f }, today);
  it("數字", () => {
    expect(p("2026/12/25")).toBe("2026-12-25");
    expect(p("2026-12-25")).toBe("2026-12-25");
    expect(p("12/25")).toBe("2026-12-25");
    expect(p("25")).toBe("2026-12-25");
    expect(p("1990/5/3")).toBe("1990-05-03");
    expect(p("20261225")).toBe("2026-12-25");
    expect(p("１２／２５")).toBe("2026-12-25");
  });
  it("前兩段照屬性的格式判斷", () => {
    expect(p("05/12/2026")).toBe("2026-05-12");
    expect(p("05/12/2026", "dmy")).toBe("2026-12-05");
    expect(p("5/12", "dmy")).toBe("2026-12-05");
  });
  it("中文與相對", () => {
    expect(p("2026年12月25日")).toBe("2026-12-25");
    expect(p("12月25日")).toBe("2026-12-25");
    expect(p("今天")).toBe("2026-12-12");
    expect(p("明天")).toBe("2026-12-13");
    expect(p("昨天")).toBe("2026-12-11");
    expect(p("下週一")).toBe("2026-12-14");
    expect(p("下週日")).toBe("2026-12-20");
    expect(p("+3")).toBe("2026-12-15");
    expect(p("-1")).toBe("2026-12-11");
    expect(p("2026年12月20日（日）")).toBe("2026-12-20");
  });
  it("看不懂", () => {
    expect(p("12月三十二")).toBeNull();
    expect(p("2026/2/30")).toBeNull();
    expect(p("13/40")).toBeNull();
    expect(p("abc")).toBeNull();
  });
});
