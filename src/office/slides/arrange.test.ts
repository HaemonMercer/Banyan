import { describe, expect, it } from "vitest";
import { attr, child, els, path, textOf, withAttrs, withKids, type El } from "../xml";
import { align, angleAt, bounds, canGroup, distribute, drop, flat, group, lift, nudge, place, placed, pulled, removeAt, scaled, touched, ungroup } from "./arrange";
import { addShape, blankSlides, editShape, figure, moveLayer, shapeAt, shapesOf, SlideFile, type Box } from "./file";
import { table } from "./insert";
import { clearCells, copyLines, countOf, cuts, insertLine, insertLines, mergeCells, moveLines, nextCell, removeLine, removeLines, setSizes, sizesOf, spare, splitCells, tableOf } from "./table";
import { dragged, sizing } from "../tables";

const PAGE = { x: 0, y: 0, w: 1280, h: 720 };
const near = (b: Partial<Box>, want: Partial<Box>) => Object.entries(want).forEach(([k, v]) => (typeof v === "number" ? expect(b[k as "x"], k).toBeCloseTo(v, 1) : expect(b[k as "x"], k).toBe(v)));
async function three() {
  const f = await SlideFile.open(await blankSlides());
  const s = f.blank([...f.layouts.keys()][6] ?? [...f.layouts.keys()][0]);
  let root = withClean(s.root);
  for (const b of [{ x: 100, y: 100, w: 100, h: 50 }, { x: 300, y: 160, w: 100, h: 100 }, { x: 700, y: 120, w: 200, h: 80 }]) root = addShape(root, figure(b, "rect")).root;
  return { f, s: { ...s, root }, ids: shapesOf(root).map((x) => x.id) };
}
const withClean = (root: El) => removeAt(root, shapesOf(root).map((x) => x.id));
const xs = (root: El, ids: string[], k: "x" | "y" = "x") => ids.map((id) => Math.round(placed(root, id, undefined)[k]));

describe("對齊與分布", () => {
  it("多個對齊彼此，一個對齊投影片", async () => {
    const { s, ids } = await three();
    expect(xs(align(s.root, ids, "top", PAGE, undefined), ids, "y")).toEqual([100, 100, 100]);
    expect(xs(align(s.root, ids, "right", PAGE, undefined), ids)).toEqual([800, 800, 700]);
    expect(xs(align(s.root, [ids[0]], "hcenter", PAGE, undefined), [ids[0]])).toEqual([590]);
  });
  it("平均分布：頭尾不動，間距一樣", async () => {
    const { s, ids } = await three();
    expect(xs(distribute(s.root, ids, "x", undefined), ids)).toEqual([100, 400, 700]);
  });
  it("框選：碰到就算", async () => {
    const { s, ids } = await three();
    expect(touched(s.root, { x: 150, y: 120, w: 160, h: 60 }, undefined)).toEqual([ids[0], ids[1]]);
  });
});

describe("群組", () => {
  it("群組、移動、縮放、取消：裡面的東西留在對的位置", async () => {
    const { f, s, ids } = await three();
    const g = group(s.root, ids.slice(0, 2));
    near(placed(g.root, g.id, undefined), { x: 100, y: 100, w: 300, h: 160 });
    expect(shapesOf(g.root)).toHaveLength(2);
    const moved = nudge(g.root, [g.id], 50, 10, undefined);
    const kids = shapeAt(moved, g.id)!.kids.flatMap((k, i) => (typeof k !== "string" && k.name === "p:sp" ? [`${g.id}.${i}`] : []));
    expect(xs(moved, kids)).toEqual([150, 350]);
    const big = scaled(moved, [g.id], { x: 150, y: 110, w: 300, h: 160 }, { x: 150, y: 110, w: 600, h: 320 }, undefined);
    near(placed(big, kids[1], undefined), { x: 550, y: 230, w: 200, h: 200 });
    // 裡面的大小直接改，不是靠比例
    expect(attr(path(shapeAt(big, kids[1]), "p:spPr", "a:xfrm", "a:ext"), "cx")).toBe(String(200 * 9525));
    const open = ungroup(big, g.id);
    expect(xs(open.root, open.ids)).toEqual([150, 550]);
    const again = await SlideFile.open(await (await f.save({ slides: [{ ...s, root: big }] })).arrayBuffer());
    near(placed(again.deck.slides[0].root, g.id, undefined), { x: 150, w: 600 });
  });
  it("改裡面的一個：群組的範圍跟著，其他的不動", async () => {
    const { s, ids } = await three();
    const g = group(s.root, ids);
    const kids = shapeAt(g.root, g.id)!.kids.flatMap((k, i) => (typeof k !== "string" && k.name === "p:sp" ? [`${g.id}.${i}`] : []));
    const turned = place(g.root, g.id, { ...placed(g.root, g.id, undefined), rot: 30 }, undefined);
    const before = kids.map((k) => placed(turned, k, undefined));
    const next = nudge(turned, [kids[0]], -80, 40, undefined);
    near(placed(next, kids[0], undefined), { ...before[0], x: before[0].x - 80, y: before[0].y + 40 });
    near(placed(next, kids[2], undefined), before[2]);
    const open = ungroup(next, g.id);
    near(placed(open.root, open.ids[2], undefined), { ...before[2], rot: 30 });
    expect(removeAt(next, kids).kids).toHaveLength(next.kids.length);
    expect(shapesOf(removeAt(next, kids))).toHaveLength(0);
  });
  it("翻轉過、有比例的群組：換算進去再出來一樣", async () => {
    const { s, ids } = await three();
    const g = group(s.root, ids);
    const root = editShape(g.root, g.id, (e) => {
      const pr = child(e, "p:grpSpPr")!;
      const x = child(pr, "a:xfrm")!;
      const ext = withAttrs(child(x, "a:ext")!, { cx: 400 * 9525, cy: 320 * 9525 });
      return withKids(e, e.kids.map((k) => (k === pr ? withKids(pr, [withAttrs(withKids(x, x.kids.map((c) => (typeof c !== "string" && c.name === "a:ext" ? ext : c))), { flipH: 1, rot: 20 * 60000 })]) : k)));
    });
    const kid = `${g.id}.3`;
    const b = placed(root, kid, undefined);
    near(placed(place(root, kid, b, undefined), kid, undefined), b);
    near(placed(editShape(root, g.id, flat), kid, undefined), b);
  });
  it("版面配置的框和表格不能群組；群組裡也能換層", async () => {
    const { s, ids } = await three();
    const t = addShape(s.root, table({ x: 0, y: 0, w: 300, h: 80 }, 3, 2));
    expect(canGroup(t.root, ids)).toBe(true);
    expect(canGroup(t.root, [...ids, t.id])).toBe(false);
    const g = group(s.root, ids);
    expect(moveLayer(g.root, `${g.id}.2`, 1).id).toBe(`${g.id}.3`);
    expect(moveLayer(g.root, `${g.id}.2`, -1).id).toBe(`${g.id}.2`);
  });
});

