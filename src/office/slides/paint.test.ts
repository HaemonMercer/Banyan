import { describe, expect, it } from "vitest";
import { attr, child, els, path, textOf, walk, type El } from "../xml";
import { group } from "./arrange";
import { addShape, blankSlides, figure, picture, shapeAt, shapesOf, SlideFile, type Slide } from "./file";
import { line, table } from "./insert";
import { bgNow, bgToAll, restyle, setBg, setBgImage, styleNow } from "./paint";
import { colorOf, ctxOf, type Ctx } from "./style";
import { tableOf } from "./table";
import { changeSlideRun } from "./text";
import { asTheme, contrast, THEMES, themeId } from "./theme";

const open = async () => SlideFile.open(await blankSlides());
const ctx = (f: SlideFile, s: Slide): Ctx => ctxOf(f.layoutOf(s)!.master, { colors: {}, fonts: { major: { latin: "", ea: "" }, minor: { latin: "", ea: "" } } });
const B = { x: 100, y: 100, w: 200, h: 100 };
const again = async (f: SlideFile, d: Parameters<SlideFile["save"]>[0]) => SlideFile.open(await (await f.save(d)).arrayBuffer());

describe("主題", () => {
  it("換主題、存檔重開、再換回檔案原本的", async () => {
    const f = await open();
    const { slides } = f.deck;
    const was = f.layoutOf(slides[0])!.master.theme;
    const look = { id: "sea", font: "serif" as const };
    f.show({ look });
    const sea = f.layoutOf(slides[0])!.master.theme;
    expect([sea.colors.lt1, sea.colors.accent1, sea.fonts.minor.ea]).toEqual(["E4EDF5", "337EA9", "新細明體"]);
    const g = await again(f, { slides, look });
    expect(g.deck.look).toEqual(look);
    expect(g.layoutOf(g.deck.slides[0])!.master.theme).toEqual(sea);
    // 再換一個，原本的還記得
    const h = await again(g, { slides: g.deck.slides, look: { id: "dark", accent: "337EA9" } });
    const dark = h.layoutOf(h.deck.slides[0])!.master.theme.colors;
    expect([dark.lt1, dark.accent1]).toEqual(["23262B", "7FB4D9"]);
    const back = await again(h, { slides: h.deck.slides, look: null });
    expect(back.deck.look).toBeUndefined();
    expect(back.layoutOf(back.deck.slides[0])!.master.theme).toEqual(was);
  });
  it("我的主題：顏色和字型整份寫進檔案，重開還在；換主色是對調", async () => {
    const f = await open();
    const { slides } = f.deck;
    const was = f.layoutOf(slides[0])!.master;
    const custom = { ...asTheme(was.theme.colors, was.map, was.theme.fonts, "論文「紫」"), bg: "F7F5FB", text2: "5B4F78", accents: ["7A5FB0", "337EA9", "7A5FB0", "CB912F", "448361", "C14C8A"], major: ["Arial", "思源黑體"] as [string, string] };
    const g = await again(f, { slides, look: { id: "x1", custom } });
    expect(g.deck.look).toEqual({ id: "x1", custom });
    const { theme, map } = g.layoutOf(g.deck.slides[0])!.master;
    expect(asTheme(theme.colors, map, theme.fonts, "論文「紫」")).toEqual(custom);
    const h = await again(g, { slides: g.deck.slides, look: { id: "x1", custom, accent: "448361" } });
    const c = h.layoutOf(h.deck.slides[0])!.master.theme.colors;
    expect([1, 2, 3, 4, 5, 6].map((i) => c[`accent${i}`])).toEqual(["448361", "337EA9", "7A5FB0", "CB912F", "7A5FB0", "C14C8A"]);
    const back = await again(h, { slides: h.deck.slides, look: null });
    expect(back.layoutOf(back.deck.slides[0])!.master.theme).toEqual(was.theme);
    expect([contrast("000000", "FFFFFF"), contrast("777777", "777777")]).toEqual([21, 1]);
  });
  it("沒換主題就不動；認得出現在是哪一個", async () => {
    const f = await open();
    const g = await again(f, { slides: f.deck.slides });
    expect(g.deck.look).toBeUndefined();
    expect(themeId(g.layoutOf(g.deck.slides[0])!.master.theme.colors, {})).toBe("white");
    expect(THEMES.map((t) => new Set(t.accents).size)).toEqual([6, 6, 6, 6, 6, 6]);
  });
  it("文字的主題色", () => {
    expect(changeSlideRun(null, { color: "accent2" })).toContain('<a:schemeClr val="accent2"/>');
  });
});

