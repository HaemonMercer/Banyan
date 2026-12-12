import { describe, expect, it } from "vitest";
import * as C from "./calendar";
import * as D from "./dbActions";
import { Store } from "./doc";

const ev = (start: string, end?: string, key = start): C.CalEvent =>
  ({ key, start, end, value: end ? `${start}/${end}` : start, cardId: key, itemId: key, name: key, fixed: false, cal: {} as C.Cal }) as C.CalEvent;
const week = ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"];

describe("行事曆的時間", () => {
  it("沒有結束當 1 小時；半夜結束不算到隔天", () => {
    expect(C.timedRange(ev("2026-12-14T09:00"))).toEqual({ a: 540, b: 600 });
    expect(C.daysOf(ev("2026-12-14T22:00", "2026-12-15T00:00"))).toEqual({ first: "2026-12-14", last: "2026-12-14" });
    expect(C.daysOf(ev("2026-12-14T22:00", "2026-12-15T02:00"))).toEqual({ first: "2026-12-14", last: "2026-12-15" });
  });
  it("放在全天列：沒有時間的、有時間跨三天以上的", () => {
    expect(C.inAllDay(ev("2026-12-14"))).toBe(true);
    expect(C.inAllDay(ev("2026-12-14T22:00", "2026-12-15T02:00"))).toBe(false);
    expect(C.inAllDay(ev("2026-12-14T09:00", "2026-12-16T18:00"))).toBe(true);
  });
});

describe("排版", () => {
  it("重疊的並排分欄，跨到隔天的分兩段", () => {
    const pieces = C.layoutTimed([ev("2026-12-15T10:00", "2026-12-15T11:00", "a"), ev("2026-12-15T10:30", "2026-12-15T12:00", "b"), ev("2026-12-15T13:00", undefined, "c"), ev("2026-12-16T22:00", "2026-12-17T02:00", "d")], week);
    const by = (k: string) => pieces.filter((p) => p.ev.key === k);
    expect(by("a")[0]).toMatchObject({ day: 2, col: 0, cols: 2 });
    expect(by("b")[0]).toMatchObject({ day: 2, col: 1, cols: 2 });
    expect(by("c")[0]).toMatchObject({ col: 0, cols: 1, top: 780, bottom: 840 });
    expect(by("d").map((p) => [p.day, p.top, p.bottom])).toEqual([[3, 1320, 1440], [4, 0, 120]]);
  });
  it("全天列：長條一列一列往下排，超出的那一邊是平的", () => {
    const bars = C.layoutBars([ev("2026-12-17", "2026-12-22", "trip"), ev("2026-12-17", undefined, "one"), ev("2026-12-10", "2026-12-13", "old")], week);
    const by = (k: string) => bars.find((b) => b.ev.key === k)!;
    expect(by("old")).toMatchObject({ c0: 0, c1: 0, cutL: true, cutR: false, row: 0 });
    expect(by("trip")).toMatchObject({ c0: 4, c1: 6, cutR: true, row: 0 });
    expect(by("one")).toMatchObject({ c0: 4, row: 1 });
  });
});

describe("改日期", () => {
  it("移動、拖下緣、拖上緣", () => {
    const e = ev("2026-12-17T13:00", "2026-12-17T16:00");
    expect(C.moveTimed(e, "2026-12-18", 600)).toBe("2026-12-18T10:00/2026-12-18T13:00");
    expect(C.moveTimed(ev("2026-12-17T13:00"), "2026-12-18", 600)).toBe("2026-12-18T10:00");
    expect(C.resizeEnd(e, "2026-12-17", 17 * 60)).toBe("2026-12-17T13:00/2026-12-17T17:00");
    expect(C.resizeEnd(ev("2026-12-17T13:00"), "2026-12-17", 13 * 60)).toBe("2026-12-17T13:00/2026-12-17T13:15");
    expect(C.resizeStart(e, "2026-12-17", 12 * 60)).toBe("2026-12-17T12:00/2026-12-17T16:00");
    expect(C.moveTimed(ev("2026-12-17T23:00", "2026-12-18T01:00"), "2026-12-17", 23 * 60 + 30)).toBe("2026-12-17T23:30/2026-12-18T01:30");
  });
  it("在全天列與時間格之間", () => {
    expect(C.toAllDay(ev("2026-12-16T19:00", "2026-12-16T21:00"), "2026-12-16")).toBe("2026-12-16");
    expect(C.moveAllDay(ev("2026-12-17", "2026-12-19"), "2026-12-20")).toBe("2026-12-20/2026-12-22");
    expect(C.toTimed("2026-12-16", 600)).toBe("2026-12-16T10:00/2026-12-16T11:00");
  });
});

