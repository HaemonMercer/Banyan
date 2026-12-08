import { describe, expect, it } from "vitest";
import { parseDoc, renderMarkdown } from "./markdown";
import {
  activate,
  applyText,
  remapRegion,
  backspaceAtStart,
  deactivate,
  deleteUnit,
  duplicateUnit,
  insertEmptyAfter,
  moveUnit,
  splitBlock,
  turnInto,
  type EditorState,
} from "./ops";

const st = (source: string, start?: number, end?: number, caret = 0): EditorState => ({
  source,
  region: start === undefined ? null : { start, end: end ?? start + 1 },
  caret,
});
const units = (source: string) => parseDoc(source).units;

describe("區塊切分", () => {
  it("清單的每個項目是一個區塊", () => {
    const u = units("# 標題\n\n- a\n- b\n\n1. x\n2. y\n");
    expect(u.map((x) => [x.kind, x.start, x.end])).toEqual([
      ["heading", 0, 1],
      ["item", 2, 3],
      ["item", 3, 4],
      ["item", 5, 6],
      ["item", 6, 7],
    ]);
    expect(u[4].list?.number).toBe(2);
  });

  it("連結參考定義成為原始碼區塊", () => {
    const u = units("[a]: /url\n\n[a]\n");
    expect(u.map((x) => x.kind)).toEqual(["source", "paragraph"]);
  });
});

describe("編輯", () => {
  it("只改編輯區那幾行，其他原始碼逐字保留", () => {
    const src = "foo  \nbar\n\n*  x\n\n```\ncode\n```\n";
    const s = applyText(st(src, 3, 4), "*  y", 4);
    expect(s.source).toBe("foo  \nbar\n\n*  y\n\n```\ncode\n```\n");
  });

  it("打開 ``` 後編輯區會涵蓋整個程式碼區塊", () => {
    const s = applyText(st("a\n\nb\n\nc\n", 0), "```", 3);
    expect(s.region).toEqual({ start: 0, end: 5 });
  });

  it("離開空的編輯區時留下空白區塊（存成 &nbsp;）", () => {
    const s = insertEmptyAfter(st("a\n\nb\n"), 1);
    expect(s.source).toBe("a\n\n\n\nb\n");
    const left = deactivate(s).state.source;
    expect(left).toBe("a\n\n&nbsp;\n\nb\n");
    expect(renderMarkdown(left)).toBe("<p>a</p>\n<p> </p>\n<p>b</p>\n");
    expect(units(left).length).toBe(3);
    expect(deactivate(s).map(2)).toBe(2);
  });

  it("再次編輯空白區塊時，編輯框是空的", () => {
    const t = activate(st("a\n\n&nbsp;\n\nb\n"), { start: 2, end: 3 }, "end");
    expect(t.source).toBe("a\n\n\n\nb\n");
    expect(t.region).toEqual({ start: 2, end: 3 });
    expect(t.caret).toBe(0);
  });

  it("文件只剩一個空白區塊時離開就清空", () => {
    const s = activate(st(""), { start: 0, end: 1 }, 0);
    expect(deactivate(s).state.source).toBe("");
  });

  it("空白區塊用 Backspace 刪除", () => {
    const s = activate(st("a\n\n&nbsp;\n"), { start: 2, end: 3 }, 0);
    const t = backspaceAtStart(s)!;
    expect(t.source).toBe("a\n");
  });

  it("連按兩次 Enter：留下的空白區塊也保留", () => {
    const s1 = splitBlock(st("a\n", 0, 1, 1), 1)!;
    const s2 = splitBlock(s1, 0)!;
    expect(deactivate(s2).state.source).toBe("a\n\n&nbsp;\n\n&nbsp;\n");
  });

  it("在段落開頭按 Enter：上方多一個空白區塊", () => {
    const s = splitBlock(st("a\n", 0, 1, 0), 0)!;
    expect(s.source).toBe("&nbsp;\n\na\n");
    expect(s.region).toEqual({ start: 2, end: 3 });
  });

  it("空的清單項目保留", () => {
    const s = st("- a\n- \n", 1, 2);
    expect(deactivate(s).state.source).toBe("- a\n- \n");
  });
});

