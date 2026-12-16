// 新增列放到投影片上的東西：大小、線條、表格（Design/office-spec.md「新增列：快速放東西到投影片」）。座標是投影片自己的。
import type { Picture } from "../use";
import { attr, child, el, path as down, setChild, withAttrs, withKids, type El } from "../xml";
import { geom, nv, PX, readBox, setBox, type Box } from "./file";

export type Rect = Pick<Box, "x" | "y" | "w" | "h">;
export interface Pt {
  x: number;
  y: number;
}

/** 選著、等著放到投影片上的工具 */
export type Tool =
  | { kind: "text" }
  | { kind: "shape"; prst: string }
  /** arrows：有幾個箭頭 */
  | { kind: "line"; arrows: 0 | 1 | 2 }
  | { kind: "image"; pic: Picture }
  | { kind: "table"; cols: number; rows: number }
  /** 編輯版面時的框 */
  | { kind: "frame"; frame: "title" | "body" | "pic" };

/** 比投影片大的縮到放得下（比例不變），超出去的往內推 */
export function fit(b: Rect, w: number, h: number): Rect {
  const k = Math.min(1, w / b.w, h / b.h);
  const [bw, bh] = [b.w * k, b.h * k];
  const x = b.x + (b.w - bw) / 2;
  const y = b.y + (b.h - bh) / 2;
  return { x: Math.max(0, Math.min(w - bw, x)), y: Math.max(0, Math.min(h - bh, y)), w: bw, h: bh };
}

/** 直接點一下時的大小，中心在點的地方 */
export function sizeAt(t: Exclude<Tool, { kind: "line" }>, p: Pt, w: number, h: number): Rect {
  const [bw, bh] = ((): [number, number] => {
    if (t.kind === "text") return [400, 48];
    if (t.kind === "shape") return ["ellipse", "star5"].includes(t.prst) ? [160, 160] : [240, 140];
    if (t.kind === "table") return [w * 0.8, t.rows * ROW];
    if (t.kind === "frame") return t.frame === "title" ? [w * 0.8, 120] : [w * 0.4, h * 0.5];
    const k = Math.min(1, (w * 0.5) / t.pic.w, (h * 0.5) / t.pic.h);
    return [t.pic.w * k, t.pic.h * k];
  })();
  return fit({ x: p.x - bw / 2, y: p.y - bh / 2, w: bw, h: bh }, w, h);
}
export const lineAt = (p: Pt, w: number, h: number): [Pt, Pt] => {
  const b = fit({ x: p.x - 120, y: p.y, w: 240, h: 0 }, w, h);
  return [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }];
};

/** ⇧：線轉到最近的 45 度；其他的是正方形 */
export function squared(a: Pt, b: Pt, line: boolean): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (line) {
    const t = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const d = dx * Math.cos(t) + dy * Math.sin(t);
    return { x: a.x + d * Math.cos(t), y: a.y + d * Math.sin(t) };
  }
  const s = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + (dx < 0 ? -s : s), y: a.y + (dy < 0 ? -s : s) };
}
/** 沿著 a → b 縮回投影片裡面，方向不變 */
export function inside(a: Pt, b: Pt, w: number, h: number): Pt {
  const k = (from: number, to: number, max: number) => (to > max ? (max - from) / (to - from) : to < 0 ? from / (from - to) : 1);
  const t = Math.max(0, Math.min(1, k(a.x, b.x, w), k(a.y, b.y, h)));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** 拖曳出來的範圍。文字只決定寬度，圖片維持比例 */
export function sizeOf(t: Exclude<Tool, { kind: "line" }>, a: Pt, b: Pt, w: number, h: number): Rect {
  const r = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(8, Math.abs(b.x - a.x)), h: Math.max(8, Math.abs(b.y - a.y)) };
  if (t.kind === "text") return fit({ ...r, w: Math.max(40, r.w), h: 48 }, w, h);
  if (t.kind === "table") return fit({ ...r, w: Math.max(t.cols * 40, r.w), h: Math.max(t.rows * ROW, r.h) }, w, h);
  if (t.kind === "image") {
    const k = Math.min(r.w / t.pic.w, r.h / t.pic.h);
    return { x: r.x + (r.w - t.pic.w * k) / 2, y: r.y + (r.h - t.pic.h * k) / 2, w: t.pic.w * k, h: t.pic.h * k };
  }
  return fit(r, w, h);
}

// ---------- 線條 ----------

const solid = (clr: string, more: El[] = []) => el("a:solidFill", {}, [el("a:schemeClr", { val: clr }, more)]);

