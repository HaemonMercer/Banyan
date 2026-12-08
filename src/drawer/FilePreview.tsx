import { errorMessage } from "../util/basics";
import { useEffect, useMemo, useState } from "react";
import DOMPurify from "dompurify";
import { highlightCode } from "../editor/codeHighlight";
import { renderEmbedded } from "../editor/embed";
import { ensureMedia, fetchMedia, mediaUrl, PURIFY } from "../editor/media";
import { addImported, baseName, unzip } from "../sheet/importer";
import { importTables, readSpreadsheet } from "../sheet/formats";
import { newWorkbook, serializeWorkbook } from "../sheet/model";
import { SheetView } from "../sheet/SheetView";
import { decodeTableText } from "../sheet/formats";
import { docParasHtml, docText, odpSlides, odtHtml, rtfHtml } from "../desk/docImport";
import { anchorTarget } from "../editor/gfm";
import { VideoPlayer } from "../ui/VideoPlayer";
import { BookView } from "./BookView";
import { readBook, sniffImage, type Book } from "./ebook";
import { codeLang, decodeText, docxHtml, docxImages, frontMatter, looksBig5, looksText, pptxSlides, previewKind, type SlideText } from "./preview";

/**
 * Drawer 的檔案檢視：依種類顯示（`preview.ts`）。
 * 要讀內容的種類（文字、程式碼、Markdown、CSV、Excel、Word、PowerPoint、OpenDocument、RTF、電子書）用 fetch 讀進來；
 * App 裡是 asset protocol 的網址，瀏覽器預覽是 data URL。文件裡的圖片做成 blob 網址，關掉時 revoke。
 * 只是預覽：試算表可以捲動、換工作表、選取複製，但改了不會存。
 */

/** 文字超過這麼多就只顯示前面一段 */
const MAX_TEXT = 2_000_000;
/** 超過這麼多就不上色（highlight.js 處理大檔很慢） */
const MAX_HIGHLIGHT = 200_000;

type Loaded =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "text"; text: string; lang: string; cut: boolean }
  /** `meta`：開頭的 front matter（`preview.ts` 的 `frontMatter`） */
  | { kind: "markdown"; html: string; cut: boolean; meta: ReturnType<typeof frontMatter> | null }
  | { kind: "html"; html: string }
  | { kind: "sheet"; json: string }
  | { kind: "slides"; slides: SlideText[] }
  /** .odp：每張投影片已經是 HTML */
  | { kind: "mdslides"; slides: { html: string; notes?: string }[] }
  | { kind: "book"; book: Book }
  | { kind: "none" };

const noop = () => {};

/** 預覽用的圖片網址（blob），記在 urls 裡，關掉時 revoke */
function blobber(urls: string[]) {
  return (bytes: Uint8Array, _name: string) => {
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: sniffImage(bytes) ?? "" }));
    urls.push(u);
    return Promise.resolve(u);
  };
}

const clean = (html: string) => DOMPurify.sanitize(html, PURIFY) as string;

