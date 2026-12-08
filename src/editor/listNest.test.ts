import { describe, expect, it } from "vitest";
import { indentBlock, indentBlocks, moveBlocks, outdentBlock } from "./layout";
import { keepEmptyItems, nestItem, relistItems, unlistItem, unnestItem } from "./listNest";
import { parseDoc, renderMarkdown } from "./markdown";
import { activate, backspaceAtStart, deactivate, splitBlock, turnInto } from "./ops";
import { decompose } from "./wysiwyg";

const doc = (...lines: string[]) => lines.join("\n");
const items = (src: string) =>
  parseDoc(src)
    .blocks.filter((u) => u.list)
    .map((u) => [u.start, u.end, u.list!.depth, u.list!.number] as const);

describe("子清單的項目是自己的區塊", () => {
  it("父項目只佔自己的行，子項目接在後面，各自有層數與編號", () => {
    const src = doc("1. A", "   1. a1", "   2. a2", "      - x", "2. B");
    expect(items(src)).toEqual([
      [0, 1, 0, 1],
      [1, 2, 1, 1],
      [2, 3, 1, 2],
      [3, 4, 2, 1],
      [4, 5, 0, 2],
    ]);
    const a = parseDoc(src).blocks[0];
    expect(a.list!.group).toBe(4);
    expect(a.html).toBe("A");
  });

  it("項目裡的段落也是自己的區塊，比項目深一層", () => {
    const src = doc("- A", "", "  - a", "", "  more", "- B");
    const d = parseDoc(src);
    expect(d.blocks.map((u) => [u.kind, u.start, u.end, u.nest ?? 0])).toEqual([
      ["item", 0, 1, 0],
      ["item", 2, 3, 1],
      ["paragraph", 4, 5, 1],
      ["item", 5, 6, 0],
    ]);
    expect(d.blocks[2].inList).toBe(0);
    expect(d.blocks[0].list!.group).toBe(5);
    expect(d.html).toBe(renderMarkdown(src));
  });

  it("整份文件渲染結果不變", () => {
    const src = doc("1. A", "   1. a1", "   2. a2", "2. B");
    expect(parseDoc(src).html).toBe(renderMarkdown(src));
  });
});

describe("Tab：成為上一個項目的子項目", () => {
  it("有編號的項目成為新子清單的第一項：編號從 1 開始，游標跟著移", () => {
    const r = nestItem(doc("1. Q", "2. A", "3. R"), 1)!;
    expect(r.source).toBe(doc("1. Q", "   1. A", "3. R"));
    expect(r.shift).toBe(3);
    expect(renderMarkdown(r.source)).toContain("<li>Q\n<ol>\n<li>A</li>");
  });

  it("接在已有的子清單後面接著編，也用那份子清單的標記", () => {
    expect(nestItem(doc("1. Q", "   1. a", "   2. b", "10. c", "    more c"), 3)!.source).toBe(
      doc("1. Q", "   1. a", "   2. b", "   3. c", "      more c"),
    );
    expect(nestItem(doc("1. Q", "   1) a", "2. c"), 2)!.source).toBe(doc("1. Q", "   1) a", "   2) c"));
    expect(nestItem(doc("- a", "  * x", "- b"), 2)!.source).toBe(doc("- a", "  * x", "  * b"));
  });

  it("子項目跟著一起往右", () => {
    const r = nestItem(doc("- a", "- b", "  - b1", "    more", "- c"), 1)!;
    expect(r.source).toBe(doc("- a", "  - b", "    - b1", "      more", "- c"));
  });

  it("子清單裡也能再往下一層；清單的第一項不能", () => {
    const once = nestItem(doc("1. A", "   1. a1", "   2. a2"), 2)!.source;
    expect(once).toBe(doc("1. A", "   1. a1", "      1. a2"));
    expect(items(once).map((x) => x[2])).toEqual([0, 1, 2]);
    expect(nestItem(doc("1. A", "   1. a1"), 1)).toBeNull();
    expect(nestItem(doc("1. A"), 0)).toBeNull();
  });

  it("鬆散清單（項目之間空行）", () => {
    const r = nestItem(doc("1. Q\\", "   ans", "", "1. R\\", "   ans2"), 3)!;
    expect(r.source).toBe(doc("1. Q\\", "   ans", "", "   1. R\\", "      ans2"));
    expect(items(r.source).map((x) => x[2])).toEqual([0, 1]);
  });
});