/** 從 a 到 b 的線；箭頭先加在 b */
export const line = (a: Pt, b: Pt, arrows: 0 | 1 | 2) => (id: number): El => {
  const e = el("p:cxnSp", {}, [
    nv("p:nvCxnSpPr", id, `線條 ${id}`),
    geom({ x: 0, y: 0, w: 0, h: 0 }, arrows ? "straightConnector1" : "line", [
      el("a:ln", { w: 28575 }, [solid("accent1"), arrows === 2 && el("a:headEnd", { type: "triangle" }), arrows > 0 && el("a:tailEnd", { type: "triangle" })]),
    ]),
  ]);
  return setEnds(e, a, b);
};
/** 可以拉兩端的直線（轉過角度的不算） */
export const isLine = (e: El | undefined, b: Box) => e?.name === "p:cxnSp" && !b.rot && ["line", "straightConnector1"].includes(attr(down(e, "p:spPr", "a:prstGeom"), "prst") ?? "");
export const endsOf = (b: Box): [Pt, Pt] => [
  { x: b.flipH ? b.x + b.w : b.x, y: b.flipV ? b.y + b.h : b.y },
  { x: b.flipH ? b.x : b.x + b.w, y: b.flipV ? b.y : b.y + b.h },
];
export function setEnds(e: El, a: Pt, b: Pt): El {
  const next = setBox(e, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  const pr = child(next, "p:spPr")!;
  return setChild(next, "p:spPr", setChild(pr, "a:xfrm", withAttrs(child(pr, "a:xfrm")!, { flipH: b.x < a.x ? 1 : null, flipV: b.y < a.y ? 1 : null })));
}

// ---------- 表格 ----------

const ROW = 40;
const TABLE = "http://schemas.openxmlformats.org/drawingml/2006/table";
/** 「沒有樣式」：標題列的底色和框線直接寫在格子裡，每個軟體看到的都一樣 */
const PLAIN = "{2D5ABB26-0587-4C30-8999-92F81FD0307C}";

export const table = (b: Rect, cols: number, rows: number) => (id: number): El => {
  const edge = (k: string) => el(k, { w: 9525 }, [solid("accent1", [el("a:lumMod", { val: 40000 }), el("a:lumOff", { val: 60000 })])]);
  const cell = (head: boolean) =>
    el("a:tc", {}, [
      el("a:txBody", {}, [el("a:bodyPr"), el("a:lstStyle"), el("a:p", {}, [el("a:endParaRPr", { b: head ? 1 : undefined }, [solid(head ? "bg1" : "tx1")])])]),
      el("a:tcPr", { anchor: "ctr" }, [edge("a:lnL"), edge("a:lnR"), edge("a:lnT"), edge("a:lnB"), head ? solid("accent1") : el("a:noFill")]),
    ]);
  const frame = el("p:graphicFrame", {}, [
    nv("p:nvGraphicFramePr", id, `表格 ${id}`, el("p:cNvGraphicFramePr", {}, [el("a:graphicFrameLocks", { noGrp: 1 })])),
    el("p:xfrm"),
    el("a:graphic", {}, [
      el("a:graphicData", { uri: TABLE }, [
        el("a:tbl", {}, [
          el("a:tblPr", { firstRow: 1 }, [el("a:tableStyleId", {}, [PLAIN])]),
          el("a:tblGrid", {}, Array.from({ length: cols }, () => el("a:gridCol", { w: Math.round((b.w / cols) * PX) }))),
          ...Array.from({ length: rows }, (_, y) => el("a:tr", { h: Math.round((b.h / rows) * PX) }, Array.from({ length: cols }, () => cell(y === 0)))),
        ]),
      ]),
    ]),
  ]);
  return setBox(frame, b);
};

/** 改大小：表格的欄寬、列高一起照比例改 */
export function resized(e: El, b: Rect): El {
  const next = setBox(e, b);
  const graphic = child(next, "a:graphic");
  const data = child(graphic, "a:graphicData");
  const tbl = child(data, "a:tbl");
  if (e.name !== "p:graphicFrame" || !graphic || !data || !tbl) return next;
  const was = readBox(child(e, "p:xfrm"));
  if (!was?.w || !was.h) return next;
  const scale = (x: El, k: string, by: number) => withAttrs(x, { [k]: Math.max(1, Math.round(Number(attr(x, k) ?? 0) * by)) });
  const done = withKids(
    tbl,
    tbl.kids.map((k) => {
      if (typeof k === "string") return k;
      if (k.name === "a:tr") return scale(k, "h", b.h / was.h);
      return k.name === "a:tblGrid" ? withKids(k, k.kids.map((c) => (typeof c !== "string" && c.name === "a:gridCol" ? scale(c, "w", b.w / was.w) : c))) : k;
    }),
  );
  return setChild(next, "a:graphic", setChild(graphic, "a:graphicData", setChild(data, "a:tbl", done)));
}
