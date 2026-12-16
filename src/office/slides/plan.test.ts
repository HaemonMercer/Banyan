import { describe, expect, it } from "vitest";
import { attr, child, els, parseBit } from "../xml";
import { Zip } from "../zip";
import { addShape, blankSlides, boxOf, editShape, fillText, placeholder, setBox, shapesOf, SlideFile, titleOnly, type Deck, type Layout, type Slide } from "./file";
import { changeFrame, copyPlan, emptyPic, filled, follow, frame, frameKind, frameText, named, settle } from "./plan";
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
