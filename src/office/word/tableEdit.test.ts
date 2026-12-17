import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";
import { Package } from "../pkg";
import type { TableChange } from "../tables";
import { setTracking, track } from "./changes";
import { insertTable, plugins } from "./editor";
import { blankWord, WordFile } from "./file";
import { cuts, realCols, roomOf, spare, type Op } from "./tableEdit";
import { addRow, changeTable, edited, tableAt, tableNow } from "./tableStyle";

async function open() {
  const f = await WordFile.open(await blankWord());
  let state = EditorState.create({ doc: f.doc, plugins: plugins(f, () => {}) });
  const go = (tr: Transaction) => void (state = state.apply(track(state, tr, "我")));
  insertTable(f)(state, go);
  const at = () => tableAt(state)!;
  // 每一格填上 a1、b1…
  const { pos } = at();
  for (let i = 8; i >= 0; i--) {
    const { t } = at();
    go(state.tr.insertText(`${"abc"[i % 3]}${Math.floor(i / 3) + 1}`, pos + 1 + TableMap.get(t).map[i] + 2));
  }
  return {
    f,
    go,
    at,
    get state() {
      return state;
    },
    do: (op: Op) => go(edited(state, at(), op)),
    set: (c: TableChange) => go(changeTable(state, f, c)!),
    now: () => tableNow(state, f)!,
    cols: () => realCols(state.doc, at().pos),
    /** 每一格的字；合併的重複出現 */
    text: () => {
      const { t, map } = at();
      return Array.from({ length: map.height }, (_, y) => Array.from({ length: map.width }, (_, x) => t.nodeAt(map.map[y * map.width + x])!.textBetween(0, t.nodeAt(map.map[y * map.width + x])!.content.size, "/")).join(" "));
    },
  };
}
const body = async (b: Blob) => (await (await Package.open(await b.arrayBuffer())).text("word/document.xml"))!;

