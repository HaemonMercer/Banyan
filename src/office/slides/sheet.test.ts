import { describe, expect, it } from "vitest";
import { attr, child, els, parseBit, textOf } from "../xml";
import { Zip } from "../zip";
import { addRelTo, addShape, blankSlides, boxOf, editShape, figure, fillText, picture, setBox, shapesOf, SlideFile, type Deck, type Slide } from "./file";
import { markOf } from "./mark";
import { changeTop, copyPlan, named } from "./plan";
import { dress, drifted, driftOf, pack } from "./sheet";
import { layOut } from "./cards";
import type { Look } from "./theme";

const custom = { name: "論文紫", bg: "F7F5FB", text: "2C2440", bg2: "E8E4F1", text2: "5B4F78", accents: ["7A5FB0", "337EA9", "D9730D", "CB912F", "448361", "C14C8A"], major: ["Arial", "思源黑體"] as [string, string], minor: ["Calibri", "微軟正黑體"] as [string, string] };
const open = async (w?: number, h?: number) => SlideFile.open(await blankSlides(w, h));
const typed = (s: Slide, n: number, text: string): Slide => ({ ...s, root: editShape(s.root, shapesOf(s.root)[n].id, (e) => fillText(e, [parseBit(`<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`)])) });
const texts = (s: Slide) => shapesOf(s.root).map(({ e }) => textOf(child(e, "p:txBody")!));
const topOf = (f: SlideFile) => [...f.layouts.values()][0].master;
const names = (f: SlideFile) => [...f.layouts.values()].map((l) => l.name);
const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

/** 改過主題（標題粗體、右上角的標誌、左邊的直條）和一個版面的簡報 */
async function source(w?: number, h?: number) {
  const f = await open(w, h);
  const m = topOf(f);
  const bold = changeTop(m.root, shapesOf(m.root)[0].id, 0, { b: true, size: 50 });
  const { slide, id } = addRelTo({ ...f.asSlide(m.part)!, root: bold }, "image", await f.pkg.addImage("ppt", png));
  let root = addShape(slide.root, picture({ x: f.w - 140, y: 30, w: 100, h: 100 }, id)).root;
  root = addShape(root, figure({ x: 0, y: 0, w: 20, h: f.h }, "rect")).root;
  const deck: Deck = { slides: f.deck.slides, tops: [{ part: m.part, root, rels: slide.rels }] };
  const plans = f.allPlans(deck);
  deck.plans = [plans[0], named({ ...plans[1], root: editShape(plans[1].root, shapesOf(plans[1].root)[1].id, (e) => setBox(e, { x: 100, y: 300, w: 500, h: 300 })) }, "重點"), plans[2]];
  f.show(deck);
  return { f, deck, part: m.part };
}
async function sheetOf(s: Awaited<ReturnType<typeof source>>) {
  const p = await pack(s.f, s.deck, s.part, custom);
  const look: Look = { id: "T", custom: { ...custom, sheet: "a".repeat(64), layouts: p.layouts } };
  return { p, look, sheet: await SlideFile.open(p.blob) };
}

