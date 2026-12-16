import { describe, expect, it } from "vitest";
import { attr, child, els, parseBit, textOf, xmlText } from "../xml";
import { Zip } from "../zip";
import { addShape, blankSlides, boxOf, editShape, fillText, placeholder, setBox, shapesOf, SlideFile, titleOnly, type Deck, type Layout, type Slide } from "./file";
import { changeFrame, changeTop, copyPlan, emptyPic, filled, follow, frame, frameKind, frameText, isNum, lookers, named, numbered, numOn, relayout, restore, sameLooks, setNumbers, settle } from "./plan";
import { setBg } from "./paint";
import { background, ctxOf } from "./style";

const open = async () => SlideFile.open(await blankSlides());
const names = (f: SlideFile) => [...f.layouts.values()].map((l) => l.name);
/** 像畫面那樣改一個版面 */
function change(f: SlideFile, d: Deck, part: string, root: (l: Layout) => Layout["root"]): Deck {
  f.show(d);
  const old = f.layouts.get(part)!;
  const next = { ...old, root: root(old) };
  return { ...d, plans: f.allPlans(d).map((p) => (p.part === part ? { ...p, root: next.root } : p)), slides: follow(d.slides, old, next) };
}
const typed = (s: Slide, id: string, text: string): Slide => ({ ...s, root: editShape(s.root, id, (e) => fillText(e, [parseBit(`<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`)])) });