async function load(name: string, src: string, urls: string[]): Promise<Loaded> {
  const kind = previewKind(name, src);
  const res = await fetchMedia(src);
  if (!res.ok) throw new Error(`Couldn't read the file (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const save = blobber(urls);
  const text = () => {
    const part = bytes.length > MAX_TEXT ? bytes.subarray(0, MAX_TEXT) : bytes;
    // 不是 UTF-8 的（Big5 的 .txt 小說）用試算表那套判斷編碼
    const all = looksText(bytes) ? decodeText(part) : decodeTableText(part);
    return { text: all, cut: bytes.length > MAX_TEXT };
  };
  switch (kind) {
    case "markdown": {
      // 外來的 Markdown 檔案：GitHub 的表格、刪除線、網址也渲染；front matter 另外顯示
      const t = text();
      const fm = frontMatter(t.text);
      return { kind: "markdown", html: renderEmbedded(fm.body, { gfm: true }), cut: t.cut, meta: fm.raw === null ? null : fm };
    }
    case "code": {
      const t = text();
      return { kind: "text", text: t.text, lang: codeLang(name) ?? "", cut: t.cut };
    }
    case "table":
    case "xlsx": {
      // 試算表的匯入（`sheet/formats.ts`）：CSV 自動判斷編碼（含 Big5）、.xlsx／.xls／.ods
      const got = await readSpreadsheet(name, bytes);
      if (got.kind === "workbook") {
        if (!got.sheets.length) return { kind: "error", message: "This workbook has no sheets" };
        return { kind: "sheet", json: serializeWorkbook(addImported(newWorkbook(), got.sheets).wb) };
      }
      // 新試算表本來有一個空白表格，拿掉，只放匯入的表格
      const blank = newWorkbook().sheets[0];
      const wb = { sheets: [{ ...blank, name: baseName(name), tables: [] }] };
      return { kind: "sheet", json: serializeWorkbook(importTables(wb, blank.id, got.tables, 40).wb) };
    }
    case "docx": {
      const files = await unzip(bytes);
      const html = docxHtml(files, { images: true });
      if (html === null) return { kind: "error", message: "This file isn't a Word document" };
      const doc = new DOMParser().parseFromString(html, "text/html");
      const ids = docxImages(files);
      for (const img of [...doc.querySelectorAll("img[data-rid]")]) {
        const b = files.get(ids.get(img.getAttribute("data-rid") ?? "") ?? "");
        if (b && sniffImage(b)) img.setAttribute("src", await save(b, ""));
        else img.remove();
      }
      return { kind: "html", html: clean(doc.body.innerHTML) };
    }
    case "odt": {
      const html = await odtHtml(await unzip(bytes), save);
      if (html === null) return { kind: "error", message: "This file isn't an OpenDocument text document" };
      return { kind: "html", html: clean(html) };
    }
    case "rtf":
      return { kind: "html", html: clean(rtfHtml(new TextDecoder("latin1").decode(bytes))) };
    case "doc": {
      // 有些網站的 .doc 其實是 HTML 或 RTF（和 Dock 的匯入一樣）
      const head = decodeTableText(bytes.subarray(0, 512)).trimStart();
      if (head.startsWith("{\\rtf")) return { kind: "html", html: clean(rtfHtml(new TextDecoder("latin1").decode(bytes))) };
      if (/^<(!doctype|html|\?xml)/i.test(head)) return { kind: "html", html: clean(decodeTableText(bytes)) };
      return { kind: "html", html: clean(docParasHtml(docText(bytes))) };
    }
    case "odp": {
      const slides = await odpSlides(await unzip(bytes), save);
      if (slides === null) return { kind: "error", message: "This file isn't an OpenDocument presentation" };
      return { kind: "mdslides", slides: slides.map((s) => ({ html: renderEmbedded(s.md), ...(s.notes ? { notes: s.notes } : {}) })) };
    }
    case "ebook": {
      const book = await readBook(name, bytes);
      urls.push(...book.urls);
      if (!book.chapters.length) return { kind: "error", message: "This book has no chapters" };
      return { kind: "book", book };
    }
    case "pptx": {
      const slides = pptxSlides(await unzip(bytes));
      if (slides === null) return { kind: "error", message: "This file isn't a PowerPoint presentation" };
      return { kind: "slides", slides };
    }
    default: {
      // 不認得的副檔名：內容是文字就當純文字
      if (!looksText(bytes) && !looksBig5(bytes)) return { kind: "none" };
      const t = text();
      return { kind: "text", text: t.text, lang: "", cut: t.cut };
    }
  }
}

function Notice(props: { cut: boolean }) {
  return props.cut ? <div className="dr-pv-cut">Showing the first 2 MB of this file.</div> : null;
}

/** 文件裡的連結不能讓 App 的視窗跳走：攔下來交給 `onLink`（用瀏覽器打開）。 */
function catchLinks(onLink: (href: string) => void) {
  return (e: React.MouseEvent) => {
    const a = (e.target as Element).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (/^(https?:|mailto:)/i.test(href)) onLink(href);
    // 頁內連結（標題、註腳）：在預覽裡捲過去
    else anchorTarget(e.currentTarget, href)?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
}

export function FilePreview(props: {
  name: string;
  src: string;
  onLink: (href: string) => void;
  /** 電子書跳到某段原文（標註，`BookView` 的 `jump`） */
  jump?: { ch: number; quote: string; stamp: number } | null;
}) {
  const { name, src } = props;
  const kind = previewKind(name, src);
  const url = mediaUrl(src);
  const direct = kind === "image" || kind === "video" || kind === "audio" || kind === "pdf" || kind === "html";
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });

  useEffect(() => {
    if (direct) return;
    let live = true;
    const urls: string[] = [];
    setLoaded({ kind: "loading" });
    load(name, src, urls).then(
      (l) => live && setLoaded(l),
      (e: unknown) => live && setLoaded({ kind: "error", message: errorMessage(e) }),
    );
    return () => {
      live = false;
      // 還在讀的話，之後才產生的網址也要 revoke
      setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 0);
    };
  }, [name, src, direct]);

  const code = useMemo(
    () => (loaded.kind === "text" ? (loaded.text.length <= MAX_HIGHLIGHT && loaded.lang ? highlightCode(loaded.text, loaded.lang) : null) : null),
    [loaded],
  );

  if (kind === "image") return <img src={url} alt={name} />;
  // 影片、音訊：Plyr 播放器（大檔案只讀需要的部分；本機沒有的直接從 Vault 串流）
  if (kind === "video" || kind === "audio") return <VideoPlayer src={url} kind={kind} title={name} />;
  if (kind === "pdf" || kind === "html") return <DirectFile kind={kind} name={name} src={src} url={url} />;

  switch (loaded.kind) {
    case "loading":
      return <div className="dr-empty">Opening…</div>;
    case "error":
      return (
        <div className="dr-empty">
          <strong>Can't open this file</strong>
          {loaded.message}
        </div>
      );
    case "none":
      return (
        <div className="dr-empty">
          <strong>Can't preview this file here</strong>
          Banyan opens text, code, Markdown, CSV, Excel, Word (.docx, .doc), OpenDocument (.odt, .ods, .odp), RTF, PowerPoint (.pptx), PDF, e-books (EPUB,
          MOBI/AZW, FB2, CBZ), images, audio and video.
        </div>
      );
    case "text":
      return (
        <div className="dr-pv-scroll">
          <Notice cut={loaded.cut} />
          <pre className={`dr-pv-code${loaded.lang ? "" : " plain"}`}>
            {code !== null ? <code className="hljs" dangerouslySetInnerHTML={{ __html: code }} /> : <code>{loaded.text}</code>}
          </pre>
        </div>
      );
    case "markdown":
      return (
        <div className="dr-pv-scroll">
          <Notice cut={loaded.cut} />
          <div className="dr-pv-page content" onClick={catchLinks(props.onLink)}>
            {loaded.meta && <FrontMatter meta={loaded.meta} />}
            <div className="dr-pv-md" dangerouslySetInnerHTML={{ __html: loaded.html }} />
          </div>
        </div>
      );
    case "html":
      return (
        <div className="dr-pv-scroll">
          <div className="dr-pv-page content" onClick={catchLinks(props.onLink)} dangerouslySetInnerHTML={{ __html: loaded.html }} />
        </div>
      );
    case "sheet":
      return (
        <div className="dr-pv-sheet">
          <SheetView json={loaded.json} onModify={noop} />
        </div>
      );
    case "book":
      return <BookView book={loaded.book} storeKey={src} onLink={props.onLink} jump={props.jump} />;
    case "mdslides":
      return (
        <div className="dr-pv-scroll">
          {loaded.slides.length ? (
            <div className="dr-pv-slides">
              {loaded.slides.map((s, i) => (
                <div className="dr-pv-slide content" key={i} title={s.notes} data-anno-page={`Slide ${i + 1}`}>
                  <span className="dr-pv-num">{i + 1}</span>
                  <div dangerouslySetInnerHTML={{ __html: s.html }} />
                </div>
              ))}
            </div>
          ) : (
            <div className="dr-empty">This presentation has no slides</div>
          )}
        </div>
      );
    case "slides":
      return (
        <div className="dr-pv-scroll">
          {loaded.slides.length ? (
            <div className="dr-pv-slides">
              {loaded.slides.map((s, i) => (
                <div className="dr-pv-slide" key={i} data-anno-page={`Slide ${i + 1}`}>
                  <span className="dr-pv-num">{i + 1}</span>
                  {s.title && <h2>{s.title}</h2>}
                  {s.body.map((b, j) => (
                    <p key={j}>{b}</p>
                  ))}
                  {!s.title && !s.body.length && <p className="dr-pv-blank">No text on this slide</p>}
                </div>
              ))}
            </div>
          ) : (
            <div className="dr-empty">This presentation has no slides</div>
          )}
        </div>
      );
  }
}

/** Markdown 檔案開頭的 front matter：簡單的「鍵: 值」是屬性表，其他照原文顯示。 */
function FrontMatter(props: { meta: ReturnType<typeof frontMatter> }) {
  const { raw, props: rows } = props.meta;
  if (!rows) return <pre className="dr-pv-fm raw">{raw}</pre>;
  if (!rows.length) return null;
  return (
    <dl className="dr-pv-fm">
      {rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * 直接給網址顯示的檔案（音訊、PDF、網頁）：本機還沒有（另一台裝置加的，Vault 上有）就先下載。
 * 圖片、影片不用：`installMediaFallback` 在載入失敗時下載。
 */
function DirectFile(props: { kind: "pdf" | "html"; name: string; src: string; url: string }) {
  const { kind, name, src, url } = props;
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    setReady(null);
    void ensureMedia(src).then((ok) => live && setReady(ok));
    return () => {
      live = false;
    };
  }, [src]);
  if (ready === null) return <div className="dr-empty">Opening…</div>;
  if (!ready)
    return (
      <div className="dr-empty">
        <strong>Can't open this file</strong>
        It isn't on this device or your Vault.
      </div>
    );
  // HTML 不讓它跑程式（sandbox）
  return <iframe src={url} title={name} sandbox={kind === "html" ? "" : undefined} />;
}