describe("我的主題連版面一起存", () => {
  it("主題檔：沒有投影片，有版面、裝飾、圖片和顏色；不帶別的東西", async () => {
    const { p, sheet } = await sheetOf(await source());
    expect([p.layouts, sheet.deck.slides.length, names(sheet)]).toEqual([3, 0, ["標題投影片", "重點", "兩個內容"]]);
    expect(topOf(sheet).theme.colors.accent1).toBe("7A5FB0");
    expect(shapesOf(topOf(sheet).root)).toHaveLength(4);
    const z = Zip.read(await p.blob.arrayBuffer()).names();
    expect(z.filter((n) => /media\//.test(n))).toHaveLength(1);
    expect(z.filter((n) => /slideLayout\d+\.xml$/.test(n))).toHaveLength(3);
    expect(z.filter((n) => /slides\//.test(n))).toEqual([]);
  });

  it("換主題：照名字、照框對版面，對不到的留著；沒有用的舊版面拿掉；存了再打開都在", async () => {
    const { sheet, look } = await sheetOf(await source());
    const f = await open();
    const L = [...f.layouts.keys()];
    const slides = [typed(f.blank(L[0]), 0, "封面"), typed(typed(f.blank(L[1]), 0, "題"), 1, "文"), typed(f.blank(L[3]), 0, "只有題")];
    const deck: Deck = { slides };
    const r = (await dress(f, sheet))(deck, look, topOf(f).part);
    expect([r.moved, r.kept, deck.slides === slides, f.layouts.size]).toEqual([2, 1, true, 5]);
    f.show(r.change);
    // 「標題及內容」沒有同名的，照框對到「重點」
    expect(r.change.slides.map((s) => f.layoutOf(s)!.name)).toEqual(["標題投影片", "重點", "只有標題"]);
    expect(boxOf(shapesOf(r.change.slides[1].root)[1].e, f.layoutOf(r.change.slides[1]))).toMatchObject({ x: 100, y: 300, w: 500 });
    const blob = await f.save(r.change);
    const g = await SlideFile.open(blob);
    expect(names(g)).toEqual(["標題投影片", "重點", "兩個內容", "只有標題"]);
    expect(g.deck.slides.map(texts)).toEqual([["封面", ""], ["題", "文"], ["只有題"]]);
    expect([g.deck.look?.id, g.deck.look?.custom?.layouts, topOf(g).theme.colors.accent1]).toEqual(["T", 3, "7A5FB0"]);
    const pic = topOf(g).rels.find((x) => x.type === "image")!.target;
    expect(await g.pkg.imageBlob(pic)).not.toBeNull();
    // 剛換好不算改過，重新打開也是
    expect([drifted(driftOf(f, r.change)), drifted(driftOf(g, g.deck))]).toEqual([false, false]);

    // 再換一個沒有圖片的主題：之前的圖片不留在檔案裡
    const plain = await open();
    const q = await pack(plain, plain.deck, topOf(plain).part, custom);
    const again = (await dress(g, await SlideFile.open(q.blob)))(g.deck, { id: "U", custom }, topOf(g).part);
    expect(again.kept).toBe(0);
    const z = Zip.read(await (await g.save(again.change)).arrayBuffer());
    expect(z.names().filter((n) => /media\//.test(n))).toEqual([]);

    // 換了又復原：搬進來的圖片不留，原本的還在
    const h = await SlideFile.open(blob);
    await dress(h, sheet);
    const back = Zip.read(await (await h.save(h.deck)).arrayBuffer());
    expect(back.names().filter((n) => /media\//.test(n))).toEqual([pic]);
  });

  it("改過了看得出來；更新時換掉改過的，自己加的留著", async () => {
    const { sheet, look } = await sheetOf(await source());
    const f = await open();
    const use = await dress(f, sheet);
    const part = topOf(f).part;
    const a = use({ slides: [f.blank([...f.layouts.keys()][1])] }, look, part).change;
    f.show(a);
    const mine = copyPlan(f, a.plans![2], a.plans!);
    const b: Deck = { ...a, plans: [a.plans![0], { ...a.plans![1], root: editShape(a.plans![1].root, shapesOf(a.plans![1].root)[0].id, (e) => setBox(e, { x: 9, y: 9, w: 9, h: 9 })) }, mine], slides: [...a.slides, f.blank(mine.part)] };
    f.show(b);
    b.slides[1] = f.blank(mine.part);
    expect(markOf(mine.root)).toBeNull();
    expect(driftOf(f, b)).toEqual({ changed: 1, added: 1, gone: 1, top: false });
    const g = await SlideFile.open(await f.save(b));
    expect(driftOf(g, g.deck)).toEqual({ changed: 1, added: 1, gone: 1, top: false });
    const r = use(b, look, part);
    expect([r.moved, r.kept]).toEqual([1, 1]);
    f.show(r.change);
    expect(names(f)).toEqual(["標題投影片", "重點", "兩個內容", "兩個內容 2"]);
    expect(drifted(driftOf(f, r.change))).toBe(false);
    // 改名的版面還是認得
    const ren = { ...r.change, plans: r.change.plans!.map((p, i) => (i === 1 ? named(p, "別的名字") : p)) };
    const s = use(ren, { ...look, id: "另一個" }, part);
    f.show(s.change);
    expect(f.layoutOf(s.change.slides[0])!.name).toBe("重點");
  });

  it("存起來之後不算改過", async () => {
    const s = await source();
    const { p, look } = await sheetOf(s);
    const d = { ...s.deck, ...p.mark(s.deck), look };
    s.f.show(d);
    expect(driftOf(s.f, d)).toEqual({ changed: 0, added: 0, gone: 0, top: false });
    const g = await SlideFile.open(await s.f.save(d));
    expect(drifted(driftOf(g, g.deck))).toBe(false);
  });

  it("4:3 的簡報：位置照比例，標誌不變形、直條還是貼著左邊", async () => {
    const { sheet, look } = await sheetOf(await source());
    const f = await open(960, 720);
    const r = (await dress(f, sheet))(f.deck, look, topOf(f).part);
    f.show(r.change);
    const [title, , logo, bar] = shapesOf(topOf(f).root).map(({ e }) => boxOf(e, undefined));
    expect([title.x, title.w].map(Math.round)).toEqual([66, 828]);
    expect(logo.w).toBeCloseTo(logo.h, 1);
    expect(logo.x + logo.w / 2).toBeCloseTo(1190 * 0.75, 0);
    expect([bar.x, bar.h]).toEqual([0, 720]);
    const g = await SlideFile.open(await f.save(r.change));
    expect([g.w, g.h]).toEqual([960, 720]);
  });

  it("有兩組母片的檔案：換了之後變成一組", async () => {
    // 把同一組母片再登記一次，做出第二組
    const z = Zip.read(await (await blankSlides()).arrayBuffer());
    const t = async (n: string) => (await z.text(n))!;
    const add = new Map<string, string>([
      ["ppt/slideMasters/slideMaster2.xml", (await t("ppt/slideMasters/slideMaster1.xml")).replace(/<p:sldLayoutId id="\d+" r:id="rId[2-5]"\/>/g, "").replace("2147483649", "2147483700")],
      ["ppt/slideMasters/_rels/slideMaster2.xml.rels", (await t("ppt/slideMasters/_rels/slideMaster1.xml.rels")).replace(/<Relationship [^>]*slideLayout[2-5]\.xml"\/>/g, "").replace("slideLayout1.xml", "slideLayout9.xml").replace("theme1.xml", "theme2.xml")],
      ["ppt/slideLayouts/slideLayout9.xml", (await t("ppt/slideLayouts/slideLayout4.xml")).replace("只有標題", "第二組")],
      ["ppt/slideLayouts/_rels/slideLayout9.xml.rels", (await t("ppt/slideLayouts/_rels/slideLayout4.xml.rels")).replace("slideMaster1", "slideMaster2")],
      ["ppt/theme/theme2.xml", await t("ppt/theme/theme1.xml")],
      ["ppt/presentation.xml", (await t("ppt/presentation.xml")).replace("</p:sldMasterIdLst>", '<p:sldMasterId id="2147483690" r:id="rId99"/></p:sldMasterIdLst>')],
      ["ppt/_rels/presentation.xml.rels", (await t("ppt/_rels/presentation.xml.rels")).replace("</Relationships>", '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster2.xml"/></Relationships>')],
    ]);
    const f = await SlideFile.open(await (await z.write(add, "application/zip")).arrayBuffer());
    const two = [...f.layouts.values()].find((l) => l.name === "第二組")!;
    expect(two.master.part).toBe("ppt/slideMasters/slideMaster2.xml");
    const { sheet, look } = await sheetOf(await source());
    const r = (await dress(f, sheet))({ slides: [f.blank(two.part), f.deck.slides[0]] }, look, topOf(f).part);
    f.show(r.change);
    expect(r.kept).toBe(1);
    const out = await f.save(r.change);
    const o = Zip.read(await out.arrayBuffer());
    expect(o.names().filter((n) => /slideMaster\d|theme\d/.test(n)).sort()).toEqual(["ppt/slideMasters/_rels/slideMaster1.xml.rels", "ppt/slideMasters/slideMaster1.xml", "ppt/theme/theme1.xml"]);
    const pres = parseBit((await o.text("ppt/presentation.xml"))!);
    expect(els(child(pres, "p:sldMasterIdLst")).map((x) => attr(x, "id"))).toEqual(["2147483648"]);
    expect(await o.text("[Content_Types].xml")).not.toMatch(/slideMaster2|theme2/);
    const g = await SlideFile.open(out);
    expect(g.deck.slides.map((s) => g.layoutOf(s)!.name)).toEqual(["第二組", "標題投影片"]);
  });

  it("做成簡報：直接用主題檔的版面；自己做的版面照有哪些框選", async () => {
    const { sheet, look } = await sheetOf(await source());
    const bare = { slides: [], look, plans: sheet.allPlans(sheet.deck).map((p) => ({ ...p, root: { ...p.root, raw: undefined, attrs: { ...p.root.attrs, type: "" } } })) };
    sheet.show(bare);
    const line = { lvl: 0, from: "list" as const, text: "點", runs: [parseBit("<a:r><a:t>點</a:t></a:r>")] };
    const slides = [await layOut(sheet, undefined, "封面", [], [], true), await layOut(sheet, undefined, "內容", [line], [])];
    expect(slides.map((s) => sheet.layoutOf(s)!.name)).toEqual(["標題投影片", "重點"]);
    const g = await SlideFile.open(await sheet.save({ ...bare, slides }));
    expect(g.deck.slides.map(texts)).toEqual([["封面", ""], ["內容", "點"]]);
  });
});
