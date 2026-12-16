import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { beforeAll, describe, expect, it } from "vitest";
import { loadCiter } from "../../refs/cite/engine";
import type { Csl } from "../../refs/csl";
import { DOCX, Package } from "../pkg";
import { Zip } from "../zip";
import { changesOf, setTracking, track } from "./changes";
import { bibAt, cardOf, citeOf, citesIn, countCites, editCite, freeBib, insertBib, insertCite, isOurs, itemOf, refreshAll, refreshItem, staleIn } from "./cite";
import { changeCols } from "./cols";
import { plugins } from "./editor";
import { blankWord, plain, WordFile } from "./file";
import { leafText } from "./schema";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const book: Csl = { type: "book", title: "卡片筆記法的實踐", author: [{ family: "王小明" }], issued: { "date-parts": [[2020]] }, publisher: "寫作出版社", note: "私人筆記", abstract: "摘要" };
const en: Csl = { type: "book", title: "How to take smart notes", author: [{ family: "Ahrens", given: "Sönke" }], issued: { "date-parts": [[2017]] }, publisher: "CreateSpace" };
const A = itemOf("card-a", book);
const B = itemOf("card-b", en);

async function open(src?: Blob) {
  const f = await WordFile.open(src ?? (await blankWord()));
  const w = {
    f,
    state: EditorState.create({ doc: f.doc, plugins: plugins(f, () => {}) }),
    go(tr: Transaction | null) {
      if (tr) w.state = w.state.apply(track(w.state, tr, "我"));
      return w;
    },
    key(k: string, mod: object = {}) {
      const view = { state: w.state, dispatch: w.go, composing: false, endOfTextblock: () => false };
      return w.state.plugins.some((p) => (p.props.handleKeyDown as ((...x: unknown[]) => boolean) | undefined)?.call(p, view, { key: k, keyCode: 0, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mod }));
    },
    undo: () => w.key("z", /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }),
    type: (t: string) => w.go(w.state.tr.insertText(t)),
    cite: (...x: (typeof A)[]) => w.go(insertCite(w.state, w.state.selection.from, w.state.selection.to, x)),
    bib: () => (insertBib(f)(w.state, w.go), w),
    list: () => w.state.doc.content.content.flatMap((s) => s.content.content),
    text: () => w.list().map(textOf),
    save: () => f.save(w.state.doc),
    xml: async (name = "word/document.xml") => (await (await Package.open(await (await w.save()).arrayBuffer())).text(name))!,
    again: async () => open(await w.save()),
  };
  return w;
}
const textOf = (n: PMNode): string => (n.isText ? n.text! : n.isLeaf ? leafText(n) : n.content.content.map(textOf).join(""));
const withBody = async (body: string) => new Blob([await Zip.read(await (await blankWord()).arrayBuffer()).write(new Map([["word/document.xml", `<w:document ${W}><w:body>${body}</w:body></w:document>`]]), DOCX)]);
beforeAll(async () => void (await Promise.all((["apa", "chicago", "ieee", "mla"] as const).map(loadCiter))));

