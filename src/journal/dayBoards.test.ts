import { describe, expect, it } from "vitest";
import { addCard, addNote, emptyBoard, findCard, parseBoard, pasteItems, serializeBoard, DAYBOARD_W, DAYBOARD_H } from "../desk/board";
import { dayBoardContent, describeCard, filterCards, gatherCards, groupByDate, plainLines, type CardSources } from "./dayBoards";

const src: CardSources = {
  page: (n) => (n === "Ideas" ? "# Ideas\n- first idea\n- **second** idea" : undefined),
  day: (d) => (d === "2026-11-25" ? "Went hiking" : undefined),
  dayTitle: (d) => d,
};

describe("day boards", () => {
  it("writes an empty board as an empty string (no file)", () => {
    expect(dayBoardContent(serializeBoard(emptyBoard()))).toBe("");
    const b = addNote(emptyBoard(), 0, 0, "hi").board;
    expect(JSON.parse(dayBoardContent(serializeBoard(b))).cards).toHaveLength(1);
  });

  it("keeps dayboard cards through save and load, one per board", () => {
    let b = addCard(emptyBoard(), { kind: "dayboard", date: "2026-11-26" }, 10, 20).board;
    const c = b.cards[0];
    expect(c.w).toBe(DAYBOARD_W);
    expect(c.h).toBe(DAYBOARD_H);
    b = parseBoard(serializeBoard(b));
    expect(b.cards[0].ref).toEqual({ kind: "dayboard", date: "2026-11-26" });
    expect(addCard(b, { kind: "dayboard", date: "2026-11-26" }, 0, 0).added).toBe(false);
    expect(findCard(b, { kind: "day", date: "2026-11-26" })).toBeUndefined();
    // 貼上同一天的白板不會多一張
    expect(pasteItems(b, b, 40, 40).board.cards).toHaveLength(1);
  });

  it("strips Markdown to plain lines", () => {
    expect(plainLines("# Title\n- [ ] task **bold** [[Page]]\n\n> quote")).toEqual(["Title", "task bold Page", "quote"]);
  });

  it("describes cards", () => {
    const note = addNote(emptyBoard(), 0, 0, "Buy milk\nand eggs").board.cards[0];
    expect(describeCard(note, src)).toEqual({ title: "Buy milk", snippet: "and eggs" });
    const page = addCard(emptyBoard(), { kind: "page", name: "Ideas" }, 0, 0).board.cards[0];
    expect(describeCard(page, src)).toEqual({ title: "Ideas", snippet: "first idea second idea" });
  });

  it("gathers cards from every day, newest first, and searches them", () => {
    let a = addNote(emptyBoard(), 0, 200, "Lower").board;
    a = addNote(a, 0, 0, "Upper").board;
    const b = addCard(emptyBoard(), { kind: "day", date: "2026-11-25" }, 0, 0).board;
    const all = gatherCards({ "2026-11-24": serializeBoard(a), "2026-11-25": serializeBoard(b) }, src);
    expect(all.map((g) => [g.date, g.title])).toEqual([
      ["2026-11-25", "2026-11-25"],
      ["2026-11-24", "Upper"],
      ["2026-11-24", "Lower"],
    ]);
    expect(groupByDate(all).map((g) => [g.date, g.cards.length])).toEqual([
      ["2026-11-25", 1],
      ["2026-11-24", 2],
    ]);
    expect(filterCards(all, "hiking", src).map((g) => g.date)).toEqual(["2026-11-25"]);
    expect(filterCards(all, "upp 11-24", src).map((g) => g.title)).toEqual(["Upper"]);
    expect(filterCards(all, "  ", src)).toHaveLength(3);
  });
});

describe("single day cards", () => {
  it("keeps daycard refs through save and load, one per card", async () => {
    const { dayCardOf, referable } = await import("./dayBoards");
    const day = addNote(emptyBoard(), 0, 0, "Idea").board;
    const id = day.cards[0].id;
    expect(dayCardOf({ "2026-11-26": serializeBoard(day) }, "2026-11-26", id)?.text).toBe("Idea");
    expect(dayCardOf({}, "2026-11-26", id)).toBeUndefined();
    let b = addCard(emptyBoard(), { kind: "daycard", date: "2026-11-26", card: id }, 0, 0).board;
    b = parseBoard(serializeBoard(b));
    expect(b.cards[0].ref).toEqual({ kind: "daycard", date: "2026-11-26", card: id });
    expect(addCard(b, { kind: "daycard", date: "2026-11-26", card: id }, 0, 0).added).toBe(false);
    expect(addCard(b, { kind: "daycard", date: "2026-11-26", card: "other" }, 0, 0).added).toBe(true);
    expect(pasteItems(b, b, 10, 10).board.cards).toHaveLength(1);
    expect(referable("note") && referable("media") && !referable("page") && !referable("daycard")).toBe(true);
  });
});

