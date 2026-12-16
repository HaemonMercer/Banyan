import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { xmlText } from "./xml";
import { slideText, toSlide } from "./slides/cards";
import { blankSlides, SlideFile, titleOf, shapesOf } from "./slides/file";
import { fromWord, toWord, type CardEnv } from "./word/cards";
import { blankWord, plain, WordFile } from "./word/file";
import type { PageSetup } from "./word/schema";
import { Zip } from "./zip";

const png = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
const env: CardEnv = { picture: async (id) => (id === "pic" ? { blob: png, w: 400, h: 200 } : null), cardName: (id) => (id === "c1" ? "另一張" : ""), mediaName: () => "說明.pdf" };
const text = (t: string, ...marks: string[]): JSONContent => ({ type: "text", text: t, ...(marks.length && { marks: marks.map((type) => ({ type })) }) });
const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const li = (...content: JSONContent[]): JSONContent => ({ type: "listItem", content });

const CARD: JSONContent[] = [
  { type: "heading", attrs: { level: 2 }, content: [text("離開與回來")] },
  p(text("為什麼"), text("離開", "bold"), { type: "cardLink", attrs: { id: "c1" } }),
  { type: "bulletList", content: [li(p(text("一")), { type: "bulletList", content: [li(p(text("一之一")))] }), li(p(text("二")))] },
  { type: "blockquote", content: [p(text("引"))] },
  p({ type: "text", text: "網站", marks: [{ type: "link", attrs: { href: "https://example.com/" } }] }),
  { type: "image", attrs: { media: "pic" } },
  { type: "image", attrs: { media: "x" } },
];

describe("卡片 ↔ Word", () => {
  it("卡片的內容用檔案的樣式寫進去，存檔後讀得回來", async () => {
    const f = await WordFile.open(await blankWord());
    const page = JSON.parse(f.doc.child(0).attrs.page as string) as PageSetup;
    const made = await toWord(f, CARD, page, env);
    expect(made.map(plain)).toEqual(["離開與回來", "為什麼離開另一張", "一", "一之一", "二", "引", "網站", "", "說明.pdf"]);
    const s = f.look.styles;
    expect(s.heading(made[0].attrs.ppr)).toBe(2);
    expect(made.slice(2, 5).map((n) => [s.paraOf(n.attrs.ppr).p.num, s.paraOf(n.attrs.ppr).p.lvl ?? 0])).toEqual([["1", 0], ["1", 1], ["1", 0]]);
    expect(s.paraOf(made[5].attrs.ppr).p.style).toBe("Quote");
    const doc = f.doc.type.create(null, [f.doc.child(0).copy(f.doc.child(0).content.append(f.doc.type.schema.nodes.section.create(null, made).content))]);
    const out = await f.save(doc);
    const g = await WordFile.open(out);
    expect(g.doc.child(0).childCount).toBe(made.length + 1);
    const z = await Zip.read(await out.arrayBuffer());
    expect(await z.text("word/_rels/document.xml.rels")).toContain('Target="https://example.com/" TargetMode="External"');
    expect(z.names().some((n) => /media\/banyan1\.png/.test(n))).toBe(true);
    // 沒有 Banyan 的東西
    expect(await z.text("word/document.xml")).not.toMatch(/c1|data-/);
  });

  it("段落變回卡片", async () => {
    const f = await WordFile.open(await blankWord());
    const page = JSON.parse(f.doc.child(0).attrs.page as string) as PageSetup;
    const made = await toWord(f, CARD.slice(0, 5), page, env);
    const back = (await Promise.all(made.map((n) => fromWord(f, n, async () => null)))).flat();
    expect(back[0]).toEqual({ type: "heading", attrs: { level: 2 }, content: [text("離開與回來")] });
    expect(back[1].content![1]).toEqual(text("離開", "bold"));
    expect(back[2]).toEqual({ type: "bulletList", content: [li(p(text("一")))] });
    expect(back[5]).toEqual({ type: "blockquote", content: [p(text("引"))] });
    expect(back[6].content![0].marks).toEqual([{ type: "link", attrs: { href: "https://example.com/" } }]);
  });
});

describe("卡片 → 投影片", () => {
  it("名字是標題，清單是重點，圖片在旁邊", async () => {
    const f = await SlideFile.open(await blankSlides());
    const s = await toSlide(f, f.deck.slides[0], "離開與回來", CARD, env);
    expect(titleOf(s)).toBe("離開與回來");
    expect(slideText(s)[1]).toEqual(["為什麼離開另一張", "一", "一之一", "二", "引", "網站"]);
    expect(shapesOf(s.root).filter(({ e }) => e.name === "p:pic")).toHaveLength(1);
    const g = await SlideFile.open(await f.save({ slides: [...f.deck.slides, s] }));
    expect(titleOf(g.deck.slides[1])).toBe("離開與回來");
    expect(g.layoutOf(g.deck.slides[1])!.name).toBe("兩個內容");
    expect(xmlText(g.deck.slides[1].root)).toContain('lvl="1"');
  });
});

describe("講稿", () => {
  it("沒有講稿的簡報加上去，再改一行，其他行照舊", async () => {
    const f = await SlideFile.open(await blankSlides());
    const a = f.deck.slides[0];
    const out = await f.save({ slides: [{ ...a, notes: "第一行\n第二行" }, { ...f.copy(a), notes: "另一張" }] });
    const g = await SlideFile.open(out);
    expect(g.deck.slides.map((s) => s.notes)).toEqual(["第一行\n第二行", "另一張"]);
    const z = await Zip.read(await out.arrayBuffer());
    expect(z.names().filter((n) => /notesMaster\d+\.xml$/.test(n))).toHaveLength(1);
    const pres = (await z.text("ppt/presentation.xml"))!;
    expect(pres.indexOf("notesMasterIdLst")).toBeLessThan(pres.indexOf("sldIdLst"));
    expect((await z.text("[Content_Types].xml"))!.match(/notesSlide\+xml/g)).toHaveLength(2);
    const h = await SlideFile.open(await g.save({ slides: g.deck.slides.map((s, i) => (i ? s : { ...s, notes: "第一行\n改過\n多一行" })) }));
    expect(h.deck.slides.map((s) => s.notes)).toEqual(["第一行\n改過\n多一行", "另一張"]);
    // 再製的投影片帶著講稿，刪掉投影片時講稿一起拿掉
    const k = await g.save({ slides: [g.copy(g.deck.slides[0])] });
    expect((await SlideFile.open(k)).deck.slides.map((s) => s.notes)).toEqual(["第一行\n第二行"]);
    expect((await Zip.read(await k.arrayBuffer())).names().filter((n) => /notesSlides\/notesSlide/.test(n))).toHaveLength(1);
  });
});
