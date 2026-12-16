// Word 的紙張設定（Design/office-spec.md「Floating Bar」）：和「文件」同一組紙張、方向、邊界。
import type { Node as PMNode } from "@tiptap/pm/model";
import { MARGINS, PAPERS, type PageSetup as Paper, type PaperMargin, type PaperSize } from "../../store/paper";
import type { PageSetup } from "./schema";
import { hasSect } from "./write";

/** 現在的設定；空字串是不在選單裡的，null 是好幾種 */
export interface PaperNow {
  size: PaperSize | "" | null;
  landscape: boolean | null;
  margin: PaperMargin | "" | null;
}
const SIZES = (Object.keys(PAPERS) as PaperSize[]).map((k) => ({ k, w: Math.round((PAPERS[k][0] / 25.4) * 1440), h: Math.round((PAPERS[k][1] / 25.4) * 1440) }));
const EDGES = (Object.keys(MARGINS) as PaperMargin[]).map((k) => ({ k, m: Math.round((MARGINS[k] / 2.54) * 1440) }));
const px = (twips: number) => Math.round(twips / 15);
const near = (a: number, b: number) => Math.abs(a - b) <= 3;

const sizeOf = (p: PageSetup) => SIZES.find((s) => near(px(s.w), Math.min(p.w, p.h)) && near(px(s.h), Math.max(p.w, p.h)));
const one = (p: PageSetup): PaperNow => ({
  size: sizeOf(p)?.k ?? "",
  landscape: p.w > p.h,
  margin: EDGES.find((e) => [p.top, p.right, p.bottom, p.left].every((x) => Math.abs(x - px(e.m)) <= 1))?.k ?? "",
});
export function paperNow(pages: PageSetup[]): PaperNow {
  const list = pages.map(one);
  const same = <K extends keyof PaperNow>(k: K) => (list.every((x) => x[k] === list[0]?.[k]) ? list[0]?.[k] : null) ?? null;
  return { size: same("size"), landscape: same("landscape"), margin: same("margin") };
}

export function changePaper(p: PageSetup, c: Partial<Paper>): PageSetup {
  const out: PageSetup = { ...p, own: { ...p.own } };
  if (c.size !== undefined || c.landscape !== undefined) {
    const known = c.size ? SIZES.find((s) => s.k === c.size) : sizeOf(p);
    const [a, b] = known ? [known.w, known.h] : [Math.min(p.w, p.h) * 15, Math.max(p.w, p.h) * 15];
    const [w, h] = (c.landscape ?? p.w > p.h) ? [b, a] : [a, b];
    Object.assign(out, { w: px(w), h: px(h) });
    Object.assign(out.own!, { w, h });
  }
  if (c.margin) {
    const { m } = EDGES.find((e) => e.k === c.margin)!;
    const x = px(m);
    // 邊界比頁首、頁尾還窄：跟著往外移，不要壓到內文
    const inside = (v: number) => (v < x ? v : Math.round(x / 2));
    Object.assign(out, { top: x, right: x, bottom: x, left: x, header: inside(p.header), footer: inside(p.footer) });
    out.own!.m = m;
  }
  return out;
}

/** 第 i 列所在的那一節：從第幾列到第幾列。分節的記號在一節最後一段上 */
export function sameSection(doc: PMNode, i: number): [from: number, to: number] {
  const ends = (k: number) => {
    let hit = false;
    doc.child(k).forEach((n) => void (hit ||= hasSect(n)));
    return hit;
  };
  let a = i;
  let b = i;
  while (a > 0 && !ends(a - 1)) a--;
  while (b < doc.childCount - 1 && !ends(b)) b++;
  return [a, b];
}