describe("Word 的文獻引用", () => {
  it("插入、參考文獻跟著變、一次復原", async () => {
    const w = await open();
    w.type("重要").cite(A).type("。").bib();
    expect(w.text()).toEqual(["重要（王小明，2020）。", "參考文獻", "王小明（2020）。卡片筆記法的實踐。寫作出版社。", ""]);
    w.type("再引").cite(B, A);
    expect(w.text().slice(2)).toEqual(["Ahrens, S. (2017). How to take smart notes. CreateSpace.", "王小明（2020）。卡片筆記法的實踐。寫作出版社。", "再引（王小明，2020；Ahrens, 2017）"]);
    w.go(w.state.tr.setDocAttribute("cite", "apa-zh"));
    expect(w.text()[2]).toMatch(/^王小明/);
    w.undo();
    expect(w.text()[2]).toMatch(/^Ahrens/);
    expect(plain(w.state.doc)).not.toContain("寫作出版社");
  });

  it("存檔再打開一樣；再存一次不變；沒有存筆記和摘要", async () => {
    const w = await open();
    w.type("甲").cite({ ...A, locator: "12", prefix: "參見" }, B).type("乙").bib();
    w.go(w.state.tr.setDocAttribute("cite", "apa-zh"));
    const xml = await w.xml();
    expect(xml).toContain("ADDIN ZOTERO_ITEM CSL_CITATION");
    expect(xml.match(/ADDIN ZOTERO_BIBL/g)).toHaveLength(1);
    expect(xml.match(/fldCharType="begin"/g)).toHaveLength(2);
    expect(xml.match(/fldCharType="end"/g)).toHaveLength(2);
    expect(xml).not.toMatch(/私人筆記|摘要/);
    const custom = await w.xml("docProps/custom.xml");
    expect(custom).toContain("ZOTERO_PREF_1");
    expect(await w.xml("_rels/.rels")).toContain("docProps/custom.xml");
    const b = await w.again();
    expect(b.text()).toEqual(w.text());
    expect(b.state.doc.attrs.cite).toBe("apa-zh");
    expect(citeOf(citesIn(b.state.doc)[0].node).citationItems[0]).toMatchObject({ id: "card-a", locator: "12", prefix: "參見" });
    expect(await b.xml()).toBe(xml);
    // 打開後接著改
    b.go(editCite(b.state, citeOf(citesIn(b.state.doc)[0].node).citationID, [B]));
    expect(b.text()).toEqual(["甲(Ahrens, 2017)乙", "參考文獻", "Ahrens, S. (2017). How to take smart notes. CreateSpace.", ""]);
    const c = await b.again();
    expect(c.text()).toEqual(b.text());
  });

  it("⌫ 先選起來再刪；移除最後一篇；清單變空", async () => {
    const w = await open();
    w.type("字").cite(A).bib();
    const at = citesIn(w.state.doc)[0].pos;
    w.go(w.state.tr.setSelection(TextSelection.create(w.state.doc, at + 1)));
    w.key("Backspace");
    expect(w.state.selection).toBeInstanceOf(NodeSelection);
    w.key("Backspace");
    expect(w.text()).toEqual(["字", "參考文獻", "", ""]);
    expect(bibAt(w.state.doc)).not.toBeNull();
    const b = await w.again();
    expect(bibAt(b.state.doc)).not.toBeNull();
    b.go(b.state.tr.setSelection(TextSelection.create(b.state.doc, 3))).cite(A);
    expect(b.text()[2]).toContain("寫作出版社");
    b.undo();
    expect(b.text()[2]).toBe("");
  });

  it("參考文獻：一份一個、不能在裡面打字刪字、可以整份刪、變成一般文字", async () => {
    const w = await open();
    w.cite(A, B).bib();
    const n = w.list().length;
    w.bib();
    expect(w.list()).toHaveLength(n);
    const at = bibAt(w.state.doc)!;
    w.go(w.state.tr.setSelection(TextSelection.create(w.state.doc, at.from + 3)));
    expect(w.key("Backspace")).toBe(true);
    expect(w.text()[2]).toMatch(/^Ahrens/);
    w.key("Enter");
    expect(w.text().slice(4)).toEqual(["", ""]);
    expect(w.state.selection.from).toBe(at.to + 1);
    w.go(w.state.tr.setSelection(TextSelection.create(w.state.doc, at.from + 1, at.to - 1)));
    w.key("Backspace");
    expect(bibAt(w.state.doc)).toBeNull();
    expect(w.text()).toEqual(["（王小明，2020；Ahrens, 2017）", "參考文獻", "", ""]);
    w.undo();
    w.go(freeBib(w.state)).type("改");
    expect(bibAt(w.state.doc)).toBeNull();
    expect((await w.xml()).includes("ZOTERO_BIBL")).toBe(false);
  });

  it("追蹤修訂：引用記下來，參考文獻不記；拒絕後復原", async () => {
    const w = await open();
    w.cite(A).bib();
    w.go(setTracking(w.state, true));
    w.go(editCite(w.state, citeOf(citesIn(w.state.doc)[0].node).citationID, [B]));
    expect(w.text()[0]).toBe("（王小明，2020）(Ahrens, 2017)");
    expect(w.text()[2]).toMatch(/^Ahrens/);
    expect(w.list()).toHaveLength(4);
    expect(changesOf(w.state.doc, w.f.look.styles)).toHaveLength(1);
    const xml = await w.xml();
    expect(xml).toMatch(/<w:del [^>]*>.*<w:delInstrText[^>]*> ADDIN ZOTERO_ITEM/);
    const b = await w.again();
    expect(b.text()).toEqual(w.text());
    expect(citesIn(b.state.doc)).toHaveLength(1);
  });

  it("複製一份的代號換新；文獻改了只更新那一篇", async () => {
    const w = await open();
    w.type("甲").cite(A);
    w.go(w.state.tr.insert(2, citesIn(w.state.doc)[0].node));
    const ids = citesIn(w.state.doc).map((c) => citeOf(c.node).citationID);
    expect(new Set(ids).size).toBe(2);
    expect(refreshItem(w.state, A.uris![0], book)).toBeNull();
    w.go(refreshItem(w.state, A.uris![0], { ...book, issued: { "date-parts": [[2021]] } }));
    expect(w.text()[0]).toBe("（王小明，2021）甲（王小明，2021）");
    expect(cardOf(A, [{ id: "x", ref: book }])).toBe("x");
    expect(cardOf(A, [{ id: "x", ref: en }])).toBeNull();
  });

  it("清單放最後一段、後面有多欄的分節，都不會弄丟", async () => {
    const w = await open();
    w.cite(A).bib();
    const { from } = bibAt(w.state.doc)!;
    const c = changeCols(w.state, { from: from + 1, to: from + 2 }, { n: 2 });
    w.go(c);
    const sects = (await w.xml()).match(/<w:sectPr/g)!.length;
    w.go(w.state.tr.setSelection(TextSelection.create(w.state.doc, 2))).cite(B);
    expect((await w.xml()).match(/<w:sectPr/g)).toHaveLength(sects);
    expect((await w.again()).text()).toEqual(w.text());
  });

  const instr = (code: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
  const END = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
  const T = (t: string) => `<w:r><w:t>${t}</w:t></w:r>`;
  it("別的格式、別的功能變數：不動字，存檔原文不變", async () => {
    const data = JSON.stringify({ citationID: "q", citationItems: [{ id: 7, uris: ["http://zotero.org/x"], itemData: { id: 7, type: "book", title: "X" } }] }).replace(/"/g, "&quot;");
    const body =
      `<w:p>${T("前")}${instr(` ADDIN ZOTERO_ITEM CSL_CITATION ${data} `)}${T("[1]")}${END}</w:p>` +
      `<w:p>${instr(" ADDIN EN.CITE x ")}${T("(E)")}${END}</w:p>` +
      `<w:p>${instr(' ADDIN ZOTERO_BIBL {"uncited":[]} CSL_BIBLIOGRAPHY ')}${T("[1] X")}</w:p><w:p>${T("[2] Y")}${END}</w:p>` +
      `<w:p>${instr(" PAGE ")}${T("尾")}${END}</w:p>`;
    const w = await open(await withBody(body));
    expect(w.text()).toEqual(["前[1]", "(E)", "[1] X", "[2] Y", "尾"]);
    expect(w.state.doc.attrs.cite).toBe("x:");
    expect(bibAt(w.state.doc)).not.toBeNull();
    w.type("字");
    expect(w.text()[2]).toBe("[1] X");
    const xml = await w.xml();
    expect(xml).toContain(body.slice(body.indexOf("<w:p>", 5)));
    // 選一種格式：全部重排
    w.go(w.state.tr.setDocAttribute("cite", "apa"));
    expect(w.text()[0]).toBe("字前(X, n.d.)");
    expect(w.text()[2]).toBe("X. (n.d.).");
  });

  it("換格式：全部一起變、一次復原；換來換去再換回 APA 存出來一樣；每種格式存檔再打開都一樣", async () => {
    const w = await open();
    w.type("甲").cite({ ...A, locator: "12" }, B).type("乙").cite(B).bib();
    w.go(w.state.tr.setDocAttribute("cite", "apa"));
    const apa = await w.xml();
    const want = {
      chicago: ["甲（王小明 2020，12；Ahrens 2017）乙(Ahrens 2017)", "Ahrens, Sönke. 2017. How to Take Smart Notes. CreateSpace."],
      ieee: ["甲[1, 頁 12], [2]乙[2]", "[1]\t王小明，《卡片筆記法的實踐》，寫作出版社，2020。"],
      mla: ["甲（王小明 12；Ahrens）乙(Ahrens)", "Ahrens, Sönke. How to Take Smart Notes. CreateSpace, 2017."],
    };
    for (const [id, [line, first]] of Object.entries(want)) {
      const was = w.text();
      w.go(w.state.tr.setDocAttribute("cite", id));
      expect([w.text()[0], w.text()[2]]).toEqual([line, first]);
      const b = await w.again();
      expect(b.state.doc.attrs.cite).toBe(id);
      expect(b.text()).toEqual(w.text());
      // 打開後打字：沒有東西要重排
      b.type("字");
      expect(b.text()[2]).toBe(first);
      w.undo();
      expect(w.text()).toEqual(was);
      w.go(w.state.tr.setDocAttribute("cite", id));
    }
    w.go(w.state.tr.setDocAttribute("cite", "apa"));
    expect(await w.xml()).toBe(apa);
  });

  it("文獻改過、合併過：找出來、全部更新；別人用 Zotero 放的不動", async () => {
    const w = await open();
    const z = { id: 7, uris: ["http://zotero.org/users/1/items/Z"], itemData: { ...en, title: "Other" } };
    w.cite(A).cite(A, B).cite(z).bib();
    expect(countCites(w.state.doc)).toEqual({ "card-a": 2, "card-b": 1 });
    expect([A, B].every(isOurs) && !isOurs(z)).toBe(true);
    const lib = [{ id: "card-a", ref: book }, { id: "card-b", ref: en }, { id: "card-z", ref: { ...en, title: "Other", publisher: "改過" } }];
    expect(staleIn(w.state.doc, lib).size).toBe(0);
    expect(refreshAll(w.state, lib)).toBeNull();
    lib[0] = { id: "card-a", ref: { ...book, title: "新書名" } };
    expect([...staleIn(w.state.doc, lib).values()].map((c) => c.id)).toEqual(["card-a"]);
    w.go(refreshAll(w.state, lib));
    expect(w.text().join()).toContain("新書名");
    expect(staleIn(w.state.doc, lib).size).toBe(0);
    // card-b 合併到另一篇，書名也不同
    const merged = [lib[0], lib[2], { id: "card-c", ref: { ...en, title: "Smart notes" }, merged: ["card-b"] }];
    expect(cardOf(B, merged)).toBe("card-c");
    expect(staleIn(w.state.doc, merged).size).toBe(1);
    w.go(refreshAll(w.state, merged));
    expect(countCites(w.state.doc)).toEqual({ "card-a": 2, "card-c": 1 });
    expect(w.text().join()).toContain("Smart notes");
    // 從文獻庫刪掉：不算改過，也不動
    expect(staleIn(w.state.doc, []).size).toBe(0);
    expect(refreshAll(w.state, [])).toBeNull();
  });
});
