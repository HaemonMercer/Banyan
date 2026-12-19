import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Slice } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";
import { markdownToJSON } from "../../editor/markdown";
import { boxOf, isCode, isRule, listOf, tick } from "./blocks";
import { fromWord, toWord } from "./cards";
import { setTracking, track } from "./changes";
import { plugins } from "./editor";
import { blankWord, plain, WordFile } from "./file";
import { markdownBlocks, copyText, putBlocks } from "./markdown";

/** 假的畫面：照真的一樣先問外掛，沒人處理才把字放進去 */
async function open(tracked = false) {
  const f = await WordFile.open(await blankWord());
  const v = {
    state: EditorState.create({ doc: f.doc, plugins: plugins(f, () => {}) }),
    composing: false,
    dispatch(tr: Transaction) {
      v.state = v.state.apply(track(v.state, tr, "我"));
    },
    endOfTextblock: () => false,
  };
  if (tracked) v.dispatch(setTracking(v.state, true));
  const view = v as unknown as EditorView;
  const ask = (name: "handleTextInput" | "handleKeyDown", ...a: unknown[]) => v.state.plugins.some((p) => (p.props[name] as ((...x: unknown[]) => boolean) | undefined)?.call(p, view, ...a));
  const type = (text: string) => {
    for (const c of text) {
      if (c === "\n") {
        key("Enter");
        continue;
      }
      const { from, to } = v.state.selection;
      if (!ask("handleTextInput", from, to, c, () => v.state.tr.insertText(c, from, to))) v.dispatch(v.state.tr.insertText(c, from, to));
    }
  };
  const key = (k: string, mod: Partial<KeyboardEvent> = {}) => ask("handleKeyDown", { key: k, keyCode: 0, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mod });
  const undo = () => key("z", /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true });
  const list = () => v.state.doc.child(0).content.content;
  const { styles } = f.look;
  const runs = (i = 0) => list()[i].content.content.map((n) => [n.text, styles.runOf((n.marks.find((m) => m.type.name === "r")?.attrs.rpr as string) ?? null)] as const);
  const json = async () => (await Promise.all(list().map((n) => fromWord(f, n, async () => null)))).flat();
  return { f, v, type, key, undo, list, runs, styles, json, text: () => list().map((n) => plain(n)) };
}

