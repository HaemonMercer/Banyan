// 排版工具（Design/office-spec.md「第二輪改進」B）：群組裡外的位置換算、對齊、平均分布、群組、旋轉、複製。
// 「投影片上的位置」都是投影片自己的座標；群組裡的東西在檔案裡用的是群組的座標，這裡負責換算。
import { attr, child, el, els, setChild, walk, withAttrs, withKids, type El } from "../xml";
import { boxOf, editShape, isShape, nextId, nv, placeholder, PX, readBox, setBox, shapeAt, shapesOf, withTree, xfrmOf, type Box, type Layout, type Slide } from "./file";
import { resized, type Pt, type Rect } from "./insert";
import { inner } from "./SlideArt";

export const parentOf = (id: string) => (id.includes(".") ? id.slice(0, id.lastIndexOf(".")) : "");
const indexOf = (id: string) => Number(id.slice(id.lastIndexOf(".") + 1));
const rad = (deg: number) => (deg * Math.PI) / 180;
const turn = (p: Pt, deg: number): Pt => ({ x: p.x * Math.cos(rad(deg)) - p.y * Math.sin(rad(deg)), y: p.x * Math.sin(rad(deg)) + p.y * Math.cos(rad(deg)) });
const norm = (deg: number) => ((deg % 360) + 360) % 360;
/** 轉了大約 90 度：寬和高對調 */
const sideways = (rot: number) => norm(rot + 45) % 180 >= 90;

/** 轉過之後佔的範圍 */
export function bounds(b: Box): Rect {
  if (!b.rot) return { x: b.x, y: b.y, w: b.w, h: b.h };
  const [c, s] = [Math.abs(Math.cos(rad(b.rot))), Math.abs(Math.sin(rad(b.rot)))];
  const w = b.w * c + b.h * s;
  const h = b.w * s + b.h * c;
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}
export function union(list: Rect[]): Rect {
  const x = Math.min(...list.map((b) => b.x));
  const y = Math.min(...list.map((b) => b.y));
  return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
}

// ---------- 群組的座標 ----------

interface Frame {
  box: Box;
  /** 群組裡面的座標範圍 */
  ch: Rect;
}
function frameOf(g: El): Frame {
  const x = xfrmOf(g);
  const box = readBox(x) ?? { x: 0, y: 0, w: 0, h: 0, rot: 0, flipH: false, flipV: false };
  const off = child(x, "a:chOff");
  const ext = child(x, "a:chExt");
  const n = (e: El | undefined, k: string, d: number) => (e ? Number(attr(e, k) ?? 0) / PX : d);
  return { box, ch: { x: n(off, "x", box.x), y: n(off, "y", box.y), w: n(ext, "cx", box.w), h: n(ext, "cy", box.h) } };
}
const scaleOf = (f: Frame) => ({ x: f.ch.w ? f.box.w / f.ch.w : 1, y: f.ch.h ? f.box.h / f.ch.h : 1 });

/** 群組裡 → 群組外 */
function out(b: Box, f: Frame): Box {
  const k = scaleOf(f);
  const g = f.box;
  const swap = sideways(b.rot);
  const w = b.w * (swap ? k.y : k.x);
  const h = b.h * (swap ? k.x : k.y);
  let p = { x: (b.x + b.w / 2 - f.ch.x) * k.x - g.w / 2, y: (b.y + b.h / 2 - f.ch.y) * k.y - g.h / 2 };
  p = turn({ x: g.flipH ? -p.x : p.x, y: g.flipV ? -p.y : p.y }, g.rot);
  return {
    x: g.x + g.w / 2 + p.x - w / 2,
    y: g.y + g.h / 2 + p.y - h / 2,
    w,
    h,
    rot: norm(g.rot + (g.flipH !== g.flipV ? -b.rot : b.rot)),
    flipH: b.flipH !== g.flipH,
    flipV: b.flipV !== g.flipV,
  };
}
/** 群組外 → 群組裡 */
function into(b: Box, f: Frame): Box {
  const k = scaleOf(f);
  const g = f.box;
  const r = norm(b.rot - g.rot);
  const rot = norm(g.flipH !== g.flipV ? -r : r);
  const swap = sideways(rot);
  const w = b.w / ((swap ? k.y : k.x) || 1);
  const h = b.h / ((swap ? k.x : k.y) || 1);
  let p = turn({ x: b.x + b.w / 2 - g.x - g.w / 2, y: b.y + b.h / 2 - g.y - g.h / 2 }, -g.rot);
  p = { x: g.flipH ? -p.x : p.x, y: g.flipV ? -p.y : p.y };
  return { x: (p.x + g.w / 2) / (k.x || 1) + f.ch.x - w / 2, y: (p.y + g.h / 2) / (k.y || 1) + f.ch.y - h / 2, w, h, rot, flipH: b.flipH !== g.flipH, flipV: b.flipV !== g.flipV };
}
/** 外面的群組，由裡到外 */
function framesOf(root: El, id: string): Frame[] {
  const list: Frame[] = [];
  for (let p = parentOf(id); p; p = parentOf(p)) list.push(frameOf(shapeAt(root, p)!));
  return list;
}

