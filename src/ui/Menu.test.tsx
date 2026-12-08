// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubMenu, useMenuKeys, useSubMenu } from "./Menu";
import { usePopoverClose } from "./popover";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 像編輯器的區塊選單：一個子選單＋一般的列 */
function TestMenu(p: { onPick: (v: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopoverClose(ref, p.onClose, { mouse: true });
  const sub = useSubMenu();
  useMenuKeys(ref, sub);
  return (
    <div id="menu" ref={ref} onMouseOver={sub.over}>
      <SubMenu ctl={sub} id="turn" label="Turn into" hint="Text">
        <button id="h1" onClick={() => p.onPick("h1")}>Heading 1</button>
        <button id="h2" onClick={() => p.onPick("h2")}>Heading 2</button>
      </SubMenu>
      <button id="dup" onClick={() => p.onPick("dup")}>Duplicate</button>
    </div>
  );
}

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
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const key = (k: string) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
  act(() => void document.body.dispatchEvent(e));
  return e;
};
const render = () => {
  const pick = vi.fn();
  const close = vi.fn();
  act(() => root.render(<TestMenu onPick={pick} onClose={close} />));
  return { pick, close };
};

describe("多層選單", () => {
  it("點有子選單的列：面板放在 body（不在選單裡，不會被捲動裁掉），再點關掉", () => {
    render();
    act(() => $("[data-sub=turn]")!.click());
    expect($(".sub-menu #h1")).not.toBeNull();
    expect($("#menu")!.contains($(".sub-menu"))).toBe(false);
    expect($("[data-sub=turn]")!.getAttribute("aria-expanded")).toBe("true");
    act(() => $("[data-sub=turn]")!.click());
    expect($(".sub-menu")).toBeNull();
  });

  it("點子選單裡的東西不會關掉選單；Esc 只關子選單", () => {
    const { pick, close } = render();
    act(() => $("[data-sub=turn]")!.click());
    act(() => void $("#h2")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    act(() => $("#h2")!.click());
    expect(pick).toHaveBeenCalledWith("h2");
    expect(close).not.toHaveBeenCalled();
    key("Escape");
    expect($(".sub-menu")).toBeNull();
    expect(close).not.toHaveBeenCalled();
    key("Escape");
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("滑過：稍等一下才打開；滑到沒有子選單的列稍等一下才關", () => {
    vi.useFakeTimers();
    render();
    act(() => void $("[data-sub=turn]")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect($(".sub-menu")).toBeNull();
    act(() => void vi.advanceTimersByTime(150));
    expect($(".sub-menu")).not.toBeNull();
    act(() => void $("#dup")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    act(() => void vi.advanceTimersByTime(100));
    expect($(".sub-menu")).not.toBeNull();
    // 途中進了子選單：不關
    act(() => void $(".sub-menu")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    act(() => void vi.advanceTimersByTime(400));
    expect($(".sub-menu")).not.toBeNull();
    act(() => void $("#dup")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    act(() => void vi.advanceTimersByTime(400));
    expect($(".sub-menu")).toBeNull();
  });

  it("鍵盤：↓ 選、→ 進子選單、↓、Enter 按下；← 回上一層；鍵不往下傳", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "setTimeout", "clearTimeout"] });
    const { pick } = render();
    const below = vi.fn();
    document.addEventListener("keydown", below);
    expect(key("ArrowDown").defaultPrevented).toBe(true);
    expect($("[data-sub=turn]")!.hasAttribute("data-kb")).toBe(true);
    key("ArrowRight");
    act(() => void vi.advanceTimersByTime(20));
    expect($("#h1")!.hasAttribute("data-kb")).toBe(true);
    key("ArrowLeft");
    expect($(".sub-menu")).toBeNull();
    expect($("[data-sub=turn]")!.hasAttribute("data-kb")).toBe(true);
    key("Enter");
    act(() => void vi.advanceTimersByTime(20));
    key("ArrowDown");
    key("Enter");
    expect(pick).toHaveBeenCalledWith("h2");
    key("ArrowLeft");
    key("ArrowDown");
    key("Enter");
    expect(pick).toHaveBeenLastCalledWith("dup");
    expect(below).not.toHaveBeenCalled();
    document.removeEventListener("keydown", below);
  });
});
