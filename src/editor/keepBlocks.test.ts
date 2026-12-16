import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { expect, test } from "vitest";
import { keepBlocks } from "./keepBlocks";

const schema = new Schema({
  nodes: {
    doc: { content: "section+" },
    section: { content: "p+", attrs: { page: { default: "" } } },
    p: { content: "text*", attrs: { ppr: { default: "" } } },
    text: {},
  },
});
const p = (t = "", ppr = "") => schema.node("p", { ppr }, t ? [schema.text(t)] : []);
const doc = (...ps: ReturnType<typeof p>[]) => schema.node("doc", null, [schema.node("section", { page: "A4" }, ps)]);
const start = (d: ReturnType<typeof doc>, at: number) => EditorState.create({ doc: d, selection: TextSelection.create(d, at) });
/** WebKit 刪掉整段外框，編輯器重建一個空的 */
const wipe = (s: EditorState, text = "") =>
  s.apply(keepBlocks(s, s.tr.replaceWith(0, s.doc.content.size, schema.node("section", null, [p(text)])).setMeta("composition", 1)));

test("輸入法把外框刪掉時，紙張和段落樣式放回去", () => {
  const s = wipe(start(doc(p("火", "標題")), 3));
  expect(s.doc.eq(doc(p("", "標題")))).toBe(true);
  expect(s.selection.head).toBe(2);
  const t = wipe(start(doc(p("火", "標題"), p()), 3), "屎");
  expect(t.doc.eq(doc(p("屎", "標題"), p()))).toBe(true);
  expect(t.selection.$head.parent.textContent).toBe("屎");
});

test("其他段落有字、不是輸入法：不動", () => {
  const two = start(doc(p("火"), p("別的")), 3);
  expect(wipe(two).doc.child(0).attrs.page).toBe("");
  const s = start(doc(p("火")), 3);
  const plain = s.tr.replaceWith(0, s.doc.content.size, schema.node("section", null, [p()]));
  expect(keepBlocks(s, plain)).toBe(plain);
  // 一般的組字
  expect(keepBlocks(s, s.tr.insertText("尸").setMeta("composition", 1)).doc.eq(doc(p("火尸")))).toBe(true);
});