/** 在投影片上的位置 */
export const placed = (root: El, id: string, l: Layout | undefined): Box => framesOf(root, id).reduce(out, boxOf(inner(shapeAt(root, id)!), l));

/** 換位置、大小、角度、翻轉（自己那一層的座標） */
function boxed(e: El, b: Box, l?: Layout): El {
  const was = boxOf(e, l);
  const same = Math.abs(was.w - b.w) < 0.01 && Math.abs(was.h - b.h) < 0.01;
  let next = same ? setBox(e, { ...b, w: was.w, h: was.h }) : e.name === "p:graphicFrame" ? resized(e, b) : setBox(e, b);
  if (e.name !== "p:graphicFrame" && (norm(was.rot) !== norm(b.rot) || was.flipH !== b.flipH || was.flipV !== b.flipV || !xfrmOf(e))) next = withXfrm(next, { rot: Math.round(norm(b.rot) * 60000) || null, flipH: b.flipH ? 1 : null, flipV: b.flipV ? 1 : null });
  // 群組縮放：裡面的大小直接改掉，字才不會變形（和 PowerPoint 一樣）
  return e.name === "p:grpSp" && !same ? flat(next) : next;
}
const ORDER = ["a:off", "a:ext", "a:chOff", "a:chExt"];
const prOf = (e: El) => (e.name === "p:grpSp" ? "p:grpSpPr" : "p:spPr");
function withXfrm(e: El, attrs: Parameters<typeof withAttrs>[1], ch?: Rect): El {
  const pr = child(e, prOf(e))!;
  let x = withAttrs(child(pr, "a:xfrm")!, attrs);
  if (ch) {
    x = setChild(x, "a:chOff", el("a:chOff", { x: Math.round(ch.x * PX), y: Math.round(ch.y * PX) }), ORDER);
    x = setChild(x, "a:chExt", el("a:chExt", { cx: Math.round(ch.w * PX), cy: Math.round(ch.h * PX) }), ORDER);
  }
  return setChild(e, prOf(e), setChild(pr, "a:xfrm", x));
}
/** 群組裡的比例變成 1：看起來一樣，但裡面用的就是外面的大小 */
export function flat(g: El): El {
  const f = frameOf(g);
  const k = scaleOf(f);
  if (!xfrmOf(g) || (Math.abs(k.x - 1) < 1e-4 && Math.abs(k.y - 1) < 1e-4)) return g;
  const plain: Frame = { ch: f.ch, box: { ...f.box, rot: 0, flipH: false, flipV: false } };
  return withXfrm(withKids(g, g.kids.map((c) => (isShape(c) && c.name !== "mc:AlternateContent" && c.name !== "p:contentPart" ? boxed(c, out(boxOf(c, undefined), plain)) : c))), {}, f.box);
}

/** 群組的範圍剛好包住裡面的東西，裡面的東西不動 */
function refit(root: El, id: string): El {
  let next = root;
  for (let p = parentOf(id); p; p = parentOf(p))
    next = editShape(next, p, (g) => {
      const list = g.kids.filter(isShape).map((k) => bounds(boxOf(inner(k), undefined)));
      if (!list.length) return null;
      const f = frameOf(g);
      const ch = union(list);
      if (["x", "y", "w", "h"].every((k) => Math.abs(ch[k as "x"] - f.ch[k as "x"]) < 0.01)) return g;
      const b = out({ ...ch, rot: 0, flipH: false, flipV: false }, f);
      return withXfrm(setBox(g, b), {}, ch);
    });
  return next;
}

/** 照投影片上的位置放 */
export function place(root: El, id: string, b: Box, l: Layout | undefined): El {
  const own = framesOf(root, id).reverse().reduce(into, b);
  return refit(editShape(root, id, (e) => boxed(e, own, l)), id);
}
export const movable = (e: El | undefined) => !!e && e.name !== "mc:AlternateContent" && e.name !== "p:contentPart";
export const nudge = (root: El, ids: string[], dx: number, dy: number, l: Layout | undefined): El =>
  ids.reduce((r, id) => {
    if (!movable(shapeAt(r, id))) return r;
    const b = placed(r, id, l);
    return place(r, id, { ...b, x: b.x + dx, y: b.y + dy }, l);
  }, root);

