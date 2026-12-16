import { describe, expect, it } from "vitest";
import { attr, child, els, path } from "../xml";
import { addShape, blankSlides, boxOf, shapeAt, SlideFile } from "./file";
import { endsOf, fit, inside, isLine, line, lineAt, resized, setEnds, sizeAt, sizeOf, squared, table } from "./insert";

const W = 1280;
const H = 720;
const pic = { blob: new Blob(), w: 2000, h: 1000 };

describe("新增列：大小和位置", () => {
  it("點一下：預設大小，中心在點的地方；超出的往內推", () => {
    expect(sizeAt({ kind: "text" }, { x: 640, y: 360 }, W, H)).toEqual({ x: 440, y: 336, w: 400, h: 48 });
    expect(sizeAt({ kind: "shape", prst: "ellipse" }, { x: 10, y: 715 }, W, H)).toEqual({ x: 0, y: 560, w: 160, h: 160 });
    expect(sizeAt({ kind: "image", pic }, { x: 640, y: 360 }, W, H)).toEqual({ x: 320, y: 200, w: 640, h: 320 });
    expect(sizeAt({ kind: "table", cols: 3, rows: 2 }, { x: 640, y: 360 }, W, H)).toEqual({ x: 128, y: 320, w: 1024, h: 80 });
    expect(lineAt({ x: 1270, y: 100 }, W, H)).toEqual([{ x: 1040, y: 100 }, { x: 1280, y: 100 }]);
    // 小的投影片：縮到放得下
    expect(fit({ x: 0, y: 0, w: 400, h: 200 }, 200, 200)).toEqual({ x: 0, y: 50, w: 200, h: 100 });
  });

  it("拖曳：往左上也可以；文字只決定寬度，圖片維持比例", () => {
    expect(sizeOf({ kind: "shape", prst: "rect" }, { x: 300, y: 200 }, { x: 100, y: 50 }, W, H)).toEqual({ x: 100, y: 50, w: 200, h: 150 });
    expect(sizeOf({ kind: "text" }, { x: 100, y: 100 }, { x: 600, y: 400 }, W, H)).toEqual({ x: 100, y: 100, w: 500, h: 48 });
    expect(sizeOf({ kind: "image", pic }, { x: 0, y: 0 }, { x: 400, y: 400 }, W, H)).toEqual({ x: 0, y: 100, w: 400, h: 200 });
  });

  it("⇧ 和邊界", () => {
    expect(squared({ x: 100, y: 100 }, { x: 50, y: 180 }, false)).toEqual({ x: 20, y: 180 });
    const p = squared({ x: 0, y: 0 }, { x: 200, y: 12 }, true);
    expect([p.x, p.y].map(Math.round)).toEqual([200, 0]);
    expect(inside({ x: 1200, y: 100 }, { x: 1360, y: 260 }, W, H)).toEqual({ x: 1280, y: 180 });
    expect(inside({ x: 100, y: 100 }, { x: -100, y: 100 }, W, H)).toEqual({ x: 0, y: 100 });
  });
});

describe("新增列：存進檔案", () => {
  it("線條的方向、箭頭，存檔重開一樣", async () => {
    const f = await SlideFile.open(await blankSlides());
    const s = f.deck.slides[0];
    const r = addShape(s.root, line({ x: 300, y: 50 }, { x: 100, y: 250 }, 2));
    const g = await SlideFile.open(await f.save({ slides: [{ ...s, root: r.root }] }));
    const e = shapeAt(g.deck.slides[0].root, r.id)!;
    const b = boxOf(e, undefined);
    expect(b).toMatchObject({ x: 100, y: 50, w: 200, h: 200, flipH: true, flipV: false });
    expect(endsOf(b)).toEqual([{ x: 300, y: 50 }, { x: 100, y: 250 }]);
    expect(isLine(e, b)).toBe(true);
    expect(els(path(e, "p:spPr", "a:ln")).map((k) => k.name)).toEqual(["a:solidFill", "a:headEnd", "a:tailEnd"]);
    // 拉到另一邊：翻轉跟著拿掉
    expect(boxOf(setEnds(e, { x: 0, y: 0 }, { x: 10, y: 20 }), undefined)).toMatchObject({ w: 10, h: 20, flipH: false, flipV: false });
  });

  it("表格：幾欄幾列，改大小時欄寬列高一起改", async () => {
    const f = await SlideFile.open(await blankSlides());
    const s = f.deck.slides[0];
    const r = addShape(s.root, table({ x: 100, y: 100, w: 400, h: 120 }, 4, 3));
    const g = await SlideFile.open(await f.save({ slides: [{ ...s, root: r.root }] }));
    const e = shapeAt(g.deck.slides[0].root, r.id)!;
    const tbl = (x: typeof e) => path(x, "a:graphic", "a:graphicData", "a:tbl")!;
    expect(els(tbl(e), "a:tr").map((t) => els(t, "a:tc").length)).toEqual([4, 4, 4]);
    const big = resized(e, { x: 0, y: 0, w: 800, h: 60 });
    expect(boxOf(big, undefined)).toMatchObject({ x: 0, y: 0, w: 800, h: 60 });
    expect(els(child(tbl(big), "a:tblGrid")).map((c) => Number(attr(c, "w")) / 9525)).toEqual([200, 200, 200, 200]);
    expect(els(tbl(big), "a:tr").map((c) => Number(attr(c, "h")) / 9525)).toEqual([20, 20, 20]);
  });
});
