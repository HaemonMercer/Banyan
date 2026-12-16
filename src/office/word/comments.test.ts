import { EditorState, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { DOCX, Package } from "../pkg";
import { parseXml } from "../xml";
import { Zip } from "../zip";
import { addNote, notesOf, rangesOf, setDone, threads } from "./comments";
import { blankWord, WordFile } from "./file";
import type { PageSetup } from "./schema";

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
const SECT = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/><w:cols w:space="425"/></w:sectPr>';
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const S = (id: number) => `<w:commentRangeStart w:id="${id}"/>`;
const E = (id: number) => `<w:commentRangeEnd w:id="${id}"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`;
const T = (t: string) => `<w:r><w:t>${t}</w:t></w:r>`;
const note = (id: number, by: string, text: string) => `<w:comment w:id="${id}" w:author="${by}" w:date="2026-12-15T16:20:00Z" w:initials="x"><w:p w14:paraId="0000000${id + 1}"><w:r><w:annotationRef/></w:r>${T(text)}</w:p></w:comment>`;

async function open(body: string, notes = "", ext = "") {
  const zip = Zip.read(await (await blankWord()).arrayBuffer());
  const more: [string, string][] = notes
    ? [
        ["word/comments.xml", `<w:comments ${NS}>${notes}</w:comments>`],
        ["word/commentsExtended.xml", `<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">${ext}</w15:commentsEx>`],
        ["word/_rels/document.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/comments" Target="comments.xml"/><Relationship Id="rId3" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/></Relationships>`],
      ]
    : [];
  return WordFile.open(await zip.write(new Map([["word/document.xml", `<w:document ${NS}><w:body>${body}${SECT}</w:body></w:document>`], ...more]), DOCX));
}
const parts = async (b: Blob) => {
  const p = await Package.open(await b.arrayBuffer());
  const text = async (n: string) => (await p.text(n)) ?? "";
  return { doc: await text("word/document.xml"), notes: await text("word/comments.xml"), ext: await text("word/commentsExtended.xml"), rels: await text("word/_rels/document.xml.rels"), types: await text("[Content_Types].xml") };
};
const run = (s: EditorState, ...fns: ((s: EditorState) => Transaction)[]) => fns.reduce((a, f) => a.apply(f(a)), s);
const start = (f: WordFile) => EditorState.create({ doc: f.doc });
const marks = (xml: string) => [...xml.matchAll(/commentRange(Start|End) w:id="(\d+)"|commentReference w:id="(\d+)"/g)].map((m) => (m[3] ? `r${m[3]}` : `${m[1][0]}${m[2]}`));

describe("Word 的註解", () => {
  const two = note(0, "林編輯", "要寫信給誰？") + note(1, "我", "改成編輯部信箱。");
  const ext = '<w15:commentEx w15:paraId="00000001" w15:done="0"/><w15:commentEx w15:paraId="00000002" w15:paraIdParent="00000001" w15:done="0"/>';
  const body = `<w:p>${T("前面")}${S(0)}${S(1)}${T("請先來信")}${E(0)}${E(1)}${T("說明")}</w:p>`;

  it("讀出內容、回覆和範圍；沒改就原樣寫回", async () => {
    const f = await open(body, two, ext);
    const [t, ...rest] = threads(f.doc);
    expect(rest).toEqual([]);
    expect([t.by, t.text, t.done, t.replies.map((r) => r.text)]).toEqual(["林編輯", "要寫信給誰？", false, ["改成編輯部信箱。"]]);
    expect(new Date(t.at).getHours()).toBe(16);
    expect(f.doc.textBetween(t.ranges[0].from, t.ranges[0].to)).toBe("請先來信");
    const out = await parts(await f.save(f.doc));
    expect(out.doc).toContain(body);
    expect(out.notes).toContain(two);
  });

  it("新增、回覆、解決：存檔再打開都還在", async () => {
    const f = await open(`<w:p>${T("超過字數的稿件")}</w:p><w:p>${T("第二段")}</w:p>`);
    const s = run(
      start(f),
      (s) => addNote(s, [{ from: 4, to: 6 }], "小林", "要寫信給誰？\n第二行 <&>"),
      (s) => addNote(s, threads(s.doc)[0].ranges, "我", "編輯部", "0"),
      (s) => setDone(s, "0", true),
    );
    const blob = await f.save(s.doc);
    const out = await parts(blob);
    expect(marks(out.doc)).toEqual(["S0", "S1", "E0", "r0", "E1", "r1"]);
    expect(out.doc).toContain(`<w:p>${T("第二段")}</w:p>`);
    expect(out.rels).toContain("relationships/comments\"");
    expect(out.types).toContain("commentsExtended+xml");
    for (const x of [out.doc, out.notes, out.ext]) parseXml(x);
    const [t] = threads((await WordFile.open(blob)).doc);
    expect([t.by, t.text, t.done, t.replies[0].by]).toEqual(["小林", "要寫信給誰？\n第二行 <&>", true, "我"]);
    expect(Math.abs(t.at - Date.now())).toBeLessThan(5000);
  });

  it("刪掉框到的字，註解跟著刪掉；跨段落的少了一段，開頭和結尾會搬過去", async () => {
    const f = await open(`<w:p>${S(0)}${T("第一段")}</w:p><w:p>${T("中間")}</w:p><w:p>${T("最後")}${E(0)}</w:p>${body.replace(/"0"/g, '"2"').replace(/"1"/g, '"3"')}`, note(0, "林", "跨三段") + note(2, "林", "刪掉") + note(3, "林", "刪掉"));
    expect(rangesOf(f.doc).get("0")).toHaveLength(3);
    const s0 = start(f);
    const last = f.doc.child(0).child(2);
    const at = 1 + f.doc.child(0).child(0).nodeSize + f.doc.child(0).child(1).nodeSize;
    let s = run(s0, (s) => s.tr.delete(at, at + last.nodeSize));
    const r = rangesOf(s.doc).get("2")![0];
    s = run(s, (s) => s.tr.delete(r.from, r.to));
    const out = await parts(await f.save(s.doc));
    expect(marks(out.doc)).toEqual(["S0", "E0", "r0"]);
    expect(out.doc).toContain(`${T("中間").replace("<w:t>", '<w:t xml:space="preserve">')}<w:commentRangeEnd`);
    expect(out.notes).toContain("跨三段");
    expect(out.notes).not.toContain("刪掉");
  });

  it("沒有框到字的註解照原樣留著，也能回覆", async () => {
    const odd = `<w:p>${T("字")}${S(0)}${E(0)}</w:p>`;
    const f = await open(odd, note(0, "林", "一個點"));
    const [t] = threads(f.doc);
    expect(t.ranges).toMatchObject([{ point: true }]);
    expect((await parts(await f.save(f.doc))).doc).toContain(odd);
    const s = run(start(f), (s) => addNote(s, t.ranges, "我", "好", "0"));
    const again = threads((await WordFile.open(await f.save(s.doc))).doc);
    expect(again.map((x) => [x.text, x.replies.map((r) => r.text)])).toEqual([["一個點", ["好"]]]);
  });

  it("空的段落也能加；復原之後存檔不會留下編號", async () => {
    const f = await open("<w:p/>");
    const s0 = start(f);
    const s = run(s0, (s) => addNote(s, [{ from: 2, to: 2 }], "我", "這裡要補"));
    expect(threads(s.doc)[0].ranges).toMatchObject([{ point: true }]);
    await f.save(s.doc);
    const out = await parts(await f.save(s0.doc));
    expect(marks(out.doc)).toEqual([]);
    expect(out.notes).not.toContain("這裡要補");
    expect(notesOf(s0.doc)).toEqual([]);
  });
});

describe("Word 的紙張", () => {
  const set = (f: WordFile, i: number, own: PageSetup["own"]) => {
    let at = 0;
    for (let k = 0; k < i; k++) at += f.doc.child(k).nodeSize;
    const page = JSON.parse(f.doc.child(i).attrs.page as string) as PageSetup;
    return run(start(f), (s) => s.tr.setNodeAttribute(at, "page", JSON.stringify({ ...page, own })));
  };
  it("只改那一節，其他設定留著", async () => {
    const mid = `<w:p><w:pPr>${SECT.replace("425", "426")}</w:pPr></w:p>`;
    const f = await open(`<w:p>${T("一")}</w:p>${mid}<w:p>${T("二")}</w:p>`);
    const a = (await parts(await f.save(set(f, 0, { w: 16838, h: 11906 }).doc))).doc;
    expect(a).toContain('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>');
    expect(a).toContain('w:space="426"');
    expect(a).toContain(SECT);
    const b = (await parts(await f.save(set(f, 1, { m: 720 }).doc))).doc;
    expect(b).toContain(mid);
    expect(b).toContain('w:top="720" w:right="720" w:bottom="720" w:left="720"');
    expect(b).toContain('w:gutter="0"');
  });
});
