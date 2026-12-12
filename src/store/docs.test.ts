import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import * as Y from "yjs";
import { docSchema, fragmentFromJSON, fragmentToJSON, fragmentToMarkdown } from "../editor/markdown";
import { flatten, normalizeChapters, splitChapters, toChapters } from "../editor/chapters";
import * as A from "./actions";
import * as Docs from "./docs";
import { Store } from "./doc";
import { DEFAULT_PAGE, docSize, pageBox } from "./paper";
import type { DocItem } from "./model";

const at = { x: 0, y: 0, w: 420, h: null };
const setup = () => {
  const s = new Store();
  const b = A.createBoard(s, "A");
  const item = (id: string, board = b) => s.getSnapshot().items[board][id] as DocItem;
  const docOf = (id: string) => item(id).docId;
  const md = (id: string) => fragmentToMarkdown(Docs.docBody(s, docOf(id))!).trim();
  const card = (text: string, x = 0, y = 0) => A.addItem(s, b, { type: "card", cardId: A.createCard(s, text), x, y, w: 200, h: 100 }).id;
  const opts = {
    rectOf: (id: string) => {
      const i = s.getSnapshot().items[b][id] as DocItem;
      return { x: i.x, y: i.y, w: i.w, h: i.h ?? 30 };
    },
    inside: () => [] as string[],
  };
  const srcs = (id: string) => flatten(fragmentToJSON(Docs.docBody(s, docOf(id))!).content).map((n) => n.attrs?.src ?? null);
  return { s, b, item, docOf, md, card, opts, srcs };
};
const h = (level: number, text: string) => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

