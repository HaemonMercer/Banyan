import { describe, expect, it } from "vitest";
import { dateText, formatDay, joinDate, parseDateText, parseTime, shiftDate, splitDate, withDays } from "./database";

const today = "2026-12-12";

describe("日期的值", () => {
  it("拆開與接起來", () => {
    expect(splitDate("2026-12-20")).toEqual({ start: "2026-12-20" });
    expect(splitDate("2026-12-20T14:00/2026-12-20T16:00")).toEqual({ start: "2026-12-20T14:00", end: "2026-12-20T16:00" });
    expect(splitDate("2026-12-20/x")).toBeNull();
    expect(joinDate("2026-12-23", "2026-12-20")).toBe("2026-12-20/2026-12-23");
    expect(joinDate("2026-12-20", "2026-12-20")).toBe("2026-12-20");
  });
  it("換天時時間不變", () => {
    expect(withDays("2026-12-20T14:00/2026-12-20T16:00", "2026-12-21", "2026-12-21")).toBe("2026-12-21T14:00/2026-12-21T16:00");
    expect(withDays("2026-12-20", "2026-12-21", "2026-12-24")).toBe("2026-12-21/2026-12-24");
    expect(shiftDate("2026-12-30T09:00/2027-01-02T18:00", 3)).toBe("2027-01-02T09:00/2027-01-05T18:00");
  });
});

describe("時間", () => {
  it("看得懂各種寫法", () => {
    expect(parseTime("14:00")).toBe("14:00");
    expect(parseTime("1400")).toBe("14:00");
    expect(parseTime("930")).toBe("09:30");
    expect(parseTime("14")).toBe("14:00");
    expect(parseTime("2pm")).toBe("14:00");
    expect(parseTime("12am")).toBe("00:00");
    expect(parseTime("下午2點")).toBe("14:00");
    expect(parseTime("下午2點半")).toBe("14:30");
    expect(parseTime("上午 9:15")).toBe("09:15");
    expect(parseTime("25:00")).toBeNull();
    expect(parseTime("abc")).toBeNull();
  });
});

describe("顯示", () => {
  it("時間與結束", () => {
    expect(formatDay("2026-12-20T14:00", undefined, today)).toBe("12/20 14:00");
    expect(formatDay("2026-12-20T14:00/2026-12-20T16:00", undefined, today)).toBe("12/20 14:00 → 16:00");
    expect(formatDay("2026-12-20/2026-12-23", undefined, today)).toBe("12/20 → 12/23");
    expect(formatDay("2026-12-20T14:00/2026-12-20T16:00", { dateFormat: "full" }, today)).toBe("2026年12月20日 14:00 → 16:00");
    expect(formatDay("2026-12-20/2026-12-23", { dateFormat: "full" }, today)).toBe("2026年12月20日 → 12月23日");
    expect(formatDay("2026-12-13T14:00", { dateFormat: "relative" }, today)).toBe("明天 14:00");
  });
  it("12 小時制", () => {
    expect(formatDay("2026-12-24T14:00/2026-12-24T16:00", { hour12: true }, today)).toBe("12/24 下午 2:00 → 4:00");
    expect(formatDay("2026-12-24T09:00/2026-12-24T16:00", { hour12: true }, today)).toBe("12/24 上午 9:00 → 下午 4:00");
  });
  it("文字來回", () => {
    expect(dateText("2026-12-20T14:00/2026-12-20T16:00")).toBe("2026/12/20 14:00 → 2026/12/20 16:00");
    expect(parseDateText("2026/12/20 14:00 → 2026/12/20 16:00", undefined, today)).toBe("2026-12-20T14:00/2026-12-20T16:00");
    expect(parseDateText("2026/12/20 ~ 2026/12/23", undefined, today)).toBe("2026-12-20/2026-12-23");
    expect(parseDateText("12/20 下午2點", undefined, today)).toBe("2026-12-20T14:00");
  });
});