describe("Word 的表格細部調整", () => {
  it("新增、再製、刪除、搬動欄列；刪光就沒有表格", async () => {
    const w = await open();
    const was = w.state.doc;
    const room = roomOf(was, w.at().pos);
    w.do({ kind: "insert", axis: "col", at: 1, n: 2 });
    expect(w.text()[0]).toBe("a1   b1 c1");
    expect(w.at().area).toEqual({ t: 0, b: 3, l: 1, r: 3 });
    expect(w.cols().reduce((a, b) => a + b)).toBeCloseTo(room, 0);
    w.do({ kind: "drop", axis: "col", a: 1, b: 3 });
    expect(w.text()).toEqual(["a1 b1 c1", "a2 b2 c2", "a3 b3 c3"]);
    w.do({ kind: "move", axis: "col", a: 0, b: 1, at: 3 });
    expect(w.text()[1]).toBe("b2 c2 a2");
    w.do({ kind: "move", axis: "row", a: 1, b: 3, at: 0 });
    expect(w.text()).toEqual(["b2 c2 a2", "b3 c3 a3", "b1 c1 a1"]);
    w.do({ kind: "copy", axis: "row", a: 1, b: 3 });
    expect(w.text()).toEqual(["b2 c2 a2", "b3 c3 a3", "b1 c1 a1", "b3 c3 a3", "b1 c1 a1"]);
    w.do({ kind: "drop", axis: "row", a: 0, b: 5 });
    expect(tableAt(w.state)).toBeNull();
  });

  it("合併：字留著；不能從中間切開；取消合併", async () => {
    const w = await open();
    w.do({ kind: "merge", area: { t: 1, b: 3, l: 0, r: 2 } });
    expect(w.text()).toEqual(["a1 b1 c1", "a2/b2/a3/b3 a2/b2/a3/b3 c2", "a2/b2/a3/b3 a2/b2/a3/b3 c3"]);
    expect([cuts(w.at().t, "col", 1), cuts(w.at().t, "col", 2), cuts(w.at().t, "row", 2)]).toEqual([true, false, true]);
    const same = w.state.doc;
    w.do({ kind: "move", axis: "col", a: 2, b: 3, at: 1 });
    expect(w.state.doc.eq(same)).toBe(true);
    // 在合併格中間加一列：合併格跟著變高
    w.do({ kind: "insert", axis: "row", at: 2, n: 1 });
    expect(w.text()[2]).toBe("a2/b2/a3/b3 a2/b2/a3/b3 ");
    const xml = await body(await w.f.save(w.state.doc));
    expect(xml.match(/<w:vMerge/g)).toHaveLength(3);
    const again = await WordFile.open(await w.f.save(w.state.doc));
    expect(again.doc.textContent).toBe(w.state.doc.textContent);
    w.do({ kind: "split", area: { t: 1, b: 4, l: 0, r: 2 } });
    expect(w.text()).toEqual(["a1 b1 c1", "a2/b2/a3/b3  c2", "  ", "  c3"]);
  });

  it("整列合併好幾列：多的列拿掉", async () => {
    const w = await open();
    w.do({ kind: "merge", area: { t: 0, b: 2, l: 0, r: 3 } });
    expect(w.text()).toHaveLength(2);
    w.do({ kind: "clear", area: { t: 0, b: 1, l: 0, r: 3 } });
    expect(w.text()[0].trim()).toBe("");
  });

  it("欄寬、列高、對齊、內距存檔重開還在", async () => {
    const w = await open();
    const room = roomOf(w.state.doc, w.at().pos);
    expect(w.now().box).toMatchObject({ wide: true, place: "left", anchor: "t" });
    const { padY } = w.now().box;
    w.set({ sizes: { col: [100, 120, 80], row: [40, 20, 20] } });
    w.set({ anchor: "ctr", padX: { to: 10 } });
    w.set({ place: "center" });
    const blob = await w.f.save(w.state.doc);
    const xml = await body(blob);
    expect(xml).toContain('<w:gridCol w:w="1500"/><w:gridCol w:w="1800"/><w:gridCol w:w="1200"/>');
    expect(xml).toContain('<w:trHeight w:val="600" w:hRule="atLeast"/>');
    const again = await WordFile.open(blob);
    const s = EditorState.create({ doc: again.doc });
    const now = tableNow(s.apply(s.tr.setSelection(TextSelection.create(s.doc, 5))), again)!;
    expect(now.box).toEqual({ w: 100, h: 40, anchor: "ctr", padX: 10, padY, wide: false, place: "center" });
    // 拉到和內文一樣寬：記成百分之百
    w.set({ sizes: { col: [room - 200, 100, 100] } });
    expect(w.now().box.wide).toBe(true);
  });

  it("追蹤修訂：新增、刪除列記得住，欄直接改", async () => {
    const w = await open();
    w.go(setTracking(w.state, true));
    w.do({ kind: "insert", axis: "row", at: 2, n: 1 });
    w.go(w.state.tr.setSelection(TextSelection.create(w.state.doc, 5)));
    w.do({ kind: "drop", axis: "row", a: 0, b: 1 });
    let xml = await body(await w.f.save(w.state.doc));
    expect([xml.match(/<w:trPr><w:ins/g)?.length, xml.match(/<w:trPr><w:del/g)?.length]).toEqual([1, 1]);
    w.go(w.state.tr.setSelection(TextSelection.create(w.state.doc, 5)));
    w.do({ kind: "drop", axis: "col", a: 2, b: 3 });
    xml = await body(await w.f.save(w.state.doc));
    expect(xml).not.toContain("c2");
  });

  it("合計列留在最後；最後一格按 Tab 新增一列；數空的欄", async () => {
    const w = await open();
    w.set({ flags: { foot: true } });
    w.do({ kind: "insert", axis: "row", at: 3, n: 1 });
    expect(w.text()).toEqual(["a1 b1 c1", "a2 b2 c2", "  ", "a3 b3 c3"]);
    w.do({ kind: "insert", axis: "col", at: 3, n: 2 });
    expect([spare(w.at().t, "col"), spare(w.at().t, "row")]).toEqual([2, 0]);
    const { t, pos, map } = w.at();
    w.go(w.state.tr.setSelection(TextSelection.create(w.state.doc, pos + 1 + map.map[map.map.length - 1] + 2)));
    expect(addRow(w.state, w.go)).toBe(true);
    expect(w.at().t.childCount).toBe(t.childCount + 1);
  });
});