describe("placing day cards on a Desk board", () => {
  it("adds references to the right of existing content, keeping layout, size and edges", async () => {
    const { placeDayCards } = await import("./dayBoards");
    const { addEdge, updateCard } = await import("../desk/board");
    let day = addNote(emptyBoard(), 100, 100, "A").board;
    day = addNote(day, 400, 160, "B").board;
    day = addCard(day, { kind: "page", name: "Ideas" }, 100, 400).board;
    const [a, bCard, p] = day.cards;
    day = updateCard(day, a.id, { h: 90 });
    day = addEdge(day, a.id, bCard.id).board;
    let desk = addNote(emptyBoard(), 0, 50, "existing").board;
    desk = updateCard(desk, desk.cards[0].id, { h: 100 });
    const res = placeDayCards(desk, "2026-11-26", day.cards, day.edges);
    expect(res.added).toBe(3);
    const placed = res.board.cards.slice(1);
    expect(placed.map((c) => c.ref)).toEqual([
      { kind: "daycard", date: "2026-11-26", card: a.id },
      { kind: "daycard", date: "2026-11-26", card: bCard.id },
      { kind: "page", name: "Ideas" },
    ]);
    // 既有內容右邊 80、上緣對齊；相對位置不變
    expect(placed[0].x).toBe(240 + 80);
    expect(placed[0].y).toBe(50);
    expect(placed[1].x - placed[0].x).toBe(300);
    expect(placed[1].y - placed[0].y).toBe(60);
    expect(placed[0].h).toBe(90);
    expect(res.board.edges).toEqual([expect.objectContaining({ from: placed[0].id, to: placed[1].id })]);
    // 再放一次：都已經在上面了，不會重複
    const again = placeDayCards(res.board, "2026-11-26", day.cards, day.edges);
    expect(again.added).toBe(0);
    expect(again.board.cards).toHaveLength(4);
    expect(again.board.edges).toHaveLength(1);
    expect(p.ref.kind).toBe("page");
  });
});

describe("placing cards from several days", () => {
  it("stacks each day as a group at the given spot and returns the new ids", async () => {
    const { placeJournalCards, pickFromDay } = await import("./dayBoards");
    let d1 = addNote(emptyBoard(), 500, 500, "one").board;
    d1 = addNote(d1, 800, 500, "two").board;
    const d2 = addNote(emptyBoard(), -50, -50, "three").board;
    const contents = { "2026-11-25": serializeBoard(d1), "2026-11-26": serializeBoard(d2) };
    const picks = [pickFromDay(contents, "2026-11-26", [d2.cards[0].id]), pickFromDay(contents, "2026-11-25", d1.cards.map((c) => c.id))];
    expect(picks[1].cards).toHaveLength(2);
    const res = placeJournalCards(emptyBoard(), picks, { x: 10, y: 20 });
    expect(res.added).toBe(3);
    expect(res.ids).toEqual(res.board.cards.map((c) => c.id));
    const [three, one, two] = res.board.cards;
    expect([three.x, three.y]).toEqual([10, 20]);
    // 第二組在第一組下面（卡片沒量過高度時算 120，再加 60 的間距）
    expect([one.x, one.y]).toEqual([10, 20 + 120 + 60]);
    expect(two.x - one.x).toBe(300);
    expect(three.ref).toEqual({ kind: "daycard", date: "2026-11-26", card: d2.cards[0].id });
  });
});

describe("card library helpers", () => {
  it("finds the first image and #tags", async () => {
    const { firstImage, findTags } = await import("./dayBoards");
    expect(firstImage("Hello\n![poster](media/a.png)\n![b](media/b.png)")).toBe("media/a.png");
    expect(firstImage('<img alt="" src="media/c.jpg">')).toBe("media/c.jpg");
    expect(firstImage("no image")).toBeUndefined();
    expect(findTags("# Title\n#話劇 and #Theatre, #話劇 again #123 `#code` x#no")).toEqual(["話劇", "Theatre"]);
  });

  it("filters by type, date and tag, sorts, and counts tags", async () => {
    const { applyLibraryFilter, sortCards, tagCounts, gatherCards, NO_FILTER } = await import("./dayBoards");
    let a = addNote(emptyBoard(), 0, 0, "Banana #fruit").board;
    a = addCard(a, { kind: "page", name: "Ideas" }, 0, 300).board;
    const b = addNote(emptyBoard(), 0, 0, "Apple #fruit #red\n![x](media/apple.png)").board;
    const all = gatherCards({ "2026-11-26": serializeBoard(a), "2026-11-01": serializeBoard(b) }, src);
    expect(all.map((g) => g.title)).toEqual(["Banana #fruit", "Ideas", "Apple #fruit #red"]);
    expect(all[2].image).toBe("media/apple.png");
    expect(applyLibraryFilter(all, { ...NO_FILTER, types: ["page"] }, "2026-11-26").map((g) => g.title)).toEqual(["Ideas"]);
    expect(applyLibraryFilter(all, { ...NO_FILTER, range: "week" }, "2026-11-26")).toHaveLength(2);
    expect(applyLibraryFilter(all, { ...NO_FILTER, range: "today" }, "2026-11-27")).toHaveLength(0);
    expect(applyLibraryFilter(all, { ...NO_FILTER, tags: ["RED"] }, "2026-11-26").map((g) => g.date)).toEqual(["2026-11-01"]);
    expect(sortCards(all, "oldest").map((g) => g.title)).toEqual(["Apple #fruit #red", "Banana #fruit", "Ideas"]);
    expect(sortCards(all, "title").map((g) => g.title)[0]).toBe("Apple #fruit #red");
    expect(tagCounts(all)).toEqual([
      { tag: "fruit", count: 2 },
      { tag: "red", count: 1 },
    ]);
  });
});