describe("Shift+Tab：回到上一層", () => {
  it("接在父項目後面、用父清單的編號；下面的同層項目變成它的子項目並從 1 開始", () => {
    const r = unnestItem(doc("1. A", "   1. a1", "   2. a2", "   3. a3", "2. B"), 2)!;
    expect(r.source).toBe(doc("1. A", "   1. a1", "2. a2", "   1. a3", "2. B"));
    expect(r.shift).toBe(-3);
    expect(items(r.source).map((x) => [x[2], x[3]])).toEqual([
      [0, 1],
      [1, 1],
      [0, 2],
      [1, 1],
      [0, 3],
    ]);
  });

  it("有自己的子項目時，下面的同層項目接在它們後面", () => {
    const r = unnestItem(doc("1. A", "   1. a1", "      1. x", "   2. a2"), 1)!;
    expect(r.source).toBe(doc("1. A", "2. a1", "   1. x", "   2. a2"));
  });

  it("項目符號：用父清單的符號", () => {
    expect(unnestItem(doc("- A", "  * a", "    more"), 1)!.source).toBe(doc("- A", "- a", "  more"));
  });

  it("頂層的項目不能", () => {
    expect(unnestItem(doc("1. A", "2. B"), 1)).toBeNull();
  });
});

describe("編輯器的操作", () => {
  it("indentBlock／outdentBlock：清單項目是清單巢狀，不包縮排區", () => {
    const src = doc("Intro", "", "1. Alpha", "2. Bravo", "3. Charlie");
    const r = indentBlock(src, { start: 3, end: 4 })!;
    expect(r.source).toBe(doc("Intro", "", "1. Alpha", "   1. Bravo", "3. Charlie"));
    expect(r).toMatchObject({ start: 3, shift: 3 });
    expect(outdentBlock(r.source, { start: 3, end: 4 })!.source).toBe(doc("Intro", "", "1. Alpha", "2. Bravo", "3. Charlie"));
  });

  it("頂層清單的第一項：縮排整份清單", () => {
    const r = indentBlock(doc("Intro", "", "1. A", "2. B"), { start: 2, end: 3 })!;
    expect(r.source).toBe(doc("Intro", "", '<div class="indent">', "", "1. A", "2. B", "", "</div>"));
    expect(r.start).toBe(4);
  });

  it("選了好幾個項目一起縮排", () => {
    const src = doc("1. A", "2. B", "3. C", "4. D");
    const r = indentBlocks(src, [{ start: 1, end: 2 }, { start: 2, end: 3 }], false);
    expect(r.source).toBe(doc("1. A", "   1. B", "   2. C", "4. D"));
    expect(r.starts).toEqual([1, 2]);
    const back = indentBlocks(r.source, [{ start: 1, end: 2 }, { start: 2, end: 3 }], true);
    expect(back.source).toBe(doc("1. A", "2. B", "3. C", "4. D"));
  });

  it("空的子項目按 Enter：回到上一層", () => {
    const src = doc("1. A", "   1. a1", "   2. ");
    const next = splitBlock({ source: src, region: { start: 2, end: 3 }, caret: 6 }, 6)!;
    expect(next.source).toBe(doc("1. A", "   1. a1", "2. "));
    expect(next.region).toEqual({ start: 2, end: 3 });
    expect(next.caret).toBe(3);
  });

  it("子項目開頭按 Backspace：拿掉編號、縮排留著（同一層的段落）", () => {
    const src = doc("1. A", "   1. a1", "   2. a2", "   3. a3", "2. B");
    const next = backspaceAtStart({ source: src, region: { start: 2, end: 3 }, caret: 6 })!;
    // 段落前後空行；下面的 a3 成為新的一份清單，從 1 開始
    expect(next.source).toBe(doc("1. A", "   1. a1", "", "   a2", "", "   1. a3", "2. B"));
    expect(next.region).toEqual({ start: 3, end: 4 });
    expect(next.caret).toBe(3);
    const d = parseDoc(next.source);
    expect(d.blocks.map((u) => [u.kind, u.nest ?? 0])).toEqual([
      ["item", 0],
      ["item", 1],
      ["paragraph", 1],
      ["item", 1],
      ["item", 0],
    ]);
    expect(d.html).toContain("<p>A</p>\n<ol>\n<li>a1</li>\n</ol>\n<p>a2</p>\n<ol>\n<li>a3</li>\n</ol>");
  });

  it("有自己的子項目時，子項目留在同一層", () => {
    const r = unlistItem(doc("- A", "  - a1", "    - x"), 1)!;
    expect(r.source).toBe(doc("- A", "", "  a1", "", "  - x"));
    expect(parseDoc(r.source).blocks.map((u) => u.nest ?? 0)).toEqual([0, 1, 1]);
  });

  it("空的子項目：變成同一層的空白段落；離開編輯時存成 &nbsp; 也留在原本那一層", () => {
    // 剛按 Enter 的空項目（空項目不能當子清單的第一項，所以前面要有 a1）
    const next = backspaceAtStart({ source: doc("- A", "  - a1", "  - "), region: { start: 2, end: 3 }, caret: 4 })!;
    expect(next.source).toBe(doc("- A", "  - a1", "", "  "));
    expect(next.region).toEqual({ start: 3, end: 4 });
    const out = deactivate(next).state.source;
    expect(out).toBe(doc("- A", "  - a1", "", "  &nbsp;"));
    expect(parseDoc(out).blocks[2]).toMatchObject({ kind: "paragraph", nest: 1 });
    // 再進去編輯：縮排留著，游標在縮排後面
    expect(activate({ source: out, region: null, caret: 0 }, { start: 3, end: 4 }, 0)).toMatchObject({
      source: doc("- A", "  - a1", "", "  "),
      caret: 2,
    });
  });

  it("項目裡的段落：Enter 切開的下半段留在同一層；開頭按 Backspace 接到上一個區塊", () => {
    const src = doc("- A", "", "  hello world", "- B");
    const split = splitBlock({ source: src, region: { start: 2, end: 3 }, caret: 8 }, 8)!;
    expect(split.source).toBe(doc("- A", "", "  hello", "", "  world", "", "- B"));
    expect(split.caret).toBe(2);
    const merged = backspaceAtStart({ source: src, region: { start: 2, end: 3 }, caret: 2 })!;
    expect(merged.source).toBe(doc("- Ahello world", "- B"));
  });

  it("項目裡的段落換成清單：留在同一層", () => {
    expect(turnInto("   a2", "ordered").text).toBe("   1. a2");
  });

  it("拖曳子項目：放到別的項目旁邊時跟它同一層", () => {
    const src = doc("- A", "  - a1", "  - a2", "- B");
    const blocks = parseDoc(src).blocks;
    // a2 搬到 B 後面：變成頂層的項目
    expect(moveBlocks(src, [blocks[2]], blocks[3], "after").source).toBe(doc("- A", "  - a1", "- B", "- a2"));
    // B 搬到 a1 前面：變成子項目
    expect(moveBlocks(src, [blocks[3]], blocks[1], "before").source).toBe(doc("- A", "  - B", "  - a1", "  - a2"));
  });

  it("子項目換成別種清單時留在同一層", () => {
    expect(turnInto(doc("   1. a", "      more"), "bullet").text).toBe(doc("   - a", "     more"));
    expect(turnInto("  - a", "todo").text).toBe("  * [ ] a");
    expect(turnInto("  - a", "paragraph").text).toBe("a");
  });

  it("項目裡的段落按 Tab：成為同一層上一個項目裡的一段；Shift+Tab 回來", () => {
    const src = doc("1. A", "   1. a1", "", "   para", "", "   1. a3");
    const r = indentBlock(src, { start: 3, end: 4 })!;
    expect(r.source).toBe(doc("1. A", "   1. a1", "", "      para", "", "   1. a3"));
    expect(r).toMatchObject({ start: 3, shift: 3 });
    expect(parseDoc(r.source).blocks.map((u) => [u.kind, u.nest ?? 0])).toEqual([
      ["item", 0],
      ["item", 1],
      ["paragraph", 2],
      ["item", 1],
    ]);
    // 再按一次：上一個同層的區塊不是項目，不能
    expect(indentBlock(r.source, { start: 3, end: 4 })).toBeNull();
    const back = outdentBlock(r.source, { start: 3, end: 4 })!;
    expect(back.source).toBe(src);
    expect(back.shift).toBe(-3);
  });

  it("Shift+Tab 移出頂層項目：離開清單，後面同一個項目裡的東西一起移", () => {
    const src = doc("1. A", "", "   para", "", "   - x", "2. B");
    const r = outdentBlock(src, { start: 2, end: 3 })!;
    expect(r.source).toBe(doc("1. A", "", "para", "", "- x", "", "2. B"));
    expect(parseDoc(r.source).blocks.map((u) => [u.kind, u.nest ?? 0])).toEqual([
      ["item", 0],
      ["paragraph", 0],
      ["item", 0],
      ["item", 0],
    ]);
  });
});