describe("文件", () => {
  it("名字和章名分開；和整份重算的一樣", () => {
    const { s, b, docOf } = setup();
    const id = Docs.createDoc(s, b, at, [h(1, "第一章")]);
    expect(s.getSnapshot().docs[docOf(id)].name).toBe("");
    Docs.renameDoc(s, docOf(id), " 初稿 ");
    Docs.setPage(s, [docOf(id)], { landscape: true });
    expect(s.getSnapshot().docs[docOf(id)]).toMatchObject({ name: "初稿", page: { size: "A4", landscape: true, margin: "normal" } });
    const clip = { sourceBoard: b, items: [s.getSnapshot().items[b][id]] };
    const [copy] = A.paste(s, b, clip as never, 0, 0);
    expect(s.getSnapshot().docs[docOf(copy)]).toMatchObject({ name: "初稿", page: { landscape: true } });
    expect(new Store(s.doc).getSnapshot()).toEqual(s.getSnapshot());
  });

  const shape = (s: Store, id: string) => fragmentToJSON(Docs.docBody(s, id)!).content!.map((c) => (c.content ?? []).map((n) => `${n.type === "heading" ? "#".repeat(n.attrs!.level) : ""}${n.content?.[0]?.text ?? ""}`).join("|"));

  it("一個標題 1 就是一章；舊的內容會補上章節", () => {
    const { s, b, docOf } = setup();
    const id = docOf(Docs.createDoc(s, b, at, [p("前言"), h(1, "一"), p("甲"), h(2, "節"), h(1, "二")]));
    expect(shape(s, id)).toEqual(["前言", "#一|甲|##節", "#二"]);
    const old = new Y.Map<unknown>();
    old.set("body", fragmentFromJSON({ type: "doc", content: [h(1, "舊稿"), p("字"), h(1, "後")] }));
    s.docs.set("old", old);
    Docs.ensureChapters(s, "old");
    expect(shape(s, "old")).toEqual(["#舊稿|字", "#後"]);
    expect(s.getSnapshot().docs.old.name).toBe("舊稿");
    s.doc.transact(() => expect(normalizeChapters(Docs.docBody(s, "old")!)).toBe(false));
  });

  it("新增、調換章節，可以復原", () => {
    const { s, b, docOf } = setup();
    const id = docOf(Docs.createDoc(s, b, at, [h(1, "一"), p("甲"), h(1, "二"), h(1, "三")]));
    s.undo.stopCapturing();
    Docs.moveChapter(s, id, 0, 3);
    expect(shape(s, id)).toEqual(["#二", "#三", "#一|甲"]);
    s.undo.undo();
    expect(shape(s, id)).toEqual(["#一|甲", "#二", "#三"]);
    Docs.moveChapter(s, id, 2, 0);
    expect(shape(s, id)).toEqual(["#三", "#一|甲", "#二"]);
    Docs.addChapter(s, id);
    expect(shape(s, id)).toEqual(["#三", "#一|甲", "#二", "#"]);
  });

  it("卡片放進第二章；標題最高降到標題 3，不會另起一頁", () => {
    const { s, b, docOf } = setup();
    const id = docOf(Docs.createDoc(s, b, at, [h(1, "一"), h(1, "二"), p("甲")]));
    Docs.insertCards(s, id, 1, 1, [A.createCard(s, "# 卡\n\n字")]);
    expect(shape(s, id)).toEqual(["#一", "#二|###卡|字|甲"]);
    const b2 = docOf(Docs.createDoc(s, b, at, [p("前")]));
    Docs.insertCards(s, b2, 0, 1, [A.createCard(s, "# 卡")]);
    expect(shape(s, b2)).toEqual(["前|###卡"]);
  });

  it("子章節：改名、新增、搬到別章", () => {
    const { s, b, docOf } = setup();
    const id = docOf(Docs.createDoc(s, b, at, [h(1, "一"), p("甲"), h(2, "A"), p("a"), h(2, "B"), h(1, "二"), p("乙"), { type: "heading", attrs: { level: 2 } }]));
    Docs.renameChapter(s, id, 0, 1, " B2 ");
    Docs.renameChapter(s, id, 1, -1, "貳");
    expect(shape(s, id)).toEqual(["#一|甲|##A|a|##B2", "#貳|乙|##"]);
    s.undo.stopCapturing();
    Docs.moveSubchapter(s, id, 0, 0, 1, 0);
    expect(shape(s, id)).toEqual(["#一|甲|##B2", "#貳|乙|##A|a|##"]);
    s.undo.undo();
    Docs.moveSubchapter(s, id, 0, 0, 0, 2);
    expect(shape(s, id)[0]).toBe("#一|甲|##B2|##A|a");
    Docs.moveSubchapter(s, id, 0, 1, 0, 0);
    expect(shape(s, id)[0]).toBe("#一|甲|##A|a|##B2");
    Docs.moveSubchapter(s, id, 0, 1, 0, 2);
    expect(shape(s, id)[0]).toBe("#一|甲|##A|a|##B2");
    // 沒有章名的第一章：改名就補上標題；唯一的子章節搬走，空的章跟著消失
    const b2 = docOf(Docs.createDoc(s, b, at, [h(2, "只有這個"), h(1, "二")]));
    Docs.moveSubchapter(s, b2, 0, 0, 1, 0);
    expect(shape(s, b2)).toEqual(["#二|##只有這個"]);
    const b3 = docOf(Docs.createDoc(s, b, at, [p("前")]));
    Docs.renameChapter(s, b3, 0, -1, "新名");
    expect(shape(s, b3)).toEqual(["#新名|前"]);
  });

  // 每個字佔 1 格、段落多 2 格、分頁記號 1 格
  const pages = (s: Store, id: string) => fragmentToJSON(Docs.docBody(s, id)!).content!.map((c) => (c.content ?? []).map((n) => (n.type === "pageBreak" ? "~" : `${n.type === "heading" ? "#".repeat(n.attrs!.level) : ""}${n.content?.[0]?.text ?? ""}`)).join("|"));
  const br = { type: "pageBreak" };
  const li = (text: string) => ({ type: "listItem", content: [p(text)] });

  it("新增頁面：不加標題，可以加在中間", () => {
    const { s, b, docOf } = setup();
    const make = (...c: JSONContent[]) => docOf(Docs.createDoc(s, b, at, c));
    // 章的內文後面、子章節前面
    const id = make(h(1, "一"), p("甲"), h(2, "A"), p("a"));
    expect(Docs.addPage(s, id, 0, { pages: 2, subs: [1] }, 0, [])).toBe(3);
    expect(pages(s, id)).toEqual(["#一|甲|~||##A|a"]);
    s.undo.stopCapturing();
    expect(Docs.addPage(s, id, 0, { pages: 3, subs: [2] }, 2, [])).toBe(7);
    expect(pages(s, id)).toEqual(["#一|甲|~||##A|a|~|"]);
    s.undo.undo();
    expect(pages(s, id)).toEqual(["#一|甲|~||##A|a"]);
    // 段落跨頁：從中間切開
    const id2 = make(p("一二三四"), p("五"));
    Docs.addPage(s, id2, 0, { pages: 2, subs: [] }, 0, [0, 3, 9]);
    expect(pages(s, id2)).toEqual(["一二|~||~|三四|五"]);
    // 清單切在項目之間
    const id3 = make({ type: "orderedList", attrs: { start: 1 }, content: [li("甲"), li("乙")] });
    Docs.addPage(s, id3, 0, { pages: 2, subs: [] }, 0, [0, 6, 12]);
    const c3 = fragmentToJSON(Docs.docBody(s, id3)!).content![0].content!;
    expect(c3.map((n) => [n.type, n.content?.length ?? 0, n.attrs?.start])).toEqual([["orderedList", 1, 1], ["pageBreak", 0, undefined], ["paragraph", 0, undefined], ["pageBreak", 0, undefined], ["orderedList", 1, 2]]);
  });

  it("刪除頁面", () => {
    const { s, b, docOf } = setup();
    const del = (c: JSONContent[], row: { pages: number; subs: number[] }, page: number, cuts: number[], ch = 0) => {
      const id = docOf(Docs.createDoc(s, b, at, c));
      Docs.deletePage(s, id, ch, row, page, cuts);
      return pages(s, id);
    };
    // 段落跨三頁：中間那頁拿掉，前後接回一段
    expect(del([p("一二三四五六")], { pages: 3, subs: [] }, 1, [0, 3, 5, 8])).toEqual(["一二五六"]);
    // 第一頁，後面還有頁：名稱留著，後面補上來
    expect(del([h(1, "一"), p("甲"), p("乙")], { pages: 2, subs: [] }, 0, [0, 6, 9])).toEqual(["#一|乙"]);
    expect(del([h(1, "一"), p("甲"), br, p("乙")], { pages: 2, subs: [] }, 0, [0, 6, 10])).toEqual(["#一|乙"]);
    expect(del([h(1, "一"), br, p("乙")], { pages: 2, subs: [] }, 0, [0, 3, 7])).toEqual(["#一|乙"]);
    // 空白頁
    expect(del([h(1, "一"), br, p("")].map((n) => (n === br ? n : { ...n, content: (n as JSONContent).content?.filter((t) => t.text) })), { pages: 2, subs: [] }, 1, [0, 3, 6])).toEqual(["#一"]);
    // 分頁記號後面寫了兩頁：刪第一頁，記號留給第二頁
    expect(del([h(1, "一"), br, p("甲"), p("乙")], { pages: 3, subs: [] }, 1, [0, 3, 7, 10])).toEqual(["#一|~|乙"]);
    // 子章節只有一頁：連名稱刪掉
    expect(del([h(1, "一"), p("甲"), h(2, "A"), p("a"), h(2, "B")], { pages: 3, subs: [1, 2] }, 1, [])).toEqual(["#一|甲|##B"]);
    // 章後面有子章節：章名留著
    expect(del([h(1, "一"), p("甲"), h(2, "A")], { pages: 2, subs: [1] }, 0, [])).toEqual(["#一|##A"]);
    expect(del([h(1, "一"), h(2, "A")], { pages: 2, subs: [1] }, 0, [])).toEqual(["#一|##A"]);
    // 章只有一頁：整章
    expect(del([h(1, "一"), h(1, "二"), p("乙")], { pages: 1, subs: [] }, 1 - 1, [], 1)).toEqual(["#一"]);
    expect(del([h(1, "一"), h(1, "二"), p("乙")], { pages: 1, subs: [] }, 0, [])).toEqual(["#二|乙"]);
  });

  it("刪除章節、子章節，可以復原", () => {
    const { s, b, docOf } = setup();
    const id = docOf(Docs.createDoc(s, b, at, [h(1, "一"), p("甲"), h(2, "A"), p("a"), h(2, "B"), h(1, "二")]));
    s.undo.stopCapturing();
    Docs.deleteUnit(s, id, 0, 0);
    expect(pages(s, id)).toEqual(["#一|甲|##B", "#二"]);
    s.undo.undo();
    expect(pages(s, id)).toEqual(["#一|甲|##A|a|##B", "#二"]);
    Docs.deleteUnit(s, id, 0, -1);
    Docs.deleteUnit(s, id, 0, -1);
    expect(pages(s, id)).toEqual(["#"]);
  });

  it("編輯時：章中間出現標題 1 就切開，章名變段落就接回上一章", () => {
    const run = (chapters: JSONContent[]) => {
      const state = EditorState.create({ doc: docSchema.nodeFromJSON({ type: "doc", content: chapters }) });
      return splitChapters(state.tr)?.doc.toJSON().content.map((c: JSONContent) => c.content!.map((n) => n.content![0].text).join("|"));
    };
    const c = (...content: JSONContent[]) => ({ type: "chapter", content });
    expect(run([c(h(1, "一"), p("甲"), h(1, "二"), p("乙"), h(1, "三"))])).toEqual(["一|甲", "二|乙", "三"]);
    expect(run([c(h(1, "一")), c(p("甲")), c(p("乙"), h(1, "二")), c(h(1, "三"))])).toEqual(["一|甲|乙", "二", "三"]);
    expect(run(toChapters([h(1, "一"), p("甲"), h(1, "二")]))).toBeUndefined();
  });

  it("紙張大小", () => {
    expect(pageBox(DEFAULT_PAGE)).toEqual({ w: 794, h: 1123, m: 96, cw: 602, ch: 931 });
    expect(docSize({ ...DEFAULT_PAGE, landscape: true }, [2, 1])).toEqual({ w: 2 * 1123 + 40, h: 2 * 794 + 220 });
  });

  it("移除就是刪除內容，可以復原", () => {
    const { s, b, docOf, md } = setup();
    const id = Docs.createDoc(s, b, at, [h(1, "稿子"), p("內文")]);
    const doc = docOf(id);
    s.undo.stopCapturing();
    A.removeItems(s, b, [id]);
    expect(s.docs.has(doc)).toBe(false);
    s.undo.undo();
    expect(md(id)).toBe("# 稿子\n\n內文");
    s.undo.stopCapturing();
    A.deleteBoard(s, b);
    expect(s.docs.size).toBe(0);
    s.undo.undo();
    expect(md(id)).toContain("內文");
  });

  it("複製貼上是一份新的；剪下貼上是同一份", () => {
    const { s, b, docOf, item, md } = setup();
    const b2 = A.createBoard(s, "B");
    const id = Docs.createDoc(s, b, at, [h(1, "稿子")]);
    const doc = docOf(id);
    const clip = { sourceBoard: b, items: [item(id)] };
    const [copy] = A.paste(s, b, clip, 10, 10);
    expect(docOf(copy)).not.toBe(doc);
    expect(md(copy)).toBe("# 稿子");
    A.removeItems(s, b, [id], true);
    const [moved] = A.paste(s, b2, clip, 0, 0);
    expect(item(moved, b2).docId).toBe(doc);
    const [again] = A.paste(s, b2, clip, 0, 0);
    expect(item(again, b2).docId).not.toBe(doc);
    // 移除其中一份，另一份的內容還在
    A.removeItems(s, b2, [again]);
    expect(s.docs.has(doc)).toBe(true);
  });

  it("卡片放進文件：複製、記住來源、標題接在那一節底下", () => {
    const { s, b, docOf, md, srcs } = setup();
    const c = A.createCard(s, "# 取徑\n\n## 細節\n\n說明");
    const id = Docs.createDoc(s, b, at, [h(1, "第二章"), h(2, "敘事"), p("前言")]);
    Docs.insertCards(s, docOf(id), 0, 2, [c]);
    expect(md(id)).toBe("# 第二章\n\n## 敘事\n\n### 取徑\n\n### 細節\n\n說明\n\n前言");
    expect(srcs(id)).toEqual([null, null, c, c, c, null]);
    A.setCardBody(s, c, "# 改了");
    expect(md(id)).toContain("取徑");
    // 空的文件直接換成卡片的內容，標題不用降
    const empty = Docs.createDoc(s, b, at);
    Docs.insertCards(s, docOf(empty), 0, 0, [A.createCard(s, "# 甲")]);
    expect(md(empty)).toBe("# 甲");
  });

  it("來源標記不會跟著內容進到卡片", () => {
    const frag = fragmentFromJSON({ type: "doc", content: [{ ...p("段落"), attrs: { src: "x" } }] });
    const doc = new Y.Doc();
    doc.getMap("m").set("f", frag);
    expect(frag.toString()).not.toContain("src");
  });

  it("段落拖出去變成有內容的新卡片，不帶來源標記", () => {
    const { s, b } = setup();
    const c = Docs.cardFromBlocks(s, b, [{ ...p("段落"), attrs: { src: "x" } }], at);
    expect(A.cardBody(s, c)!.toString()).toBe("<paragraph>段落</paragraph>");
    expect(s.getSnapshot().cards[c].name).toBe("段落");
  });

  it("讀的順序：同一列由左到右，再往下", () => {
    const r = (x: number, y: number) => ({ x, y, w: 100, h: 100 });
    const spots = { a: r(200, 0), b: r(0, 20), c: r(0, 200) };
    expect(Docs.readingOrder(["c", "a", "b"] as const as unknown as string[], (k) => spots[k as "a"])).toEqual(["b", "a", "c"]);
  });

  it("寫成文件：卡片照順序，區塊標題是標題 1", () => {
    const { s, b, card, opts } = setup();
    const c2 = card("# 乙", 300, 0);
    const c1 = card("# 甲\n\n內容", 0, 10);
    const sec = A.addItem(s, b, { type: "section", title: "回顧", x: -10, y: 300, w: 400, h: 300 }).id;
    const c3 = card("# 丙", 0, 350);
    const inside = (id: string) => (id === sec ? [c3] : []);
    const out = Docs.writeUp(s, b, [c2, c1, sec, c3], { ...opts, inside });
    const id = Docs.createDoc(s, b, at, out);
    expect(fragmentToMarkdown(Docs.docBody(s, (s.getSnapshot().items[b][id] as DocItem).docId)!).trim()).toBe("# 甲\n\n內容\n\n# 乙\n\n# 回顧\n\n## 丙");
  });

  it("寫成文件：心智圖前三層是標題，更深的是清單", () => {
    const { s, b, opts, md } = setup();
    const node = (text: string, parent?: string) => {
      const id = parent ? A.addMindNode(s, b, { parent }) : A.addItem(s, b, { type: "node", text, x: 0, y: 0, w: 100, h: null }).id;
      A.updateItem(s, b, id, { text } as never);
      return id;
    };
    const root = node("題目");
    const a = node("一", root);
    const aa = node("一之一", a);
    const deep = node("深", aa);
    node("更深", deep);
    node("二", root);
    const id = Docs.createDoc(s, b, at, Docs.writeUp(s, b, [a], opts));
    expect(md(id)).toBe("# 題目\n\n## 一\n\n### 一之一\n\n- 深\n  - 更深\n\n## 二");
  });

  it("空的卡片略過；全部都是空的就沒有內容", () => {
    const { s, b, opts } = setup();
    const id = A.addItem(s, b, { type: "card", cardId: A.createCard(s), x: 0, y: 0, w: 200, h: null }).id;
    expect(Docs.writeUp(s, b, [id], opts)).toEqual([]);
  });

  it("字數", () => {
    const { s, b, docOf } = setup();
    const id = Docs.createDoc(s, b, at, [p("敘事 narrative 分析，Riessman 2008。")]);
    expect(Docs.wordCount(s, docOf(id))).toBe(7);
  });
});