describe("編輯版面", () => {
  it("移動框、改字級：投影片跟著變，存了再打開也是", async () => {
    const f = await open();
    const part = [...f.layouts.keys()][1];
    const d0: Deck = { slides: [f.blank(part)] };
    const body = shapesOf(f.layouts.get(part)!.root)[1].id;
    const d = change(f, d0, part, (l) => editShape(l.root, body, (e) => setBox(changeFrame(e, 1, { size: 33, b: true, color: "accent2", list: null }), { x: 50, y: 60, w: 400, h: 300 })));
    expect(d.slides[0]).toBe(d0.slides[0]);
    const g = await SlideFile.open(await f.save(d));
    const s = g.deck.slides[0];
    const l = g.layoutOf(s)!;
    const e = shapesOf(s.root)[1].e;
    expect(boxOf(e, l)).toMatchObject({ x: 50, y: 60, w: 400, h: 300 });
    const c = ctxOf(l.master, l.master.theme);
    expect(frameText(e, 1, l, c).text).toMatchObject({ size: 33, b: true, list: null, color: "rgba(51,126,169,1)" });
    expect(frameText(e, 0, l, c).text).toMatchObject({ size: 28, b: false, list: "bullet" });
  });

  it("新增、再製、改名、刪除、換順序：母片的清單、關聯、內容類型一起改", async () => {
    const f = await open();
    const base = f.allPlans(f.deck);
    const copy = copyPlan(f, base[2], base);
    const fresh = { part: f.planName(), master: base[0].master, rels: base[0].rels, root: titleOnly("只有 <標題>") };
    const plans = [fresh, base[0], named(base[1], "改過名字"), copy];
    const out = await f.save({ slides: [...f.deck.slides, f.blank(base[1].part)], plans });
    const g = await SlideFile.open(out);
    expect(names(g)).toEqual(["只有 <標題>", "標題投影片", "改過名字", "兩個內容 2"]);
    const z = Zip.read(await out.arrayBuffer());
    expect(z.names().filter((n) => /slideLayouts\/slideLayout\d+\.xml$/.test(n))).toHaveLength(4);
    expect((await z.text("[Content_Types].xml"))!.match(/slideLayout\+xml/g)).toHaveLength(4);
    const master = parseBit((await z.text(base[0].master))!);
    const ids = els(child(master, "p:sldLayoutIdLst")).map((x) => attr(x, "id"));
    expect(new Set([...ids, "2147483648"]).size).toBe(5);
    // 再存一次還是對的
    const h = await SlideFile.open(await g.save({ ...g.deck, plans: g.allPlans(g.deck).slice(0, 3) }));
    expect(names(h)).toEqual(["只有 <標題>", "標題投影片", "改過名字"]);
  });

  it("主題的背景：只改背景、和版面一起改，存了再打開都在；拿掉就是原本的", async () => {
    const f = await open();
    const part = [...f.layouts.values()][0].master.part;
    const put = (fill: string) => {
      const s = setBg(f.asSlide(part)!, { color: fill });
      return f.withTop(f.deck, { part, root: s.root, rels: s.rels });
    };
    const css = (g: SlideFile) => {
      const s = g.deck.slides[0];
      const l = g.layoutOf(s);
      return background(s, l, ctxOf(l?.master, l!.master.theme)).css;
    };
    const was = css(f);
    const d: Deck = { ...f.deck, tops: put("accent2") };
    f.show(d);
    expect(css(f)).toBe("rgba(51,126,169,1)");
    const g = await SlideFile.open(await f.save(d));
    expect(css(g)).toBe("rgba(51,126,169,1)");
    expect(names(g)).toEqual(names(f));
    // 連版面、主題一起
    const look = { id: "sea", edited: true };
    const plans = f.allPlans(d).slice(0, 2);
    const h = await SlideFile.open(await f.save({ ...d, plans, look }));
    expect(h.deck.look).toEqual(look);
    expect([css(h), names(h).length]).toEqual(["rgba(68,131,97,1)", 2]);
    f.show(f.deck);
    expect(css(f)).toBe(was);
  });

  it("主題的標題、內文：沒自己設定的版面跟著變，「全部改成一樣」連設定過的也換", async () => {
    const f = await open();
    const part = [...f.layouts.values()][0].master.part;
    const list = [...f.layouts.keys()];
    const d0: Deck = { slides: [f.blank(list[0]), f.blank(list[1])] };
    const [t, b] = shapesOf(f.masterAt(part)!.root).map((x) => x.id);
    let root = changeTop(f.masterAt(part)!.root, t, 0, { size: 30, b: true });
    root = changeTop(root, b, 1, { size: 21, list: "number" });
    let d: Deck = { ...d0, tops: f.withTop(d0, { part, root, rels: f.masterAt(part)!.rels }) };
    const look = (g: SlideFile, i: number, at: number, level: number) => {
      const s = g.deck.slides[i];
      const l = g.layoutOf(s)!;
      return frameText(shapesOf(s.root)[at].e, level, l, ctxOf(l.master, l.master.theme)).text;
    };
    let g = await SlideFile.open(await f.save(d));
    expect([look(g, 0, 0, 0).size, look(g, 1, 0, 0).size, look(g, 1, 1, 1).size, look(g, 1, 1, 0).size]).toEqual([60, 30, 21, 28]);
    expect([look(g, 1, 0, 0).b, look(g, 1, 1, 1).list, look(g, 1, 1, 0).list]).toEqual([true, "number", "bullet"]);
    const who = lookers(f.allPlans(d), part, "title");
    expect([who.all.length, who.own.map((p) => p.part)]).toEqual([4, [list[0]]]);
    expect(lookers(f.allPlans(d), part, "body").own).toEqual([]);
    d = { ...d, plans: sameLooks(f.allPlans(d), part, "title") };
    expect(lookers(d.plans!, part, "title").own).toEqual([]);
    g = await SlideFile.open(await f.save(d));
    expect([look(g, 0, 0, 0).size, look(g, 0, 1, 0).size]).toEqual([30, 24]);
  });

  it("頁碼：開了每個版面和投影片都有，單獨關一個，存了再打開還在，關掉就拿掉", async () => {
    const f = await open();
    const part = [...f.layouts.values()][0].master.part;
    const list = [...f.layouts.keys()];
    const d0: Deck = { slides: [f.blank(list[0]), f.blank(list[1])] };
    const nums = (d: Deck) => d.slides.map((s) => shapesOf(s.root).filter((x) => isNum(x.e)).length);
    const step = (d: Deck, p: string, on: boolean): Deck => (f.show(d), { ...d, ...setNumbers(f, d, p, on) });
    const on = step(d0, part, true);
    expect(nums(on)).toEqual([1, 1]);
    expect(nums(step(on, part, true))).toEqual([1, 1]);
    const d = step(on, list[0], false);
    expect(nums(d)).toEqual([0, 1]);
    const g = await SlideFile.open(await f.save(d));
    expect([numOn(g.masterAt(part)!.root), ...list.map((p) => numOn(g.layouts.get(p)!.root))]).toEqual([true, false, true, true, true, true]);
    const s = g.deck.slides[1];
    const num = shapesOf(s.root).find((x) => isNum(x.e))!.e;
    expect(boxOf(num, g.layoutOf(s)).x).toBeCloseTo(904, 0);
    expect(JSON.stringify(num)).toContain('"kids":["2"]');
    expect(nums({ slides: [numbered(g.blank(list[2]), g.layouts.get(list[2])!.root, true)] })).toEqual([1]);
    expect(nums(step(d, part, false))).toEqual([0, 0]);
  });

  it("換版面：照種類和順序放，放不下的留在原地，空的框拿掉、補上新的", async () => {
    const f = await open();
    const L = [...f.layouts.values()];
    const at = (i: number, texts: string[]) => texts.reduce((s, t, n) => (t ? typed(s, shapesOf(s.root)[n].id, t) : s), f.blank(L[i].part));
    const read = (s: Slide) => shapesOf(s.root).map(({ e }) => textOf(child(e, "p:txBody")!));
    const box = (s: Slide, n: number) => boxOf(shapesOf(s.root)[n].e, f.layoutOf(s));
    // 標題＋副標題 → 標題＋內容：位置跟著新版面
    const a = relayout(at(0, ["題", "副"]), L[0], L[1]);
    expect(read(a)).toEqual(["題", "副"]);
    expect([box(a, 0).y, box(a, 1).y].map(Math.round)).toEqual([38, 192]);
    // 兩個內容 → 一個：左邊空的就放右邊那個；都有的話第二個留在原地
    expect(read(relayout(at(2, ["題", "", "右"]), L[2], L[1]))).toEqual(["題", "右"]);
    const two = at(2, ["題", "左", "右"]);
    const b = relayout(two, L[2], L[1]);
    expect(read(b)).toEqual(["題", "左", "右"]);
    expect(box(b, 2)).toMatchObject(box(two, 2));
    expect(restore(b, [shapesOf(b.root)[2].id], f.layoutOf(b))).toBeNull();
    // 再換回來，兩個都有自己的框
    const c = relayout(b, f.layoutOf(b), L[2]);
    expect([read(c), box(c, 1), box(c, 2)]).toEqual([["題", "左", "右"], box(two, 1), box(two, 2)]);
    // 空白：有字的留著，沒字的拿掉
    const d = relayout(at(1, ["題", ""]), L[1], L[4]);
    expect([read(d), Math.round(box(d, 0).y)]).toEqual([["題"], 38]);
    expect(shapesOf(relayout(d, L[4], L[2]).root)).toHaveLength(3);
    // 兩個內容 → 只有標題 → 標題及內容：留在原地的有框了，就填滿它
    const e = relayout(relayout(two, L[2], L[3]), L[3], L[1]);
    expect([box(e, 1), box(e, 2)]).toEqual([box(a, 1), box(two, 2)]);
    const g = await SlideFile.open(await f.save({ slides: [a, b, c, d].map(f.copy) }));
    expect(g.deck.slides.map((s) => g.layoutOf(s)!.name)).toEqual(["標題及內容", "標題及內容", "兩個內容", "空白"]);
  });

  it("換版面：自己移動過的不動；圖片換到新的圖片框會重新裁", async () => {
    const f = await open();
    const L = [...f.layouts.values()];
    const pic = (w: number): Layout => ({ ...L[3], part: `p${w}`, root: addShape(L[3].root, frame("pic", { x: 600, y: 200, w, h: 300 }, L[3].root)).root });
    let s: Slide = { ...f.blank(L[1].part) };
    s = { ...s, root: editShape(s.root, shapesOf(s.root)[0].id, (e) => setBox(e, { x: 5, y: 6, w: 70, h: 80 })) };
    const n = relayout(s, L[1], pic(300));
    expect(boxOf(shapesOf(n.root)[0].e, pic(300))).toMatchObject({ x: 5, y: 6, w: 70, h: 80 });
    const id = shapesOf(n.root)[1].id;
    const put = { ...n, root: editShape(n.root, id, (e) => filled(e, "rId9", { w: 600, h: 300 }, boxOf(e, pic(300)))) };
    const crop = (x: Slide) => attr(child(child(shapesOf(x.root)[1].e, "p:blipFill"), "a:srcRect"), "l");
    expect([crop(put), crop(relayout(put, pic(300), pic(600)))]).toEqual(["25000", undefined]);
  });

  it("換回版面的樣子：位置、字級、顏色、整段粗體拿掉，部分的粗體留著", async () => {
    const f = await open();
    const l = [...f.layouts.values()][1];
    const s0 = f.blank(l.part);
    const [t, b] = shapesOf(s0.root).map((x) => x.id);
    expect(restore(s0, [t, b], l)).toBeNull();
    let s: Slide = { ...s0, root: editShape(s0.root, t, (e) => setBox(fillText(e, [parseBit('<a:p><a:pPr algn="r"/><a:r><a:rPr sz="1000" b="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>題</a:t></a:r></a:p>')]), { x: 1, y: 2, w: 3, h: 4 })) };
    s = { ...s, root: editShape(s.root, b, (e) => fillText(e, [parseBit('<a:p><a:pPr lvl="1" marL="0"/><a:r><a:rPr b="1" sz="900"/><a:t>重</a:t></a:r><a:r><a:rPr sz="900"/><a:t>點</a:t></a:r></a:p>')])) };
    const r = restore(s, [t, b], l)!;
    const [x, y] = shapesOf(r.root).map(({ e }) => xmlText(e));
    expect(boxOf(shapesOf(r.root)[0].e, l)).toMatchObject(boxOf(shapesOf(s0.root)[0].e, l));
    expect(x).not.toMatch(/sz="1000"|b="1"|FF0000|algn/);
    expect(y).toMatch(/<a:pPr lvl="1"\/><a:r><a:rPr b="1"\/>/);
    expect(y).not.toMatch(/sz="900"|marL/);
    expect(restore(r, [t, b], l)).toBeNull();
  });

  it("刪掉框：空的一起拿掉，有內容的留在原地；新的框投影片也有", async () => {
    const f = await open();
    const part = [...f.layouts.keys()][2];
    const blank = f.blank(part);
    const ids = shapesOf(blank.root).map((x) => x.id);
    const d0: Deck = { slides: [typed(blank, ids[2], "留著"), f.blank(part), f.blank([...f.layouts.keys()][1])] };
    const was = boxOf(shapesOf(d0.slides[0].root)[2].e, f.layoutOf(d0.slides[0]));
    let d = change(f, d0, part, (l) => editShape(l.root, shapesOf(l.root)[2].id, () => null));
    f.show({ plans: d.plans });
    expect(d.slides.map((s) => shapesOf(s.root).length)).toEqual([3, 2, 2]);
    expect(d.slides[2]).toBe(d0.slides[2]);
    expect(boxOf(shapesOf(d.slides[0].root)[2].e, f.layoutOf(d.slides[0]))).toMatchObject({ x: was.x, y: was.y, w: was.w, h: was.h });
    d = change(f, d, part, (l) => addShape(l.root, frame("pic", { x: 700, y: 100, w: 400, h: 400 }, l.root)).root);
    expect(d.slides.map((s) => shapesOf(s.root).length)).toEqual([4, 3, 2]);
    expect(emptyPic(shapesOf(d.slides[1].root)[2].e)).toBe(true);
  });

  it("圖片框：圖片填滿、裁掉多的；框變寬就重新裁", async () => {
    const f = await open();
    const part = [...f.layouts.keys()][4];
    let d = change(f, { slides: [f.blank(part)] }, part, (l) => addShape(l.root, frame("pic", { x: 0, y: 0, w: 400, h: 400 }, l.root)).root);
    const crop = (s: Slide) => ["l", "t", "r", "b"].map((k) => Number(attr(child(child(shapesOf(s.root)[0].e, "p:blipFill"), "a:srcRect"), k) ?? 0));
    const s = d.slides[0];
    d = { ...d, slides: [{ ...s, root: editShape(s.root, shapesOf(s.root)[0].id, (e) => filled(e, "rId9", { w: 800, h: 400 }, { x: 0, y: 0, w: 400, h: 400 })) }] };
    expect(crop(d.slides[0])).toEqual([25000, 0, 25000, 0]);
    d = change(f, d, part, (l) => editShape(l.root, shapesOf(l.root)[0].id, (e) => setBox(e, { x: 0, y: 0, w: 800, h: 400 })));
    expect(crop(d.slides[0])).toEqual([0, 0, 0, 0]);
    d = change(f, d, part, (l) => editShape(l.root, shapesOf(l.root)[0].id, (e) => setBox(e, { x: 0, y: 0, w: 800, h: 200 })));
    expect(crop(d.slides[0])).toEqual([0, 25000, 0, 25000]);
  });

  it("再製的框換新的編號，標題框只能有一個", async () => {
    const f = await open();
    const l = [...f.layouts.values()][1];
    const [t, b] = shapesOf(l.root);
    const a = addShape(l.root, () => t.e);
    const c = addShape(a.root, () => b.e);
    const list = shapesOf(settle(c.root, [a.id, c.id])).map(({ e }) => e);
    expect(list.map(frameKind)).toEqual(["title", "body", "body", "body"]);
    expect(new Set(list.map((e) => attr(placeholder(e), "idx"))).size).toBe(4);
  });
});
