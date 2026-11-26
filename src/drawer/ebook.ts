/**
 * Drawer 的電子書：EPUB、Kindle（.mobi／.azw／.azw3／.prc）、FictionBook（.fb2、.fb2.zip）、
 * 漫畫（.cbz）→ `Book`（章節的 HTML＋目錄），由 `BookView.tsx` 顯示（純函式，只用 DOMParser）。
 *
 * - 章節的 HTML 還沒清理（顯示時才用 DOMPurify）；裡面的 id 一律加上 `bk-` 前綴，避免撞到 App 的 id。
 * - 書裡的連結：外部網址照留；連到書裡別處的寫成 `href="#"`＋`data-ch`（第幾章）或 `data-anchor`（id，章節由 `Book.anchors` 查）。
 * - 圖片交給 `image`（預設是 blob 網址，`Book.urls` 記著，關掉時 revoke）。
 * - 不支援：有 DRM 的書、HUFF／CDIC 壓縮的 Kindle 書（會丟出說明的錯誤）。
 */
import { unzip } from "../sheet/importer";
import { decodeText, resolvePart } from "./preview";

export interface BookChapter {
  title: string;
  html: string;
}

export interface TocEntry {
  label: string;
  chapter: number;
  /** 章節裡的位置（已加前綴的 id） */
  anchor?: string;
  depth: number;
}

export interface Book {
  title: string;
  author: string;
  chapters: BookChapter[];
  toc: TocEntry[];
  /** id → 第幾章 */
  anchors: Record<string, number>;
  /** 封面圖片的網址 */
  cover?: string;
  /** 產生的 blob 網址（關掉時 revoke） */
  urls: string[];
}

export type ImageUrl = (bytes: Uint8Array, mime: string) => string;

export interface BookOptions {
  /** 圖片 → 網址；預設是 blob 網址 */
  image?: ImageUrl;
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
};
const extOf = (p: string) => (/\.([^./\\]+)$/.exec(p)?.[1] ?? "").toLowerCase();

/** 從內容判斷圖片種類；不是圖片就是 null */
export function sniffImage(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  return null;
}

/** 讀電子書：依副檔名（`.fb2.zip` 也算 FictionBook）。 */
export async function readBook(name: string, bytes: Uint8Array, opts: BookOptions = {}): Promise<Book> {
  const urls: string[] = [];
  const image: ImageUrl =
    opts.image ??
    ((b, mime) => {
      const u = URL.createObjectURL(new Blob([b as BlobPart], { type: mime }));
      urls.push(u);
      return u;
    });
  const n = name.toLowerCase();
  const e = extOf(n);
  let book: Omit<Book, "urls">;
  if (e === "epub") book = epubBook(await unzipBook(bytes, "EPUB book"), image);
  else if (e === "cbz") book = cbzBook(await unzipBook(bytes, "comic book archive"), image, baseTitle(name));
  else if (e === "fb2" || e === "fbz" || n.endsWith(".fb2.zip")) {
    let raw = bytes;
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const files = await unzipBook(bytes, "zipped FictionBook");
      const inner = [...files.keys()].find((k) => /\.fb2$/i.test(k)) ?? [...files.keys()][0];
      if (!inner) throw new Error("This archive has no FictionBook file in it.");
      raw = files.get(inner)!;
    }
    book = fb2Book(raw, image);
  } else book = mobiBook(bytes, image);
  if (!book.title) book.title = baseTitle(name);
  return { ...book, urls };
}

/** 解壓縮；壞掉的檔案給看得懂的錯誤（`unzip` 的訊息是寫給 .xlsx 的） */
async function unzipBook(bytes: Uint8Array, what: string): Promise<Map<string, Uint8Array>> {
  try {
    return await unzip(bytes);
  } catch {
    throw new Error(`This file isn't a valid ${what} (it should be a zip archive).`);
  }
}

const baseTitle = (name: string) => name.replace(/^.*[\\/]/, "").replace(/(\.fb2)?\.[^.]+$/i, "");

