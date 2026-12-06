// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createPredictor, systemImeKey } from "./predictor";

const target = () => {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return createPredictor({ el: () => el, textBefore: () => "", caret: () => ({ x: 0, y: 0 }), endComposition: () => {} });
};

const key = (k: string, init: { keyCode?: number; isComposing?: boolean } = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, isComposing: init.isComposing ?? false, cancelable: true });
  if (init.keyCode !== undefined) Object.defineProperty(e, "keyCode", { value: init.keyCode });
  return e;
};

describe("Banyan 倉頡和系統的輸入法", () => {
  it("認得系統輸入法在處理的鍵：Chrome 的 Process、Safari／WKWebView 的 keyCode 229、組字中", () => {
    expect(systemImeKey(key("Process"))).toBe(true);
    expect(systemImeKey(key("f", { keyCode: 229 }))).toBe(true);
    expect(systemImeKey(key("f", { isComposing: true }))).toBe(true);
    expect(systemImeKey(key("f", { keyCode: 70 }))).toBe(false);
  });

  it("macOS 的倉頡開著（keyCode 229）：字母不拿、不擋，交給系統輸入法", () => {
    const p = target();
    const e = key("f", { keyCode: 229 });
    expect(p.keyDown(e)).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });

  it("系統輸入法沒在組字：字母照樣是 Banyan 倉頡的碼", () => {
    const p = target();
    const e = key("f", { keyCode: 70 });
    expect(p.keyDown(e)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
  });
});
