// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { docCommandOf, forgetKept, keptRef, loadZoom, ownsKeys, saveZoom, zoomStep } from "./docOps";

const key = (k: string, o: Partial<{ code: string; ctrl: boolean; meta: boolean; shift: boolean; alt: boolean }> = {}) => ({
  key: k,
  code: o.code ?? "",
  ctrlKey: !!o.ctrl,
  metaKey: !!o.meta,
  shiftKey: !!o.shift,
  altKey: !!o.alt,
});

describe("Dock 文件的共同快捷鍵", () => {
  it("Ctrl／⌘＋F 尋找、H 取代（⌘⇧H 也算）、P 列印", () => {
    expect(docCommandOf(key("f", { ctrl: true }), true)).toBe("find");
    expect(docCommandOf(key("f", { meta: true }), false)).toBe("find");
    expect(docCommandOf(key("h", { ctrl: true }), true)).toBe("replace");
    expect(docCommandOf(key("H", { meta: true, shift: true }), true)).toBe("replace");
    expect(docCommandOf(key("p", { ctrl: true }), true)).toBe("print");
    // Ctrl＋Shift＋F 是別的（Draw 的移到最上層）
    expect(docCommandOf(key("F", { ctrl: true, shift: true }), false)).toBeNull();
  });

  it("縮放：Ctrl＋=／+／−／0，數字鍵盤也算；Shift＋1 符合畫面只在不是打字的地方", () => {
    expect(docCommandOf(key("=", { ctrl: true, code: "Equal" }), true)).toBe("zoomIn");
    expect(docCommandOf(key("+", { ctrl: true, shift: true, code: "Equal" }), true)).toBe("zoomIn");
    expect(docCommandOf(key("-", { ctrl: true, code: "Minus" }), true)).toBe("zoomOut");
    expect(docCommandOf(key("0", { ctrl: true, code: "Digit0" }), true)).toBe("zoomReset");
    expect(docCommandOf(key("0", { ctrl: true, code: "Numpad0" }), true)).toBe("zoomReset");
    expect(docCommandOf(key("!", { shift: true, code: "Digit1" }), false)).toBe("zoomFit");
    expect(docCommandOf(key("!", { shift: true, code: "Digit1" }), true)).toBeNull();
  });

  it("Alt 組合鍵與一般打字不算", () => {
    expect(docCommandOf(key("f", { ctrl: true, alt: true }), false)).toBeNull();
    expect(docCommandOf(key("f"), false)).toBeNull();
    expect(docCommandOf(key("z", { ctrl: true }), false)).toBeNull();
  });
});

describe("縮放級距", () => {
  it("一格一格跳，不在級距上時跳到最近的那一格，兩端停住", () => {
    expect(zoomStep(1, 1)).toBe(1.25);
    expect(zoomStep(1, -1)).toBe(0.75);
    expect(zoomStep(1.1, 1)).toBe(1.25);
    expect(zoomStep(1.1, -1)).toBe(1);
    expect(zoomStep(3, 1)).toBe(3);
    expect(zoomStep(0.25, -1)).toBe(0.25);
  });

  it("每份文件記住自己的縮放（100% 也記：Word 才不會又自動符合寬度），壞掉的值不用", () => {
    saveZoom("d1", 1.5);
    saveZoom("d2", 1);
    expect(loadZoom("d1")).toBe(1.5);
    expect(loadZoom("d2")).toBe(1);
    expect(loadZoom("d9")).toBeNull();
    localStorage.setItem("banyan.docZoom.d3", "abc");
    expect(loadZoom("d3")).toBeNull();
  });
});

describe("跟著文件的狀態", () => {
  afterEach(forgetKept);
  it("同一個鍵拿回同一份（換分頁再回來復原歷史還在），不同鍵各自一份", () => {
    const a = keptRef("doc1:text", () => ({ past: [] as number[] }));
    a.current.past.push(1);
    expect(keptRef("doc1:text", () => ({ past: [] as number[] })).current.past).toEqual([1]);
    expect(keptRef("doc2:text", () => ({ past: [] as number[] })).current.past).toEqual([]);
  });

  it("最多記 40 份，最久沒用的先丟", () => {
    keptRef("first", () => 1).current = 99;
    for (let i = 0; i < 40; i++) keptRef(`k${i}`, () => i);
    expect(keptRef("first", () => 1).current).toBe(1);
  });
});

describe("哪一份文件收鍵盤", () => {
  afterEach(() => (document.body.innerHTML = ""));
  const setup = () => {
    document.body.innerHTML = `
      <div class="dock-group focused"><div class="dg-bar"><button id="tab1"></button></div><div class="doc-pane" id="p1"><input id="in1"></div></div>
      <div class="dock-group"><div class="doc-pane" id="p2"><input id="in2"></div></div>`;
    return { p1: document.getElementById("p1")!, p2: document.getElementById("p2")! };
  };

  it("焦點在哪一份就給哪一份；焦點在分頁列算那個群組的文件", () => {
    const { p1, p2 } = setup();
    document.getElementById("in2")!.focus();
    expect(ownsKeys(p1)).toBe(false);
    expect(ownsKeys(p2)).toBe(true);
    document.getElementById("tab1")!.focus();
    expect(ownsKeys(p1)).toBe(true);
    expect(ownsKeys(p2)).toBe(false);
  });

  it("焦點不在任何地方：給操作中的群組；對話框開著誰都不給", () => {
    const { p1, p2 } = setup();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(ownsKeys(p1)).toBe(true);
    expect(ownsKeys(p2)).toBe(false);
    document.body.insertAdjacentHTML("beforeend", `<div class="ui-dialog-backdrop"></div>`);
    expect(ownsKeys(p1)).toBe(false);
  });
});
