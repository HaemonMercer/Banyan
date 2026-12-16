import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import type { Item, Rect } from "../../store/model";
import { slideText } from "./cards";
import { blankSlides, SlideFile, titleOf } from "./file";
import { build, plan, type MakeEnv } from "./make";
import { collect, hasCards, type Part } from "./parts";

const text = (t: string): JSONContent => ({ type: "text", text: t });
const p = (t: string): JSONContent => ({ type: "paragraph", content: [text(t)] });
const h = (t: string): JSONContent => ({ type: "heading", attrs: { level: 1 }, content: [text(t)] });
const ul = (...items: (string | [string, ...string[]])[]): JSONContent => ({
  type: "bulletList",
  content: items.map((i) => ({ type: "listItem", content: typeof i === "string" ? [p(i)] : [p(i[0]), ul(...i.slice(1))] })),
});
const CARDS: Record<string, { name: string; blocks: JSONContent[] }> = {
  a: { name: "研究問題", blocks: [h("研究問題"), p("先說背景"), ul("為什麼離開", "為什麼回來"), { type: "image", attrs: { media: "pic" } }, { type: "image", attrs: { media: "pdf" } }] },
  b: { name: "只有段落", blocks: [h("只有段落"), p("第一段"), p("第二段")] },
  c: { name: "很多", blocks: [h("很多"), ul("1", "2", "3", "4", ["5", "5a", "5b"], "6", "7")] },
  d: { name: "第一行", blocks: [p("第一行")] },
};
const env: MakeEnv = {
  card: (id) => CARDS[id],
  isPicture: (id) => id === "pic",
  picture: async () => ({ blob: new Blob([new Uint8Array([1])], { type: "image/png" }), w: 400, h: 200 }),
  cardName: (id) => CARDS[id].name,
  mediaName: () => "說明.pdf",
};
const card = (cardId: string): Part => ({ kind: "card", cardId });
const lines = (d: { lines: { text: string }[] }) => d.lines.map((l) => l.text);

describe("卡片 → 投影片", () => {
  it("有清單時段落放講稿，沒有清單時段落是重點；附件的名字放講稿", () => {
    const [a, b, d] = plan([card("a"), card("b"), card("d")], "card", env);
    expect([a.title, lines(a), a.notes, a.images]).toEqual(["研究問題", ["為什麼離開", "為什麼回來"], "先說背景\n說明.pdf", ["pic"]]);
    expect([b.title, lines(b), b.notes]).toEqual(["只有段落", ["第一段", "第二段"], ""]);
    expect([d.title, lines(d)]).toEqual(["第一行", []]);
  });
  it("超過 6 個重點分成兩張，下一層跟著上一層", () => {
    const out = plan([card("c")], "card", env);
    expect(out.map((d) => [d.title, lines(d).join(), d.tag])).toEqual([
      ["很多", "1,2,3,4", "4 個重點"],
      ["很多（續）", "5,5a,5b,6,7", "分成兩張"],
    ]);
  });
  it("區塊：封面、章節頁；空的區塊不放", () => {
    const parts: Part[] = [{ kind: "section", title: "離鄉", parts: [card("a"), { kind: "section", title: "方法", parts: [card("b")] }, { kind: "section", title: "空的", parts: [] }] }];
    expect(plan(parts, "card", env).map((d) => [d.title, d.cover])).toEqual([["離鄉", true], ["研究問題", false], ["方法", true], ["只有段落", false]]);
    const each = plan(parts, "section", env);
    expect(each.map((d) => [d.title, lines(d)])).toEqual([["離鄉", ["研究問題"]], ["方法", ["只有段落"]]]);
    expect(each[0].notes).toContain("為什麼離開");
    expect(each[0].notes).toContain("先說背景");
  });
  it("做成檔案，存檔重開後標題、重點、講稿都在", async () => {
    const f = await SlideFile.open(await blankSlides());
    const drafts = plan([{ kind: "section", title: "離鄉", parts: [card("a"), card("c")] }], "card", env);
    const slides = [];
    for (const d of drafts) slides.push((await build(f, d, env)).slide);
    const g = await SlideFile.open(await (await f.save({ slides, look: { id: "forest" } })).arrayBuffer());
    expect(g.deck.slides.map(titleOf)).toEqual(["離鄉", "研究問題", "很多", "很多（續）"]);
    expect(slideText(g.deck.slides[1])[1]).toEqual(["為什麼離開", "為什麼回來"]);
    expect(g.deck.slides[1].notes).toBe("先說背景\n說明.pdf");
    expect(g.deck.look?.id).toBe("forest");
  });
});

describe("選了什麼", () => {
  const at: Record<string, Rect> = {};
  const item = (id: string, type: string, x: number, y: number, w = 100, hh = 100, more = {}): [string, Item] => ((at[id] = { x, y, w, h: hh }), [id, { id, type, x, y, w, h: hh, cardId: id, title: id, ...more } as unknown as Item]);
  const items = Object.fromEntries([
    item("S", "section", 0, 0, 1000, 1000),
    item("T", "section", 500, 500, 400, 400),
    item("a", "card", 200, 20),
    item("b", "card", 20, 60),
    item("c", "card", 600, 600),
    item("d", "card", 2000, 0),
    item("x", "text", 20, 300),
    ["e", { id: "e", type: "edge", from: "a", to: "b" } as unknown as Item],
  ]);
  const inside: Record<string, string[]> = { S: ["T", "a", "b", "c", "x"], T: ["c"] };
  const opts = { rectOf: (id: string) => at[id], inside: (id: string) => inside[id], media: {} };
  it("照閱讀順序，區塊裡的跟著區塊，其他的略過", () => {
    const r = collect(items, ["d", "c", "S", "a", "e"], opts);
    expect(r.parts).toEqual([
      { kind: "section", title: "S", parts: [card("b"), card("a"), { kind: "section", title: "T", parts: [card("c")] }] },
      card("d"),
    ]);
    expect(r.skipped).toEqual(["連線", "文字"]);
    expect(hasCards(r.parts)).toBe(true);
    expect(hasCards(collect(items, ["x", "e"], opts).parts)).toBe(false);
  });
});
