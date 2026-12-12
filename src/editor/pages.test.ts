import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { docSchema } from "./markdown";
import { pageBreakAt } from "./pages";

type J = Record<string, unknown>;
const p = (text = ""): J => ({ type: "paragraph", content: text ? [{ type: "text", text }] : undefined });
const h = (level: number, text: string): J => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });
const ol = (...items: string[]): J => ({ type: "orderedList", attrs: { start: 1 }, content: items.map((t) => ({ type: "listItem", content: [p(t)] })) });
const br: J = { type: "pageBreak" };

/** 一章的內容；游標放在 text 裡第 at 個字之前（at 是 -1 時放在最後） */
function state(content: J[], text: string, at: number) {
  const doc = docSchema.nodeFromJSON({ type: "doc", content: [{ type: "chapter", content }] });
  let pos = -1;
  doc.descendants((n, o) => {
    if (pos < 0 && n.isText && n.text === text) pos = o + (at < 0 ? text.length : at);
  });
  return EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
}

/** 寫成看得懂的樣子：~ 是換頁，| 是游標 */
function show(s: EditorState) {
  const out: string[] = [];
  const head = s.selection.head;
  const text = (n: PMNode, at: number) => {
    const t = n.textContent;
    return head >= at + 1 && head <= at + 1 + n.content.size && n.isTextblock ? t.slice(0, head - at - 1) + "|" + t.slice(head - at - 1) : t;
  };
  s.doc.firstChild!.forEach((n, o) => {
    const at = 1 + o;
    if (n.type.name === "pageBreak") out.push("~");
    else if (n.type.name === "heading") out.push("#".repeat(n.attrs.level as number) + text(n, at));
    else if (n.type.name === "orderedList") {
      const items: string[] = [];
      n.forEach((li, lo) => items.push(text(li.firstChild!, at + 1 + lo + 1)));
      out.push(`${n.attrs.start}.[${items.join(",")}]`);
    } else out.push(text(n, at));
  });
  return out.join(" ");
}

const run = (s: EditorState) => {
  const tr = pageBreakAt(s);
  return tr ? show(s.apply(tr)) : null;
};

describe("換頁", () => {
  it("段落中間：斷成兩段，後半段到下一頁", () => {
    expect(run(state([h(1, "章"), p("前面後面")], "前面後面", 2))).toBe("#章 前面 ~ |後面");
  });
  it("段落開頭：整段到下一頁，不留空段落", () => {
    expect(run(state([h(1, "章"), p("一"), p("二")], "二", 0))).toBe("#章 一 ~ |二");
  });
  it("段落最後：後面的段落到下一頁", () => {
    expect(run(state([h(1, "章"), p("一"), p("二")], "一", -1))).toBe("#章 一 ~ |二");
  });
  it("章的最後：放一張空白的下一頁", () => {
    expect(run(state([h(1, "章"), p("一")], "一", -1))).toBe("#章 一 ~ |");
  });
  it("子章節前面：放一張空白頁，子章節不動", () => {
    expect(run(state([h(1, "章"), p("一"), h(2, "節")], "一", -1))).toBe("#章 一 ~ | ##節");
  });
  it("標題 2 開頭：本來就是新的一頁，不放記號", () => {
    expect(run(state([h(1, "章"), p("一"), h(2, "節")], "節", 0))).toBe("#章 一 ##|節");
  });
  it("剛換過頁：不再放一個", () => {
    expect(run(state([h(1, "章"), p("一"), br, p("二")], "二", 0))).toBe("#章 一 ~ |二");
    expect(run(state([h(1, "章"), p("一"), br, p("二")], "一", -1))).toBe("#章 一 ~ |二");
  });
  it("清單中間：從那一項斷開，編號接著數", () => {
    expect(run(state([h(1, "章"), ol("甲", "乙", "丙")], "乙", 0))).toBe("#章 1.[甲] ~ 2.[|乙,丙]");
  });
  it("標題 3 中間：後半段是內文", () => {
    expect(run(state([h(1, "章"), h(3, "小標題")], "小標題", 1))).toBe("#章 ###小 ~ |標題");
  });
});
