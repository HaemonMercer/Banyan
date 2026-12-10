import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { blockAt, deleteBlock, duplicateBlock, listBlocks, moveBlock, moveBlockBy } from "./blocks";
import { jsonToMarkdown, markdownToJSON, schema } from "./markdown";
import { filterKinds } from "./BlockTools";

const make = (md: string) => EditorState.create({ schema, doc: schema.nodeFromJSON(markdownToJSON(md)) });
const md = (s: EditorState) => jsonToMarkdown(s.doc.toJSON()).trim();
const find = (s: EditorState, text: string) => listBlocks(s.doc).find((b) => b.node.textContent.startsWith(text))!;

describe("區塊", () => {
  it("列出區塊：清單項目各自是一個，子項目排在後面", () => {
    const s = make("# 標題\n\n- 一\n  - 一之一\n- 二\n\n段落");
    expect(listBlocks(s.doc).map((b) => [b.node.type.name, b.level, b.node.firstChild?.textContent ?? ""])).toEqual([
      ["heading", 0, "標題"],
      ["listItem", 1, "一"],
      ["listItem", 2, "一之一"],
      ["listItem", 1, "二"],
      ["paragraph", 0, "段落"],
    ]);
  });

  it("段落拖到另一個段落前面", () => {
    const s = make("甲\n\n乙\n\n丙");
    const tr = s.tr;
    expect(moveBlock(tr, find(s, "丙"), find(s, "甲").pos)).not.toBeNull();
    expect(md(s.apply(tr))).toBe("丙\n\n甲\n\n乙");
  });

  it("拖進清單變成清單項目，拖出清單變回段落", () => {
    let s = make("- 一\n- 二\n\n段落");
    let tr = s.tr;
    moveBlock(tr, find(s, "段落"), find(s, "二").pos);
    expect(md(s.apply(tr))).toBe("- 一\n- 段落\n- 二");

    s = make("- 一\n- 二\n\n段落");
    tr = s.tr;
    const b = find(s, "一");
    const end = s.doc.content.size;
    moveBlock(tr, b, end);
    expect(md(s.apply(tr))).toBe("- 二\n\n段落\n\n一");
  });

  it("標題拖進待辦清單變成待辦項目", () => {
    const s = make("- [ ] 買菜\n\n## 想法");
    const tr = s.tr;
    moveBlock(tr, find(s, "想法"), find(s, "買菜").pos);
    expect(md(s.apply(tr))).toBe("- [ ] 想法\n- [ ] 買菜");
  });

  it("清單只剩一個項目時拖走，清單一起拿掉", () => {
    const s = make("段落\n\n- 唯一");
    const tr = s.tr;
    moveBlock(tr, find(s, "唯一"), 0);
    expect(md(s.apply(tr))).toBe("唯一\n\n段落");
  });

  it("子項目跟著父項目移動；拖到自己裡面不動", () => {
    const s = make("- 一\n  - 一之一\n- 二");
    const one = find(s, "一");
    const tr = s.tr;
    expect(moveBlock(tr, one, find(s, "一之一").pos)).toBeNull();
    expect(moveBlock(tr, one, find(s, "二").pos + find(s, "二").node.nodeSize)).not.toBeNull();
    expect(md(s.apply(tr))).toBe("- 二\n- 一\n  - 一之一");
  });

  it("程式碼不能放進清單", () => {
    const s = make("- 一\n\n```\ncode\n```");
    const tr = s.tr;
    expect(moveBlock(tr, find(s, "code"), find(s, "一").pos)).toBeNull();
  });

  it("⌘⇧↑／⌘⇧↓ 和同一層的上下交換，游標跟著走", () => {
    let s = make("甲\n\n乙\n\n丙");
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, find(s, "乙").pos + 2)));
    let tr = s.tr;
    expect(moveBlockBy(tr, -1)).toBe(true);
    s = s.apply(tr);
    expect(md(s)).toBe("乙\n\n甲\n\n丙");
    expect(blockAt(s.selection.$from)?.node.textContent).toBe("乙");
    tr = s.tr;
    expect(moveBlockBy(tr, -1)).toBe(false);
  });

  it("複製一份、刪除；刪掉最後一個區塊留下空段落", () => {
    let s = make("甲\n\n乙");
    let tr = s.tr;
    duplicateBlock(tr, find(s, "甲"));
    expect(md(s.apply(tr))).toBe("甲\n\n甲\n\n乙");

    s = make("唯一");
    tr = s.tr;
    deleteBlock(tr, find(s, "唯一"));
    s = s.apply(tr);
    expect(s.doc.childCount).toBe(1);
    expect(s.doc.firstChild?.type.name).toBe("paragraph");
    expect(s.doc.textContent).toBe("");
  });
});

describe("斜線選單篩選", () => {
  const labels = (q: string) => filterKinds(q).map((k) => k.label);
  it("比對中文名稱和英文別名", () => {
    expect(labels("標")).toEqual(["標題 1", "標題 2", "標題 3"]);
    expect(labels("h1")).toEqual(["標題 1"]);
    expect(labels("todo")).toEqual(["待辦清單"]);
    expect(labels("清單")).toEqual(["項目清單", "編號清單", "待辦清單"]);
    expect(labels("zzz")).toEqual([]);
    expect(labels("")).toHaveLength(10);
  });
});
