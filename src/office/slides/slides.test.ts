import { describe, expect, it } from "vitest";
import { Zip } from "../zip";
import { child, els, parseBit, xmlText } from "../xml";
import { addRelTo, addShape, blankSlides, boxOf, editShape, figure, isHidden, picture, setBox, setHidden, shapeAt, shapesOf, SlideFile, textBox, titleOf, type Deck } from "./file";
import { colorOf } from "./style";
import { bullets, changeSlideRun, readText, TextStyle, textSchema, writeText } from "./text";

const open = async () => SlideFile.open(await blankSlides());
const bytes = async (b: Blob) => Zip.read(await b.arrayBuffer());

function type(f: SlideFile, d: Deck, i: number, id: string, text: string): Deck {
  const s = d.slides[i];
  const e = shapeAt(s.root, id)!;
  const l = f.layoutOf(s);
  const tx = child(e, "p:txBody")!;
  const schema = textSchema(new TextStyle({ theme: l!.master.theme, map: l!.master.map }, e, tx, l));
  const { doc, from } = readText(tx, schema);
  const next = doc.type.create(null, [doc.child(0).type.create(doc.child(0).attrs, schema.text(text))]);
  const root = editShape(s.root, id, (x) => ({ name: x.name, attrs: x.attrs, kids: x.kids.map((k) => (k === tx ? writeText(tx, next, from) : k)) }));
  return { slides: d.slides.map((x, n) => (n === i ? { ...x, root } : x)) };
}

describe("PowerPoint 讀寫", () => {
  it("空白簡報：一張標題投影片，位置從版面配置來", async () => {
    const f = await open();
    expect([f.w, f.h, f.deck.slides.length]).toEqual([1280, 720, 1]);
    const s = f.deck.slides[0];
    expect(shapesOf(s.root)).toHaveLength(2);
    expect(boxOf(shapesOf(s.root)[0].e, f.layoutOf(s))).toMatchObject({ x: 160, w: 960 });
    expect([...f.layouts.values()].map((l) => l.name)).toEqual(["標題投影片", "標題及內容", "兩個內容", "只有標題", "空白"]);
  });

  it("改字、移動後，其他部分的位元組不變", async () => {
    const f = await open();
    const id = shapesOf(f.deck.slides[0].root)[0].id;
    let d = type(f, f.deck, 0, id, "研究 <架構>");
    d = { slides: d.slides.map((s) => ({ ...s, root: editShape(s.root, id, (e) => setBox(e, { x: 10, y: 20, w: 300, h: 100 })) })) };
    const out = await f.save(d);
    const g = await SlideFile.open(out);
    expect(titleOf(g.deck.slides[0])).toBe("研究 <架構>");
    expect(boxOf(shapeAt(g.deck.slides[0].root, id)!, g.layoutOf(g.deck.slides[0]))).toMatchObject({ x: 10, y: 20, w: 300, h: 100 });
    const b = await bytes(out);
    for (const n of f.pkg.zip.names()) if (n !== "ppt/slides/slide1.xml") expect(b.packed(n), n).toEqual(f.pkg.zip.packed(n));
  });

  it("新增、再製、刪除、調換投影片", async () => {
    const f = await open();
    const layouts = [...f.layouts.keys()];
    const a = f.deck.slides[0];
    const b = f.blank(layouts[1]);
    const g = await SlideFile.open(await f.save({ slides: [b, a, f.copy(a), setHidden(f.copy(a), true)] }));
    expect(g.deck.slides).toHaveLength(4);
    expect(g.layoutOf(g.deck.slides[0])!.name).toBe("標題及內容");
    expect(g.deck.slides.map(isHidden)).toEqual([false, false, false, true]);
    const out = await g.save({ slides: g.deck.slides.slice(2) });
    const z = await bytes(out);
    expect(z.names().filter((n) => /slides\/slide/.test(n))).toHaveLength(2);
    const types = await z.text("[Content_Types].xml");
    expect(types!.match(/slide\+xml/g)).toHaveLength(2);
    expect((await SlideFile.open(out)).deck.slides).toHaveLength(2);
  });

  it("同一份檔案存兩次：新投影片的名字一樣，不會多出來", async () => {
    const f = await open();
    const d = { slides: [...f.deck.slides, f.copy(f.deck.slides[0])] };
    const one = await bytes(await f.save(d));
    const two = await bytes(await f.save(d));
    expect(two.names()).toEqual(one.names());
  });

  it("加文字方塊、圖形、圖片", async () => {
    const f = await open();
    let s = f.deck.slides[0];
    s = { ...s, root: addShape(s.root, textBox({ x: 0, y: 0, w: 200, h: 40 })).root };
    s = { ...s, root: addShape(s.root, figure({ x: 0, y: 0, w: 50, h: 50 }, "ellipse")).root };
    const name = await f.pkg.addImage("ppt", new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));
    const r = addRelTo(s, "image", name);
    s = { ...r.slide, root: addShape(r.slide.root, picture({ x: 0, y: 0, w: 50, h: 50 }, r.id)).root };
    const z = await bytes(await f.save({ slides: [s] }));
    expect(await z.bytes(name)).toEqual(new Uint8Array([1, 2, 3]));
    const g = await SlideFile.open(await f.save({ slides: [s] }));
    expect(shapesOf(g.deck.slides[0].root)).toHaveLength(5);
    expect(g.deck.slides[0].rels.find((x) => x.id === r.id)?.target).toBe(name);
  });

  it("沒改過的段落用原本的節點；格式只改要改的", async () => {
    const tx = parseBit('<p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>A</a:t></a:r></a:p><a:p><a:fld id="{1}" type="slidenum"><a:rPr/><a:t>3</a:t></a:fld></a:p></p:txBody>');
    const schema = textSchema(new TextStyle({ theme: { colors: {}, fonts: { major: { latin: "", ea: "" }, minor: { latin: "", ea: "" } } }, map: {} }, undefined, tx, undefined));
    const { doc, from } = readText(tx, schema);
    expect(els(writeText(tx, doc, from), "a:p")).toEqual(els(tx, "a:p"));
    expect(changeSlideRun('<a:rPr lang="en-US" kern="0"><a:latin typeface="X"/></a:rPr>', { b: true, color: "#ff0000" })).toBe('<a:rPr lang="en-US" kern="0" b="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:latin typeface="X"/></a:rPr>');
  });

  it("佈景顏色與編號", () => {
    const c = { theme: { colors: { accent1: "808080" }, fonts: { major: { latin: "", ea: "" }, minor: { latin: "", ea: "" } } }, map: {} };
    expect(colorOf(parseBit('<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill>'), c)).toBe("rgba(64,64,64,1)");
    const n = { p: { bu: { auto: "arabicPeriod", start: 1 } }, lvl: 0, empty: false };
    expect(bullets([n, n, { p: { bu: { char: "•" } }, lvl: 1, empty: false }, n])).toEqual(["1.", "2.", "•", "3."]);
    expect(xmlText(parseBit("<a><b/></a>"))).toBe("<a><b/></a>");
  });
});
