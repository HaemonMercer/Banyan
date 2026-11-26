// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { embedPages } from "../editor/embed";
import { findQuote, cleanQuote, quoteRanges, placeOf } from "./annotate";
import { citeRemark, remarkTitle, setCiteLibrary, suggestAnnotations, suggestCites } from "./citeRef";
import {
  addAnnotation,
  addItems,
  attachmentOfFile,
  blankItem,
  emptyLibrary,
  isAnnotation,
  itemNote,
  matches,
  parseLibrary,
  removeAnnotation,
  serializeLibrary,
  updateAnnotation,
  type Item,
  type Library,
} from "./model";
import { emptyBoard, parseBoard, placeAnnots, serializeBoard } from "../desk/board";

function libWith(p: Partial<Item>): Library {
  return addItems(emptyLibrary(), [{ ...blankItem("article", 1), ...p }], 1);
}

describe("Drawer 的標註", () => {
  it("新增的標註編號 a1、a2…，刪掉的編號不再使用；和備註分開編號", () => {
    let lib = libWith({ id: "x", key: "k" });
    const one = addAnnotation(lib, "x", { att: "att1", quote: "Hello", color: "green", page: "3" }, 5);
    expect(one.id).toBe("a1");
    lib = addAnnotation(one.lib, "x", { att: "att1" }).lib;
    lib = removeAnnotation(lib, "x", "a2");
    expect(addAnnotation(lib, "x", { att: "att1" }).id).toBe("a3");
    const a = lib.items[0].annotations[0];
    expect(a).toMatchObject({ id: "a1", quote: "Hello", color: "green", page: "3", att: "att1", text: "" });
    expect(isAnnotation(a)).toBe(true);
    expect(lib.items[0].remarks).toEqual([]);
    expect(addAnnotation(lib, "nobody", { att: "" }).id).toBe("");
  });

  it("改評論、顏色；找備註或標註", () => {
    let lib = addAnnotation(libWith({ id: "x", key: "k" }), "x", { att: "a" }).lib;
    lib = updateAnnotation(lib, "x", "a1", { text: "Nice", color: "blue" }, 9);
    expect(lib.items[0].annotations[0]).toMatchObject({ text: "Nice", color: "blue", modified: 9 });
    expect(updateAnnotation(lib, "x", "a7", { text: "?" })).toBe(lib);
    expect(itemNote(lib.items[0], "A1")?.id).toBe("a1");
    expect(itemNote(lib.items[0], "r1")).toBeUndefined();
  });

  it("存檔再讀回來；壞掉的標註略過、不認得的顏色換成黃色", () => {
    const lib = addAnnotation(libWith({ id: "x", key: "k" }), "x", { att: "a", quote: "Q", ch: 2 }).lib;
    const back = parseLibrary(serializeLibrary(lib));
    expect(back.items[0].annotations).toEqual(lib.items[0].annotations);
    expect(back.items[0].annoSeq).toBe(1);
    const hand = parseLibrary(
      JSON.stringify({ items: [{ id: "x", key: "k", annotations: [{ id: "a4", quote: "q", color: "teal" }, { id: "r1" }, { id: "a4" }, 3] }] }),
    );
    expect(hand.items[0].annotations).toHaveLength(1);
    expect(hand.items[0].annotations[0].color).toBe("yellow");
    expect(addAnnotation(hand, "x", { att: "" }).id).toBe("a5");
    expect(parseLibrary(JSON.stringify({ items: [{ id: "x" }] })).items[0].annotations).toEqual([]);
  });

  it("搜尋條目時也找標註的原文與評論", () => {
    const lib = addAnnotation(libWith({ id: "x", key: "k" }), "x", { att: "a", quote: "entropy grows", text: "see ch. 2" }).lib;
    expect(matches(lib.items[0], "entropy")).toBe(true);
    expect(matches(lib.items[0], "ch. 2")).toBe(true);
  });

  it("檔案庫的檔案連到哪個條目的附件", () => {
    const lib = libWith({ id: "x", key: "k", attachments: [{ id: "att", name: "p.pdf", src: "media/p.pdf", kind: "file", added: 0, file: "F1" }] });
    expect(attachmentOfFile(lib, "F1")?.att.id).toBe("att");
    expect(attachmentOfFile(lib, "F2")).toBeNull();
  });
});