describe("旋轉、縮放、複製", () => {
  it("轉過的東西縮放：對面的角不動", () => {
    const b: Box = { x: 100, y: 100, w: 200, h: 100, rot: 90, flipH: false, flipV: false };
    const n = pulled(b, "se", 40, 0);
    // 轉 90 度後，自己的寬是畫面的高：上緣不動
    near(bounds(n), { x: bounds(b).x, y: bounds(b).y, w: 100, h: 240 });
  });
  it("角度", () => {
    const b: Box = { x: 0, y: 0, w: 100, h: 100, rot: 0, flipH: false, flipV: false };
    expect(angleAt(b, { x: 200, y: 52 }, false)).toBe(90);
    expect(angleAt(b, { x: 120, y: 0 }, true)).toBe(60);
  });
  it("貼上：編號不重複、圖片的關聯換成新的", async () => {
    const { s, ids } = await three();
    const list = lift(s, ids.slice(0, 2), undefined);
    const r = drop(s.root, list, new Map(), 20, undefined);
    expect(xs(r.root, r.ids)).toEqual([120, 320]);
    const all = shapesOf(r.root).map((x) => attr(path(x.e, "p:nvSpPr", "p:cNvPr"), "id"));
    expect(new Set(all).size).toBe(5);
  });
});

describe("表格加減欄列", () => {
  const make = () => table({ x: 0, y: 0, w: 300, h: 80 }, 3, 2)(5);
  const cells = (e: El) => els(tableOf(e), "a:tr").map((r) => els(r, "a:tc"));
  const merge = (e: El): El => {
    const t = cells(e);
    const swap = new Map([[t[0][0], withAttrs(t[0][0], { gridSpan: 2 })], [t[0][1], withAttrs(t[0][1], { hMerge: 1 })]]);
    const go = (k: El): El => swap.get(k) ?? (k.kids.length ? withKids(k, k.kids.map((c) => (typeof c === "string" ? c : go(c)))) : k);
    return go(e);
  };
  it("加欄、加列、刪除，外框跟著；太寬就一起變窄", () => {
    let e = insertLine(make(), "col", 1, 0);
    expect(sizesOf(e, "col")).toEqual([100, 100, 100, 100]);
    expect(cells(e).map((r) => r.length)).toEqual([4, 4]);
    e = insertLine(e, "row", 2, 1);
    expect([countOf(e, "row"), attr(path(e, "p:xfrm", "a:ext"), "cy")]).toEqual([3, String(120 * 9525)]);
    expect(countOf(removeLine(e, "col", 0)!, "col")).toBe(3);
    expect(sizesOf(insertLine(make(), "col", 3, 2, false, 320), "col").map(Math.round)).toEqual([80, 80, 80, 80]);
    expect(sizesOf(setSizes(make(), "col", [100, 150, 100]), "col")).toEqual([100, 150, 100]);
    const one = removeLine(removeLine(make(), "col", 0)!, "col", 0)!;
    expect(removeLine(one, "col", 0)).toBeNull();
  });
  it("新的格子沒有字，樣式照旁邊的", () => {
    const c = cells(insertLine(make(), "row", 1, 0))[1][0];
    expect(textOf(c)).toBe("");
    expect(child(child(c, "a:tcPr"), "a:solidFill")).toBeTruthy();
  });
  it("合併格：中間加欄變大，刪除變小", () => {
    const m = merge(make());
    const wide = cells(insertLine(m, "col", 1, 0))[0];
    expect([attr(wide[0], "gridSpan"), attr(wide[1], "hMerge"), attr(wide[2], "hMerge")]).toEqual(["3", "1", "1"]);
    const first = cells(removeLine(m, "col", 0)!)[0];
    expect([attr(first[0], "gridSpan"), attr(first[0], "hMerge"), first.length]).toEqual([undefined, undefined, 2]);
    expect(attr(cells(removeLine(m, "col", 1)!)[0][0], "gridSpan")).toBeUndefined();
    expect(nextCell(m, "0,0", 1)).toBe("0,2");
    expect(nextCell(m, "1,2", 1)).toBeNull();
  });
});

