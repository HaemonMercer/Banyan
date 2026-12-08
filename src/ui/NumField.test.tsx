// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NumField } from "./NumField";
import { SCRUB_PX } from "./scrub";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** jsdom 沒有 PointerEvent：用 MouseEvent 加上 pointerId（React 看的是事件名稱） */
const pointer = (el: Element, type: string, x: number, extra: object = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0, ...extra });
  Object.defineProperty(e, "pointerId", { value: 1 });
  act(() => {
    el.dispatchEvent(e);
  });
};

describe("NumField", () => {
  it("名稱在左、數值在右", () => {
    act(() => root.render(<NumField label="Before" value={6} unit="pt" onSet={() => {}} />));
    const field = host.querySelector(".num-field")!;
    expect([...field.children].map((c) => c.className)).toEqual(["num-field-name", "num-field-box"]);
    expect(field.querySelector("input")!.value).toBe("6");
    expect(field.querySelector(".num-field-name")!.textContent).toBe("Before");
  });

  it("左右拖改數值，沒拖是點進去打字", () => {
    const onSet = vi.fn();
    act(() => root.render(<NumField label="Width" value={10} min={0} onSet={onSet} />));
    const name = host.querySelector(".num-field-name")!;
    pointer(name, "pointerdown", 100);
    pointer(name, "pointermove", 101);
    expect(onSet).not.toHaveBeenCalled();
    pointer(name, "pointermove", 103 + SCRUB_PX * 5);
    expect(onSet).toHaveBeenLastCalledWith(15);
    pointer(name, "pointermove", 97 - SCRUB_PX * 20);
    expect(onSet).toHaveBeenLastCalledWith(0);
    pointer(name, "pointerup", 0);
    expect(document.activeElement).not.toBe(host.querySelector("input"));
    expect(document.body.classList.contains("num-scrubbing")).toBe(false);

    pointer(name, "pointerdown", 50);
    pointer(name, "pointerup", 50);
    expect(document.activeElement).toBe(host.querySelector("input"));
  });

  it("打字：Enter 套用、清空拿掉（empty）", () => {
    const onSet = vi.fn();
    act(() => root.render(<NumField label="Size" value={12} empty onSet={onSet} />));
    const input = host.querySelector("input")!;
    const type = (v: string) =>
      act(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        set.call(input, v);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const enter = () => act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    type("14");
    enter();
    expect(onSet).toHaveBeenLastCalledWith(14);
    type("");
    enter();
    expect(onSet).toHaveBeenLastCalledWith(undefined);
  });
});
