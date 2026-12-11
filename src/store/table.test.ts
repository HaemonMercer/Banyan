import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import * as A from "./actions";
import * as T from "./table";
import { Store } from "./doc";
import type { TableItem } from "./model";

function setup() {
  const s = new Store();
  const b = A.createBoard(s, "板");
  const id = T.addTable(s, b, { x: 10, y: 20 });
  s.undo.stopCapturing();
  const get = () => s.getSnapshot().items[b][id] as TableItem;
  const grid = (t = get()) => t.rows.map((r) => t.cols.map((c) => t.cells[T.cellKey(r.id, c.id)]));
  const put = (text: string[][]) => T.fillCells(s, b, id, get().rows[0].id, get().cols[0].id, text);
  return { s, b, id, get, grid, put };
}
const ABC = [["a", "b", "c"], ["d", "e", "f"], ["g", "h", "i"]];

describe("白板表格", () => {
  it("新的表格是 3×3，寬度是各欄的總和", () => {
    const { get, grid } = setup();
    expect(get()).toMatchObject({ type: "table", x: 10, y: 20, w: 480, h: null, headRow: true, headCol: false });
    expect(grid()).toEqual([["", "", ""], ["", "", ""], ["", "", ""]]);
  });

  it("插入、換順序、刪除，內容跟著走；可以復原", () => {
    const { s, b, id, get, grid, put } = setup();
    put(ABC);
    s.undo.stopCapturing();
    T.moveLine(s, b, id, "col", get().cols[2].id, 0);
    expect(grid()[0]).toEqual(["c", "a", "b"]);
    T.moveLine(s, b, id, "row", get().rows[0].id, 2);
    expect(grid().map((r) => r[0])).toEqual(["f", "i", "c"]);
    T.addLine(s, b, id, "row", 1);
    expect(grid().map((r) => r[0])).toEqual(["f", "", "i", "c"]);
    s.undo.stopCapturing();
    T.removeLine(s, b, id, "col", get().cols[1].id);
    expect(grid()[0]).toEqual(["f", "e"]);
    s.undo.undo();
    expect(grid()[0]).toEqual(["f", "d", "e"]);
    s.undo.undo();
    expect(grid()).toEqual(ABC);
  });

  it("同一個位置插入很多次，順序還是對的", () => {
    const { s, b, id, get } = setup();
    const first = get().rows[0].id;
    let last = "";
    for (let i = 0; i < 80; i++) last = T.addLine(s, b, id, "row", 1)!;
    expect(get().rows[0].id).toBe(first);
    expect(get().rows[1].id).toBe(last);
  });

  it("最後一欄、一列不能刪；到上限不能再加", () => {
    const { s, b, id, get } = setup();
    for (let i = 0; i < 5; i++) T.removeLine(s, b, id, "col", get().cols[0].id);
    expect(get().cols).toHaveLength(1);
    while (T.addLine(s, b, id, "col", 1));
    expect(get().cols).toHaveLength(T.MAX_COLS);
  });

  it("貼上比較大的內容會加欄列，超過上限的不填", () => {
    const { s, b, id, get, grid } = setup();
    const t = get();
    expect(T.fillCells(s, b, id, t.rows[2].id, t.cols[2].id, [["1", "2"], ["3", "4\n5"]])).toBe(false);
    expect(grid()).toEqual([["", "", "", ""], ["", "", "", ""], ["", "", "1", "2"], ["", "", "3", "4\n5"]]);
    s.undo.undo();
    expect(get().cols).toHaveLength(3);
    expect(T.fillCells(s, b, id, t.rows[0].id, t.cols[0].id, Array(201).fill(["x"]))).toBe(true);
    expect(get().rows).toHaveLength(200);
  });

  it("拆開試算表的純文字", () => {
    expect(T.fromTsv('a\tb\r\n"c\nd"\t"e""f"\r\n')).toEqual([["a", "b"], ["c\nd", 'e"f']]);
    expect(T.fromTsv("a\t\n\tb")).toEqual([["a", ""], ["", "b"]]);
    expect(T.parseTable("", "a\tb")).toEqual([["a", "b"]]);
    expect(T.parseTable("", "只是文字")).toBeNull();
  });

  it("兩台裝置同時加一列、加一欄、打字，合併後一樣", () => {
    const { s, b, id, get } = setup();
    const s2 = new Store();
    Y.applyUpdate(s2.doc, Y.encodeStateAsUpdate(s.doc));
    const r = T.addLine(s, b, id, "row", 3)!;
    const c = T.addLine(s2, b, id, "col", 3)!;
    T.fillCells(s2, b, id, get().rows[0].id, get().cols[0].id, [["嗨"]]);
    Y.applyUpdate(s2.doc, Y.encodeStateAsUpdate(s.doc));
    Y.applyUpdate(s.doc, Y.encodeStateAsUpdate(s2.doc));
    expect(get()).toEqual(s2.getSnapshot().items[b][id]);
    expect(get().rows).toHaveLength(4);
    expect(get().cols).toHaveLength(4);
    expect(T.ensureCell(s, b, id, r, c)).toBeInstanceOf(Y.XmlFragment);
    expect(s.getSnapshot()).toEqual(new Store(s.doc).getSnapshot());
  });

  it("複製貼上帶著內容，之後互不相干", () => {
    const { s, b, get, grid, put } = setup();
    put(ABC);
    const [copy] = A.paste(s, b, { sourceBoard: b, items: [get()] }, 24, 24);
    const t = () => s.getSnapshot().items[b][copy] as TableItem;
    expect(t()).toMatchObject({ x: 34, y: 44 });
    expect(grid(t())).toEqual(ABC);
    put([["改"]]);
    expect(grid(t())[0][0]).toBe("a");
    const it = get();
    A.removeItems(s, b, [it.id]);
    const [again] = A.paste(s, b, { sourceBoard: b, items: [it] }, 0, 0);
    expect(grid(s.getSnapshot().items[b][again] as TableItem)[1]).toEqual(["d", "e", "f"]);
  });

  it("格子裡的 @ 連結算反向連結，卡片改名時跟著變", () => {
    const { s, b, id, get, grid } = setup();
    const card = A.createCard(s, "# 甲");
    s.transact(() => {
      const link = new Y.XmlElement("cardLink");
      link.setAttribute("id", card);
      (T.cellDoc(s, b, id, get().rows[0].id, get().cols[0].id)!.get(0) as Y.XmlElement).insert(0, [link]);
    });
    expect(A.backlinksOf(s, card)).toMatchObject([{ id, boardId: b }]);
    expect(grid()[0][0]).toBe("甲");
    A.setCardBody(s, card, "# 乙");
    expect(grid()[0][0]).toBe("乙");
  });

  it("在格子裡打的字可以復原；卡片內文的不算", () => {
    const { s, b, id, get, grid } = setup();
    const f = T.cellDoc(s, b, id, get().rows[0].id, get().cols[0].id)!;
    s.doc.transact(() => (f.get(0) as Y.XmlElement).insert(0, [new Y.XmlText("字")]), ySyncPluginKey);
    expect(grid()[0][0]).toBe("字");
    s.undo.undo();
    expect(grid()[0][0]).toBe("");
    const card = A.createCard(s, "# 甲");
    s.undo.clear();
    s.doc.transact(() => A.cardBody(s, card)!.insert(0, [new Y.XmlElement("paragraph")]), ySyncPluginKey);
    expect(s.undo.canUndo()).toBe(false);
  });

  it("檢視者不能改", () => {
    const { s, b, id, get } = setup();
    s.readOnly = true;
    expect(T.addLine(s, b, id, "row", 0)).toBeNull();
    T.removeLine(s, b, id, "row", get().rows[0].id);
    expect(get().rows).toHaveLength(3);
  });
});