describe("行事曆與事件", () => {
  const setup = () => {
    const s = new Store();
    const a = C.createCalendarDb(s);
    const b = D.createLooseDatabase(s, "calendar");
    D.createLooseDatabase(s, "board"); // 沒有日期：不算行事曆
    s.undo.stopCapturing();
    return { s, a, b };
  };
  it("只列有日期屬性的資料庫，照設定的順序、顏色、勾選", () => {
    const { s, a, b } = setup();
    const cals = C.calendarsOf(s, { ...C.EMPTY_SETTINGS, added: [a, b], order: [b], off: [a], color: { [a]: "red" } });
    expect(cals.map((c) => c.id)).toEqual([b, a]);
    expect(cals[1]).toMatchObject({ name: "行事曆", color: "red", on: false });
    expect(cals[0].color).toBe("blue");
  });
  it("由使用者加入：只列加入的；可以加的只有有日期屬性的；移除再加回來顏色還在", () => {
    const { s, a, b } = setup();
    expect(C.addable(s).map((x) => x.db.id).sort()).toEqual([a, b].sort());
    let set: C.CalSettings = { ...C.EMPTY_SETTINGS };
    expect(C.calendarsOf(s, set)).toEqual([]);
    set = { ...set, ...C.addCalendar(set, b) };
    set = { ...set, ...C.addCalendar(set, a) };
    expect(C.calendarsOf(s, set).map((c) => [c.id, c.color])).toEqual([[b, "blue"], [a, "purple"]]);
    set = { ...set, color: { ...set.color, [b]: "red" } };
    set = { ...set, ...C.removeCalendar(set, b) };
    expect(C.calendarsOf(s, set).map((c) => c.id)).toEqual([a]);
    set = { ...set, ...C.addCalendar(set, b) };
    expect(C.calendarsOf(s, set).map((c) => [c.id, c.color])).toEqual([[a, "purple"], [b, "red"]]);
  });
  it("改版前的設定：打勾或改過的保留；日期屬性沒了就拿掉", () => {
    const { s, a, b } = setup();
    const old: C.CalSettings = { order: [], off: [a, b], color: { [b]: "green" }, prop: {} };
    const moved = C.migrateAdded(s, old);
    expect(moved.added).toEqual([b]);
    const set = { ...old, ...moved, off: [] };
    const db = D.allDatabases(s).find((x) => x.db.id === b)!;
    db.db.props.filter((p) => p.type === "date").forEach((p) => D.removeProp(s, db.boardId, b, p.id));
    expect(C.lostDate(s, set)).toEqual([b]);
  });
  it("新增、改時間、換行事曆，各一次復原", () => {
    const { s, a, b } = setup();
    const [ca, cb] = C.calendarsOf(s, { ...C.EMPTY_SETTINGS, added: [a, b], order: [a, b] });
    const cardId = C.createEvent(s, ca, "指導時間", "2026-12-14T14:00/2026-12-14T15:00");
    const evs = () => C.calendarsOf(s, { ...C.EMPTY_SETTINGS, added: [a, b], order: [a, b] }).flatMap((c) => C.eventsOf(s.getSnapshot(), c));
    expect(evs()).toMatchObject([{ cardId, name: "指導時間", start: "2026-12-14T14:00", end: "2026-12-14T15:00" }]);

    C.setEventValue(s, evs()[0], "2026-12-15T10:00/2026-12-15T11:00");
    expect(evs()[0].start).toBe("2026-12-15T10:00");

    C.switchCalendar(s, evs()[0], cb);
    expect(evs()).toMatchObject([{ cal: { id: b }, start: "2026-12-15T10:00" }]);
    s.undo.undo();
    expect(evs()).toMatchObject([{ cal: { id: a }, start: "2026-12-15T10:00" }]);
    s.undo.undo();
    expect(evs()[0].start).toBe("2026-12-14T14:00");
    s.undo.undo();
    expect(evs()).toEqual([]);
  });
});
