import { describe, expect, it } from "vitest";
import {
  describeVaultDoc,
  mainOf,
  pageClass,
  parseView,
  savedView,
  targetOf,
  vaultDocOf,
  viewOfCardRef,
  viewOfDay,
  viewOfGraph,
  viewOfSearch,
  viewOfTarget,
  viewOfWidget,
  viewTitle,
  type View,
} from "./views";

describe("parseView", () => {
  it("reads every kind of view", () => {
    expect(parseView({ kind: "bujo" })).toEqual({ kind: "bujo" });
    expect(parseView({ kind: "day", date: "2026-11-30" })).toEqual({ kind: "day", date: "2026-11-30" });
    expect(parseView({ kind: "day", date: "2026-11-30", tab: "board" })).toEqual({ kind: "day", date: "2026-11-30", tab: "board" });
    expect(parseView({ kind: "page", name: "Plan" })).toEqual({ kind: "page", name: "Plan" });
    expect(parseView({ kind: "drawer", tab: "graph" })).toEqual({ kind: "drawer", tab: "graph" });
    expect(parseView({ kind: "file", name: "Thesis", tab: "dock", doc: "d1" })).toEqual({ kind: "file", name: "Thesis", tab: "dock", doc: "d1" });
    expect(parseView({ kind: "file", name: "Thesis", tab: "tasks" })).toEqual({ kind: "file", name: "Thesis", tab: "tasks" });
  });

  it("upgrades old views and falls back on bad values", () => {
    expect(parseView({ kind: "day", date: "2026-11-30", tab: "cards" })).toEqual({ kind: "cards" });
    expect(parseView({ kind: "database" })).toEqual({ kind: "desk" });
    expect(parseView({ kind: "drawer", tab: "nope" })).toEqual({ kind: "drawer", tab: "library" });
    expect(parseView({ kind: "file", name: "Thesis", tab: "nope" })).toEqual({ kind: "file", name: "Thesis", tab: "board" });
    // 只有 Dock 分頁才記文件
    expect(parseView({ kind: "file", name: "Thesis", tab: "board", doc: "d1" })).toEqual({ kind: "file", name: "Thesis", tab: "board" });
    expect(parseView({ kind: "day", date: "nope" })).toBeNull();
    expect(parseView({ kind: "page", name: "  " })).toBeNull();
    expect(parseView(null)).toBeNull();
    expect(parseView("bujo")).toBeNull();
  });

  it("does not keep the card to select", () => {
    expect(parseView({ kind: "day", date: "2026-11-30", tab: "board", card: "c1" })).toEqual({ kind: "day", date: "2026-11-30", tab: "board" });
    expect(savedView({ kind: "file", name: "F", tab: "board", card: "c1" })).toEqual({ kind: "file", name: "F", tab: "board" });
    const v: View = { kind: "page", name: "P" };
    expect(savedView(v)).toBe(v);
  });
});

describe("every way of opening something lands on the same view", () => {
  it("a day card", () => {
    const want: View = { kind: "day", date: "2026-11-30", tab: "board", card: "c1" };
    expect(viewOfCardRef({ kind: "daycard", date: "2026-11-30", card: "c1" })).toEqual(want);
    expect(viewOfWidget({ kind: "dayboard", date: "2026-11-30", card: "c1" })).toEqual(want);
    expect(viewOfGraph({ kind: "card", board: { kind: "day", date: "2026-11-30" }, card: "c1" })).toEqual(want);
  });

  it("a Desk file card", () => {
    const want: View = { kind: "file", name: "F", tab: "board", card: "c1" };
    expect(viewOfWidget({ kind: "board", file: "F", card: "c1" })).toEqual(want);
    expect(viewOfGraph({ kind: "card", board: { kind: "file", name: "F" }, card: "c1" })).toEqual(want);
  });

  it("a Dock document", () => {
    const want: View = { kind: "file", name: "F", tab: "dock", doc: "d1" };
    expect(viewOfTarget({ kind: "doc", file: "F", id: "d1" })).toEqual(want);
    expect(viewOfSearch({ kind: "doc", file: "F", doc: "d1" })).toEqual(want);
    expect(viewOfGraph({ kind: "doc", file: "F", doc: "d1" })).toEqual(want);
  });

  it("pages, journals and files", () => {
    expect(viewOfTarget({ kind: "page", name: "P" })).toEqual({ kind: "page", name: "P" });
    expect(viewOfCardRef({ kind: "page", name: "P" })).toEqual({ kind: "page", name: "P" });
    expect(viewOfSearch({ kind: "file", name: "F" })).toEqual({ kind: "file", name: "F", tab: "board" });
    expect(viewOfTarget({ kind: "file", name: "F" })).toEqual({ kind: "file", name: "F", tab: "board" });
    expect(viewOfSearch({ kind: "dayboard", date: "2026-11-30" })).toEqual({ kind: "day", date: "2026-11-30", tab: "board" });
    expect(viewOfGraph({ kind: "item", id: "i1" })).toBeNull();
  });

  it("changing day keeps the whiteboard tab", () => {
    expect(viewOfDay("2026-12-01", { kind: "day", date: "2026-11-30", tab: "board", card: "c1" })).toEqual({ kind: "day", date: "2026-12-01", tab: "board" });
    expect(viewOfDay("2026-12-01", { kind: "page", name: "P" })).toEqual({ kind: "day", date: "2026-12-01" });
  });
});

describe("view details", () => {
  it("titles", () => {
    expect(viewTitle({ kind: "bujo" }, "2026-11-30")).toBe("Calendar");
    expect(viewTitle({ kind: "cards" }, "2026-11-30")).toBe("Card Library");
    expect(viewTitle({ kind: "file", name: "Thesis", tab: "board" }, "2026-11-30")).toBe("Thesis");
    expect(viewTitle({ kind: "day", date: "2026-11-30" }, "2026-11-30")).toMatch(/^Monday, /);
  });

  it("layout classes, sidebar section, targets and Vault keys", () => {
    expect(pageClass({ kind: "day", date: "2026-11-30", tab: "board" })).toBe("page-board");
    expect(pageClass({ kind: "day", date: "2026-11-30" })).toBe("");
    expect(pageClass({ kind: "desk" })).toBe("page-drawer");
    expect(mainOf({ kind: "file", name: "F", tab: "dock" })).toBe("desk");
    expect(mainOf({ kind: "page", name: "P" })).toBeNull();
    expect(targetOf({ kind: "file", name: "F", tab: "dock", doc: "d1" })).toEqual({ kind: "file", name: "F" });
    expect(vaultDocOf({ kind: "day", date: "2026-11-30", tab: "board" })).toBe("dayboards/2026-11-30");
    expect(describeVaultDoc("desk/Thesis", "2026-11-30")).toBe("Thesis (Desk)");
  });
});
