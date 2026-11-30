// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_MS, installLongPress } from "./longPress";

function pointer(type: string, el: Element, x: number, y: number, pointerType = "touch") {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.assign(e, { pointerType, pointerId: 1, isPrimary: true });
  el.dispatchEvent(e);
}

describe("installLongPress", () => {
  let off: () => void;
  let el: HTMLDivElement;
  let menus: MouseEvent[];
  beforeEach(() => {
    vi.useFakeTimers();
    off = installLongPress(window);
    el = document.createElement("div");
    document.body.appendChild(el);
    menus = [];
    el.addEventListener("contextmenu", (e) => menus.push(e));
  });
  afterEach(() => {
    off();
    el.remove();
    vi.useRealTimers();
  });

  it("opens the context menu where the finger is held", () => {
    pointer("pointerdown", el, 30, 40);
    vi.advanceTimersByTime(HOLD_MS);
    expect(menus).toHaveLength(1);
    expect([menus[0].clientX, menus[0].clientY]).toEqual([30, 40]);
  });

  it("ignores mouse presses, short taps and drags", () => {
    pointer("pointerdown", el, 0, 0, "mouse");
    vi.advanceTimersByTime(HOLD_MS);
    pointer("pointerdown", el, 0, 0);
    pointer("pointerup", el, 0, 0);
    vi.advanceTimersByTime(HOLD_MS);
    pointer("pointerdown", el, 0, 0);
    pointer("pointermove", el, 0, 30);
    vi.advanceTimersByTime(HOLD_MS);
    expect(menus).toHaveLength(0);
  });

  it("opens only once when the browser also sends contextmenu", () => {
    pointer("pointerdown", el, 0, 0);
    vi.advanceTimersByTime(HOLD_MS);
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(menus).toHaveLength(1);
    // 瀏覽器先送的：我們不再送
    pointer("pointerdown", el, 0, 0);
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    vi.advanceTimersByTime(HOLD_MS);
    expect(menus).toHaveLength(2);
  });

  it("swallows the click after a long press, but not the next tap", () => {
    const clicks = vi.fn();
    el.addEventListener("click", clicks);
    pointer("pointerdown", el, 0, 0);
    vi.advanceTimersByTime(HOLD_MS);
    pointer("pointerup", el, 0, 0);
    el.click();
    expect(clicks).not.toHaveBeenCalled();
    pointer("pointerdown", el, 0, 0);
    pointer("pointerup", el, 0, 0);
    el.click();
    expect(clicks).toHaveBeenCalledTimes(1);
  });
});
