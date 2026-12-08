import { describe, expect, it } from "vitest";
import { addSection, emptyBoard, parseBoard, serializeBoard, type Board, type Card } from "../desk/board";
import { fileSections, placedKey, removedSources } from "../drawer/itemBoards";
import {
  catalogContent,
  catalogNamed,
  catalogSectionIds,
  catalogSections,
  catalogUsage,
  listCatalogs,
  matchCatalogs,
  newCatalogContent,
  newCatalogId,
  parseCatalog,
  renameCatalogText,
  setSectionsCatalog,
  UNTITLED_CATALOG,
} from "./catalogs";

const note = (id: string, x: number, y: number): Card => ({ id, ref: { kind: "note" }, x, y, w: 200, h: 100, color: null, text: id });

/** 一張白板：s1 歸到 Catalog c1（包住 a、b），s2 是一般區段（包住 c），d 在外面 */
function dayBoard(catalog = "c1"): Board {
  let b: Board = { ...emptyBoard(), cards: [note("a", 20, 60), note("b", 260, 60), note("c", 1020, 60), note("d", 2000, 60)] };
  b = addSection(b, { x: 0, y: 0, w: 600, h: 300 }, "Ideas").board;
  b = { ...b, sections: b.sections.map((s) => ({ ...s, id: "s1", catalog })) };
  const two = addSection(b, { x: 1000, y: 0, w: 400, h: 300 }, "Other");
  return { ...two.board, sections: two.board.sections.map((s) => (s.title === "Other" ? { ...s, id: "s2" } : s)) };
}

describe("Catalog 區段（Section.catalog）", () => {
  it("存檔留著 Catalog、讀回來一樣", () => {
    const back = parseBoard(serializeBoard(dayBoard()));
    expect(back.sections.find((s) => s.id === "s1")?.catalog).toBe("c1");
    expect(back.sections.find((s) => s.id === "s2")?.catalog).toBeUndefined();
    expect(parseBoard({ sections: [{ id: "x", catalog: "  " }] }).sections[0].catalog).toBeUndefined();
  });

  it("找出每天白板上歸到這個 Catalog 的區段（舊的在前）與用量", () => {
    const days = { "2026-12-03": serializeBoard(dayBoard()), "2026-12-01": serializeBoard(dayBoard()), "2026-12-02": serializeBoard(dayBoard("c2")) };
    expect(catalogSections(days, "c1").map((f) => [f.date, f.section.id, f.cards.map((c) => c.id)])).toEqual([
      ["2026-12-01", "s1", ["a", "b"]],
      ["2026-12-03", "s1", ["a", "b"]],
    ]);
    expect(catalogSections(days, "c9")).toEqual([]);
    expect(catalogSections(days, "")).toEqual([]);
    const use = catalogUsage(days, ["c1", "c2", "c3"]);
    expect(use.get("c1")).toEqual({ sections: 2, cards: 4, last: "2026-12-03" });
    expect(use.get("c2")).toEqual({ sections: 1, cards: 2, last: "2026-12-02" });
    expect(use.get("c3")).toEqual({ sections: 0, cards: 0, last: null });
  });

  it("拿掉、放回區段的 Catalog（刪掉 Catalog 與 Undo）", () => {
    const json = serializeBoard(dayBoard());
    expect(catalogSectionIds(json, "c1")).toEqual(["s1"]);
    const off = setSectionsCatalog(json, ["s1"], undefined);
    expect(parseBoard(off).sections.some((s) => s.catalog)).toBe(false);
    expect(catalogSectionIds(off, "c1")).toEqual([]);
    expect(parseBoard(setSectionsCatalog(off, ["s1"], "c1")).sections.find((s) => s.id === "s1")?.catalog).toBe("c1");
    // 沒有要改的回傳原本的
    expect(setSectionsCatalog(json, ["s1"], "c1")).toBe(json);
    expect(setSectionsCatalog(json, [], undefined)).toBe(json);
  });
});