describe("任何清單都能放在任何項目下", () => {
  it("編號清單後面的項目符號、待辦按 Tab：成為編號項目的子項目，保留自己的種類", () => {
    expect(nestItem(doc("1. A", "- b", "- c"), 1)!.source).toBe(doc("1. A", "   - b", "- c"));
    expect(nestItem(doc("1. A", "- [ ] b"), 1)!.source).toBe(doc("1. A", "   - [ ] b"));
    expect(nestItem(doc("- A", "1. b", "2. c"), 1)!.source).toBe(doc("- A", "  1. b", "2. c"));
    // 經過 layout（Tab、檢閱器的縮排）也一樣，不會包縮排區
    const r = indentBlock(doc("1. A", "- b"), { start: 1, end: 2 })!;
    expect(r.source).toBe(doc("1. A", "   - b"));
    const d = parseDoc(r.source);
    expect(d.blocks.map((u) => [u.list?.ordered, u.list?.depth])).toEqual([
      [true, 0],
      [false, 1],
    ]);
  });

  it("父項目已有別種的子清單：自己開始一份子清單；同種就接上去", () => {
    expect(nestItem(doc("1. A", "   1. a", "- b"), 2)!.source).toBe(doc("1. A", "   1. a", "   - b"));
    expect(nestItem(doc("1. A", "   - a", "- b"), 2)!.source).toBe(doc("1. A", "   - a", "   - b"));
    expect(nestItem(doc("- A", "   1. a", "2. b"), 2)!.source).toBe(doc("- A", "   1. a", "  2. b"));
  });

  it("子清單裡換了種類的下一項也能再往下一層", () => {
    expect(nestItem(doc("1. A", "   1. a", "   - b"), 2)!.source).toBe(doc("1. A", "   1. a", "      - b"));
  });

  it("Shift+Tab：和父項目不同種的保留自己的種類", () => {
    expect(unnestItem(doc("1. A", "   - b", "2. B"), 1)!.source).toBe(doc("1. A", "- b", "2. B"));
    expect(unnestItem(doc("- A", "  1. b", "  2. c"), 1)!.source).toBe(doc("- A", "1. b", "   1. c"));
    // 同種照舊接在父項目的編號後面
    expect(unnestItem(doc("1. A", "   1. b"), 1)!.source).toBe(doc("1. A", "2. b"));
  });

  it("中間隔著段落或在不同的容器裡：不算上一個項目", () => {
    expect(nestItem(doc("1. A", "", "Para", "", "- b"), 4)).toBeNull();
    expect(nestItem(doc("1. A", "", '<div class="indent">', "", "- b", "", "</div>"), 4)).toBeNull();
  });
});

