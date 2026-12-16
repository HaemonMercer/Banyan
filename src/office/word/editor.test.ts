import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";
import { insertTable, rowKey, wordAt } from "./editor";
import { blankWord, WordFile } from "./file";

/** 每個字寬 10、都在同一行的假畫面 */
const view = { endOfTextblock: () => true, coordsAtPos: (p: number) => ({ left: p * 10, right: p * 10, top: 0, bottom: 10 }) } as unknown as EditorView;

async function table() {
  const f = await WordFile.open(await blankWord());
  let state = EditorState.create({ doc: f.doc });
  const go = (tr: Transaction) => void (state = state.apply(tr));
  insertTable(f)(state, go);
  return { go, get: () => state };
}
/** 第幾列第幾格；不在表格裡是 null */
const at = (s: EditorState) => {
  const { $head } = s.selection;
  for (let d = $head.depth; d > 0; d--) if ($head.node(d).type.name === "table_cell") return [$head.index(d - 2), $head.index(d - 1)];
  return null;
};

describe("Word 的編輯器", () => {
  it("表格裡 ↑↓ 到上下那一格，最下面就離開表格", async () => {
    const t = await table();
    expect(at(t.get())).toEqual([0, 0]);
    const seen: ReturnType<typeof at>[] = [];
    for (let i = 0; i < 3; i++) {
      expect(rowKey(1)(t.get(), t.go, view)).toBe(true);
      seen.push(at(t.get()));
    }
    expect(seen).toEqual([[1, 0], [2, 0], null]);
    expect(rowKey(1)(t.get(), t.go, view)).toBe(false);
    // 從下面回到表格：最後一列
    expect(rowKey(-1)(t.get(), t.go, view)).toBe(true);
    expect(at(t.get())![0]).toBe(2);
  });

  it("游標所在的詞", async () => {
    const f = await WordFile.open(await blankWord());
    const doc = EditorState.create({ doc: f.doc }).tr.insertText("Hello world 市場", 2).doc;
    const word = (p: number) => doc.textBetween(...wordAt(TextSelection.create(doc, p).$head));
    expect(word(4)).toBe("Hello");
    expect(word(10)).toBe("world");
    expect(word(15)).toBe("市場");
  });
});
