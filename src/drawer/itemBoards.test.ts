import { describe, expect, it } from "vitest";
import { addSection, cardCites, emptyBoard, parseBoard, sectionCites, serializeBoard, type Board, type Card } from "../desk/board";
import { newMap } from "../desk/mindmap";
import {
  applyLinkedEdits,
  fileSections,
  filedKey,
  filedSections,
  placedKey,
  itemBoardContent,
  linkedEdits,
  parseItemBoard,
  removedSources,
  restoreCards,
  sectionOf,
} from "./itemBoards";

const note = (id: string, x: number, y: number, text = id, cites?: string[]): Card => ({ id, ref: { kind: "note" }, x, y, w: 200, h: 100, color: null, text, ...(cites ? { cites } : {}) });

/** 一張白板：s1 是引用 smith2020 的文獻區段（包住 a、b），s2 是一般區段（包住 c），d 在外面 */
function dayBoard(): Board {
  let b: Board = { ...emptyBoard(), cards: [note("a", 20, 60), note("b", 260, 60, "b", ["lee2019"]), note("c", 1020, 60), note("d", 2000, 60)] };
  b = addSection(b, { x: 0, y: 0, w: 600, h: 300 }, "Smith").board;
  b = { ...b, sections: b.sections.map((s) => ({ ...s, id: "s1", cite: "smith2020" })) };
  const two = addSection(b, { x: 1000, y: 0, w: 400, h: 300 }, "Other");
  return { ...two.board, sections: two.board.sections.map((s) => (s.title === "Other" ? { ...s, id: "s2" } : s)) };
}

describe("文獻區段（Section.cite）", () => {
  it("存檔留著引用、讀回來一樣；去掉開頭的 @", () => {
    const b = dayBoard();
    const back = parseBoard(serializeBoard(b));
    expect(back.sections.find((s) => s.id === "s1")?.cite).toBe("smith2020");
    expect(back.sections.find((s) => s.id === "s2")?.cite).toBeUndefined();
    expect(parseBoard({ sections: [{ id: "x", cite: "@ada1843" }] }).sections[0].cite).toBe("ada1843");
    expect(parseBoard({ sections: [{ id: "x", cite: "bad key" }] }).sections[0].cite).toBeUndefined();
  });

  it("區段裡的卡片都算引用那個條目，卡片自己的引用照留", () => {
    const b = dayBoard();
    const filed = sectionCites(b);
    expect(filed.get("a")).toEqual(["smith2020"]);
    expect(filed.has("c")).toBe(false);
    expect(filed.has("d")).toBe(false);
    expect(cardCites(b.cards.find((c) => c.id === "b")!, filed)).toEqual(["lee2019", "smith2020"]);
    expect(cardCites(b.cards.find((c) => c.id === "d")!, filed)).toBeUndefined();
  });

  it("區段套區段：外層的引用也算", () => {
    let b = dayBoard();
    b = { ...b, sections: [...b.sections, { id: "s3", title: "Inner", x: 10, y: 40, w: 250, h: 150, color: null, cite: "ada1843" }] };
    expect(sectionCites(b).get("a")).toEqual(["smith2020", "ada1843"]);
  });
});