/** 投影片上的點 → 這個東西所在那一層的座標（拉線的兩端） */
export const localPoint = (root: El, id: string, p: Pt): Pt => {
  const b = framesOf(root, id).reverse().reduce(into, { ...p, w: 0, h: 0, rot: 0, flipH: false, flipV: false });
  return { x: b.x, y: b.y };
};
export const editAt = (root: El, id: string, f: (e: El) => El | null) => refit(editShape(root, id, f), id);

/** 刪掉；從後面刪，前面的位置才不會跑掉。群組空了就一起拿掉 */
export const removeAt = (root: El, ids: string[]): El => {
  const next = [...ids].sort((a, b) => indexOf(b) - indexOf(a)).reduce((r, id) => editShape(r, id, () => null), root);
  return ids.length ? refit(next, ids[0]) : next;
};

// ---------- 縮放、旋轉 ----------

/** 拉一個角：dx、dy 是沿著這個東西自己方向的距離；對面那個角不動 */
export function pulled(b: Box, corner: string, dx: number, dy: number): Box {
  const w = corner.includes("w");
  const n = corner.includes("n");
  const nw = Math.max(8, b.w + (w ? -dx : dx));
  const nh = Math.max(8, b.h + (n ? -dy : dy));
  const c = turn({ x: ((w ? -1 : 1) * (nw - b.w)) / 2, y: ((n ? -1 : 1) * (nh - b.h)) / 2 }, b.rot);
  return { ...b, x: b.x + b.w / 2 + c.x - nw / 2, y: b.y + b.h / 2 + c.y - nh / 2, w: nw, h: nh };
}
/** 好幾個一起縮放 */
export function scaled(root: El, ids: string[], from: Rect, to: Rect, l: Layout | undefined): El {
  const kx = from.w ? to.w / from.w : 1;
  const ky = from.h ? to.h / from.h : 1;
  return ids.reduce((r, id) => {
    const b = placed(r, id, l);
    const swap = sideways(b.rot);
    const w = b.w * (swap ? ky : kx);
    const h = b.h * (swap ? kx : ky);
    return place(r, id, { ...b, w, h, x: to.x + (b.x + b.w / 2 - from.x) * kx - w / 2, y: to.y + (b.y + b.h / 2 - from.y) * ky - h / 2 }, l);
  }, root);
}
/** 圓點拖到這裡時的角度。⇧ 每 15 度；靠近直的、橫的會吸過去 */
export function angleAt(b: Box, p: Pt, step: boolean): number {
  const a = norm((Math.atan2(p.y - b.y - b.h / 2, p.x - b.x - b.w / 2) * 180) / Math.PI + 90);
  if (step) return norm(Math.round(a / 15) * 15);
  const near = Math.round(a / 90) * 90;
  return norm(Math.abs(a - near) < 3 ? near : Math.round(a));
}

// ---------- 對齊、分布 ----------

export type Align = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
/** 兩個以上對齊彼此；一個對齊投影片 */
export function align(root: El, ids: string[], how: Align, page: Rect, l: Layout | undefined): El {
  const list = ids.map((id) => ({ id, r: bounds(placed(root, id, l)) }));
  const u = list.length > 1 ? union(list.map((x) => x.r)) : page;
  return list.reduce((t, { id, r }) => {
    const dx = { left: u.x - r.x, hcenter: u.x + u.w / 2 - r.x - r.w / 2, right: u.x + u.w - r.x - r.w }[how as string] ?? 0;
    const dy = { top: u.y - r.y, vcenter: u.y + u.h / 2 - r.y - r.h / 2, bottom: u.y + u.h - r.y - r.h }[how as string] ?? 0;
    return nudge(t, [id], dx, dy, l);
  }, root);
}
/** 頭尾不動，中間的間距一樣 */
export function distribute(root: El, ids: string[], axis: "x" | "y", l: Layout | undefined): El {
  const size = axis === "x" ? "w" : "h";
  const list = ids.map((id) => ({ id, r: bounds(placed(root, id, l)) })).sort((a, b) => a.r[axis] + a.r[size] / 2 - b.r[axis] - b.r[size] / 2);
  const u = union(list.map((x) => x.r));
  const gap = (u[size] - list.reduce((n, x) => n + x.r[size], 0)) / (list.length - 1);
  let at = u[axis];
  return list.reduce((t, { id, r }) => {
    const d = at - r[axis];
    at += r[size] + gap;
    return nudge(t, [id], axis === "x" ? d : 0, axis === "y" ? d : 0, l);
  }, root);
}

// ---------- 群組 ----------

