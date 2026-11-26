// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cbzBook, epubBook, fb2Book, mobiBook, palmDocDecompress, sniffImage, trailingSize } from "./ebook";
import { isEbook, previewKind } from "./preview";

const enc = (s: string) => new TextEncoder().encode(s);
const files = (o: Record<string, string | Uint8Array>) => new Map(Object.entries(o).map(([k, v]) => [k, typeof v === "string" ? enc(v) : v]));
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const fakeUrl = (b: Uint8Array, mime: string) => `blob:${mime}:${b.length}`;

describe("電子書的種類", () => {
  it("依副檔名判斷", () => {
    for (const n of ["a.epub", "b.MOBI", "c.azw3", "d.azw", "e.prc", "f.fb2", "g.fb2.zip", "h.cbz"]) {
      expect(isEbook(n)).toBe(true);
      expect(previewKind(n)).toBe("ebook");
    }
    expect(isEbook("a.zip")).toBe(false);
    expect(previewKind("old.doc")).toBe("doc");
    expect(previewKind("x.odt")).toBe("odt");
    expect(previewKind("x.rtf")).toBe("rtf");
    expect(previewKind("x.odp")).toBe("odp");
  });

  it("從內容判斷圖片種類", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(sniffImage(enc("FLIS"))).toBeNull();
  });
});

const xhtml = (body: string) => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>x</title><style>p{color:red}</style></head><body>${body}</body></html>`;

function sampleEpub(nav: boolean) {
  return files({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/content.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>紅樓夢</dc:title><dc:creator>曹雪芹</dc:creator><meta name="cover" content="cov"/></metadata>
      <manifest>
        ${nav ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ""}
        <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
        <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
        <item id="c2" href="text/ch%202.xhtml" media-type="application/xhtml+xml"/>
        <item id="cov" href="images/cover.png" media-type="image/png"/>
      </manifest>
      <spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    "OEBPS/nav.xhtml": xhtml(`<nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">第一回</a><ol><li><a href="text/ch1.xhtml#s2">甄士隱</a></li></ol></li><li><a href="text/ch%202.xhtml">第二回</a></li></ol></nav>`),
    "OEBPS/toc.ncx": `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint id="n1"><navLabel><text>One</text></navLabel><content src="text/ch1.xhtml"/></navPoint><navPoint id="n2"><navLabel><text>Two</text></navLabel><content src="text/ch%202.xhtml#top"/></navPoint></navMap></ncx>`,
    "OEBPS/text/ch1.xhtml": xhtml(`<h1>第一回</h1><p>甄士隱<script>alert(1)</script></p><div/><p id="s2">看<a href="ch%202.xhtml#n">下回</a> <a href="https://example.com">site</a></p><img src="../images/cover.png" alt=""/>`),
    "OEBPS/text/ch 2.xhtml": xhtml(`<h2 id="top">第二回</h2><p id="n">冷子興</p>`),
    "OEBPS/images/cover.png": PNG,
  });
}

describe("EPUB", () => {
  it("書名、作者、章節照 spine，目錄用 EPUB 3 的 nav", () => {
    const b = epubBook(sampleEpub(true), fakeUrl);
    expect(b.title).toBe("紅樓夢");
    expect(b.author).toBe("曹雪芹");
    expect(b.cover).toBe("blob:image/png:11");
    expect(b.chapters.map((c) => c.title)).toEqual(["第一回", "第二回"]);
    expect(b.toc).toEqual([
      { label: "第一回", chapter: 0, depth: 0 },
      { label: "甄士隱", chapter: 0, anchor: "bk-s2", depth: 1 },
      { label: "第二回", chapter: 1, depth: 0 },
    ]);
  });

  it("章節的 HTML：拿掉程式與樣式、id 加前綴、書裡的連結、圖片換成網址、空元素不吃掉後面", () => {
    const b = epubBook(sampleEpub(true), fakeUrl);
    const h = b.chapters[0].html;
    expect(h).not.toContain("script");
    expect(h).not.toContain("color:red");
    expect(h).toContain('id="bk-s2"');
    expect(h).toContain('data-ch="1"');
    expect(h).toContain('data-anchor="bk-n"');
    expect(h).toContain('href="https://example.com"');
    expect(h).toContain('src="blob:image/png:11"');
    // XHTML 的 <div/> 變成 <div></div>，後面的段落不會跑進去
    expect(h).toContain("<div></div>");
    expect(b.anchors["bk-n"]).toBe(1);
    expect(b.anchors["bk-top"]).toBe(1);
  });

  it("沒有 nav 就用 NCX", () => {
    const f = sampleEpub(false);
    f.delete("OEBPS/nav.xhtml");
    const b = epubBook(f, fakeUrl);
    expect(b.toc).toEqual([
      { label: "One", chapter: 0, depth: 0 },
      { label: "Two", chapter: 1, anchor: "bk-top", depth: 0 },
    ]);
  });

  it("不是 EPUB 就丟出錯誤", () => {
    expect(() => epubBook(files({ "a.txt": "x" }), fakeUrl)).toThrow(/EPUB/);
  });
});