describe("條目的白板", () => {
  const days = { "2026-12-01": serializeBoard(dayBoard()), "2026-12-03": serializeBoard(dayBoard()), "2026-12-02": serializeBoard(emptyBoard()) };

  it("找出每天白板上引用這個條目的區段（不分大小寫，舊的在前）", () => {
    const got = filedSections(days, "Smith2020");
    expect(got.map((f) => [f.date, f.section.id, f.cards.length])).toEqual([
      ["2026-12-01", "s1", 2],
      ["2026-12-03", "s1", 2],
    ]);
    expect(filedSections(days, "lee2019")).toEqual([]);
    expect(filedSections(days, "")).toEqual([]);
  });

  it("區段裡的卡片與連線（兩端都在裡面的）", () => {
    let b = dayBoard();
    b = { ...b, edges: [{ id: "e1", from: "a", to: "b", label: "" }, { id: "e2", from: "a", to: "d", label: "" }] };
    const inner = addSection(b, { x: 10, y: 40, w: 300, h: 200 }, "Inner").board;
    const view = { ...days, "2026-12-05": serializeBoard(inner) };
    const s = sectionOf(view, "2026-12-05", "s1");
    expect(s?.section.title).toBe("Smith");
    expect(s?.cards.map((c) => c.id)).toEqual(["a", "b"]);
    expect(s?.cards[1].cites).toEqual(["lee2019"]);
    expect(s?.edges.map((e) => e.id)).toEqual(["e1"]);
    expect(sectionOf(days, "2026-12-01", "nope")).toBeNull();
    expect(sectionOf(days, "2026-12-09", "s1")).toBeNull();
  });

  const day1 = (b: Board) => ({ ...days, "2026-12-01": serializeBoard(b) });
  const one = { "2026-12-01": days["2026-12-01"] };
  const refs = (b: Board) => b.cards.map((c) => (c.ref.kind === "daycard" ? `${c.ref.date}:${c.ref.card}` : c.ref.kind));

  it("區段裡的卡片一張一張放上去（單獨的參照）、記進 filed；拿掉的不再放回來", () => {
    const once = fileSections(parseItemBoard(""), filedSections(one, "smith2020"), one)!;
    expect(refs(once.board)).toEqual(["2026-12-01:a", "2026-12-01:b"]);
    // 相對位置與大小照原本的
    const [a, b] = once.board.cards;
    expect([b.x - a.x, b.y - a.y, a.w, a.h]).toEqual([240, 0, 200, 100]);
    expect(once.filed).toEqual([placedKey("2026-12-01", "s1", "a"), placedKey("2026-12-01", "s1", "b")]);
    // 已經放過：不用寫檔
    expect(fileSections(once, filedSections(one, "smith2020"), one)).toBeNull();
    // 使用者拿掉了一張：存檔後讀回來，還是不會再放
    const removed = { ...once, board: { ...once.board, cards: once.board.cards.slice(1) } };
    const back = parseItemBoard(itemBoardContent(removed.board, removed.filed));
    expect(refs(back.board)).toEqual(["2026-12-01:b"]);
    expect(fileSections(back, filedSections(one, "smith2020"), one)).toBeNull();
  });

  it("區段裡的卡片在那天的白板上刪掉了：這裡的參照與連線一起拿掉；復原了再放上來；那天沒讀到先留著", () => {
    const base = { ...dayBoard(), edges: [{ id: "e1", from: "a", to: "b", label: "" }] };
    const once = fileSections(parseItemBoard(""), filedSections(day1(base), "smith2020").slice(0, 1), day1(base))!;
    expect(once.board.edges).toHaveLength(1);
    // 那天的白板刪了 a
    const without = { ...base, cards: base.cards.filter((c) => c.id !== "a"), edges: [] };
    const next = fileSections(once, filedSections(day1(without), "smith2020").slice(0, 1), day1(without))!;
    expect(refs(next.board)).toEqual(["2026-12-01:b"]);
    expect(next.board.edges).toEqual([]);
    expect(next.filed).toEqual([placedKey("2026-12-01", "s1", "b")]);
    expect(fileSections(next, filedSections(day1(without), "smith2020").slice(0, 1), day1(without))).toBeNull();
    // 那天復原了 a：再放上來
    const undone = fileSections(next, filedSections(day1(base), "smith2020").slice(0, 1), day1(base))!;
    expect(refs(undone.board).sort()).toEqual(["2026-12-01:a", "2026-12-01:b"]);
    // 那天的白板沒讀到：不動
    expect(fileSections(once, [], {})).toBeNull();
  });

  it("那天整個白板沒了（空字串）：自動放的參照拿掉；使用者自己放的參照不動", () => {
    const once = fileSections(parseItemBoard(""), filedSections(one, "smith2020"), one)!;
    const mine: Card = { id: "m", ref: { kind: "daycard", date: "2026-12-01", card: "d" }, x: 0, y: 900, w: 200, h: 100, color: null, text: "" };
    const ib = { ...once, board: { ...once.board, cards: [...once.board.cards, mine] } };
    const next = fileSections(ib, [], { "2026-12-01": "" })!;
    expect(refs(next.board)).toEqual(["2026-12-01:d"]);
    expect(next.filed).toEqual([]);
  });

  it("拿掉過的卡片換到另一個文獻區段（區段刪了、重新框一個）：再放上來；已經在白板上的不放第二張", () => {
    const once = fileSections(parseItemBoard(""), filedSections(one, "smith2020"), one)!;
    // 使用者在條目的白板拿掉 a
    const removed = { ...once, board: { ...once.board, cards: once.board.cards.filter((c) => c.ref.kind === "daycard" && c.ref.card !== "a") } };
    expect(fileSections(removed, filedSections(one, "smith2020"), one)).toBeNull();
    // 那天刪了 s1、重新框一個 s9 包住 a、b
    const base = dayBoard();
    const again: Board = { ...base, sections: base.sections.map((x) => (x.id === "s1" ? { ...x, id: "s9" } : x)) };
    const next = fileSections(removed, filedSections(day1(again), "smith2020").slice(0, 1), day1(again))!;
    expect(refs(next.board).sort()).toEqual(["2026-12-01:a", "2026-12-01:b"]);
    expect(next.filed).toContain(placedKey("2026-12-01", "s9", "a"));
    expect(next.filed).toContain(placedKey("2026-12-01", "s9", "b"));
  });

  it("舊的「日期#卡片 id」鍵：換成區段的鍵；不在白板上的當成拿掉的，不再放", () => {
    const once = fileSections(parseItemBoard(""), filedSections(one, "smith2020"), one)!;
    const old = {
      board: { ...once.board, cards: once.board.cards.filter((c) => c.ref.kind === "daycard" && c.ref.card === "b") },
      filed: [filedKey("2026-12-01", "a"), filedKey("2026-12-01", "b")],
    };
    const next = fileSections(old, filedSections(one, "smith2020"), one)!;
    expect(refs(next.board)).toEqual(["2026-12-01:b"]);
    expect(next.filed.sort()).toEqual([placedKey("2026-12-01", "s1", "a"), placedKey("2026-12-01", "s1", "b")]);
  });

  it("條目白板上刪掉自動放的卡片：對到那天原本那張；自己放的、那天沒讀到的不算", () => {
    const once = fileSections(parseItemBoard(""), filedSections(one, "smith2020"), one)!;
    const mine: Card = { id: "m", ref: { kind: "daycard", date: "2026-12-01", card: "d" }, x: 0, y: 900, w: 200, h: 100, color: null, text: "" };
    const prev = { ...once.board, cards: [...once.board.cards, mine] };
    const next = { ...prev, cards: [] };
    const r = removedSources(prev, next, once.filed, one);
    expect(r.sources).toEqual([
      { date: "2026-12-01", card: "a" },
      { date: "2026-12-01", card: "b" },
    ]);
    expect(r.drop.sort()).toEqual([placedKey("2026-12-01", "s1", "a"), placedKey("2026-12-01", "s1", "b")]);
    // 沒刪東西
    expect(removedSources(prev, prev, once.filed, one)).toEqual({ sources: [], drop: [] });
    // 那天沒讀到：只拿掉參照
    expect(removedSources(prev, next, once.filed, {})).toEqual({ sources: [], drop: [] });
  });

  it("條目白板上刪掉的頁面卡片對到好幾天的原本那張：都不刪、鍵留著", () => {
    const withPage = (b: Board): Board => ({ ...b, cards: [...b.cards, { id: "p", ref: { kind: "page", name: "Zettel" }, x: 300, y: 200, w: 200, h: 100, color: null, text: "" }] });
    const days = { "2026-12-01": serializeBoard(withPage(dayBoard())), "2026-12-03": serializeBoard(withPage(dayBoard())) };
    const once = fileSections(parseItemBoard(""), filedSections(days, "smith2020"), days)!;
    const pages = once.board.cards.filter((c) => c.ref.kind === "page");
    expect(pages).toHaveLength(1);
    const r = removedSources(once.board, { ...once.board, cards: once.board.cards.filter((c) => c !== pages[0]) }, once.filed, days);
    expect(r).toEqual({ sources: [], drop: [] });
  });

  it("條目白板上刪掉照原本參照放的頁面卡片：找到那天的那張", () => {
    let b = dayBoard();
    b = { ...b, cards: [...b.cards, { id: "p", ref: { kind: "page", name: "Zettel" }, x: 300, y: 200, w: 200, h: 100, color: null, text: "" }] };
    const days = day1(b);
    const once = fileSections(parseItemBoard(""), filedSections(days, "smith2020").slice(0, 1), days)!;
    const page = once.board.cards.find((c) => c.ref.kind === "page")!;
    const r = removedSources(once.board, { ...once.board, cards: once.board.cards.filter((c) => c !== page) }, once.filed, days);
    expect(r.sources).toEqual([{ date: "2026-12-01", card: "p" }]);
  });

  it("復原：卡片與連線放回去，已經在的不重複", () => {
    const b = dayBoard();
    const a = b.cards.find((c) => c.id === "a")!;
    const e = { id: "e1", from: "a", to: "b", label: "" };
    const without = { ...b, cards: b.cards.filter((c) => c.id !== "a"), edges: [] };
    const back = restoreCards(without, [a], [e]);
    expect(back.cards.map((c) => c.id).sort()).toEqual(["a", "b", "c", "d"]);
    expect(back.edges).toEqual([e]);
    expect(restoreCards(back, [a], [e])).toBe(back);
  });

  it("好幾個區段：每個一組由上往下，排在既有內容的右邊", () => {
    const ib = { board: { ...emptyBoard(), cards: [note("x", 0, 0)] }, filed: [] };
    const next = fileSections(ib, filedSections(days, "smith2020"), days)!;
    const added = next.board.cards.filter((c) => c.ref.kind === "daycard");
    expect(added.map((c) => (c.ref as { date: string }).date)).toEqual(["2026-12-01", "2026-12-01", "2026-12-03", "2026-12-03"]);
    expect(added.every((c) => c.x >= 200 + 60)).toBe(true);
    expect(added[2].y).toBeGreaterThanOrEqual(added[0].y + 100);
  });

  it("連線一起帶過來；區段後來多的卡片放在同一組旁邊，連到它的連線也帶過來", () => {
    const base = { ...dayBoard(), edges: [{ id: "e1", from: "a", to: "b", label: "next" }] };
    const once = fileSections(parseItemBoard(""), filedSections(day1(base), "smith2020").slice(0, 1), day1(base))!;
    const [a, b] = once.board.cards;
    expect(once.board.edges.map((e) => [e.from, e.to, e.label])).toEqual([[a.id, b.id, "next"]]);
    // 使用者把 a 搬到別處；那天的區段多了 n（在 b 的下面 160），連到 b
    const moved = { ...once, board: { ...once.board, cards: once.board.cards.map((c) => (c.id === a.id ? { ...c, x: 900, y: 900 } : c)) } };
    const more = { ...base, cards: [...base.cards, note("n", 260, 220)], edges: [...base.edges, { id: "e2", from: "b", to: "n", label: "" }] };
    const next = fileSections(moved, filedSections(day1(more), "smith2020").slice(0, 1), day1(more))!;
    const n = next.board.cards.find((c) => c.ref.kind === "daycard" && c.ref.card === "n")!;
    // 照 a（第一張已經在白板上的）的相對位置：a 原本在 (20, 60)，n 在 (260, 220)
    expect([n.x - 900, n.y - 900]).toEqual([240, 160]);
    expect(next.board.edges.map((e) => [e.from, e.to])).toContainEqual([b.id, n.id]);
    expect(next.filed).toContain(placedKey("2026-12-01", "s1", "n"));
  });

  it("舊版的整個區段卡片：換成裡面的卡片放在原本的位置；那天沒讀到先留著", () => {
    const old = parseItemBoard(
      JSON.stringify({ cards: [{ id: "q", ref: { kind: "daysection", date: "2026-12-01", section: "s1" }, x: 500, y: 40, w: 300, h: 200 }], filed: ["2026-12-01#s1"] }),
    );
    expect(fileSections(old, [], {})).toBeNull();
    const next = fileSections(old, filedSections(one, "smith2020"), one)!;
    expect(refs(next.board)).toEqual(["2026-12-01:a", "2026-12-01:b"]);
    expect([next.board.cards[0].x, next.board.cards[0].y]).toEqual([500, 40]);
    expect(next.filed).toEqual([placedKey("2026-12-01", "s1", "a"), placedKey("2026-12-01", "s1", "b")]);
    expect(fileSections(next, filedSections(one, "smith2020"), one)).toBeNull();
  });

  it("舊版放過、使用者拿掉了的區段：裡面的卡片都算放過，不放回來", () => {
    const old = { board: emptyBoard(), filed: ["2026-12-01#s1"] };
    const next = fileSections(old, filedSections(one, "smith2020"), one)!;
    expect(next.board.cards).toEqual([]);
    expect(next.filed).toEqual([placedKey("2026-12-01", "s1", "a"), placedKey("2026-12-01", "s1", "b")]);
  });

  it("存檔格式：白板＋filed；什麼都沒有是空字串，壞掉的檔案當成空的", () => {
    expect(itemBoardContent(emptyBoard(), [])).toBe("");
    const text = itemBoardContent(serializeBoard(emptyBoard()), ["2026-12-01#s1"]);
    expect(JSON.parse(text).filed).toEqual(["2026-12-01#s1"]);
    expect(parseItemBoard(text).filed).toEqual(["2026-12-01#s1"]);
    expect(parseItemBoard("{not json").board.cards).toEqual([]);
    expect(parseItemBoard('{"filed":["no-hash", 3, "a#b", "a#b"]}').filed).toEqual(["a#b"]);
  });

  it("舊版的 daysection 卡片存檔讀回來一樣", () => {
    const b = parseBoard({ cards: [{ id: "q", ref: { kind: "daysection", date: "2026-12-01", section: "s1" } }] });
    expect(parseBoard(serializeBoard(b)).cards.map((c) => c.ref)).toEqual([{ kind: "daysection", date: "2026-12-01", section: "s1" }]);
    expect(parseBoard({ cards: [{ id: "q", ref: { kind: "daysection", date: "bad", section: "s1" } }] }).cards).toEqual([]);
  });
});