/** 版面配置的框、表格和圖表、看不懂的內容不能放進群組 */
export const canGroup = (root: El, ids: string[]) =>
  ids.length > 1 &&
  ids.every((id) => {
    const e = shapeAt(root, id);
    return movable(e) && e!.name !== "p:graphicFrame" && !placeholder(e!);
  });

export function group(root: El, ids: string[]): { root: El; id: string } {
  const up = parentOf(ids[0]);
  const at = ids.map(indexOf).sort((a, b) => a - b);
  const id = nextId(root);
  const rebuild = (box: El): El => {
    const mine = at.map((i) => box.kids[i] as El);
    const u = union(mine.map((e) => bounds(boxOf(e, undefined))));
    const g = withXfrm(setBox(el("p:grpSp", {}, [nv("p:nvGrpSpPr", id, `群組 ${id}`), el("p:grpSpPr"), ...mine]), u), {}, u);
    return withKids(box, box.kids.flatMap((k, i) => (i === at[at.length - 1] ? [g] : at.includes(i) ? [] : [k])));
  };
  const to = at[at.length - 1] - (at.length - 1);
  return { root: up ? editShape(root, up, rebuild) : withTree(root, rebuild), id: up ? `${up}.${to}` : String(to) };
}

/** 取消群組：裡面的東西留在原地 */
export function ungroup(root: El, id: string): { root: El; ids: string[] } {
  const g = shapeAt(root, id);
  if (g?.name !== "p:grpSp") return { root, ids: [id] };
  const f = frameOf(g);
  const fill = els(child(g, "p:grpSpPr")).find((k) => /^a:(no|solid|grad|blip|patt)Fill$/.test(k.name));
  const kids = g.kids.filter(isShape).map((e) => {
    if (!movable(e)) return e;
    const next = boxed(e, out(boxOf(e, undefined), f));
    // 用群組填滿的：把群組的填滿抄過來
    const pr = child(next, "p:spPr");
    return pr && child(pr, "a:grpFill") ? setChild(next, "p:spPr", withKids(pr, pr.kids.flatMap((k) => (typeof k !== "string" && k.name === "a:grpFill" ? (fill ? [fill] : []) : [k])))) : next;
  });
  const up = parentOf(id);
  const at = indexOf(id);
  const open = (box: El) => withKids(box, box.kids.flatMap((k, i) => (i === at ? kids : [k])));
  return { root: up ? editShape(root, up, open) : withTree(root, open), ids: kids.map((_, i) => (up ? `${up}.${at + i}` : String(at + i))) };
}

// ---------- 複製 ----------

/** 複製出來的東西：位置是投影片上的，關聯另外記 */
export function lift(s: Slide, ids: string[], l: Layout | undefined): El[] {
  return [...ids].sort((a, b) => indexOf(a) - indexOf(b)).flatMap((id) => {
    const e = shapeAt(s.root, id)!;
    return movable(e) ? [boxed(e, placed(s.root, id, l), l)] : [];
  });
}
/** 用到的關聯 id（圖片、連結、圖表） */
export function relsIn(list: El[]): string[] {
  const set = new Set<string>();
  list.forEach((e) => walk(e, (k) => Object.entries(k.attrs).forEach(([n, v]) => n.startsWith("r:") && v && set.add(v))));
  return [...set];
}
/** 放到投影片上：換新的編號、換關聯 id、移一點位置。回傳新的位置 */
export function drop(root: El, list: El[], rels: Map<string, string>, by: number, l: Layout | undefined): { root: El; ids: string[] } {
  let n = nextId(root);
  const fresh = (e: El): El => {
    const attrs = Object.fromEntries(Object.entries(e.attrs).map(([k, v]) => [k, e.name === "p:cNvPr" && k === "id" ? String(n++) : k.startsWith("r:") ? (rels.get(v) ?? v) : v]));
    return { name: e.name, attrs, kids: e.kids.map((k) => (typeof k === "string" ? k : fresh(k))) };
  };
  const ids: string[] = [];
  let next = root;
  for (const e of list) {
    const made = fresh(e);
    next = withTree(next, (t) => {
      const ext = t.kids.findIndex((k) => typeof k !== "string" && k.name === "p:extLst");
      const at = ext < 0 ? t.kids.length : ext;
      ids.push(String(at));
      return withKids(t, [...t.kids.slice(0, at), made, ...t.kids.slice(at)]);
    });
  }
  return { root: by ? nudge(next, ids, by, by, l) : next, ids };
}

/** 框到的東西（最外面那一層） */
export const touched = (root: El, r: Rect, l: Layout | undefined) =>
  shapesOf(root).flatMap(({ id }) => {
    const b = bounds(placed(root, id, l));
    return b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y ? [id] : [];
  });
