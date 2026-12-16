import { describe, expect, it } from "vitest";
import { DOCX, Package } from "../pkg";
import { Zip } from "../zip";
import { blankWord, plain, WordFile } from "./file";
import { changePara, changeRun, formatNumber } from "./styles";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** 空白檔換上這些內容 */
async function file(body: string, more: Record<string, string> = {}) {
  const zip = Zip.read(await (await blankWord()).arrayBuffer());
  const sect = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>';
  const blob = await zip.write(new Map([["word/document.xml", `<w:document ${W}><w:body>${body}${body.endsWith("</w:sectPr>") ? "" : sect}</w:body></w:document>`], ...Object.entries(more)]), DOCX);
  return { blob, word: await WordFile.open(blob) };
}
const xmlOf = async (b: Blob) => (await (await Package.open(await b.arrayBuffer())).text("word/document.xml"))!;
const P1 = '<w:p w:rsidR="00A1" ><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:bookmarkStart w:id="0" w:name="_Toc"/><w:r><w:t>第一章</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>';
const P2 = `<w:p><w:r><w:rPr><w:b/><w:w w:val="90"/></w:rPr><w:t xml:space="preserve">粗 &amp; </w:t></w:r><w:r><w:t>一般</w:t></w:r></w:p>`;

describe("Word 讀寫", () => {
  it("沒改就一個字都不變，其他部分的位元組也不變", async () => {
    const body = `${P1}${P2}<w:customThing a='1'/><w:sdt><w:sdtPr/><w:sdtContent><w:p><w:r><w:t>框</w:t></w:r></w:p></w:sdtContent></w:sdt>`;
    const { blob, word } = await file(body);
    const out = await word.save(word.doc);
    expect(await xmlOf(out)).toContain(body);
    const a = Zip.read(await blob.arrayBuffer());
    const b = Zip.read(await out.arrayBuffer());
    expect(b.names()).toEqual(a.names());
    expect(b.packed("word/styles.xml")).toEqual(a.packed("word/styles.xml"));
  });

  it("只有改過的段落重新產生，並留著看不懂的屬性與書籤", async () => {
    const { word } = await file(P1 + P2);
    const { schema, doc } = word;
    const first = doc.child(0).child(0);
    // 在「第一章」後面打「：緒論」，用同樣的格式
    const p = first.copy(first.content.addToEnd(schema.text("：緒論 <1>")));
    const next = doc.copy(doc.content.replaceChild(0, doc.child(0).copy(doc.child(0).content.replaceChild(0, p))));
    const xml = await xmlOf(await word.save(next));
    expect(xml).toContain('<w:bookmarkStart w:id="0" w:name="_Toc"/>');
    expect(xml).toContain("：緒論 &lt;1&gt;");
    expect(xml).toContain(P2);
    expect(xml).not.toContain("00A1");
    const again = await WordFile.open(await word.save(next));
    expect(plain(again.doc.child(0).child(0))).toBe("第一章：緒論 <1>");
    expect(again.look.styles.heading(again.doc.child(0).child(0).attrs.ppr)).toBe(1);
  });

  it("換頁後的標題 1 開新的一列；分節各有各的紙", async () => {
    const br = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    const land = '<w:p><w:pPr><w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr></w:pPr></w:p>';
    const { word } = await file(`${P1}${P2}${br}${P1}${P1}${land}${P2}`);
    expect(word.doc.childCount).toBe(3);
    const pages = [0, 1, 2].map((i) => JSON.parse(word.doc.child(i).attrs.page as string).w);
    expect(pages).toEqual([1123, 1123, 794]);
  });

  it("表格的合併格寫回去一樣", async () => {
    const c = (pr: string, t: string) => `<w:tc><w:tcPr>${pr}</w:tcPr><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
    const tbl = `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1500"/><w:gridCol w:w="1500"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr>${c('<w:gridSpan w:val="2"/>', "A")}${c("<w:vMerge w:val=\"restart\"/>", "B")}</w:tr><w:tr>${c("", "C")}${c("", "D")}${c("<w:vMerge/>", "")}</w:tr></w:tbl>`;
    const { word } = await file(tbl + P2);
    const t = word.doc.child(0).child(0);
    expect(t.type.name).toBe("table");
    expect(t.child(0).child(1).attrs.rowspan).toBe(2);
    // 弄成「改過」
    const changed = word.doc.copy(word.doc.content.replaceChild(0, word.doc.child(0).copy(word.doc.child(0).content.replaceChild(0, t.type.create({ ...t.attrs, src: null }, t.content)))));
    const again = await WordFile.open(await word.save(changed));
    const u = again.doc.child(0).child(0);
    expect([u.child(0).child(0).attrs.colspan, u.child(0).child(1).attrs.rowspan, u.child(1).childCount]).toEqual([2, 2, 2]);
    expect(u.child(0).child(0).attrs.colwidth).toEqual([100, 100]);
  });

  it("功能變數刪掉一半時，剩下的標記一起拿掉", async () => {
    const f = (t: string) => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`;
    const { word } = await file(`<w:p>${f("begin")}<w:r><w:instrText>REF x</w:instrText></w:r>${f("separate")}<w:r><w:t>結果</w:t></w:r>${f("end")}</w:p>`);
    const p = word.doc.child(0).child(0);
    const cut = p.copy(p.content.cut(0, p.content.size - 1));
    const xml = await xmlOf(await word.save(word.doc.copy(word.doc.content.replaceChild(0, word.doc.child(0).copy(word.doc.child(0).content.replaceChild(0, cut))))));
    expect(xml).not.toContain("fldChar");
    expect(xml).not.toContain("instrText");
    expect(xml).toContain("結果");
  });

  it("改格式：順序照規定，看不懂的留著", async () => {
    const { word } = await file(P1);
    const s = word.look.styles;
    expect(changeRun(s, '<w:rPr><w:w w:val="90"/></w:rPr>', { b: true, color: "#c00000", size: 14 })).toBe('<w:rPr><w:b/><w:bCs/><w:color w:val="C00000"/><w:w w:val="90"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr>');
    const id = word.numbering.create(true);
    const ppr = changePara(s, '<w:pPr><w:jc w:val="left"/></w:pPr>', { align: "center", num: { id, lvl: 0 } })!;
    expect(ppr).toBe(`<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr><w:jc w:val="center"/></w:pPr>`);
    const out = Zip.read(await (await word.save(word.doc)).arrayBuffer());
    expect(await out.text("word/numbering.xml")).toContain("w:abstractNum");
    expect(await out.text("[Content_Types].xml")).toContain("numbering");
    expect(await out.text("word/_rels/document.xml.rels")).toContain("numbering");
  });

  it("編號的寫法", () => {
    expect([formatNumber(12, "taiwaneseCountingThousand"), formatNumber(4, "upperRoman"), formatNumber(28, "lowerLetter"), formatNumber(3, "decimal")]).toEqual(["十二", "IV", "bb", "3"]);
  });

  it("壞檔、有密碼的檔說得出原因", async () => {
    await expect(WordFile.open(new Uint8Array([1, 2, 3]).buffer)).rejects.toMatchObject({ reason: "broken" });
    await expect(WordFile.open(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]).buffer)).rejects.toMatchObject({ reason: "password" });
  });

  it("兩份空白檔不會一樣", async () => {
    const [a, b] = await Promise.all([blankWord(), blankWord()]);
    expect(new Uint8Array(await a.arrayBuffer())).not.toEqual(new Uint8Array(await b.arrayBuffer()));
  });
});