describe("Enter", () => {
  it("段落中間切成兩個段落", () => {
    const s = splitBlock(st("hello world\n", 0, 1, 5), 5)!;
    expect(s.source).toBe("hello\n\nworld\n");
    expect(s.region).toEqual({ start: 2, end: 3 });
  });

  it("清單項目延續同一種標記與編號", () => {
    expect(splitBlock(st("- a\n- b\n", 0, 1), 3)!.source).toBe("- a\n- \n- b\n");
    const s = splitBlock(st("1. a\n", 0, 1), 4)!;
    expect(s.source).toBe("1. a\n2. \n");
    expect(s.caret).toBe(3);
  });

  it("空項目按 Enter：先變成上一個項目裡的一段（對齊它的文字），再按一次才離開清單", () => {
    const s = splitBlock(st("- a\n- \n", 1, 2), 2)!;
    expect(s.source).toBe("- a\n\n  \n");
    expect(s.region).toEqual({ start: 2, end: 3 });
    expect(s.caret).toBe(2);
    // 離開編輯時是項目裡的空段落
    expect(parseDoc(s.source.replace("\n  \n", "\n  &nbsp;\n")).blocks[1]).toMatchObject({ kind: "paragraph", nest: 1 });
    const t = splitBlock(s, 2)!;
    expect(t.source).toBe("- a\n\n\n");
    expect(t.region).toEqual({ start: 2, end: 3 });
    expect(t.caret).toBe(0);
  });

  it("空項目按 Enter：有編號的對齊文字，後面的項目照樣在同一份清單、往前補號", () => {
    const s = splitBlock(st("1. a\n2. \n3. c\n", 1, 2), 3)!;
    expect(s.source).toBe("1. a\n\n   \n\n2. c\n");
    expect(s.caret).toBe(3);
    const done = s.source.replace("\n   \n", "\n   &nbsp;\n");
    expect(parseDoc(done).blocks.map((b) => [b.kind, b.nest ?? 0])).toEqual([
      ["item", 0],
      ["paragraph", 1],
      ["item", 0],
    ]);
  });

  it("第一個空項目上面沒有項目：照舊離開清單", () => {
    expect(splitBlock(st("- \n", 0, 1), 2)!.source).toBe("\n");
  });

  it("子項目裡的空段落按 Enter：往外一層，到父項目裡", () => {
    const src = "- a\n  - b\n\n    \n";
    const s = splitBlock(st(src, 3, 4, 4), 4)!;
    expect(s.source).toBe("- a\n  - b\n\n  \n");
    expect(s.caret).toBe(2);
  });

  it("程式碼區塊交給 textarea 換行", () => {
    expect(splitBlock(st("```\nx\n```\n", 0, 3), 5)).toBeNull();
  });
});

describe("Backspace", () => {
  it("先把標題變回段落，再與上一段合併", () => {
    const s = backspaceAtStart(st("a\n\n# b\n", 2))!;
    expect(s.source).toBe("a\n\nb\n");
    const t = backspaceAtStart(s)!;
    expect(t.source).toBe("ab\n");
    expect(t.caret).toBe(1);
  });

  it("空區塊刪除後回到上一個區塊結尾", () => {
    const s = backspaceAtStart(insertEmptyAfter(st("a\n"), 1))!;
    expect(s.source).toBe("a\n");
    expect(s.region).toEqual({ start: 0, end: 1 });
    expect(s.caret).toBe(1);
  });
});

describe("轉換類型", () => {
  it("段落與各種區塊互轉", () => {
    expect(turnInto("hi", "h2").text).toBe("## hi");
    expect(turnInto("## hi", "bullet").text).toBe("- hi");
    expect(turnInto("- a\n  b", "quote").text).toBe("> a\n> b");
    expect(turnInto("> a\n> b", "paragraph").text).toBe("a\nb");
    expect(turnInto("a ``` b", "code").text).toBe("````\na ``` b\n````");
    expect(turnInto("```\nx\n```", "paragraph").text).toBe("x");
  });
});

describe("區塊操作", () => {
  const src = "# t\n\npara\n\n- a\n- b\n- c\n";
  const u = units(src);

  it("刪除", () => {
    expect(deleteUnit(src, u[1])).toBe("# t\n\n- a\n- b\n- c\n");
    expect(deleteUnit(src, u[3])).toBe("# t\n\npara\n\n- a\n- c\n");
  });

  it("複製", () => {
    expect(duplicateUnit(src, u[2])).toBe("# t\n\npara\n\n- a\n- a\n- b\n- c\n");
    expect(duplicateUnit(src, u[0])).toBe("# t\n\n# t\n\npara\n\n- a\n- b\n- c\n");
  });

  it("拖曳搬移", () => {
    expect(moveUnit(src, u[4], u[2])).toBe("# t\n\npara\n\n- c\n- a\n- b\n");
    expect(moveUnit(src, u[0], null)).toBe("para\n\n- a\n- b\n- c\n\n# t\n");
    expect(moveUnit(src, u[1], u[0])).toBe("para\n\n# t\n\n- a\n- b\n- c\n");
  });
});

describe("remapRegion（多人同時編輯：別人的修改進來時編輯區跟著走）", () => {
  const src = ["# Title", "", "first", "", "editing here", "", "last"].join("\n");
  const r = { start: 4, end: 5 };
  it("changes below keep the region", () => {
    expect(remapRegion(src, src + "\n\nnew at end", r)).toEqual(r);
  });
  it("changes above move the region", () => {
    const next = ["# Title", "", "inserted", "", "first", "", "editing here", "", "last"].join("\n");
    expect(remapRegion(src, next, r)).toEqual({ start: 6, end: 7 });
  });
  it("changes above and below find the same lines", () => {
    const next = ["# Title!", "", "first", "", "editing here", "", "last!"].join("\n");
    expect(remapRegion(src, next, r)).toEqual(r);
  });
  it("leaves editing when the edited lines changed", () => {
    const next = src.replace("editing here", "someone else changed this");
    expect(remapRegion(src, next, r)).toBeNull();
  });
  it("can't follow an empty line by its content", () => {
    const s = ["a", "", "b"].join("\n");
    expect(remapRegion(s, ["x", "", "b!"].join("\n"), { start: 1, end: 2 })).toBeNull();
  });
});

