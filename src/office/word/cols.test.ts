import { joinBackward, joinForward } from "@tiptap/pm/commands";
import { undo } from "@tiptap/pm/history";
import { EditorState, TextSelection, type Command, type Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { DOCX, Package } from "../pkg";
import { Zip } from "../zip";
import { track } from "./changes";
import { insertTable, plugins } from "./editor";
import { changeCols, colsNow, manyCols, pageAt, regionsOf, type ColsChange } from "./cols";
import { blankWord, plain, WordFile } from "./file";
import { changePaper, sameSection } from "./paper";
import { bodyW, pageOfSection } from "./schema";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const p = (t: string, ppr = "") => `<w:p>${ppr && `<w:pPr>${ppr}</w:pPr>`}<w:r><w:t>${t}</w:t></w:r></w:p>`;
const sect = (cols: string, more = "") => `<w:sectPr>${more}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/>${cols}</w:sectPr>`;
const ONE = '<w:cols w:space="425"/>';
const CONT = '<w:type w:val="continuous"/>';
const TABLE = `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1500"/></w:tblGrid><w:tr><w:tc><w:tcPr/>${p("格")}</w:tc></w:tr></w:tbl>`;
async function open(body: string) {
  const zip = Zip.read(await (await blankWord()).arrayBuffer());
  return WordFile.open(await zip.write(new Map([["word/document.xml", `<w:document ${W}><w:body>${body}</w:body></w:document>`]]), DOCX));
}
const xmlOf = async (f: WordFile, doc: PMNode) => (await (await Package.open(await (await f.save(doc)).arrayBuffer())).text("word/document.xml"))!;
const brief = (doc: PMNode) => regionsOf(doc).map((r) => r?.map((x) => [x.from, x.to, x.cols.n]) ?? null);
/** 第 a 到第 z 段的範圍 */
function span(doc: PMNode, a: number, z = a) {
  const at: [number, number][] = [];
  doc.forEach((s, o) => s.forEach((n, q) => void at.push([o + 1 + q, o + 1 + q + n.nodeSize])));
  return { from: at[a][0] + 1, to: at[z][1] - 1 };
}
const run = (doc: PMNode, where: Parameters<typeof changeCols>[1], c: ColsChange) => changeCols(EditorState.create({ doc }), where, c).doc;

describe("Word 的多欄", () => {
  it("讀：同一頁一欄接兩欄；沒有多欄的照舊", async () => {
    const f = await open(`${p("標題")}${p("摘要", sect(ONE))}${p("一")}${p("二")}${sect('<w:cols w:num="2" w:space="425" w:sep="1"/>', CONT)}`);
    expect(brief(f.doc)).toEqual([[[0, 2, 1], [2, 4, 2]]]);
    expect(regionsOf(f.doc)[0]![1]).toMatchObject({ cont: true, cols: { space: 425, sep: true, uneven: false } });
    expect(Math.round(bodyW(pageAt(f.doc, span(f.doc, 2).from)))).toBe(287);
    expect(manyCols(f.doc, span(f.doc, 0).from)).toBe(false);
    expect(brief((await open(p("一") + sect(ONE))).doc)).toEqual([null]);
  });

  it("整份改兩欄：只動欄的設定，存了再開一樣", async () => {
    const body = `${p("一")}${p("二")}`;
    const f = await open(body + sect(ONE, "<w:titlePg/>"));
    const doc = run(f.doc, "all", { n: 2 });
    const xml = await xmlOf(f, doc);
    expect(xml).toContain(body);
    expect(xml).toContain('<w:cols w:space="425" w:num="2"/>');
    const again = await open(/<w:body>(.*)<\/w:body>/s.exec(xml)![1]);
    expect(brief(again.doc)).toEqual([[[0, 2, 2]]]);
    expect(colsNow(again.doc, "all")).toEqual({ n: 2, space: 425, sep: false, fits: [1, 2, 3] });
    expect(brief(run(doc, "all", { n: 1 }))).toEqual([null]);
  });

  it("只改選到的段落：前後加同一頁接著排的分節；改回來就拿掉，和原檔一樣", async () => {
    const body = `${p("零")}${p("一")}${p("二")}${p("三")}`;
    const tail = sect(ONE, '<w:type w:val="oddPage"/><w:pgNumType w:start="5"/><w:titlePg/>').replace('<w:pgNumType w:start="5"/><w:titlePg/>', "").replace(ONE, `<w:pgNumType w:start="5"/>${ONE}<w:titlePg/>`);
    const f = await open(body + tail);
    const two = run(f.doc, span(f.doc, 1, 2), { n: 2, sep: true });
    expect(brief(two)).toEqual([[[0, 1, 1], [1, 3, 2], [3, 4, 1]]]);
    const xml = await xmlOf(f, two);
    const sects = [...xml.matchAll(/<w:sectPr.*?<\/w:sectPr>/gs)].map((m) => m[0]);
    expect(sects).toHaveLength(3);
    // 從哪裡開始、頁碼、首頁不同只留在第一塊
    expect(sects.map((s) => [/w:type w:val="(\w+)"/.exec(s)?.[1], s.includes("pgNumType"), s.includes("titlePg")])).toEqual([["oddPage", true, true], ["continuous", false, false], ["continuous", false, false]]);
    // 存檔再開之後改回來
    const again = await open(/<w:body>(.*)<\/w:body>/s.exec(xml)![1]);
    expect(brief(again.doc)).toEqual(brief(two));
    const back = run(again.doc, span(again.doc, 1, 2), { n: 1 });
    expect((await xmlOf(again, back)).replace(/ xml:space="preserve"/g, "")).toContain(`${body}${tail}`);
  });

  it("檔案原本的分節不拿掉", async () => {
    const f = await open(`${p("一", sect(ONE))}${p("二")}${sect(ONE, CONT)}`);
    const back = run(run(f.doc, "all", { n: 2 }), "all", { n: 1 });
    expect([...(await xmlOf(f, back)).matchAll(/<w:sectPr/g)]).toHaveLength(2);
  });

  it("選到表格：分節放在後面空的段落，重複改也不會越來越多", async () => {
    const f = await open(`${p("零")}${TABLE}${p("一")}${sect(ONE)}`);
    let doc = run(f.doc, span(f.doc, 1), { n: 2 });
    expect(brief(doc)).toEqual([[[0, 1, 1], [1, 3, 2], [3, 4, 1]]]);
    const size = doc.nodeSize;
    for (let i = 0; i < 3; i++) doc = run(run(doc, span(doc, 1), { n: 1 }), span(doc, 1), { n: 2 });
    expect(doc.nodeSize).toBe(size);
    expect(brief(doc)).toEqual([[[0, 1, 1], [1, 3, 2], [3, 4, 1]]]);
  });

  it("不一樣寬的：顯示自訂，沒改就原樣；改欄數才變一樣寬", async () => {
    const odd = sect('<w:cols w:num="2" w:space="720" w:equalWidth="0"><w:col w:w="2000" w:space="720"/><w:col w:w="6306"/></w:cols>');
    const f = await open(p("一") + odd);
    expect(colsNow(f.doc, "all").n).toBe("");
    expect(await xmlOf(f, f.doc)).toContain(odd);
    expect(await xmlOf(f, run(f.doc, "all", { n: 2 }))).not.toContain("w:col ");
  });

  it("好幾種顯示 null；紙張太窄不能選三欄", async () => {
    const f = await open(`${p("一", sect(ONE))}${p("二")}${sect('<w:cols w:num="2" w:space="425"/>', CONT)}`);
    expect(colsNow(f.doc, "all").n).toBeNull();
    const slim = await open(p("一") + sect(ONE).replace('"11906"', '"6000"'));
    expect(colsNow(slim.doc, "all").fits).toEqual([1]);
  });

  it("追蹤修訂開著：欄的設定直接改，不記成修訂", async () => {
    const f = await open(`${p("零")}${p("一")}${p("二")}${sect(ONE)}`);
    const state = EditorState.create({ doc: f.doc.type.create({ ...f.doc.attrs, track: true }, f.doc.content) });
    const next = state.apply(track(state, changeCols(state, span(state.doc, 1), { n: 2 }), "我"));
    expect(brief(next.doc)).toEqual([[[0, 1, 1], [1, 2, 2], [2, 3, 1]]]);
    expect(await xmlOf(f, next.doc)).not.toMatch(/pPrChange|w:ins /);
  });

  it("換欄存成 column；同一頁接著排的分節，紙張一起改", async () => {
    const f = await open(`${p("一", sect(ONE))}<w:p><w:r><w:br w:type="column"/></w:r></w:p>${p("二")}${sect('<w:cols w:num="2" w:space="425"/>', CONT)}`);
    expect(sameSection(f.doc, 0)).toEqual([0, 0]);
    const page = changePaper(pageOfSection(f.doc.firstChild!), { landscape: true });
    const doc = EditorState.create({ doc: f.doc }).tr.setNodeAttribute(0, "page", JSON.stringify(page)).doc;
    const xml = await xmlOf(f, doc);
    expect(xml).toContain('<w:br w:type="column"/>');
    expect([...xml.matchAll(/w:orient="landscape"/g)]).toHaveLength(2);
    expect(xml).toContain('w:num="2"');
  });

  /** 零、一、二、三，一到二是兩欄；二可以是空的 */
  async function two(third = "二", on = false) {
    const f = await open(`${p("零")}${p("一")}${third ? p(third) : "<w:p/>"}${p("三")}${sect(ONE)}`);
    const made = run(f.doc, { from: span(f.doc, 1).from, to: span(f.doc, 2).to + (third ? 0 : 1) }, { n: 2 });
    const doc = made.type.create({ ...made.attrs, track: on }, made.content);
    let state = EditorState.create({ doc, plugins: plugins(f, () => {}) });
    const edit = (tr: Transaction) => void (state = state.apply(track(state, tr, "我")));
    return { f, now: () => state, edit, run: (c: Command) => c(state, edit), pick: (from: number, to = from) => edit(state.tr.setSelection(TextSelection.create(state.doc, from, to))) };
  }
  const TWO = [[[0, 1, 1], [1, 3, 2], [3, 4, 1]]];
  const JOINED = [[[0, 1, 1], [1, 2, 2], [2, 3, 1]]];

  it("多欄最後一段和前一段接起來：欄的設定還在，⌘Z 一次復原", async () => {
    for (const how of ["back", "forward", "delete", "type"]) {
      const e = await two();
      const [a, b] = [span(e.now().doc, 1), span(e.now().doc, 2)];
      if (how === "back") e.pick(b.from), e.run(joinBackward);
      else if (how === "forward") e.pick(a.to), e.run(joinForward);
      else if (how === "delete") e.edit(e.now().tr.delete(a.to, b.from));
      else e.edit(e.now().tr.insertText("字", a.to, b.from));
      expect([how, brief(e.now().doc)]).toEqual([how, JOINED]);
      e.run(undo);
      expect([how, brief(e.now().doc)]).toEqual([how, TWO]);
    }
  });

  it("多欄最後一段插入表格：表格在多欄裡，追蹤修訂開著也一樣", async () => {
    for (const on of [false, true])
      for (const third of ["", "二"]) {
        const e = await two(third, on);
        e.pick(span(e.now().doc, 2).from);
        e.run(insertTable(e.f));
        const got = brief(e.now().doc);
        expect([on, third, got]).toEqual([on, third, third ? [[[0, 1, 1], [1, 5, 2], [5, 6, 1]]] : [[[0, 1, 1], [1, 4, 2], [4, 5, 1]]]]);
        expect(brief((await WordFile.open(await e.f.save(e.now().doc))).doc)).toEqual(got);
      }
  });

  it("表格改多欄再改回來：自己加的空段落也拿掉；打過字的留著", async () => {
    const body = `${p("零")}${TABLE}${p("一")}${sect(ONE)}`;
    const f = await open(body);
    const made = run(f.doc, span(f.doc, 1), { n: 2 });
    expect(made.firstChild!.childCount).toBe(4);
    expect(run(made, span(made, 1), { n: 1 }).eq(f.doc)).toBe(true);
    const typed = EditorState.create({ doc: made }).tr.insertText("字", span(made, 2).from).doc;
    expect(run(typed, span(typed, 1, 2), { n: 1 }).firstChild!.childCount).toBe(4);
  });

  it("欄距是 0 的檔案改欄數：欄距還是 0", async () => {
    const f = await open(p("一") + sect('<w:cols w:num="2" w:space="0"/>'));
    expect(colsNow(run(f.doc, "all", { n: 3 }), "all")).toMatchObject({ n: 3, space: 0 });
  });

  it("隨便改：字不變、範圍內是改成的欄數，其他的不變", async () => {
    const f = await open(`${p("零")}${TABLE}${p("二", sect(ONE))}${p("三")}${TABLE}${p("五")}${p("六")}${sect('<w:cols w:num="2" w:space="425"/>', CONT)}`);
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const each = (doc: PMNode) => {
      const out: { t: string; n: number }[] = [];
      doc.forEach((s, _, i) => s.forEach((b, __, k) => void out.push({ t: b.type.name + plain(b), n: regionsOf(doc)[i]?.find((r) => k >= r.from && k < r.to)?.cols.n ?? 1 })));
      return out.filter((x) => x.t !== "paragraph");
    };
    for (let t = 0; t < 200; t++) {
      let doc = f.doc;
      for (let i = 0; i < 8; i++) {
        const total = doc.content.content.reduce((a, s) => a + s.childCount, 0);
        const a = rnd(total);
        const z = Math.min(total - 1, a + rnd(3));
        const n = 1 + rnd(3);
        const where = span(doc, a, z);
        const was = each(doc);
        const state = EditorState.create({ doc, selection: TextSelection.between(doc.resolve(where.from), doc.resolve(where.to)) });
        const inside = new Set<string>();
        doc.nodesBetween(where.from, where.to, (b, _, parent) => void (parent?.type.name === "section" && inside.add(b.type.name + plain(b))));
        doc = changeCols(state, where, { n }).doc;
        doc.check();
        const now = each(doc);
        expect(now.map((x) => x.t)).toEqual(was.map((x) => x.t));
        // 表格有兩個一樣的字，跳過
        now.forEach((x, k) => x.t.startsWith("paragraph") && expect([x.t, x.n, JSON.stringify([brief(state.doc), a, z, n, brief(doc)])]).toEqual([x.t, inside.has(x.t) ? n : was[k].n, expect.anything()]));
      }
      if (t < 5) expect(brief((await WordFile.open(await f.save(doc))).doc)).toEqual(brief(doc));
    }
  });
});
