import { describe, expect, it } from "vitest";
import { attr, path, walk } from "../xml";
import { group, place, placed, removeAt } from "./arrange";
import { prepare, takeOf } from "./clip";
import { addRelTo, addShape, blankSlides, figure, picture, shapeAt, shapesOf, SlideFile, type Slide } from "./file";
import { table } from "./insert";
import { insertLine } from "./table";

const open = async () => SlideFile.open(await blankSlides());
const blank = (f: SlideFile): Slide => {
  const s = f.blank([...f.layouts.keys()][0]);
  return { ...s, root: removeAt(s.root, shapesOf(s.root).map((x) => x.id)) };
};
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));

async function made(f: SlideFile) {
  const r = addRelTo(blank(f), "image", await f.pkg.addImage("ppt", new Blob([PNG], { type: "image/png" })));
  let root = addShape(r.slide.root, picture({ x: 100, y: 100, w: 200, h: 200 }, r.id)).root;
  root = addShape(root, figure({ x: 400, y: 150, w: 200, h: 100 }, "rect")).root;
  const g = group(root, shapesOf(root).map((x) => x.id));
  return { slide: { ...r.slide, root: g.root }, id: g.id };
}

describe("複製、貼到別張和別份簡報", () => {
  it("同一張往右下移 20，再貼再移；別張在原位", async () => {
    const f = await open();
    const { slide, id } = await made(f);
    const c = takeOf(f, slide, [id]);
    const one = (await prepare(f, c))!.put(slide);
    const two = (await prepare(f, c))!.put(one.slide);
    expect([one, two].map((r) => Math.round(placed(r.slide.root, r.ids[0], undefined).x))).toEqual([120, 140]);
    expect(two.slide.rels).toHaveLength(slide.rels.length);
    const away = (await prepare(f, c))!.put(blank(f));
    expect(placed(away.slide.root, away.ids[0], undefined).x).toBeCloseTo(100);
  });

  it("別份簡報：圖片一起帶過去，存檔後還在；帶不走的不貼", async () => {
    const [a, b] = [await open(), await open()];
    const { slide, id } = await made(a);
    const c = takeOf(a, slide, [id]);
    a.close();
    const { slide: s, ids } = (await prepare(b, c))!.put(blank(b));
    const t = addShape(s.root, table({ x: 100, y: 400, w: 600, h: 120 }, 3, 3));
    const grown = insertLine(shapeAt(t.root, t.id)!, "col", 1, 0);
    const turned = place(addShape(s.root, () => grown).root, ids[0], { ...placed(s.root, ids[0], undefined), rot: 15 }, undefined);
    const blob = await b.save({ slides: [{ ...s, root: turned }] });
    const again = await SlideFile.open(await blob.arrayBuffer());
    const back = again.deck.slides[0];
    let rid = "";
    walk(back.root, (e) => void (e.name === "a:blip" && (rid = attr(e, "r:embed")!)));
    const target = back.rels.find((r) => r.id === rid)!.target;
    expect(new Uint8Array(await (await again.pkg.imageBlob(target))!.arrayBuffer())).toEqual(PNG);
    expect(attr(path(shapeAt(back.root, ids[0]), "p:grpSpPr", "a:xfrm"), "rot")).toBe(String(15 * 60000));

    const chart = takeOf(b, { ...s, rels: s.rels.map((r) => (r.type === "image" ? { ...r, type: "chart" } : r)) }, ids);
    expect((await prepare(again, chart))!.lost).toBe(1);
  });
});
