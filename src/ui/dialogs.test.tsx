// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertDialog, confirmDialog, promptDialog, resetUi, toast, UiHost } from "./dialogs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<UiHost />));
});
afterEach(() => {
  act(() => resetUi());
  act(() => root.unmount());
  host.remove();
});

const q = (s: string) => document.querySelector<HTMLElement>(s);
const key = (k: string) => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));

describe("dialogs", () => {
  it("confirm resolves true on OK and false on Escape", async () => {
    let p!: Promise<boolean>;
    act(() => void (p = confirmDialog({ message: "Delete it?", ok: "Delete", danger: true })));
    expect(q(".ui-dialog-text")?.textContent).toBe("Delete it?");
    expect(q(".ui-btn.danger")?.textContent).toBe("Delete");
    act(() => q(".ui-btn.primary")!.click());
    await expect(p).resolves.toBe(true);
    expect(q(".ui-dialog")).toBeNull();

    act(() => void (p = confirmDialog("Again?")));
    key("Escape");
    await expect(p).resolves.toBe(false);
  });

  it("Enter confirms, but not when Cancel has focus", async () => {
    let p!: Promise<boolean>;
    act(() => void (p = confirmDialog("Go?")));
    key("Enter");
    await expect(p).resolves.toBe(true);

    act(() => void (p = confirmDialog("Go?")));
    const cancel = [...document.querySelectorAll<HTMLButtonElement>(".ui-btn")].find((b) => b.textContent === "Cancel")!;
    cancel.focus();
    act(() => void cancel.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    act(() => cancel.click());
    await expect(p).resolves.toBe(false);
  });

  it("keeps keys from reaching the page underneath", async () => {
    const under = vi.fn();
    document.addEventListener("keydown", under);
    act(() => void confirmDialog("Hi"));
    act(() => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    key("Escape");
    expect(under).not.toHaveBeenCalled();
    document.removeEventListener("keydown", under);
  });

  it("prompt returns the text, or null when cancelled", async () => {
    let p!: Promise<string | null>;
    act(() => void (p = promptDialog({ message: "Rename to:", value: "old" })));
    const input = q(".ui-dialog-input") as HTMLInputElement;
    expect(input.value).toBe("old");
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "new");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    key("Enter");
    await expect(p).resolves.toBe("new");

    act(() => void (p = promptDialog({ message: "Rename to:" })));
    key("Escape");
    await expect(p).resolves.toBeNull();
  });

  it("alert has a single button and queues behind an open dialog", async () => {
    let a!: Promise<void>;
    let c!: Promise<boolean>;
    act(() => {
      c = confirmDialog("First");
      a = alertDialog("Second");
    });
    expect(q(".ui-dialog-text")?.textContent).toBe("First");
    key("Enter");
    await expect(c).resolves.toBe(true);
    expect(q(".ui-dialog-text")?.textContent).toBe("Second");
    expect(document.querySelectorAll(".ui-dialog .ui-btn")).toHaveLength(1);
    key("Enter");
    await expect(a).resolves.toBeUndefined();
  });
});

describe("toast", () => {
  it("shows an action, runs it once and hides", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    act(() => void toast({ text: "Deleted “Plan”", action: { label: "Undo", run } }));
    expect(q(".ui-toast-text")?.textContent).toBe("Deleted “Plan”");
    act(() => q(".ui-toast-btn")!.click());
    expect(run).toHaveBeenCalledTimes(1);
    expect(q(".ui-toast")).toBeNull();

    act(() => void toast({ text: "Saved" }));
    act(() => vi.advanceTimersByTime(4000));
    expect(q(".ui-toast")).toBeNull();
    vi.useRealTimers();
  });
});