/* ─── 共用：把章節的 DOM 變成 HTML ─── */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const PREFIX = "bk-";
const idOf = (raw: string) => PREFIX + raw.replace(/\s+/g, "_");

/** 章節裡所有的 id → 第幾章 */
function collectAnchors(chapters: BookChapter[]): Record<string, number> {
  const out: Record<string, number> = {};
  chapters.forEach((c, i) => {
    for (const m of c.html.matchAll(/\sid="([^"]+)"/g)) if (!(m[1] in out)) out[m[1]] = i;
  });
  return out;
}

/** 第一個標題的文字（章節沒有目錄名稱時用） */
function headingText(root: Element): string {
  const h = root.querySelector("h1, h2, h3, h4, .title, .chapter");
  return (h?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
}

/** 不要的元素（程式、樣式、表單） */
const DROP = "script, style, link, meta, title, iframe, object, embed, form, input, button, textarea, select";

/** 把（XHTML 或 HTML 的）body 的子節點搬進目前的 HTML 文件，序列化成 HTML 語法（XHTML 的 `<div/>` 在 HTML 裡會出錯） */
function toHtml(body: Element): string {
  const host = document.createElement("div");
  for (const c of [...body.childNodes]) host.appendChild(document.importNode(c, true));
  return host.innerHTML;
}

/* ─── EPUB ─── */

const attrNS = (el: Element, local: string) => el.getAttribute(local) ?? [...el.attributes].find((a) => a.localName === local)?.value ?? null;
const byLocal = (root: Document | Element, local: string) => [...root.getElementsByTagNameNS("*", local)];

function xml(files: Map<string, Uint8Array>, path: string, type: DOMParserSupportedType = "application/xml"): Document | null {
  const b = files.get(path) ?? files.get(decodeURIComponent(path));
  if (!b) return null;
  const d = new DOMParser().parseFromString(decodeText(b), type);
  return d.getElementsByTagName("parsererror").length ? null : d;
}

/** 壓縮檔裡的路徑（網址編碼的檔名也找得到） */
function partOf(files: Map<string, Uint8Array>, from: string, href: string): string {
  const p = resolvePart(from, href.split("#")[0]);
  if (files.has(p)) return p;
  try {
    const d = decodeURIComponent(p);
    if (files.has(d)) return d;
  } catch {
    /* 不是合法的網址編碼 */
  }
  return p;
}

export function epubBook(files: Map<string, Uint8Array>, image: ImageUrl): Omit<Book, "urls"> {
  const container = xml(files, "META-INF/container.xml");
  let opfPath = container ? (attrNS(byLocal(container, "rootfile")[0] ?? document.createElement("x"), "full-path") ?? "") : "";
  if (!files.has(opfPath)) opfPath = [...files.keys()].find((k) => /\.opf$/i.test(k)) ?? "";
  const opf = opfPath ? xml(files, opfPath) : null;
  if (!opf) throw new Error("This file isn't an EPUB book (no package document).");
  const meta = (local: string) => (byLocal(opf, local)[0]?.textContent ?? "").replace(/\s+/g, " ").trim();
  const title = meta("title");
  const author = byLocal(opf, "creator")
    .map((c) => (c.textContent ?? "").trim())
    .filter(Boolean)
    .join(", ");

  const manifest = new Map<string, { path: string; type: string; props: string }>();
  for (const it of byLocal(opf, "item")) {
    manifest.set(it.getAttribute("id") ?? "", {
      path: partOf(files, opfPath, it.getAttribute("href") ?? ""),
      type: it.getAttribute("media-type") ?? "",
      props: it.getAttribute("properties") ?? "",
    });
  }
  const spineEl = byLocal(opf, "spine")[0];
  const spine = byLocal(opf, "itemref")
    .map((r) => manifest.get(r.getAttribute("idref") ?? ""))
    .filter((m): m is { path: string; type: string; props: string } => !!m && /html|xml/.test(m.type) && files.has(m.path));
  if (!spine.length) throw new Error("This EPUB has no readable chapters.");
  const chapterOf = new Map(spine.map((s, i) => [s.path, i]));

  // 圖片：同一個檔案只做一次網址
  const imgUrls = new Map<string, string>();
  const imgUrl = (path: string): string | null => {
    if (imgUrls.has(path)) return imgUrls.get(path)!;
    const b = files.get(path);
    if (!b) return null;
    const u = image(b, sniffImage(b) ?? MIME[extOf(path)] ?? "application/octet-stream");
    imgUrls.set(path, u);
    return u;
  };

  // 封面：properties="cover-image"，或 EPUB 2 的 <meta name="cover" content="id">
  const coverId = byLocal(opf, "meta").find((m) => m.getAttribute("name") === "cover")?.getAttribute("content") ?? "";
  const coverItem = [...manifest.values()].find((m) => /\bcover-image\b/.test(m.props)) ?? manifest.get(coverId);
  const cover = coverItem && /^image\//.test(coverItem.type) ? (imgUrl(coverItem.path) ?? undefined) : undefined;

  // 目錄：EPUB 3 的 nav，或 EPUB 2 的 NCX
  const toc: TocEntry[] = [];
  const addToc = (label: string, from: string, href: string, depth: number) => {
    const path = partOf(files, from, href);
    const ch = chapterOf.get(path);
    const frag = href.includes("#") ? href.slice(href.indexOf("#") + 1) : "";
    if (ch === undefined || !label.trim()) return;
    toc.push({ label: label.replace(/\s+/g, " ").trim(), chapter: ch, ...(frag ? { anchor: idOf(decodeURIComponent(frag)) } : {}), depth });
  };
  const navItem = [...manifest.values()].find((m) => /\bnav\b/.test(m.props));
  const nav = navItem ? xml(files, navItem.path) : null;
  const navToc = nav ? (byLocal(nav, "nav").find((n) => /toc/.test(attrNS(n, "type") ?? "")) ?? byLocal(nav, "nav")[0]) : undefined;
  if (navItem && navToc) {
    const walk = (ol: Element, depth: number) => {
      for (const li of [...ol.children].filter((c) => c.localName === "li")) {
        const a = [...li.children].find((c) => c.localName === "a" || c.localName === "span");
        if (a?.localName === "a") addToc(a.textContent ?? "", navItem.path, a.getAttribute("href") ?? "", depth);
        const sub = [...li.children].find((c) => c.localName === "ol");
        if (sub) walk(sub, depth + 1);
      }
    };
    const ol = byLocal(navToc, "ol")[0];
    if (ol) walk(ol, 0);
  }
  if (!toc.length) {
    const ncxItem = manifest.get(spineEl?.getAttribute("toc") ?? "") ?? [...manifest.values()].find((m) => m.type === "application/x-dtbncx+xml");
    const ncx = ncxItem ? xml(files, ncxItem.path) : null;
    const navMap = ncx ? byLocal(ncx, "navMap")[0] : undefined;
    if (ncxItem && navMap) {
      const walk = (el: Element, depth: number) => {
        for (const np of [...el.children].filter((c) => c.localName === "navPoint")) {
          const label = byLocal(np, "text")[0]?.textContent ?? "";
          const src = byLocal(np, "content")[0]?.getAttribute("src") ?? "";
          addToc(label, ncxItem.path, src, depth);
          walk(np, depth + 1);
        }
      };
      walk(navMap, 0);
    }
  }

  const chapters: BookChapter[] = spine.map((item, i) => {
    const d = xml(files, item.path, "application/xhtml+xml") ?? xml(files, item.path, "text/html");
    const body = d?.getElementsByTagNameNS("*", "body")[0] ?? d?.documentElement;
    if (!d || !body) return { title: `Section ${i + 1}`, html: "" };
    for (const el of [...body.querySelectorAll(DROP)]) el.remove();
    for (const el of [...body.querySelectorAll("[id]")]) el.setAttribute("id", idOf(el.getAttribute("id")!));
    for (const el of [...body.querySelectorAll("[name]")]) if (el.localName === "a") el.setAttribute("id", el.getAttribute("id") ?? idOf(el.getAttribute("name")!));
    // 圖片：<img src>、SVG 的 <image xlink:href>（封面頁常用）→ <img>
    for (const img of [...body.getElementsByTagNameNS("*", "img")]) {
      const u = imgUrl(partOf(files, item.path, img.getAttribute("src") ?? ""));
      if (u) img.setAttribute("src", u);
      else img.remove();
    }
    for (const svg of [...body.getElementsByTagNameNS("*", "svg")]) {
      const im = svg.getElementsByTagNameNS("*", "image")[0];
      const href = im ? (im.getAttributeNS("http://www.w3.org/1999/xlink", "href") ?? im.getAttribute("href") ?? "") : "";
      const u = href ? imgUrl(partOf(files, item.path, href)) : null;
      if (u) {
        const img = d.createElementNS("http://www.w3.org/1999/xhtml", "img");
        img.setAttribute("src", u);
        img.setAttribute("alt", "");
        svg.replaceWith(img);
      } else if (!svg.textContent?.trim()) svg.remove();
    }
    // 連結：書裡的換成 data-ch／data-anchor
    for (const a of [...body.getElementsByTagNameNS("*", "a")]) {
      const href = a.getAttribute("href");
      if (!href || /^(https?:|mailto:)/i.test(href)) continue;
      const frag = href.includes("#") ? decodeURIComponent(href.slice(href.indexOf("#") + 1)) : "";
      const target = href.startsWith("#") ? i : chapterOf.get(partOf(files, item.path, href));
      a.setAttribute("href", "#");
      if (target !== undefined) a.setAttribute("data-ch", String(target));
      if (frag) a.setAttribute("data-anchor", idOf(frag));
    }
    const label = toc.find((t) => t.chapter === i && !t.anchor) ?? toc.find((t) => t.chapter === i);
    return { title: label?.label ?? (headingText(body) || `Section ${i + 1}`), html: toHtml(body) };
  });
  // 沒有目錄：每一章一筆
  if (!toc.length) chapters.forEach((c, i) => toc.push({ label: c.title, chapter: i, depth: 0 }));
  return { title, author, chapters, toc, anchors: collectAnchors(chapters), ...(cover ? { cover } : {}) };
}

/* ─── 漫畫（.cbz） ─── */

/** 檔名的自然排序（page2 在 page10 前面） */
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export function cbzBook(files: Map<string, Uint8Array>, image: ImageUrl, title: string): Omit<Book, "urls"> {
  const pages = [...files.keys()].filter((k) => !k.endsWith("/") && !/(^|\/)(__MACOSX|\.)/.test(k) && MIME[extOf(k)]).sort(natural);
  if (!pages.length) throw new Error("This comic book archive has no images.");
  // 每 20 頁一章，免得一次載入太多圖片
  const PER = 20;
  const chapters: BookChapter[] = [];
  for (let i = 0; i < pages.length; i += PER) {
    const part = pages.slice(i, i + PER);
    const html = part
      .map((p) => `<p class="bk-page"><img src="${esc(image(files.get(p)!, MIME[extOf(p)]))}" alt=""></p>`)
      .join("");
    chapters.push({ title: `Pages ${i + 1}–${i + part.length}`, html });
  }
  return { title, author: "", chapters, toc: chapters.map((c, i) => ({ label: c.title, chapter: i, depth: 0 })), anchors: {} };
}

/* ─── FictionBook（.fb2） ─── */

const XLINK = "http://www.w3.org/1999/xlink";

/** FB2 的編碼寫在 XML 宣告（俄文書常是 windows-1251） */
function decodeXml(b: Uint8Array): string {
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return decodeText(b);
  const head = new TextDecoder("latin1").decode(b.subarray(0, 200));
  const enc = /encoding=["']([\w-]+)["']/i.exec(head)?.[1];
  try {
    return new TextDecoder(enc ?? "utf-8").decode(b).replace(/^﻿/, "");
  } catch {
    return decodeText(b);
  }
}

export function fb2Book(bytes: Uint8Array, image: ImageUrl): Omit<Book, "urls"> {
  const d = new DOMParser().parseFromString(decodeXml(bytes), "application/xml");
  if (d.getElementsByTagName("parsererror").length || d.documentElement.localName !== "FictionBook") throw new Error("This file isn't a FictionBook (.fb2) book.");
  const info = byLocal(d, "title-info")[0];
  const title = (info ? byLocal(info, "book-title")[0]?.textContent : "")?.trim() ?? "";
  const author = (info ? byLocal(info, "author") : [])
    .map((a) => ["first-name", "middle-name", "last-name"].map((t) => byLocal(a, t)[0]?.textContent?.trim() ?? "").filter(Boolean).join(" ") || (byLocal(a, "nickname")[0]?.textContent ?? "").trim())
    .filter(Boolean)
    .join(", ");
  const binaries = new Map<string, string>();
  const binUrl = (id: string): string | null => {
    if (binaries.has(id)) return binaries.get(id)!;
    const bin = byLocal(d, "binary").find((b) => b.getAttribute("id") === id);
    if (!bin) return null;
    try {
      const raw = atob((bin.textContent ?? "").replace(/\s+/g, ""));
      const b = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      const u = image(b, bin.getAttribute("content-type") ?? sniffImage(b) ?? "image/jpeg");
      binaries.set(id, u);
      return u;
    } catch {
      return null;
    }
  };
  const href = (el: Element) => el.getAttributeNS(XLINK, "href") ?? attrNS(el, "href") ?? "";

  const TAGS: Record<string, string> = { p: "p", emphasis: "em", strong: "strong", strikethrough: "s", sub: "sub", sup: "sup", code: "code", cite: "blockquote", epigraph: "blockquote", poem: "div", stanza: "p", v: "span", "text-author": "p", subtitle: "h3", table: "table", tr: "tr", td: "td", th: "th" };
  const conv = (el: Element, depth: number): string => {
    let out = "";
    for (const c of [...el.childNodes]) {
      if (c.nodeType === 3) {
        out += esc(c.textContent ?? "");
        continue;
      }
      if (c.nodeType !== 1) continue;
      const k = c as Element;
      const id = k.getAttribute("id");
      const idAttr = id ? ` id="${esc(idOf(id))}"` : "";
      const name = k.localName;
      if (name === "title") {
        const h = Math.min(6, depth + 1);
        const lines = [...k.children].filter((x) => x.localName === "p").map((p) => conv(p, depth));
        out += `<h${h}${idAttr}>${lines.length ? lines.join("<br>") : esc(k.textContent ?? "")}</h${h}>`;
      } else if (name === "section") out += `<section${idAttr}>${conv(k, depth + 1)}</section>`;
      else if (name === "empty-line") out += "<br>";
      else if (name === "image") {
        const ref = href(k);
        const u = ref.startsWith("#") ? binUrl(ref.slice(1)) : null;
        if (u) out += `<p class="bk-page"${idAttr}><img src="${esc(u)}" alt=""></p>`;
      } else if (name === "a") {
        const ref = href(k);
        if (ref.startsWith("#")) out += `<a href="#" data-anchor="${esc(idOf(ref.slice(1)))}"${idAttr}>${conv(k, depth)}</a>`;
        else if (/^(https?:|mailto:)/i.test(ref)) out += `<a href="${esc(ref)}"${idAttr}>${conv(k, depth)}</a>`;
        else out += conv(k, depth);
      } else if (name === "v") out += `<span${idAttr}>${conv(k, depth)}</span><br>`;
      else if (TAGS[name]) {
        const tag = TAGS[name];
        const cls = name === "epigraph" || name === "poem" || name === "text-author" ? ` class="bk-${name}"` : "";
        out += `<${tag}${idAttr}${cls}>${conv(k, depth)}</${tag}>`;
      } else out += conv(k, depth);
    }
    return out;
  };

  const chapters: BookChapter[] = [];
  const toc: TocEntry[] = [];
  const cleanTitle = (el: Element | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  for (const body of byLocal(d, "body").filter((b) => b.parentElement === d.documentElement)) {
    const isNotes = /notes|comments/i.test(body.getAttribute("name") ?? "");
    const sections = [...body.children].filter((c) => c.localName === "section");
    const head = [...body.children].filter((c) => c.localName !== "section").map((c) => {
      const w = d.createElement("x");
      w.appendChild(c.cloneNode(true));
      return conv(w, 0);
    });
    if (isNotes || !sections.length) {
      chapters.push({ title: isNotes ? "Notes" : title || "Text", html: head.join("") + sections.map((s) => conv(wrap(d, s), 1)).join("") });
      toc.push({ label: chapters[chapters.length - 1].title, chapter: chapters.length - 1, depth: 0 });
      continue;
    }
    // 書名頁、題詞放在第一章前面
    sections.forEach((s, i) => {
      const ch = chapters.length;
      const name = cleanTitle([...s.children].find((c) => c.localName === "title")) || `Chapter ${i + 1}`;
      chapters.push({ title: name, html: (i === 0 ? head.join("") : "") + conv(wrap(d, s), 1) });
      toc.push({ label: name, chapter: ch, depth: 0 });
      for (const sub of [...s.children].filter((c) => c.localName === "section")) {
        const t = cleanTitle([...sub.children].find((c) => c.localName === "title"));
        const id = sub.getAttribute("id");
        if (t) toc.push({ label: t, chapter: ch, depth: 1, ...(id ? { anchor: idOf(id) } : {}) });
      }
    });
  }
  if (!chapters.length) throw new Error("This book has no text.");
  const coverRef = info ? byLocal(info, "coverpage")[0] : undefined;
  const coverImg = coverRef ? byLocal(coverRef, "image")[0] : undefined;
  const cover = coverImg && href(coverImg).startsWith("#") ? (binUrl(href(coverImg).slice(1)) ?? undefined) : undefined;
  return { title, author, chapters, toc, anchors: collectAnchors(chapters), ...(cover ? { cover } : {}) };
}

/** 一個元素包起來（`conv` 只看子節點） */
function wrap(d: Document, el: Element): Element {
  const w = d.createElement("x");
  w.appendChild(el.cloneNode(true));
  return w;
}

/* ─── Kindle（MOBI、AZW、AZW3、PRC）與 PalmDOC ─── */

/** PalmDOC 壓縮（LZ77 的變形）解壓縮 */
export function palmDocDecompress(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < src.length; ) {
    const c = src[i++];
    if (c === 0 || (c >= 0x09 && c <= 0x7f)) out.push(c);
    else if (c <= 0x08) {
      for (let k = 0; k < c && i < src.length; k++) out.push(src[i++]);
    } else if (c <= 0xbf) {
      const pair = (c << 8) | src[i++];
      const dist = (pair >> 3) & 0x7ff;
      const len = (pair & 7) + 3;
      const from = out.length - dist;
      if (dist === 0 || from < 0) continue;
      for (let k = 0; k < len; k++) out.push(out[from + k]);
    } else {
      out.push(0x20, c ^ 0x80);
    }
  }
  return Uint8Array.from(out);
}

/** 文字記錄後面附加的資料（extra data flags）有幾個位元組 */
export function trailingSize(rec: Uint8Array, flags: number): number {
  let size = 0;
  for (let f = flags >> 1; f; f >>= 1) {
    if (!(f & 1)) continue;
    // 從結尾往前讀的可變長度數字
    let v = 0;
    let shift = 0;
    for (let p = rec.length - size - 1; p >= 0; p--) {
      const b = rec[p];
      v |= (b & 0x7f) << shift;
      shift += 7;
      if (b & 0x80 || shift >= 28) break;
    }
    size += v;
  }
  if (flags & 1) size += (rec[rec.length - size - 1] & 3) + 1;
  return Math.min(size, rec.length);
}

const ENCODINGS: Record<number, string> = { 65001: "utf-8", 1252: "windows-1252", 1251: "windows-1251", 950: "big5", 936: "gbk", 932: "shift_jis" };

export function mobiBook(bytes: Uint8Array, image: ImageUrl): Omit<Book, "urls"> {
  if (bytes.length < 78 + 8) throw new Error("This file isn't a Kindle book.");
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = new TextDecoder("latin1").decode(bytes.subarray(60, 68));
  if (kind !== "BOOKMOBI" && kind !== "TEXtREAd") throw new Error("This file isn't a Kindle (MOBI) book.");
  const count = v.getUint16(76);
  const offsets = Array.from({ length: count }, (_, i) => v.getUint32(78 + i * 8));
  const rec = (i: number) => (i >= 0 && i < count ? bytes.subarray(offsets[i], i + 1 < count ? offsets[i + 1] : bytes.length) : new Uint8Array());
  const r0 = rec(0);
  const h = new DataView(r0.buffer, r0.byteOffset, r0.byteLength);
  const compression = h.getUint16(0);
  const textRecords = h.getUint16(8);
  const encryption = h.getUint16(12);
  if (encryption !== 0) throw new Error("This book is protected with DRM, so Banyan can't open it.");
  if (compression === 17480) throw new Error("This Kindle book uses HUFF/CDIC compression, which Banyan can't read yet. Convert it to EPUB first (for example with Calibre).");
  if (compression !== 1 && compression !== 2) throw new Error("This Kindle book uses an unknown compression.");

  let encoding = "windows-1252";
  let extraFlags = 0;
  let firstImage = -1;
  let title = new TextDecoder("latin1").decode(bytes.subarray(0, 32)).replace(/\0.*$/s, "").replace(/_/g, " ");
  let author = "";
  let coverOffset = -1;
  let version = 0;
  const isMobi = kind === "BOOKMOBI" && r0.length >= 0x84 && new TextDecoder("latin1").decode(r0.subarray(16, 20)) === "MOBI";
  if (isMobi) {
    const headerLen = h.getUint32(20);
    encoding = ENCODINGS[h.getUint32(28)] ?? "windows-1252";
    version = h.getUint32(36);
    firstImage = h.getUint32(108);
    if (headerLen >= 0xe4 && r0.length >= 0xf4) extraFlags = h.getUint16(0xf2);
    const nameOff = h.getUint32(84);
    const nameLen = h.getUint32(88);
    const dec = new TextDecoder(encoding);
    if (nameLen && nameOff + nameLen <= r0.length) title = dec.decode(r0.subarray(nameOff, nameOff + nameLen));
    // EXTH：100 作者、503 書名、201 封面（相對於第一張圖）
    const exthAt = 16 + headerLen;
    if (h.getUint32(128) & 0x40 && exthAt + 12 <= r0.length && new TextDecoder("latin1").decode(r0.subarray(exthAt, exthAt + 4)) === "EXTH") {
      const n = h.getUint32(exthAt + 8);
      let p = exthAt + 12;
      for (let k = 0; k < n && p + 8 <= r0.length; k++) {
        const type = h.getUint32(p);
        const len = h.getUint32(p + 4);
        if (len < 8) break;
        const data = r0.subarray(p + 8, p + len);
        if (type === 100) author = author ? `${author}, ${dec.decode(data)}` : dec.decode(data);
        else if (type === 503) title = dec.decode(data);
        else if (type === 201 && data.length >= 4) coverOffset = new DataView(data.buffer, data.byteOffset, 4).getUint32(0);
        p += len;
      }
    }
  }

  // 文字：每一筆記錄去掉結尾附加的資料，解壓縮後接起來
  const parts: Uint8Array[] = [];
  for (let i = 1; i <= textRecords && i < count; i++) {
    let r = rec(i);
    if (extraFlags) r = r.subarray(0, r.length - trailingSize(r, extraFlags));
    parts.push(compression === 2 ? palmDocDecompress(r) : r);
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const raw = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    raw.set(p, at);
    at += p.length;
  }
  const imgUrl = (index: number): string | null => {
    if (firstImage < 0 || firstImage === 0xffffffff) return null;
    const b = rec(firstImage + index);
    const mime = sniffImage(b);
    return mime ? image(b, mime) : null;
  };
  const cover = coverOffset >= 0 ? (imgUrl(coverOffset) ?? undefined) : undefined;

  // PalmDOC（TEXtREAd）是純文字
  if (!isMobi) {
    const text = new TextDecoder(encoding).decode(raw);
    const html = text
      .split(/\r?\n\s*\r?\n|\r?\n(?=\s)/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${esc(p).replace(/\r?\n/g, "<br>")}</p>`)
      .join("");
    return { title, author, chapters: [{ title: title || "Text", html }], toc: [{ label: title || "Text", chapter: 0, depth: 0 }], anchors: {} };
  }

  // filepos 連結（MOBI 6 的目錄）指向解壓縮後的位元組位置：先在那裡插入錨點
  let latin = new TextDecoder("latin1").decode(raw);
  const targets = [...new Set([...latin.matchAll(/filepos=["']?(\d+)/gi)].map((m) => Number(m[1])))].filter((n) => n < latin.length).sort((a, b) => b - a);
  for (const t of targets) latin = `${latin.slice(0, t)}<a id="fp${t}"></a>${latin.slice(t)}`;
  const text = new TextDecoder(encoding).decode(Uint8Array.from(latin, (c) => c.charCodeAt(0)));

  // 分章：MOBI 6 用 <mbp:pagebreak>；KF8（AZW3）每個 HTML 檔是一個 <html>
  const pieces = (version >= 8 ? text.split(/(?=<\?xml|<html[\s>])/i) : text.split(/<mbp:pagebreak\s*\/?>/i)).filter((p) => p.replace(/<[^>]*>/g, "").trim() || /<img/i.test(p));
  const chapters: BookChapter[] = pieces.map((piece, i) => {
    const d = new DOMParser().parseFromString(piece, "text/html");
    const body = d.body;
    for (const el of [...body.querySelectorAll(DROP)]) el.remove();
    for (const el of [...body.querySelectorAll("[id]")]) el.setAttribute("id", idOf(el.getAttribute("id")!));
    for (const img of [...body.querySelectorAll("img")]) {
      const rIndex = img.getAttribute("recindex");
      const kindle = /^kindle:embed:([0-9A-V]+)/i.exec(img.getAttribute("src") ?? "");
      const u = rIndex ? imgUrl(Number(rIndex) - 1) : kindle ? imgUrl(parseInt(kindle[1], 32) - 1) : null;
      if (u) {
        img.setAttribute("src", u);
        img.removeAttribute("recindex");
      } else img.remove();
    }
    for (const a of [...body.querySelectorAll("a")]) {
      const fp = a.getAttribute("filepos");
      const href = a.getAttribute("href") ?? "";
      if (fp) {
        a.setAttribute("href", "#");
        a.setAttribute("data-anchor", idOf(`fp${Number(fp)}`));
        a.removeAttribute("filepos");
      } else if (href && !/^(https?:|mailto:)/i.test(href)) {
        a.setAttribute("href", "#");
        if (href.startsWith("#")) a.setAttribute("data-anchor", idOf(href.slice(1)));
      }
    }
    return { title: headingText(body) || `Section ${i + 1}`, html: body.innerHTML };
  });
  if (!chapters.length) throw new Error("This book has no text.");
  const anchors = collectAnchors(chapters);
  // 目錄：有 filepos 連結的那一頁（通常叫 Contents）就是目錄；沒有的話每章一筆
  let toc: TocEntry[] = [];
  const tocPage = chapters.findIndex((c) => (c.html.match(/data-anchor="bk-fp/g)?.length ?? 0) >= 3);
  if (tocPage >= 0) {
    const d = new DOMParser().parseFromString(chapters[tocPage].html, "text/html");
    toc = [...d.querySelectorAll("a[data-anchor]")]
      .map((a) => ({ label: (a.textContent ?? "").replace(/\s+/g, " ").trim(), anchor: a.getAttribute("data-anchor")! }))
      .filter((t) => t.label && t.anchor in anchors)
      .map((t) => ({ label: t.label, chapter: anchors[t.anchor], anchor: t.anchor, depth: 0 }));
  }
  if (!toc.length) toc = chapters.map((c, i) => ({ label: c.title, chapter: i, depth: 0 }));
  return { title: title.trim(), author: author.trim(), chapters, toc, anchors, ...(cover ? { cover } : {}) };
}
