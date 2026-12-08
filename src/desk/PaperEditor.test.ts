// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GAP, paginate } from "./PaperEditor";

/**
 * jsdom 沒有版面：用一個簡單的版面代替——區塊由上往下疊，高度是 `data-h`，
 * 縮排區（`.indent-block`）的高度是裡面區塊的總和；margin-top 照 style。
 * offsetTop 都是相對於編輯器根元素。
 */
let root: HTMLElement;
const saved: Record<string, PropertyDescriptor | undefined> = {};

function layout(): Map<Element, { top: number; h: number }> {
  const out = new Map<Element, { top: number; h: number }>();
  const stack = (parent: Element, start: number): number => {
    let y = start;
    for (const c of [...parent.children] as HTMLElement[]) {
      y += parseFloat(c.style.marginTop) || 0;
      const top = y;
      const h = c.classList.contains("indent-block") ? stack(c, y) - y : Number(c.dataset.h ?? 0);
      out.set(c, { top, h });
      y += h;
    }
    return y;
  };
  stack(root, 0);
  return out;
}

beforeEach(() => {
  for (const k of ["offsetTop", "offsetHeight", "offsetParent"]) saved[k] = Object.getOwnPropertyDescriptor(HTMLElement.prototype, k);
  Object.defineProperty(HTMLElement.prototype, "offsetTop", { configurable: true, get(this: HTMLElement) { return layout().get(this)?.top ?? 0; } });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get(this: HTMLElement) { return layout().get(this)?.h ?? 0; } });
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get(this: HTMLElement) { return this === root ? null : root; } });
});
afterEach(() => {
  for (const [k, d] of Object.entries(saved)) if (d) Object.defineProperty(HTMLElement.prototype, k, d);
});

const block = (h: number) => {
  const el = document.createElement("div");
  el.className = "row";
  el.dataset.h = String(h);
  return el;
};
const indent = (...kids: HTMLElement[]) => {
  const el = document.createElement("div");
  el.className = "indent-block";
  el.append(...kids);
  return el;
};

// 頁高 300、上下邊界 50：版心 200，一頁加空隙 STEP = 300 + GAP
const STEP = 300 + GAP;
const paged = () => paginate(root, 50, 300);

describe("paginate", () => {
  it("跨頁的頂層區塊推到下一頁開頭", () => {
    root = document.createElement("div");
    const a = block(150);
    const b = block(100);
    root.append(a, b);
    expect(paged()).toBe(2);
    expect(layout().get(b)!.top).toBe(STEP);
  });

  it("縮排區裡的區塊一個一個分頁，不把整個縮排區推走", () => {
    root = document.createElement("div");
    const first = block(30);
    const kids = [block(60), block(60), block(60)];
    const box = indent(...kids);
    root.append(first, box);
    // 縮排區 180 高、放得進一頁：以前整塊推到第 2 頁，第 1 頁只剩第一行
    expect(paged()).toBe(2);
    const at = layout();
    expect(at.get(box)!.top).toBe(30);
    expect(box.style.marginTop).toBe("");
    expect(at.get(kids[0])!.top).toBe(30);
    expect(at.get(kids[1])!.top).toBe(90);
    // 第三個跨過版心底部（150 + 60 > 200）：只有它到下一頁
    expect(at.get(kids[2])!.top).toBe(STEP);
  });

  it("縮排區高度在一頁上下變動時不會整塊跳來跳去", () => {
    root = document.createElement("div");
    const kids = [block(60), block(60), block(55)];
    root.append(block(30), indent(...kids));
    paged();
    const before = layout().get(kids[0])!.top;
    kids[2].dataset.h = "85"; // 打字讓縮排區比一頁還高（以前這時候整塊跳回第 1 頁）
    paged();
    expect(layout().get(kids[0])!.top).toBe(before);
    kids[2].dataset.h = "55";
    paged();
    expect(layout().get(kids[0])!.top).toBe(before);
  });

  it("巢狀縮排裡的區塊也一個一個分頁", () => {
    root = document.createElement("div");
    const deep = block(60);
    const box = indent(block(60), indent(block(60), deep));
    root.append(block(30), box);
    expect(paged()).toBe(2);
    const at = layout();
    expect(at.get(box)!.top).toBe(30);
    expect(at.get(deep)!.top).toBe(STEP);
  });
});
