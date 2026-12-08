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
  viewOfCatalog,
  viewOfDay,
  viewOfGraph,
  viewOfItemBoard,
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

describe("Drawer 條目的白板", () => {
  it("存起來讀得回來，要選取的卡片不存", () => {
    const v = viewOfItemBoard("i1", "c1");
    expect(v).toEqual({ kind: "drawer", tab: "library", item: "i1", card: "c1" });
    expect(savedView(v)).toEqual({ kind: "drawer", tab: "library", item: "i1" });
    expect(parseView(savedView(v))).toEqual({ kind: "drawer", tab: "library", item: "i1" });
    expect(parseView({ kind: "drawer", tab: "library", item: "" })).toEqual({ kind: "drawer", tab: "library" });
  });

  it("是白板的版面、Vault 上是 itemboards", () => {
    expect(pageClass(viewOfItemBoard("i1"))).toBe("page-board");
    expect(pageClass({ kind: "drawer", tab: "library" })).toBe("page-drawer");
    expect(vaultDocOf(viewOfItemBoard("i1"))).toBe("itemboards/i1");
    expect(mainOf(viewOfItemBoard("i1"))).toBe("drawer");
  });

  it("文獻區段卡片打開那天的白板、選取那個區段", () => {
    expect(viewOfCardRef({ kind: "daysection", date: "2026-12-01", section: "s1" })).toEqual({ kind: "day", date: "2026-12-01", tab: "board", card: "s1" });
  });
});

describe("Card Library 的 Catalogs 與 Catalog 的白板", () => {
  it("分頁、Catalog 的白板存起來讀得回來，要選取的卡片不存", () => {
    expect(parseView({ kind: "cards" })).toEqual({ kind: "cards" });
    expect(parseView({ kind: "cards", tab: "catalogs" })).toEqual({ kind: "cards", tab: "catalogs" });
    expect(parseView({ kind: "cards", tab: "nope" })).toEqual({ kind: "cards" });
    const v = viewOfCatalog("c1", "k1");
    expect(v).toEqual({ kind: "cards", tab: "catalogs", catalog: "c1", card: "k1" });
    expect(parseView(savedView(v))).toEqual({ kind: "cards", tab: "catalogs", catalog: "c1" });
  });

  it("Catalog 的白板是白板的版面、Vault 上是 catalogboards；Catalogs 頁照舊是 Card Library", () => {
    expect(pageClass(viewOfCatalog("c1"))).toBe("page-board");
    expect(pageClass({ kind: "cards", tab: "catalogs" })).toBe("page-cards");
    expect(vaultDocOf(viewOfCatalog("c1"))).toBe("catalogboards/c1");
    expect(vaultDocOf({ kind: "cards" })).toBe("");
    expect(mainOf(viewOfCatalog("c1"))).toBe("cards");
    expect(describeVaultDoc("catalogboards/c1", "2026-12-08")).toBe("Catalog whiteboard");
  });
});
