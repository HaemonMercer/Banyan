import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";
import { DOCX, Package } from "../pkg";
import type { TableChange } from "../tables";
import { Zip } from "../zip";
import { setTracking, track } from "./changes";
import { insertTable, plugins, setRun, tableLook } from "./editor";
import { blankWord, WordFile } from "./file";
import { changeTable, tableAt, tableNow } from "./tableStyle";

async function open(blob?: Blob, insert = true) {
  const f = await WordFile.open(blob ?? (await blankWord()));
  let state = EditorState.create({ doc: f.doc, plugins: plugins(f, () => {}) });
  const go = (tr: Transaction) => void (state = state.apply(track(state, tr, "我")));
  if (insert) insertTable(f)(state, go);
  const w = {
    f,
    go,
    get state() {
      return state;
    },
    now: () => tableNow(state, f)!,
    set: (c: TableChange) => go(changeTable(state, f, c)!),
    looks: () => {
      const s = tableAt(state)!;
      const l = tableLook(s.t, f);
      return Array.from({ length: s.map.height }, (_, y) => Array.from({ length: s.map.width }, (_, x) => l.get(s.map.map[y * s.map.width + x])!));
    },
    pick: (y0: number, x0: number, y1: number, x1: number) => {
      const s = tableAt(state)!;
      const at = (y: number, x: number) => s.pos + 1 + TableMap.get(s.t).map[y * s.map.width + x];
      go(state.tr.setSelection(CellSelection.create(state.doc, at(y0, x0), at(y1, x1))));
    },
  };
  return w;
}
const part = async (b: Blob, name: string) => (await (await Package.open(await b.arrayBuffer())).text(name))!;

describe("Word 的表格樣式", () => {
  it("新的表格是格線；樣式存檔時才寫進 styles.xml，重開還認得", async () => {
    const w = await open();
    expect(w.now()).toMatchObject({ style: "grid", color: "#000000", own: false, flags: { head: true, col: true, foot: false, band: false } });
    w.set({ style: "three" });
    const l = w.looks();
    expect([l[0][0].b.top, l[0][0].b.bottom, l[1][0].b.bottom, l[2][0].b.bottom]).toEqual(["1.5pt solid #000000", "0.75pt solid #000000", undefined, "1.5pt solid #000000"]);
    const blob = await w.f.save(w.state.doc);
    const styles = await part(blob, "word/styles.xml");
    expect(styles.match(/w:styleId="Banyan\w+"/g)).toEqual(['w:styleId="Banyanthree000000"']);
    const again = await WordFile.open(blob);
    expect(await part(await again.save(again.doc), "word/styles.xml")).toBe(styles);
    const s = EditorState.create({ doc: again.doc });
    let at = 0;
    again.doc.descendants((n, p) => void (n.type.name === "table_cell" && (at ||= p + 2)));
    expect(tableNow(s.apply(s.tr.setSelection(TextSelection.create(s.doc, at))), again)).toMatchObject({ style: "three", flags: { head: true, col: true } });
  });

  it("沒用到就不動 styles.xml", async () => {
    const blob = await blankWord();
    const w = await open(blob, false);
    const out = await w.f.save(w.state.doc);
    expect(Zip.read(await out.arrayBuffer()).packed("word/styles.xml")).toEqual(Zip.read(await blob.arrayBuffer()).packed("word/styles.xml"));
  });

  it("選幾格改底色、框線，換樣式還在；清除後回到樣式", async () => {
    const w = await open();
    w.set({ style: "color" });
    const clean = w.state.doc;
    w.pick(1, 1, 2, 2);
    expect(w.now().part).toBe(true);
    w.set({ fill: "#fff2cc" });
    w.set({ grid: { kind: "out", on: false } });
    expect(w.now().grid).toEqual({ out: false, h: true, v: true });
    w.set({ style: "band" });
    const l = w.looks();
    expect([l[1][1].shade, l[2][2].shade, l[1][0].shade === "#FFF2CC", l[0][0].shade]).toEqual(["#FFF2CC", "#FFF2CC", false, "#000000"]);
    expect(w.now().own).toBe(true);
    w.set({ clear: true });
    expect(w.now().own).toBe(false);
    w.set({ style: "color" });
    expect(w.state.doc.eq(clean)).toBe(true);
  });

  it("選幾格改字的格式，每一格都改", async () => {
    const w = await open();
    w.go(w.state.tr.insertText("甲"));
    w.go(w.state.tr.insertText("乙", w.state.selection.from + 4));
    w.pick(0, 0, 0, 2);
    setRun(w.f, { i: true })(w.state, w.go);
    const marks: string[] = [];
    w.state.doc.descendants((n) => void (n.isText && marks.push(String(n.marks[0]?.attrs.rpr))));
    expect(marks.length).toBe(2);
    expect(marks.every((m) => m.includes("<w:i/>"))).toBe(true);
  });

  it("沒有選格子：底色不含標題列；框線換回樣式", async () => {
    const w = await open();
    const was = w.state.doc;
    w.set({ fill: "#ff0000" });
    expect(w.looks().map((r) => r[0].shade)).toEqual(["#D1D1D1", "#FF0000", "#FF0000"]);
    w.set({ clear: true });
    w.set({ line: null });
    expect(w.now().line.color?.key).toBe("none");
    w.set({ line: { width: 3 } });
    expect(w.now().line.width).toBe(3);
    w.set({ line: "style" });
    expect(w.state.doc.eq(was)).toBe(true);
  });

  it("開關、每頁重複標題列、字級；追蹤修訂開著也直接改", async () => {
    const w = await open();
    w.go(setTracking(w.state, true));
    w.set({ flags: { foot: true, col: false } });
    expect(w.now().flags).toEqual({ head: true, col: false, foot: true, band: false });
    w.set({ repeat: true });
    expect(w.now().repeat).toBe(true);
    expect(w.state.doc.child(0).firstChild!.firstChild!.attrs.pr).toBe("<w:trPr><w:tblHeader/></w:trPr>");
    const { size } = w.now();
    w.set({ size: 1 });
    expect(w.now().size).toBe(size! + 1);
    expect(await part(await w.f.save(w.state.doc), "word/document.xml")).not.toContain("w:rPrChange");
  });

  it("檔案原有的表格沒碰就一個字都不變；選了樣式，標題的字交給樣式", async () => {
    const tbl = '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="24" w:color="FF0000"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="1500"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:shd w:val="clear" w:fill="00FF00"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr><w:t>題</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>文</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/>';
    const zip = Zip.read(await (await blankWord()).arrayBuffer());
    const blob = await zip.write(new Map([["word/document.xml", `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${tbl}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`]]), DOCX);
    const w = await open(blob, false);
    expect(await part(await w.f.save(w.state.doc), "word/document.xml")).toContain(tbl);
    w.go(w.state.tr.setSelection(TextSelection.create(w.state.doc, 5)));
    expect(w.now()).toMatchObject({ style: null, own: false });
    w.set({ style: "color" });
    expect(w.now()).toMatchObject({ style: "color", own: false });
    const xml = await part(await w.f.save(w.state.doc), "word/document.xml");
    expect(xml).not.toMatch(/FF0000|00FF00|tblBorders/);
    expect(xml.match(/<w:b\/>/g)).toHaveLength(1);
  });
});