describe("Catalog 的存檔格式與清單", () => {
  it("名稱、白板、filed 存起來讀得回來；空白板也留著（Catalog 是使用者建的）", () => {
    const text = catalogContent(dayBoard(), ["2026-12-01#s1/a"], "  Reading   notes ");
    const c = parseCatalog(text);
    expect(c.name).toBe("Reading notes");
    expect(c.filed).toEqual(["2026-12-01#s1/a"]);
    expect(c.board.cards.map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
    expect(newCatalogContent("Ideas").trim()).not.toBe("");
    expect(parseCatalog(newCatalogContent("")).name).toBe(UNTITLED_CATALOG);
    expect(parseCatalog("not json").name).toBe(UNTITLED_CATALOG);
  });

  it("改名只改名稱", () => {
    const text = catalogContent(dayBoard(), ["2026-12-01#s1/a"], "Old");
    const next = parseCatalog(renameCatalogText(text, "New"));
    expect(next.name).toBe("New");
    expect(next.filed).toEqual(["2026-12-01#s1/a"]);
    expect(next.board.cards.length).toBe(4);
  });

  it("清單照名稱排（不分大小寫）、空的不算；同名不分大小寫；搜尋每個字", () => {
    const list = listCatalogs({ c2: newCatalogContent("beta"), c1: newCatalogContent("Alpha ideas"), c3: "", c4: newCatalogContent("Gamma") });
    expect(list.map((c) => c.name)).toEqual(["Alpha ideas", "beta", "Gamma"]);
    expect(catalogNamed(list, " BETA ")?.id).toBe("c2");
    expect(catalogNamed(list, "delta")).toBeUndefined();
    expect(matchCatalogs(list, "ide alp").map((c) => c.id)).toEqual(["c1"]);
    expect(matchCatalogs(list, "").length).toBe(3);
  });

  it("新的 id 不重複", () => {
    const id = newCatalogId([]);
    expect(id.startsWith("c")).toBe(true);
    expect(newCatalogId([id])).not.toBe(id);
  });
});

describe("Catalog 的白板：和條目的白板同一套放卡片的規則", () => {
  it("Catalog 區段裡的卡片一張一張放上來，刪掉的連那天原本那張一起刪", () => {
    const days = { "2026-12-01": serializeBoard(dayBoard()) };
    const cat = parseCatalog(newCatalogContent("Ideas"));
    const next = fileSections(cat, catalogSections(days, "c1"), days)!;
    expect(next.board.cards.map((c) => c.ref)).toEqual([
      { kind: "daycard", date: "2026-12-01", card: "a" },
      { kind: "daycard", date: "2026-12-01", card: "b" },
    ]);
    expect(next.filed.sort()).toEqual([placedKey("2026-12-01", "s1", "a"), placedKey("2026-12-01", "s1", "b")]);
    // 存起來還有名稱
    expect(parseCatalog(catalogContent(next.board, next.filed, cat.name)).name).toBe("Ideas");
    // 再放一次沒有要改的
    expect(fileSections({ board: next.board, filed: next.filed }, catalogSections(days, "c1"), days)).toBeNull();
    // 在 Catalog 的白板上刪掉 a：那天的 a 也要刪
    const a = next.board.cards.find((c) => c.ref.kind === "daycard" && c.ref.card === "a")!;
    const after = { ...next.board, cards: next.board.cards.filter((c) => c.id !== a.id) };
    expect(removedSources(next.board, after, next.filed, days).sources).toEqual([{ date: "2026-12-01", card: "a" }]);
  });
});

describe("Catalog 的白板：區段裡的區段、心智圖", () => {
  it("links 跟著存檔；改名留著", () => {
    const text = catalogContent(dayBoard(), ["2026-12-01#s1/m"], "Ideas", { m: "2026-12-01#m" });
    expect(parseCatalog(text).links).toEqual({ m: "2026-12-01#m" });
    expect(parseCatalog(renameCatalogText(text, "New")).links).toEqual({ m: "2026-12-01#m" });
    expect(catalogContent(dayBoard(), [], "Ideas")).not.toContain('"links"');
  });
});