describe("圖形、線條、圖片的樣式", () => {
  it("填滿、外框、陰影、圓角：改了讀得回來，順序照格式規定", async () => {
    const f = await open();
    const c = ctx(f, f.deck.slides[0]);
    let e = figure(B, "rect")(2);
    e = restyle(e, { shadow: 2 }, c);
    e = restyle(e, { line: { width: 3 } }, c);
    e = restyle(e, { line: { dash: "dash", color: "accent2" } }, c);
    e = restyle(e, { radius: 12, fill: "#ff0000" }, c);
    expect(styleNow([e], c)).toMatchObject({ fill: { key: "#ff0000" }, line: { color: { key: "accent2" }, width: 3, dash: "dash" }, shadow: 2, radius: 12 });
    expect(els(child(e, "p:spPr")).map((k) => k.name)).toEqual(["a:xfrm", "a:prstGeom", "a:solidFill", "a:ln", "a:effectLst"]);
    expect(els(path(e, "p:spPr", "a:ln")).map((k) => k.name)).toEqual(["a:solidFill", "a:prstDash"]);
    const none = styleNow([restyle(e, { line: null, shadow: 0, radius: 0 }, c)], c);
    expect(none).toMatchObject({ line: { color: { key: "none" } }, shadow: 0, radius: 0 });
  });
  it("線條：箭頭；圖片可以有圓角；清單以外的粗細照實讀", async () => {
    const f = await open();
    const c = ctx(f, f.deck.slides[0]);
    const l = line({ x: 0, y: 0 }, { x: 100, y: 0 }, 1)(3);
    expect(styleNow([l], c)).toMatchObject({ only: "line", arrows: 1, line: { width: 2.25 } });
    expect(styleNow([restyle(l, { arrows: 2 }, c)], c).arrows).toBe(2);
    expect(styleNow([l], c).fill).toBeUndefined();
    const p = restyle(picture(B, "rId9")(4), { radius: 20, line: { color: "tx1" } }, c);
    expect(styleNow([p], c)).toMatchObject({ radius: 20, line: { color: { key: "tx1" }, width: 1 } });
  });
  it("多選和群組：共同有的才改，不一樣的是空的", async () => {
    const f = await open();
    const c = ctx(f, f.deck.slides[0]);
    const a = figure(B, "rect")(2);
    const b = restyle(figure(B, "ellipse")(3), { fill: "accent2" }, c);
    const now = styleNow([a, b], c);
    expect(now.fill).toBeNull();
    expect(now.radius).toBeUndefined();
    expect(now.line?.color?.key).toBe("none");
    let root = f.blank([...f.layouts.keys()][0]).root;
    const ids = [a, b].map((e) => {
      const r = addShape(root, () => e);
      root = r.root;
      return r.id;
    });
    const g = group(root, ids);
    const done = restyle(shapeAt(g.root, g.id)!, { fill: "accent3" }, c);
    expect(styleNow([done], c).fill?.key).toBe("accent3");
  });
});

describe("表格", () => {
  const cells = (e: El) => els(tableOf(e), "a:tr").map((r) => els(r, "a:tc"));
  const key = (tc: El, k?: string) => attr(els(child(k ? path(tc, "a:tcPr", k) : child(tc, "a:tcPr"), "a:solidFill"))[0], "val");
  it("底色不含標題列；選了一欄就是那一欄", async () => {
    const f = await open();
    const c = ctx(f, f.deck.slides[0]);
    const t = table(B, 3, 3)(5);
    const all = cells(restyle(t, { fill: "accent2" }, c));
    expect([key(all[0][0]), key(all[1][0])]).toEqual(["accent1", "accent2"]);
    const col = cells(restyle(t, { fill: "accent3" }, c, { axis: "col", at: 1 }));
    expect([key(col[0][1]), key(col[2][1]), key(col[2][0])]).toEqual(["accent3", "accent3", undefined]);
  });
  it("標題列開關；框線兩邊一起改", async () => {
    const f = await open();
    const c = ctx(f, f.deck.slides[0]);
    const off = restyle(table(B, 2, 2)(5), { head: false }, c);
    expect(styleNow([off], c).head).toBe(false);
    expect(key(cells(off)[0][0])).toBeUndefined();
    expect(styleNow([restyle(off, { head: true }, c)], c).head).toBe(true);
    const n = cells(restyle(off, { line: null }, c, { axis: "col", at: 1 }));
    expect([child(path(n[0][0], "a:tcPr", "a:lnR"), "a:noFill"), child(path(n[0][0], "a:tcPr", "a:lnL"), "a:noFill")].map(Boolean)).toEqual([true, false]);
    expect(els(child(n[0][1], "a:tcPr")).map((k) => k.name)).toEqual(["a:lnL", "a:lnR", "a:lnT", "a:lnB", "a:noFill"]);
    expect(textOf(n[0][0])).toBe("");
  });
});

describe("背景", () => {
  it("顏色、漸層、圖片變淡、跟著版面配置、套用到全部", async () => {
    const f = await open();
    const one = f.deck.slides[0];
    const l = f.layoutOf(one);
    const c = ctx(f, one);
    expect(bgNow(one, l, c).own).toBe(false);
    expect(bgNow(setBg(one, { color: "accent1" }), l, c).color.key).toBe("accent1");
    expect(bgNow(setBg(one, { grad: 2 }), l, c).grad).toBe(2);
    const name = await f.pkg.addImage("ppt", new Blob([new Uint8Array([1])], { type: "image/png" }));
    let s = setBgImage(one, name, { w: 1000, h: 1000 }, f.w, f.h);
    s = setBg(s, { fade: 40 });
    expect(bgNow(s, l, c).fade).toBe(40);
    const src = path(s.root, "p:cSld", "p:bg", "p:bgPr", "a:blipFill", "a:srcRect");
    expect(src?.attrs).toEqual({ t: "21875", b: "21875" });
    const all = bgToAll([s, f.blank([...f.layouts.keys()][1])], s);
    const g = await again(f, { slides: all });
    for (const x of g.deck.slides) {
      let rid = "";
      walk(x.root, (e) => void (e.name === "a:blip" && (rid = attr(e, "r:embed")!)));
      expect(x.rels.find((r) => r.id === rid)?.target).toBe(name);
    }
    // 換掉之後不留下沒用到的圖片關聯
    const clean = setBg(s, null);
    expect(clean.rels).toHaveLength(one.rels.length);
    expect(bgNow(clean, l, c).own).toBe(false);
    expect(shapesOf(clean.root)).toHaveLength(shapesOf(one.root).length);
    expect(colorOf(child(path(g.deck.slides[0].root, "p:cSld", "p:bg", "p:bgPr"), "a:solidFill"), c)).toBeUndefined();
  });
});