describe("清單換種類（編號↔項目符號）：整份清單一起換，子清單不動", () => {
  it("點哪一項都一樣：同一份清單的項目都換", () => {
    const src = doc("1. A", "2. B", "3. C");
    expect(relistItems(src, 1, false)).toBe(doc("- A", "- B", "- C"));
    expect(relistItems(doc("- A", "- B", "- C"), 2, true)).toBe(src);
    // 已經是那一種：不動
    expect(relistItems(src, 0, true)).toBeNull();
  });

  it("子清單不動；標記變寬變窄，子清單與項目裡的段落跟著移，留在項目裡", () => {
    const src = doc("- A", "  - a", "  - b", "- B", "", "  more");
    const out = relistItems(src, 0, true)!;
    expect(out).toBe(doc("1. A", "   - a", "   - b", "2. B", "", "   more"));
    expect(parseDoc(out).blocks.map((u) => [u.kind, u.list?.ordered, u.list?.depth ?? u.nest])).toEqual([
      ["item", true, 0],
      ["item", false, 1],
      ["item", false, 1],
      ["item", true, 0],
      ["paragraph", undefined, 1],
    ]);
    // 子清單的項目：只換子清單，父清單不動
    expect(relistItems(doc("1. A", "   1. a", "   2. b", "2. B"), 1, false)).toBe(doc("1. A", "   - a", "   - b", "2. B"));
  });

  it("前後別種的清單（之前單獨換過的項目）不算同一份；待辦只換標記，核取方塊留著", () => {
    expect(relistItems(doc("1. A", "- B", "3. C", "4. D"), 2, false)).toBe(doc("1. A", "- B", "- C", "- D"));
    expect(relistItems(doc("- [ ] A", "- B"), 1, true)).toBe(doc("1. [ ] A", "2. B"));
  });

  it("十項以上：編號變寬的項目自己的內容跟著移", () => {
    const src = Array.from({ length: 10 }, (_, i) => `- i${i}`).concat("  - sub").join("\n");
    const out = relistItems(src, 0, true)!.split("\n");
    expect(out[9]).toBe("10. i9");
    expect(out[10]).toBe("    - sub");
    expect(renderMarkdown(out.join("\n"))).toContain("<li>i9\n<ul>");
  });
});