describe("Word 打 Markdown", () => {
  it("段落開頭的符號", async () => {
    const w = await open();
    w.type("# 一\n內文\n#### 三\n> 引用\n+ 甲\n乙\n\n5) 丙\n[] 買\n賣\n\n");
    expect(w.text()).toEqual(["一", "內文", "三", "引用", "甲", "乙", "丙", "☐ 買", "☐ 賣", ""]);
    const l = w.list();
    expect(w.styles.heading(l[0].attrs.ppr)).toBe(1);
    expect(w.styles.heading(l[1].attrs.ppr)).toBe(0);
    expect(w.styles.heading(l[2].attrs.ppr)).toBe(3);
    expect(w.styles.paraOf(l[3].attrs.ppr).p.style).toBe("Quote");
  });

  it("清單：從打的數字開始、接著往下數；空的一項按 Enter 離開", async () => {
    const w = await open();
    w.type("5. 五\n六\n\n文字");
    expect(w.text()).toEqual(["五", "六", "文字"]);
    const [a, b, c] = w.list();
    const num = w.styles.paraOf(a.attrs.ppr).p.num;
    expect(w.f.numbering.level(num)?.start).toBe(5);
    expect(w.styles.paraOf(b.attrs.ppr).p.num).toBe(num);
    expect(listOf(w.f, c.attrs.ppr)).toBeNull();
    const x = await open();
    x.type("+ 甲\n\n1) 乙");
    expect(x.list().map((n) => listOf(x.f, n.attrs.ppr))).toEqual(["bullet", "number"]);
  });

  it("待辦：打勾、縮排、Enter 下一項、⌫ 變回內文", async () => {
    const w = await open();
    w.type("[] 買\n賣");
    expect(w.text()).toEqual(["☐ 買", "☐ 賣"]);
    w.key("Tab");
    expect(w.styles.paraOf(w.list()[1].attrs.ppr).p.left).toBe(39);
    w.key("Tab", { shiftKey: true });
    expect(w.styles.paraOf(w.list()[1].attrs.ppr).p.left).toBe(15);
    w.v.dispatch(tick(w.v.state.tr, w.f, 1, true));
    expect(w.text()[0]).toBe("☑ 買");
    expect(w.runs(0)[1]).toEqual(["買", { strike: true, color: "#9B9A97" }]);
    w.v.dispatch(tick(w.v.state.tr, w.f, 1, false));
    expect(w.list()[0].childCount).toBe(1);
    w.type("\n");
    expect(w.text()).toEqual(["☐ 買", "☐ 賣", "☐ "]);
    w.key("Backspace");
    expect(w.text()[2]).toBe("");
    expect(boxOf(w.list()[2])).toBeNull();
    const x = await open();
    x.type("- [x] 好\n再");
    expect(x.text()).toEqual(["☑ 好", "☐ 再"]);
    expect(listOf(x.f, x.list()[0].attrs.ppr)).toBeNull();
    expect(x.runs(1)).toEqual([["☐ 再", {}]]);
  });

  it("程式碼：Enter 換行、符號不轉換、最後連按兩次離開", async () => {
    const w = await open();
    w.type("```ts\n**a**\n# b\n\n後面");
    expect(w.list()).toHaveLength(2);
    expect(isCode(w.styles, w.list()[0])).toBe(true);
    expect(w.list()[0].textContent).toBe("**a**# b");
    expect(w.list()[0].content.content.every((n) => n.marks.length === 1)).toBe(true);
    expect(w.list()[1].textContent).toBe("後面");
    expect(w.runs(1)).toEqual([["後面", {}]]);
    expect(w.list()[1].attrs.ppr).toBeNull();
  });

  it("分隔線，⌫ 拿掉它", async () => {
    const w = await open();
    w.type("上\n---\n下");
    expect(w.text()).toEqual(["上", "", "下"]);
    expect(isRule(w.styles, w.list()[1])).toBe(true);
    expect(w.list()[2].attrs.ppr).toBeNull();
    w.v.dispatch(w.v.state.tr.setSelection(TextSelection.create(w.v.state.doc, w.v.state.selection.$from.start())));
    w.key("Backspace");
    expect(w.text()).toEqual(["上", "下"]);
  });

  it("行內的符號：中文前後不用空格，之後的字不帶格式", async () => {
    const w = await open();
    w.type("這是**粗**和*斜*與~~刪~~用`x`見[站](a.com)。");
    expect(w.list()[0].textContent).toBe("這是粗和斜與刪用x見站。");
    const at = Object.fromEntries(w.runs());
    expect(at["粗"]).toEqual({ b: true });
    expect(at["斜"]).toEqual({ i: true });
    expect(at["刪"]).toEqual({ strike: true });
    expect(at.x).toMatchObject({ latin: "Courier New", hl: "#F2F2F0" });
    expect(at["。"]).toEqual({});
    const l = w.list()[0].content.content.find((n) => n.text === "站")!;
    expect(l.marks.find((m) => m.type.name === "link")?.attrs.href).toBe("https://a.com");
    const x = await open();
    x.type("[壞](javascript:alert)");
    expect(x.list()[0].textContent).toBe("[壞](javascript:alert)");
  });

  it("⌘Z 先變回符號，再按才復原打字", async () => {
    const w = await open();
    w.type("## ");
    expect(w.styles.heading(w.list()[0].attrs.ppr)).toBe(2);
    w.undo();
    expect(w.text()).toEqual(["## "]);
    expect(w.list()[0].attrs.ppr).toBeNull();
    w.undo();
    expect(w.text()[0].length).toBeLessThan(3);
    expect(w.list()[0].attrs.ppr).toBeNull();
    const x = await open();
    x.type("a**b**");
    expect(x.text()).toEqual(["ab"]);
    x.undo();
    expect(x.text()).toEqual(["a**b**"]);
    const y = await open();
    y.type("---\n");
    y.undo();
    expect(y.text()).toEqual(["---"]);
  });

  it("標題、引用的開頭按 ⌫ 先變回內文", async () => {
    for (const s of ["# ", "> ", "- "]) {
      const w = await open();
      w.type(`字\n${s}`);
      w.key("Backspace");
      expect(w.list()).toHaveLength(2);
      expect(w.list()[1].attrs.ppr).toBeNull();
    }
  });

  it("存檔再打開都還在，拖回卡片也是原本的種類", async () => {
    const w = await open();
    w.type("# 題\n[x] 好\n壞\n\n```\na\nb\n\n---\n1. 甲\n\n[站](https://a.com/?q=1&b=2)`x`");
    const want = await w.json();
    const again = await WordFile.open(await w.f.save(w.v.state.doc));
    const kids = again.doc.child(0).content.content;
    const got = (await Promise.all(kids.map((n) => fromWord(again, n, async () => null)))).flat();
    expect(got).toEqual(want);
    expect(got.map((b) => b.type)).toEqual(["heading", "taskList", "taskList", "codeBlock", "horizontalRule", "orderedList", "paragraph"]);
    expect(got[1]).toMatchObject({ content: [{ attrs: { checked: true }, content: [{ content: [{ type: "text", text: "好" }] }] }] });
    expect(got[1].content![0].content![0].content![0].marks).toBeUndefined();
    expect(got[3].content![0].text).toBe("a\nb");
    expect(got[6].content![0].marks).toEqual([{ type: "link", attrs: { href: "https://a.com/?q=1&b=2" } }]);
    expect(got[6].content![1].marks).toEqual([{ type: "code" }]);
  });

  it("貼上 Markdown，再複製出來一樣", async () => {
    const w = await open();
    const md = "# 題\n\n- 甲\n  - 乙\n- 丙\n\n5. 五\n6. 六\n\n- [x] 好\n- [ ] 壞\n\n**粗**`x`\n\n```\na\nb\n```\n\n---\n\n> 引";
    const nodes = await toWord(w.f, markdownToJSON(md).content!, { w: 800, h: 1000 } as never, { picture: async () => null, cardName: () => "", mediaName: () => "" });
    w.type("前後");
    w.v.dispatch(w.v.state.tr.setSelection(TextSelection.create(w.v.state.doc, 3)));
    w.v.dispatch(putBlocks(w.v.state, w.f, nodes));
    expect(w.text()[0]).toBe("前");
    expect(w.text().pop()).toBe("後");
    const { doc } = w.v.state;
    const body = w.list().slice(1, -1);
    const out = copyText(w.f, new Slice(doc.child(0).copy(doc.child(0).content.cut(body.length ? w.list()[0].nodeSize : 0, doc.child(0).content.size - w.v.state.doc.child(0).lastChild!.nodeSize)).content, 0, 0));
    const squeeze = (s: string) => s.replace(/\n+/g, "\n");
    expect(squeeze(out)).toBe(squeeze(md));
  });

  it("貼上 Markdown 表格：變成真的表格；游標已經在表格裡就一列一段", async () => {
    const w = await open();
    const md = "前\n\n| 量表 | 題數 |\n| --- | --- |\n| **GPS** | 20 | 多 |\n\n後";
    const nodes = await markdownBlocks(w.f, w.v.state.doc, 2, md);
    expect(nodes.map((n) => n.type.name)).toEqual(["paragraph", "table", "paragraph", "paragraph"]);
    const cells: string[] = [];
    nodes[1].descendants((n) => void (n.type.name === "table_cell" && cells.push(n.textContent)));
    expect(cells).toEqual(["量表", "題數", "", "GPS", "20", "多"]);
    w.v.dispatch(putBlocks(w.v.state, w.f, nodes));
    w.v.state.doc.check();
    expect(w.list().map((n) => n.type.name)).toContain("table");
    let cell = 0;
    w.v.state.doc.descendants((n, pos) => void (!cell && n.type.name === "table_cell" && (cell = pos)));
    const inside = await markdownBlocks(w.f, w.v.state.doc, cell + 2, md);
    expect(inside.map((n) => n.textContent)).toEqual(["前", "量表 ｜ 題數", "GPS ｜ 20 ｜ 多", "後"]);
  });

  it("追蹤修訂時照樣轉換，格式記成修訂", async () => {
    const w = await open(true);
    w.type("# 題\n[] 買\n\n**粗**字\n---\n下");
    expect(w.text()).toEqual(["題", "☐ 買", "粗字", "", "下"]);
    expect(w.styles.heading(w.list()[0].attrs.ppr)).toBe(1);
    expect(w.runs(2)[0]).toEqual(["粗", { b: true }]);
    w.v.dispatch(tick(w.v.state.tr, w.f, w.list()[0].nodeSize + 1, true));
    expect(w.text()[1]).toBe("☑ 買");
    expect((await WordFile.open(await w.f.save(w.v.state.doc))).doc.textContent).toContain("粗字");
    const x = await open(true);
    x.type("## ");
    x.undo();
    expect(x.text()).toEqual(["## "]);
  });
});
