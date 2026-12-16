// 「跳到區塊」清單的內容（spec「白板：跳到區塊」）：縮排、排列順序、搜尋、目前所在的區塊。
import type { Color, Rect } from "../store/model";
import { contains, hits, type Point } from "./geometry";

export interface SectionBox {
  id: string;
  title: string;
  color: Color;
  rect: Rect;
}

export interface SectionRow extends SectionBox {
  depth: number;
  /** 外面那一層（最小的那個） */
  parent?: SectionBox;
}

const area = (r: Rect) => r.w * r.h;

/** 高度重疊超過一半（以矮的為準）算同一排 */
const sameRow = (a: Rect, b: Rect) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) / 2;

/** 由上到下，同一排由左到右 */
function inOrder(list: SectionBox[]): SectionBox[] {
  let rest = [...list].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const out: SectionBox[] = [];
  while (rest.length) {
    const first = rest[0].rect;
    const row = rest.filter((s, i) => i === 0 || sameRow(first, s.rect));
    out.push(...row.sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y));
    rest = rest.filter((s) => !row.includes(s));
  }
  return out;
}

export function sectionRows(sections: SectionBox[]): SectionRow[] {
  // 由大到小：外層一定排在前面，大小位置完全一樣的兩個也不會互相包住
  const sorted = [...sections].sort((a, b) => area(b.rect) - area(a.rect));
  const kids = new Map<SectionBox | undefined, SectionBox[]>();
  sorted.forEach((s, i) => {
    const parent = sorted.slice(0, i).reverse().find((o) => contains(o.rect, s.rect));
    kids.set(parent, [...(kids.get(parent) ?? []), s]);
  });
  const walk = (parent: SectionBox | undefined, depth: number): SectionRow[] =>
    inOrder(kids.get(parent) ?? []).flatMap((s) => [{ ...s, depth, parent }, ...walk(s, depth + 1)]);
  return walk(undefined, 0);
}

/** 標題包含輸入的字，不分大小寫；沒有輸入就是全部 */
export function findSections(rows: SectionRow[], query: string): SectionRow[] {
  const q = query.trim().toLowerCase();
  return q ? rows.filter((r) => r.title.toLowerCase().includes(q)) : rows;
}

/** 這個點所在的區塊；疊在一起時是最小的那個 */
export function sectionUnder(sections: SectionBox[], p: Point): string | null {
  const under = sections.filter((s) => hits(s.rect, p)).sort((a, b) => area(a.rect) - area(b.rect));
  return under[0]?.id ?? null;
}
