// 卡片 → 一張新的投影片：名字是標題，其餘是重點，圖片放在右邊（Design/office-spec.md「和白板上的東西結合」）。
import type { JSONContent } from "@tiptap/core";
import type { Picture } from "../use";
import { attr, el, els, setChild, textOf, withKids, child, type El } from "../xml";
import type { CardEnv } from "../word/cards";
import { frameKeys, numbered, numOn } from "./plan";
import { addRelTo, addShape, boxOf, editShape, fillText, picture, placeholder, shapeAt, shapesOf, type Layout, type Slide, type SlideFile } from "./file";

export interface Line {
  lvl: number;
  /** 從哪裡來的：清單的一項、標題、一般段落 */
  from: "list" | "head" | "text";
  runs: El[];
  text: string;
}
const run = (text: string, marks: JSONContent["marks"] = [], b = false) => {
  const has = (t: string) => marks.some((m) => m.type === t);
  return el("a:r", {}, [el("a:rPr", { lang: "zh-TW", b: b || has("bold") ? 1 : undefined, i: has("italic") ? 1 : undefined, u: has("underline") ? "sng" : undefined, strike: has("strike") ? "sngStrike" : undefined }), el("a:t", {}, [text])]);
};

export function linesOf(blocks: JSONContent[], env: CardEnv, images: string[]): Line[] {
  const out: Line[] = [];
  const line = (n: JSONContent, lvl: number, from: Line["from"], before = "") => {
    const bold = from === "head";
    const line: Line = { lvl, from, runs: before ? [run(before)] : [], text: before };
    const push = () => void (line.text.trim() && out.push({ ...line }));
    for (const k of n.content ?? []) {
      if (k.type === "hardBreak") {
        push();
        line.runs = [];
        line.text = "";
        continue;
      }
      const t = k.type === "cardLink" ? env.cardName((k.attrs?.id as string) ?? "") : (k.text ?? "");
      if (!t) continue;
      line.runs = [...line.runs, run(t, k.marks, bold)];
      line.text += t;
    }
    push();
  };
  const walk = (b: JSONContent, lvl: number, before = "", from: Line["from"] = "text") => {
    if (b.type === "image") images.push((b.attrs?.media as string) ?? "");
    else if (b.type?.endsWith("List")) {
      for (const item of b.content ?? []) (item.content ?? []).forEach((k, i) => walk(k, k.type?.endsWith("List") ? Math.min(8, lvl + 1) : lvl, i || b.type !== "taskList" ? "" : item.attrs?.checked ? "☑ " : "☐ ", "list"));
    } else if (b.type === "blockquote") (b.content ?? []).forEach((k) => walk(k, lvl, "", from));
    else if (b.type === "codeBlock") (b.content ?? []).map((k) => k.text ?? "").join("").split("\n").forEach((t) => t.trim() && out.push({ lvl, from, runs: [run(t)], text: t }));
    else if (b.type !== "horizontalRule") line(b, lvl, b.type === "heading" ? "head" : from, before);
  };
  blocks.forEach((b) => walk(b, 0));
  return out;
}

/** prev：前一張投影片，用同一個母片 */
export async function toSlide(f: SlideFile, prev: Slide | undefined, name: string, blocks: JSONContent[], env: CardEnv): Promise<Slide> {
  const ids: string[] = [];
  const lines = linesOf(blocks, env, ids);
  // 名字就是第一行的話不用寫兩次
  const title = name.trim() || lines[0]?.text.trim() || "";
  if (lines[0]?.text.trim() === title) lines.shift();
  const pics = (await Promise.all(ids.map((id) => env.picture(id)))).filter((p): p is Picture => !!p);
  return layOut(f, prev, title, lines, pics);
}