describe("空的子項目不被上一段吃掉（keepEmptyItems）", () => {
  it("Enter 再 Tab 的空子項目補 &nbsp;，變成真的子項目；編輯時是空的", () => {
    const src = "1. a\n2. FDF\n   1. \n3. DF\n";
    // CommonMark：空的項目不能打斷段落，原本是「FDF 1.」
    expect(renderMarkdown(src)).toContain("FDF\n1.");
    const kept = keepEmptyItems(src);
    expect(kept).toBe("1. a\n2. FDF\n   1. &nbsp;\n3. DF\n");
    const u = parseDoc(kept).units.find((x) => x.start === 2)!;
    expect([u.kind, u.nest]).toEqual(["item", 1]);
    expect(decompose(kept.split("\n")[2], "item")!.content).toBe("");
  });

  it("其他的空項目、程式碼裡的不動", () => {
    expect(keepEmptyItems("- a\n- \n")).toBe("- a\n- \n");
    const code = "```\nx\n- \n```\n";
    expect(keepEmptyItems(code)).toBe(code);
  });

  it("深層的項目 Enter 再 Tab：編輯的是新的空子項目自己，不連著上一項", () => {
    const src = "1. a\n   1. b\n      1. deep one\n      2. \n";
    const res = indentBlock(src, { start: 3, end: 4 })!;
    const s = activate({ source: res.source, region: null, caret: 0 }, { start: res.start, end: res.start + 1 }, 12);
    expect(s.source.split("\n")[3]).toBe("         1. &nbsp;");
    expect(s.region).toEqual({ start: 3, end: 4 });
  });

  it("存成 &nbsp; 的空子項目按 Enter：照樣回到上一層", () => {
    const src = "1. a\n2. FDF\n   1. &nbsp;\n";
    const s = splitBlock({ source: src, region: { start: 2, end: 3 }, caret: 6 }, 6)!;
    expect(s.source.split("\n")[2]).toMatch(/^3\. (&nbsp;)?$/);
  });
});