describe("表格細部調整", () => {
  const make = () => {
    const e = table({ x: 0, y: 0, w: 300, h: 120 }, 3, 3)(5);
    const fill = (k: El | string, at = { n: 0 }): El | string => (typeof k === "string" ? k : k.name === "a:p" ? { ...k, raw: undefined, kids: [{ name: "a:r", attrs: {}, kids: [{ name: "a:t", attrs: {}, kids: [`${"abc"[at.n % 3]}${Math.floor(at.n++ / 3) + 1}`] }] }, ...k.kids] } : { ...k, raw: undefined, kids: k.kids.map((x) => fill(x, at)) });
    return fill(e) as El;
  };
  const text = (e: El) => els(tableOf(e), "a:tr").map((r) => els(r, "a:tc").map((c) => els(child(c, "a:txBody"), "a:p").map(textOf).join("/")).join(" "));

  it("好幾欄一起新增、再製、刪除、搬動；空的欄數得出來", () => {
    const e = insertLines(make(), "col", 1, 2, 0);
    expect(text(e)[0]).toBe("a1   b1 c1");
    expect(text(removeLines(e, "col", 1, 3)!)).toEqual(text(make()));
    expect(removeLines(e, "col", 0, 5)).toBeNull();
    expect(text(copyLines(make(), "row", 0, 2))).toEqual(["a1 b1 c1", "a2 b2 c2", "a1 b1 c1", "a2 b2 c2", "a3 b3 c3"]);
    expect(text(moveLines(make(), "col", 0, 1, 3))[0]).toBe("b1 c1 a1");
    expect(text(moveLines(make(), "row", 1, 3, 0))).toEqual(["a2 b2 c2", "a3 b3 c3", "a1 b1 c1"]);
    expect(spare(insertLines(make(), "row", 3, 2, 2), "row")).toBe(2);
  });

  it("合併與取消：字留著，切開合併格的地方不能搬", () => {
    const m = mergeCells(make(), { t: 1, b: 3, l: 0, r: 2 });
    expect(text(m)).toEqual(["a1 b1 c1", "a2/b2/a3/b3  c2", "  c3"]);
    const g = els(tableOf(m), "a:tr").map((r) => els(r, "a:tc").map((c) => ({ ...c.attrs })));
    expect([g[1][0], g[1][1], g[2][0], g[2][1]]).toEqual([{ gridSpan: "2", rowSpan: "2" }, { hMerge: "1", rowSpan: "2" }, { gridSpan: "2", vMerge: "1" }, { hMerge: "1", vMerge: "1" }]);
    expect([cuts(m, "col", 1), cuts(m, "col", 2), cuts(m, "row", 2)]).toEqual([true, false, true]);
    expect(moveLines(m, "col", 2, 3, 1)).toBe(m);
    expect(els(tableOf(splitCells(m, { t: 2, b: 3, l: 0, r: 1 })), "a:tr").every((r) => els(r, "a:tc").every((c) => !Object.keys(c.attrs).length))).toBe(true);
    expect(text(clearCells(make(), { t: 0, b: 1, l: 0, r: 2 }))[0]).toBe("  c1");
  });

  it("拖邊線：太寬時右邊讓；⌥ 只移動線；平均分配", () => {
    expect(dragged([100, 100, 100], "col", [0], 150, false, 300)).toEqual([150, 50, 100]);
    expect(dragged([100, 100, 100], "col", [0], 290, false, 300)).toEqual([252, 24, 24]);
    expect(dragged([100, 100, 100], "col", [0], 150, true)).toEqual([150, 50, 100]);
    expect(dragged([100, 100, 100], "col", [0, 1], 60, false)).toEqual([60, 60, 100]);
    const now = { col: [50, 100, 150], row: [20, 40] };
    expect(sizing({ even: "col" }, now, null, null, 300, () => 0)).toEqual({ col: [100, 100, 100] });
    expect(sizing({ h: { by: 4 } }, now, { t: 1, b: 2, l: 0, r: 3 }, null, 300, () => 0)).toEqual({ row: [20, 44] });
    expect(sizing({ fit: true }, now, { t: 0, b: 2, l: 0, r: 1 }, null, 300, (a) => (a === "col" ? 70 : 30))).toEqual({ col: [70, 80, 150], row: [30, 30] });
  });
});
