import { describe, expect, it } from "vitest";
import { gapOf, gapsAbove, hasChildren, joinGap, setChildGap, splitGap, withGap } from "./childGap";
import { parseDoc, renderMarkdown } from "./markdown";
import { backspaceAtStart, splitBlock, type EditorState } from "./ops";
import { decompose, recompose } from "./wysiwyg";

const st = (source: string, start: number, end: number, caret: number): EditorState => ({ source, region: { start, end }, caret });

describe("父區塊自己的子區塊間距（行尾的 <!-- gap: 6pt -->）", () => {
  it("讀、設定、拿掉", () => {
    expect(gapOf("1. a <!-- gap: 6pt -->")).toBe(6);
    expect(gapOf("1. a")).toBeUndefined();
    expect(withGap("1. a", 4.5)).toBe("1. a <!-- gap: 4.5pt -->");
    expect(withGap("1. a <!-- gap: 6pt -->", 8)).toBe("1. a <!-- gap: 8pt -->");
    expect(withGap("1. a <!-- gap: 6pt -->", undefined)).toBe("1. a");
    expect(withGap("1. a", 999)).toBe("1. a <!-- gap: 200pt -->");
    expect(splitGap("x  <!-- gap: 3pt -->")).toEqual({ bare: "x", mark: "<!-- gap: 3pt -->" });
    expect(joinGap("2. ", "<!-- gap: 3pt -->")).toBe("2. <!-- gap: 3pt -->");
  });

  it("畫面上看不到：CommonMark 照原樣輸出成 HTML 註解", () => {
    expect(renderMarkdown("- a <!-- gap: 6pt -->\n  - b\n")).toContain("<li>a <!-- gap: 6pt -->\n<ul>");
  });

  it("清單項目：往右一層的子項目、段落，第二個起上面空", () => {
    const src = "1. one <!-- gap: 6pt -->\n   1. a\n      - deep\n   2. b\n\n   para\n2. two\n";
    const doc = parseDoc(src);
    const gaps = gapsAbove(doc);
    const text = (start: number) => doc.lines[start].trim();
    expect([...gaps.entries()].map(([s, g]) => [text(s), g])).toEqual([
      ["2. b", 6],
      ["para", 6],
    ]);
    expect(hasChildren(doc, doc.units.find((u) => doc.lines[u.start] === "1. one <!-- gap: 6pt -->")!)).toBe(true);
    expect(hasChildren(doc, doc.units.find((u) => doc.lines[u.start] === "2. two")!)).toBe(false);
  });

  it("縮排區：前面那個區塊是父區塊", () => {
    const src = 'parent <!-- gap: 4pt -->\n\n<div class="indent">\n\nc1\n\nc2\n\nc3\n\n</div>\n';
    const doc = parseDoc(src);
    const gaps = gapsAbove(doc);
    expect([...gaps.keys()].map((s) => doc.lines[s])).toEqual(["c2", "c3"]);
    const parent = doc.units.find((u) => doc.lines[u.start].startsWith("parent"))!;
    expect(hasChildren(doc, parent)).toBe(true);
    expect(setChildGap(src, parent, undefined).split("\n")[0]).toBe("parent");
  });

  it("只管自己的子區塊：孫區塊之間不受影響，歸子區塊自己設", () => {
    const list = "1. p <!-- gap: 6pt -->\n   1. a\n      1. a1\n      2. a2\n\n      a-para\n   2. b\n";
    let doc = parseDoc(list);
    expect([...gapsAbove(doc).keys()].map((s) => doc.lines[s].trim())).toEqual(["2. b"]);
    // 子項目自己設了才影響它的子項目（孫區塊）
    doc = parseDoc(list.replace("   1. a\n", "   1. a <!-- gap: 2pt -->\n"));
    expect([...gapsAbove(doc).entries()].sort(([a], [b]) => a - b).map(([s, g]) => [doc.lines[s].trim(), g])).toEqual([
      ["2. a2", 2],
      ["a-para", 2],
      ["2. b", 6],
    ]);
    const indent = 'p <!-- gap: 4pt -->\n\n<div class="indent">\n\nc1\n\nc2\n\n<div class="indent">\n\ng1\n\ng2\n\n</div>\n\nc3\n\n</div>\n';
    doc = parseDoc(indent);
    expect([...gapsAbove(doc).keys()].map((s) => doc.lines[s])).toEqual(["c2", "c3"]);
  });

  it("編輯時算區塊語法：內容裡沒有，接回來還在", () => {
    const shape = decompose("1. one <!-- gap: 6pt -->", "item")!;
    expect(shape.content).toBe("one");
    expect(recompose(shape, "one!")).toBe("1. one! <!-- gap: 6pt -->");
  });

  it("Enter：跟著接在子區塊前面的後半段；空的新項目照樣是空的", () => {
    const src = "1. one <!-- gap: 6pt -->\n   1. a\n";
    const s = splitBlock(st(src, 0, 1, 6), 6)!;
    expect(s.source).toBe("1. one\n2. <!-- gap: 6pt -->\n   1. a\n");
    const mid = splitBlock(st(src, 0, 1, 5), 5)!;
    expect(mid.source).toBe("1. on\n2. e <!-- gap: 6pt -->\n   1. a\n");
  });

  it("Backspace 接到上一段：註解放回行尾", () => {
    const t = backspaceAtStart(st("a <!-- gap: 6pt -->\n\nb\n", 2, 3, 0))!;
    expect(t.source.split("\n")[0]).toBe("ab <!-- gap: 6pt -->");
  });
});