describe("區段裡的其他組件：裡面的區段、心智圖", () => {
  /** s1（引用 smith2020）裡有卡片 a、b，一個區段 inner（整個在裡面），一張心智圖 m1（中心主題在裡面）；外面還有一張心智圖 m2 */
  function richDay(): Board {
    const b = dayBoard();
    const map = (id: string, x: number, y: number, text: string) => ({ ...newMap(x, y, 2), id, root: { ...newMap(x, y, 2).root, text } });
    return {
      ...b,
      sections: [...b.sections, { id: "inner", title: "Inner", x: 10, y: 120, w: 240, h: 170, color: null }],
      maps: [map("m1", 300, 200, "Idea"), map("m2", 3000, 0, "Elsewhere")],
    };
  }
  const days = () => ({ "2026-12-01": serializeBoard(richDay()) });

  it("找出區段裡的區段與心智圖（外面的不算）", () => {
    const [f] = filedSections(days(), "smith2020");
    expect(f.cards.map((c) => c.id)).toEqual(["a", "b"]);
    expect(f.sections.map((s) => s.id)).toEqual(["inner"]);
    expect(f.maps.map((m) => m.id)).toEqual(["m1"]);
  });

  it("照原本的相對位置放上來，是連著那天原本那個的複本（links），記進 filed；再放一次沒有要改的", () => {
    const d = days();
    const next = fileSections({ board: emptyBoard(), filed: [] }, filedSections(d, "smith2020"), d)!;
    const a = next.board.cards.find((c) => c.ref.kind === "daycard" && c.ref.card === "a")!;
    const inner = next.board.sections[0];
    const m = next.board.maps[0];
    expect(inner.title).toBe("Inner");
    expect(m.root.text).toBe("Idea");
    // 相對位置不變
    expect([inner.x - a.x, inner.y - a.y]).toEqual([10 - 20, 120 - 60]);
    expect([m.x - a.x, m.y - a.y]).toEqual([300 - 20, 200 - 60]);
    expect(next.links).toEqual({ [inner.id]: filedKey("2026-12-01", "inner"), [m.id]: filedKey("2026-12-01", "m1") });
    expect(next.filed).toContain(placedKey("2026-12-01", "s1", "inner"));
    expect(next.filed).toContain(placedKey("2026-12-01", "s1", "m1"));
    expect(fileSections(next, filedSections(d, "smith2020"), d)).toBeNull();
    // 存檔讀回來 links 還在
    expect(parseItemBoard(itemBoardContent(next.board, next.filed, next.links)).links).toEqual(next.links);
  });

  it("後來才放進區段的心智圖：照相對位置放在同一組旁邊", () => {
    const first = { "2026-12-01": serializeBoard(dayBoard()) };
    const one = fileSections({ board: emptyBoard(), filed: [] }, filedSections(first, "smith2020"), first)!;
    const d = days();
    const two = fileSections(one, filedSections(d, "smith2020"), d)!;
    const a = two.board.cards.find((c) => c.ref.kind === "daycard" && c.ref.card === "a")!;
    expect([two.board.maps[0].x - a.x, two.board.maps[0].y - a.y]).toEqual([280, 140]);
  });

  it("那天改了跟著改（位置不動）；那天刪掉了就拿掉，連結與 filed 一起拿掉", () => {
    const d = days();
    const placed = fileSections({ board: emptyBoard(), filed: [] }, filedSections(d, "smith2020"), d)!;
    const moved = { ...placed.board, maps: placed.board.maps.map((m) => ({ ...m, x: m.x + 500 })) };
    const day = richDay();
    const changed = {
      ...day,
      sections: day.sections.map((s) => (s.id === "inner" ? { ...s, title: "Renamed", color: "blue" as const } : s)),
      maps: day.maps.map((m) => (m.id === "m1" ? { ...m, root: { ...m.root, text: "Better idea" } } : m)),
    };
    const d2 = { "2026-12-01": serializeBoard(changed) };
    const synced = fileSections({ ...placed, board: moved }, filedSections(d2, "smith2020"), d2)!;
    expect(synced.board.sections[0].title).toBe("Renamed");
    expect(synced.board.sections[0].color).toBe("blue");
    expect(synced.board.maps[0].root.text).toBe("Better idea");
    expect(synced.board.maps[0].x).toBe(moved.maps[0].x);
    // 刪掉心智圖
    const d3 = { "2026-12-01": serializeBoard({ ...changed, maps: changed.maps.filter((m) => m.id !== "m1") }) };
    const gone = fileSections(synced, filedSections(d3, "smith2020"), d3)!;
    expect(gone.board.maps).toEqual([]);
    expect(Object.values(gone.links!)).toEqual([filedKey("2026-12-01", "inner")]);
    expect(gone.filed).not.toContain(placedKey("2026-12-01", "s1", "m1"));
  });

  it("這裡改了寫回那天（名稱、主題；位置不寫回）", () => {
    const d = days();
    const placed = fileSections({ board: emptyBoard(), filed: [] }, filedSections(d, "smith2020"), d)!;
    const next = {
      ...placed.board,
      sections: placed.board.sections.map((s) => ({ ...s, title: "From item", x: s.x + 99 })),
      maps: placed.board.maps.map((m) => ({ ...m, x: m.x + 99, root: { ...m.root, text: "Edited here" } })),
    };
    const edits = linkedEdits(placed.board, next, placed.links);
    expect(edits.map((e) => e.date)).toEqual(["2026-12-01", "2026-12-01"]);
    const base = richDay();
    const day = applyLinkedEdits(base, edits);
    expect(day.sections.find((s) => s.id === "inner")).toMatchObject({ title: "From item", x: 10 });
    expect(day.maps.find((m) => m.id === "m1")).toMatchObject({ x: 300, root: { text: "Edited here" } });
    // 只動位置：不用寫回
    expect(linkedEdits(placed.board, { ...placed.board, maps: placed.board.maps.map((m) => ({ ...m, x: 0 })) }, placed.links)).toEqual([]);
    const same = richDay();
    expect(applyLinkedEdits(same, [])).toBe(same);
  });

  it("條目白板上刪掉連著的心智圖：對到那天的原本那個；復原放回去", () => {
    const d = days();
    const placed = fileSections({ board: emptyBoard(), filed: [] }, filedSections(d, "smith2020"), d)!;
    const after = { ...placed.board, maps: [] };
    const r = removedSources(placed.board, after, placed.filed, d, placed.links);
    expect(r.sources).toEqual([{ date: "2026-12-01", card: "m1" }]);
    expect(r.drop).toEqual([placedKey("2026-12-01", "s1", "m1")]);
    // 沒有 links（使用者自己放的複本）不算
    expect(removedSources(placed.board, after, placed.filed, d).sources).toEqual([]);
    const back = restoreCards(after, [], [], { maps: placed.board.maps, sections: placed.board.sections });
    expect(back.maps.map((m) => m.id)).toEqual(placed.board.maps.map((m) => m.id));
    expect(back.sections.length).toBe(1);
  });
});
