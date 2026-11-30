// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openPopovers, usePopoverClose, useMenuPosition, type PopoverCloseOptions } from "./popover";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Pop(p: { id: string; onClose: () => void; opts?: PopoverCloseOptions; children?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  usePopoverClose(ref, p.onClose, p.opts);
  return (
    <div ref={ref} id={p.id}>
      <button id={`${p.id}-btn`} />
      {p.children}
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
});

const down = (el: Element) => act(() => void el.dispatchEvent(new Event("pointerdown", { bubbles: true })));
const esc = (target: EventTarget = document.body) => {
  const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => void target.dispatchEvent(e));
  return e;
};

describe("usePopoverClose", () => {
  it("closes on a press outside, not inside", () => {
    const close = vi.fn();
    act(() => root.render(<Pop id="a" onClose={close} />));
    down(document.querySelector("#a-btn")!);
    expect(close).not.toHaveBeenCalled();
    down(document.body);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("ignores the button that opens it", () => {
    const close = vi.fn();
    const toggle = document.createElement("button");
    toggle.className = "opener";
    document.body.appendChild(toggle);
    act(() => root.render(<Pop id="a" onClose={close} opts={{ ignore: ".opener" }} />));
    down(toggle);
    expect(close).not.toHaveBeenCalled();
  });

  it("Escape closes only the top popover and stops there", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    const under = vi.fn();
    document.addEventListener("keydown", under);
    act(() =>
      root.render(
        <Pop id="outer" onClose={outer}>
          <Pop id="inner" onClose={inner} />
        </Pop>,
      ),
    );
    expect(openPopovers()).toBe(2);
    const e = esc();
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    expect(under).not.toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(true);
    document.removeEventListener("keydown", under);
  });

  it("a press in a nested popover keeps the parent open", () => {
    const outer = vi.fn();
    const inner = vi.fn();
    // 子選單 portal 到別的地方也一樣：看的是疊的順序，不是 DOM 位置
    act(() =>
      root.render(
        <>
          <Pop id="outer" onClose={outer} />
          <Pop id="inner" onClose={inner} />
        </>,
      ),
    );
    down(document.querySelector("#inner-btn")!);
    expect(outer).not.toHaveBeenCalled();
    expect(inner).not.toHaveBeenCalled();
    down(document.body);
    expect(outer).toHaveBeenCalledTimes(1);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to an open confirm dialog, and can opt out", () => {
    const close = vi.fn();
    act(() => root.render(<Pop id="a" onClose={close} />));
    const d = document.createElement("div");
    d.className = "ui-dialog-backdrop";
    document.body.appendChild(d);
    esc();
    expect(close).not.toHaveBeenCalled();
    d.remove();
    act(() => root.render(<Pop id="b" key="b" onClose={close} opts={{ esc: false }} />));
    esc();
    expect(close).not.toHaveBeenCalled();
  });

  it("closes on outside scroll when asked, and unregisters on unmount", () => {
    const close = vi.fn();
    act(() => root.render(<Pop id="a" onClose={close} opts={{ scroll: true }} />));
    act(() => void document.dispatchEvent(new Event("scroll")));
    expect(close).toHaveBeenCalledTimes(1);
    act(() => root.render(<></>));
    expect(openPopovers()).toBe(0);
  });
});

describe("useMenuPosition", () => {
  function Positioned(p: { x: number; y: number; above?: boolean; onPos: (v: { left: number; top: number }) => void }) {
    const ref = useRef<HTMLDivElement>(null);
    const pos = useMenuPosition(ref, p.x, p.y, { above: p.above });
    p.onPos(pos);
    return <div ref={ref} />;
  }

  it("pushes a menu back inside the window", () => {
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 200, height: 100 } as DOMRect);
    Object.assign(window, { innerWidth: 1000, innerHeight: 600 });
    let pos = { left: 0, top: 0 };
    act(() => root.render(<Positioned x={950} y={580} onPos={(v) => (pos = v)} />));
    expect(pos).toEqual({ left: 792, top: 492 });
    act(() => root.render(<Positioned x={100} y={300} above onPos={(v) => (pos = v)} />));
    expect(pos).toEqual({ left: 100, top: 200 });
    spy.mockRestore();
  });
});