/** 標題、重點、圖片排成一張投影片；cover 是封面、章節頁 */
export async function layOut(f: SlideFile, prev: Slide | undefined, title: string, lines: Line[], pics: Picture[], cover = false): Promise<Slide> {
  const master = prev && f.layoutOf(prev)?.master;
  const all = [...f.layouts.values()];
  const list = all.some((l) => l.master === master) ? all.filter((l) => l.master === master) : all;
  const kind = (l: Layout) => attr(l.root, "type");
  const bodies = (l: Layout) => shapesOf(l.root).filter(({ e }) => isBody(e)).length;
  /** 先看種類；自己做的版面沒有寫種類，看有哪些框 */
  const pickBy = (type: string, keys: string) => list.find((l) => kind(l) === type) ?? list.find((l) => !kind(l) && frameKeys(l.root) === keys);
  const layout =
    (cover ? pickBy("title", "subTitle,title") : undefined) ??
    (pics.length && lines.length ? pickBy("twoObj", "body,body,title") : pics.length ? pickBy("titleOnly", "title") : undefined) ??
    list.find((l) => kind(l) === "obj" || kind(l) === "tx") ??
    pickBy("obj", "body,title") ??
    list.find((l) => bodies(l) > 0) ??
    list[0];
  let s = numbered(f.blank(layout.part), layout.root, numOn(layout.root));
  const find = (ok: (e: El) => boolean) => shapesOf(s.root).filter(({ e }) => ok(e));
  const set = (id: string, ps: El[], fit?: El) =>
    void (s = {
      ...s,
      root: editShape(s.root, id, (e) => {
        const next = fillText(e, ps);
        return fit ? setChild(next, "p:txBody", withKids(child(next, "p:txBody")!, child(next, "p:txBody")!.kids.map((k) => (typeof k !== "string" && k.name === "a:bodyPr" ? fit : k)))) : next;
      }),
    });
  const t = find((e) => /title/i.test(attr(placeholder(e), "type") ?? ""))[0];
  if (t && title) {
    // 名字太長（沒有標題的卡片，名字是第一段）：縮小到兩行左右
    const k = Math.sqrt(38 / [...title].reduce((n, c) => n + (c.charCodeAt(0) < 256 ? 0.5 : 1), 0));
    set(t.id, [el("a:p", {}, [run(title)])], k < 1 ? el("a:bodyPr", {}, [el("a:normAutofit", { fontScale: Math.max(10, Math.round(k * 40)) * 2500 })]) : undefined);
  }
  const body = find(isBody);
  if (body[0] && lines.length) {
    const box = boxOf(body[0].e, f.layoutOf(s));
    // 太多行：字縮小到放得下（和 PowerPoint 的自動縮小一樣記在檔案裡）
    const rows = lines.reduce((a, l) => a + Math.max(1, Math.ceil(l.text.length / Math.max(8, box.w / 38))), 0);
    const k = Math.max(0.4, Math.min(1, box.h / (rows * 50)));
    const fit = k < 1 ? el("a:bodyPr", {}, [el("a:normAutofit", { fontScale: Math.round(k * 40) * 2500, lnSpcReduction: 10000 })]) : undefined;
    set(body[0].id, lines.map((l) => el("a:p", {}, [...(l.lvl ? [el("a:pPr", { lvl: l.lvl })] : []), ...l.runs])), fit);
  }
  // 圖片放在第二個內容框的位置，那個框就不用了
  const slot = pics.length && lines.length ? body[1] : undefined;
  const area = slot ? boxOf(slot.e, f.layoutOf(s)) : { x: f.w * (lines.length ? 0.55 : 0.1), y: f.h * 0.28, w: f.w * (lines.length ? 0.38 : 0.8), h: f.h * 0.62 };
  if (slot) s = { ...s, root: editShape(s.root, slot.id, () => null) };
  const h = area.h / (pics.length || 1);
  for (const [i, p] of pics.entries()) s = await addPictureTo(f, s, p, { x: area.x, y: area.y + h * i, w: area.w, h: h - (i < pics.length - 1 ? 16 : 0) });
  return s;
}
export const isBody = (e: El) => {
  const ph = placeholder(e);
  return !!ph && e.name === "p:sp" && ["", "body", "obj"].includes(attr(ph, "type") ?? "");
};

/** 圖片放進這個範圍的正中間，不放大 */
export async function addPictureTo(f: SlideFile, slide: Slide, p: Picture, area: { x: number; y: number; w: number; h: number }): Promise<Slide> {
  const k = Math.min(1, area.w / p.w, area.h / p.h);
  const { slide: s, id } = addRelTo(slide, "image", await f.pkg.addImage("ppt", p.blob));
  const b = { w: p.w * k, h: p.h * k, x: area.x + (area.w - p.w * k) / 2, y: area.y + (area.h - p.h * k) / 2 };
  return { ...s, root: addShape(s.root, picture(b, id)).root };
}
export const slideText = (s: Slide) => shapesOf(s.root).map(({ id }) => els(child(shapeAt(s.root, id), "p:txBody"), "a:p").map((x) => els(x, "a:r").map((r) => textOf(child(r, "a:t") ?? "")).join("")));