describe("FictionBook", () => {
  const fb2 = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
  <description><title-info><author><first-name>Lev</first-name><last-name>Tolstoy</last-name></author><book-title>War and Peace</book-title><coverpage><image l:href="#cover.png"/></coverpage></title-info></description>
  <body>
    <title><p>War and Peace</p></title>
    <section><title><p>Part One</p></title><p>Well, <emphasis>Prince</emphasis><a l:href="#n1" type="note">1</a></p>
      <section id="c1"><title><p>Chapter I</p></title><p>Text</p><empty-line/><poem><stanza><v>line</v></stanza></poem></section>
    </section>
    <section><title><p>Part Two</p></title><p>More</p></section>
  </body>
  <body name="notes"><section id="n1"><title><p>1</p></title><p>A note</p></section></body>
  <binary id="cover.png" content-type="image/png">iVBORw0KGgo=</binary>
</FictionBook>`;

  it("每個最上層的 section 一章，註解是最後一章", () => {
    const b = fb2Book(enc(fb2), fakeUrl);
    expect(b.title).toBe("War and Peace");
    expect(b.author).toBe("Lev Tolstoy");
    expect(b.cover).toBe("blob:image/png:8");
    expect(b.chapters.map((c) => c.title)).toEqual(["Part One", "Part Two", "Notes"]);
    expect(b.toc).toContainEqual({ label: "Chapter I", chapter: 0, depth: 1, anchor: "bk-c1" });
    expect(b.chapters[0].html).toContain("<em>Prince</em>");
    expect(b.chapters[0].html).toContain('data-anchor="bk-n1"');
    expect(b.chapters[0].html).toContain("<h1>War and Peace</h1>");
    expect(b.anchors["bk-n1"]).toBe(2);
  });

  it("依 XML 宣告的編碼解碼", () => {
    const text = `<?xml version="1.0" encoding="windows-1251"?><FictionBook><body><section><title><p>A</p></title><p>à</p></section></body></FictionBook>`;
    // windows-1251 的 0xE0 是「а」
    const bytes = Uint8Array.from(text, (c) => (c === "à" ? 0xe0 : c.charCodeAt(0)));
    expect(fb2Book(bytes, fakeUrl).chapters[0].html).toContain("а");
  });
});

describe("漫畫（.cbz）", () => {
  it("圖片照自然順序排，每 20 頁一章", () => {
    const f = new Map<string, Uint8Array>();
    for (let i = 1; i <= 25; i++) f.set(`p${i}.png`, PNG);
    f.set("__MACOSX/._p1.png", PNG);
    f.set("info.txt", enc("x"));
    const b = cbzBook(f, (_b, m) => m, "Comic");
    expect(b.chapters.map((c) => c.title)).toEqual(["Pages 1–20", "Pages 21–25"]);
    expect(b.chapters[0].html.match(/<img/g)?.length).toBe(20);
  });
});

/* ─── MOBI ─── */

/** 組一個 PalmDB：第 0 筆是 PalmDOC＋MOBI 標頭，後面是文字與圖片 */
function palmDb(records: Uint8Array[], type = "BOOKMOBI"): Uint8Array {
  const head = 78 + records.length * 8 + 2;
  let size = head;
  const offs = records.map((r) => {
    const o = size;
    size += r.length;
    return o;
  });
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  out.set(enc("Test_Book"), 0);
  out.set(enc(type), 60);
  v.setUint16(76, records.length);
  offs.forEach((o, i) => v.setUint32(78 + i * 8, o));
  records.forEach((r, i) => out.set(r, offs[i]));
  return out;
}

function record0(opts: { compression: number; textRecords: number; firstImage: number; title: string; extraFlags?: number; encryption?: number }) {
  const headerLen = 0xe8;
  const name = enc(opts.title);
  const r = new Uint8Array(16 + headerLen + name.length);
  const v = new DataView(r.buffer);
  v.setUint16(0, opts.compression);
  v.setUint16(8, opts.textRecords);
  v.setUint16(10, 4096);
  v.setUint16(12, opts.encryption ?? 0);
  r.set(enc("MOBI"), 16);
  v.setUint32(20, headerLen);
  v.setUint32(28, 65001);
  v.setUint32(36, 6);
  v.setUint32(84, 16 + headerLen);
  v.setUint32(88, name.length);
  v.setUint32(108, opts.firstImage);
  v.setUint32(128, 0);
  v.setUint16(0xf2, opts.extraFlags ?? 0);
  r.set(name, 16 + headerLen);
  return r;
}

describe("Kindle（MOBI）", () => {
  it("PalmDOC 解壓縮：字面、複製前面的字、空格加字", () => {
    expect(new TextDecoder().decode(palmDocDecompress(Uint8Array.from([0x61, 0x62, 0x63, 0x80, 0x18, 0xc1])))).toBe("abcabc A");
    expect(new TextDecoder().decode(palmDocDecompress(Uint8Array.from([0x02, 0xc3, 0xa9])))).toBe("é");
  });

  it("文字記錄結尾附加的資料", () => {
    // flags 0b11：一筆可變長度（大小 2，含自己）＋多位元組（最後 1 個位元組）
    const rec = Uint8Array.from([0x41, 0x42, 0x00, 0x09, 0x82]);
    expect(trailingSize(rec, 0b11)).toBe(3);
    expect(trailingSize(rec, 0b10)).toBe(2);
  });

  it("書名、分章、圖片、filepos 連結與目錄", () => {
    const html =
      `<html><body><p>Contents</p><a filepos=000000000>Start</a><br><a filepos=${"0".repeat(0)}XXXX>One</a><a filepos=YYYY>Two</a><mbp:pagebreak/>` +
      `<h1>Chapter One</h1><p>Hello <img recindex="00001"></p><mbp:pagebreak/><h1>Chapter Two</h1><p>Bye</p></body></html>`;
    // 先算出各章的位元組位置再填回去（長度要一樣）
    const one = html.indexOf("<h1>Chapter One");
    const two = html.indexOf("<h1>Chapter Two");
    const pad = (n: number) => String(n).padStart(4, "0");
    const text = enc(html.replace("XXXX", pad(one)).replace("YYYY", pad(two)));
    const book = mobiBook(palmDb([record0({ compression: 1, textRecords: 1, firstImage: 2, title: "My Book" }), text, PNG]), fakeUrl);
    expect(book.title).toBe("My Book");
    expect(book.chapters.map((c) => c.title)).toEqual(["Section 1", "Chapter One", "Chapter Two"]);
    expect(book.chapters[1].html).toContain('src="blob:image/png:11"');
    expect(book.toc.map((t) => [t.label, t.chapter])).toEqual([
      ["Start", 0],
      ["One", 1],
      ["Two", 2],
    ]);
  });

  it("有 DRM、HUFF／CDIC 壓縮的書丟出說明", () => {
    expect(() => mobiBook(palmDb([record0({ compression: 2, textRecords: 0, firstImage: 0, title: "x", encryption: 2 })]), fakeUrl)).toThrow(/DRM/);
    expect(() => mobiBook(palmDb([record0({ compression: 17480, textRecords: 0, firstImage: 0, title: "x" })]), fakeUrl)).toThrow(/HUFF/);
    expect(() => mobiBook(enc("x".repeat(200)), fakeUrl)).toThrow(/Kindle/);
  });

  it("PalmDOC 純文字書（TEXtREAd）", () => {
    const r0 = new Uint8Array(16);
    new DataView(r0.buffer).setUint16(0, 1);
    new DataView(r0.buffer).setUint16(8, 1);
    const b = mobiBook(palmDb([r0, enc("First para\nline\n\nSecond")], "TEXtREAd"), fakeUrl);
    expect(b.title).toBe("Test Book");
    expect(b.chapters[0].html).toBe("<p>First para<br>line</p><p>Second</p>");
  });
});