describe("在預覽裡找原文", () => {
  it("空白、換行、大小寫不計較", () => {
    const text = "The  quick\nbrown fox";
    expect(findQuote(text, "quick brown")).toEqual({ start: 5, end: 16 });
    expect(text.slice(5, 16)).toBe("quick\nbrown");
    expect(findQuote(text, "QUICK   BROWN fox")).toEqual({ start: 5, end: 20 });
    expect(findQuote(text, "lazy dog")).toBeNull();
    expect(findQuote(text, "  ")).toBeNull();
  });

  it("選取的文字整理成原文", () => {
    expect(cleanQuote("  one  two\r\n\r\n  three  ")).toBe("one two\nthree");
  });

  it("DOM 範圍可以跨好幾個元素，按鈕、頁碼不算", () => {
    const root = document.createElement("div");
    root.innerHTML = `<div class="dr-pv-slide" data-anno-page="Slide 2"><span class="dr-pv-num">2</span><p>Alpha <b>beta</b></p><p>gamma</p></div>`;
    const [r, none] = quoteRanges(root, ["beta gamma", "nothing"]);
    expect(none).toBeNull();
    expect(r?.toString()).toBe("betagamma");
    expect(quoteRanges(root, ["2Alpha"])[0]).toBeNull();
    const br = document.createElement("div");
    br.innerHTML = "<p>one<br>two</p>";
    expect(quoteRanges(br, ["one\ntwo"])[0]?.toString()).toBe("onetwo");
    expect(quoteRanges(br, ["onetwo"])[0]).toBeNull();
    expect(placeOf(root.querySelector("b")!.firstChild)).toEqual({ page: "Slide 2" });
    const ch = document.createElement("div");
    ch.dataset.annoPage = "Chapter 1";
    ch.dataset.annoCh = "0";
    ch.textContent = "x";
    expect(placeOf(ch.firstChild)).toEqual({ page: "Chapter 1", ch: 0 });
  });
});

describe("在其他地方引用、嵌入標註", () => {
  afterEach(() => setCiteLibrary([]));
  const setup = () => {
    let lib = libWith({ id: "x", key: "smith2020", title: "Deep", creators: [{ family: "Smith", given: "J", role: "author" }], date: "2020" });
    lib = addAnnotation(lib, "x", { att: "a", quote: "Signals are sparse", text: "Key claim", page: "12", color: "red" }, 10).lib;
    setCiteLibrary(lib.items);
    return lib;
  };

  it("[[@引用鍵#a1]] 找得到標註，滑過顯示原文與評論", () => {
    setup();
    const rm = citeRemark("@smith2020#a1");
    expect(rm && isAnnotation(rm.remark)).toBe(true);
    const title = remarkTitle(rm!.item, rm!.remark);
    expect(title.split("\n").slice(0, 2)).toEqual(["“Signals are sparse”", "Key claim"]);
  });

  it("建議清單：引用鍵# 列出標註；只找標註", () => {
    setup();
    expect(suggestCites("smith2020#").map((s) => s.key)).toEqual(["smith2020#a1"]);
    expect(suggestCites("sparse").some((s) => s.key === "smith2020#a1" && s.detail.startsWith("Annotation"))).toBe(true);
    expect(suggestAnnotations("").map((s) => s.key)).toEqual(["smith2020#a1"]);
    expect(suggestAnnotations("smith claim")).toHaveLength(1);
    expect(suggestAnnotations("gravity")).toHaveLength(0);
  });

  it("![[@引用鍵#a1]] 顯示劃記顏色的原文與評論", () => {
    setup();
    const html = embedPages("<p>![[@smith2020#a1]]</p>");
    const t = document.createElement("template");
    t.innerHTML = html;
    const box = t.content.querySelector(".anno-embed");
    expect(box).not.toBeNull();
    expect(box!.querySelector(".anno-quote.anno-red")?.textContent).toBe("Signals are sparse");
    expect(box!.querySelector(".anno-comment")?.textContent).toContain("Key claim");
    expect(box!.querySelector(".remark-ref")?.textContent).toBe("(Smith, 2020, p. 12)");
  });
});

describe("白板上的標註卡片", () => {
  it("放在既有內容右邊、不重複，存檔讀回來", () => {
    let b = emptyBoard();
    const first = placeAnnots(b, ["@k#a1", "@k#a2"]);
    b = first.board;
    expect(b.cards.map((c) => c.ref)).toEqual([
      { kind: "annot", name: "@k#a1" },
      { kind: "annot", name: "@k#a2" },
    ]);
    expect(b.cards[1].y).toBeGreaterThan(b.cards[0].y);
    const again = placeAnnots(b, ["@K#A1", "@k#a3"]);
    expect(again.ids[0]).toBe(first.ids[0]);
    expect(again.board.cards).toHaveLength(3);
    expect(again.board.cards[2].x).toBeGreaterThan(b.cards[0].x);
    const back = parseBoard(serializeBoard(again.board));
    expect(back.cards.map((c) => c.ref)).toEqual(again.board.cards.map((c) => c.ref));
    // 名稱不是標註的略過
    expect(parseBoard(JSON.stringify({ cards: [{ id: "c", ref: { kind: "annot", name: "@k#r1" }, x: 0, y: 0, w: 100 }] })).cards).toHaveLength(0);
  });
});
