// 量畫面上的表格：每一列多高、剛好放得下字要多寬多高。
import { useLayoutEffect, useState } from "react";
import type { Axis } from "./tables";

/** 分頁的空隙不算 */
export const trsOf = (t: HTMLElement) => [...t.querySelectorAll<HTMLElement>(":scope > tr, :scope > tbody > tr")].filter((r) => !r.classList.contains("wd-gap"));
export const highOf = (t: HTMLElement) => trsOf(t).map((r) => r.offsetHeight);
const px = (s: string) => parseFloat(s) || 0;

/** 每一格的字（合併的只在左上角） */
export const gridOf = (t: HTMLElement) => {
  const out: string[][] = trsOf(t).map(() => []);
  walkCells(t, (td, y, x) => (out[y][x] = td.innerText.trim()));
  return out;
};
function walkCells(t: HTMLElement, f: (td: HTMLTableCellElement, y: number, x: number) => void) {
  const taken = new Set<string>();
  trsOf(t).forEach((tr, y) => {
    let x = 0;
    for (const td of [...tr.children] as HTMLTableCellElement[]) {
      while (taken.has(`${y},${x}`)) x++;
      for (let i = 0; i < td.rowSpan; i++) for (let j = 0; j < td.colSpan; j++) taken.add(`${y + i},${x + j}`);
      f(td, y, x);
      x += td.colSpan;
    }
  });
}
/** 一段字不換行有多寬、一共幾行 */
function lineOf(p: HTMLElement, k: number) {
  const r = document.createRange();
  const walk = document.createTreeWalker(p, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let [w, best] = [0, 0];
  const tops = new Set<number>();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const name = n.nodeName;
    if (name === "BR") (best = Math.max(best, w)), (w = 0);
    if (n.nodeType !== Node.TEXT_NODE && !["IMG", "SVG", "svg"].includes(name)) continue;
    if (n.nodeType === Node.TEXT_NODE) r.selectNodeContents(n);
    const list = n.nodeType === Node.TEXT_NODE ? [...r.getClientRects()] : [(n as Element).getBoundingClientRect()];
    for (const c of list) {
      w += c.width / k;
      if (c.width) tops.add(Math.round((c.top + c.height / 2) / k / 4));
    }
  }
  return { w: Math.max(best, w), lines: Math.max(1, tops.size) };
}
/** 第幾欄、第幾列剛好放得下字要多少。flat：每一段都當成一行（欄寬也一起配合的時候） */
export function fitOf(t: HTMLElement, axis: Axis, at: number, flat = false): number {
  const k = t.getBoundingClientRect().width / (t.offsetWidth || 1) || 1;
  let most = 0;
  walkCells(t, (td, y, x) => {
    if (!(axis === "col" ? x === at && td.colSpan === 1 : y === at && td.rowSpan === 1)) return;
    const s = getComputedStyle(td);
    const ps = [...td.querySelectorAll<HTMLElement>("p")].filter((p) => p.closest("td") === td);
    const size = ps.map((p) => {
      const c = getComputedStyle(p);
      const l = lineOf(p, k);
      if (axis === "col") return l.w + px(c.paddingLeft) + px(c.paddingRight) + Math.max(0, px(c.marginLeft)) + Math.max(0, px(c.marginRight)) + Math.max(0, px(c.textIndent));
      const pad = px(c.paddingTop) + px(c.paddingBottom);
      return (p.offsetHeight - pad) / (flat ? l.lines : 1) + pad + px(c.marginTop) + px(c.marginBottom);
    });
    // 格子裡的表格照現在的大小
    const inner = [...td.querySelectorAll<HTMLElement>("table")].filter((n) => n.parentElement?.closest("td") === td).map((n) => (axis === "col" ? n.offsetWidth : n.offsetHeight));
    const all = [...size, ...inner];
    const own = axis === "col" ? Math.max(0, ...all) + px(s.paddingLeft) + px(s.paddingRight) + (px(s.borderLeftWidth) + px(s.borderRightWidth)) / 2 + 1 : all.reduce((a, b) => a + b, 0) + px(s.paddingTop) + px(s.paddingBottom) + (px(s.borderTopWidth) + px(s.borderBottomWidth)) / 2;
    most = Math.max(most, own);
  });
  return Math.ceil(most);
}

/** 表格每一列在畫面上多高；字變多就重量 */
export function useRows(find: () => HTMLElement | null | undefined, guess: number[], deps: unknown[]): number[] {
  const [rows, setRows] = useState(guess);
  useLayoutEffect(() => {
    const t = find();
    if (!t) return;
    const read = () => {
      const next = highOf(t);
      setRows((was) => (was.length === next.length && was.every((n, i) => Math.abs(n - next[i]) < 0.5) ? was : next));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(t);
    trsOf(t).forEach((r) => ro.observe(r));
    return () => ro.disconnect();
  }, deps);
  return rows;
}
