// Markdown 文字 ↔ 編輯器文件 ↔ Yjs 的轉換。資料層（搬移舊資料、建卡片）、貼上與複製都用這裡。
import { getSchema, type JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { isPartial, lookup } from "../store/parts";
import { CARD_LINK } from "./cardLink";
import { IMAGE } from "./image";
import { Chapter, ChapterDoc, flatten, toChapters } from "./chapters";
import { syntaxExtensions } from "./extensions";
import { PAGE_BREAK, PageBreak } from "./pages";
import { SourceMark } from "./source";
import { joinCells, MarkdownTable, MD_TABLE } from "./tables";

export const schema = getSchema(syntaxExtensions);
/** 文件的語法：最外層是章節，多了來源標記 */
export const docExtensions = [...syntaxExtensions.map((e) => (e.name === "starterKit" ? e.configure({ document: false }) : e)), ChapterDoc, Chapter, PageBreak, SourceMark];
export const docSchema = getSchema(docExtensions);

/** 看起來像 Markdown 的純文字：貼上時轉成排版 */
const MARKDOWN_HINT =
  /(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s?|```|~~~|\[[ xX]?\]\s)|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\([^)]+\)|(^|\n)(-{3,}|\*{3,}|_{3,})\s*(\n|$)/;

let manager: MarkdownManager | null = null;
const md = () => (manager ??= new MarkdownManager({ extensions: [...syntaxExtensions, MarkdownTable] }));

const EMPTY: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

/** 表格每一列的格子（行內內容） */
export const tableCells = (table: JSONContent): JSONContent[][][] =>
  (table.content ?? []).map((row) => [
    ...(row.content ?? []).map((c) => c.content ?? []),
    ...((row.attrs?.extra ?? []) as string[]).map((t) => (t ? (md().parse(t).content?.[0]?.content ?? []).filter((n) => n.type === "text") : [])),
  ]);

/** 編輯器沒有表格：一列一段；整個是空的就不留 */
function tableRows(table: JSONContent): JSONContent[] {
  const rows = tableCells(table);
  return rows.some((r) => r.some((c) => c.length)) ? rows.map(joinCells) : [];
}

/** 標題只有 3 級：#### 以下當標題 3。keep：最外層的表格留給呼叫的人處理 */
function normalize(node: JSONContent, keep = false): JSONContent {
  const out: JSONContent = { ...node };
  if (out.type === "heading" && (out.attrs?.level ?? 1) > 3) out.attrs = { ...out.attrs, level: 3 };
  if (out.content) {
    const had = out.content.length;
    out.content = out.content.flatMap((n) => (n.type !== MD_TABLE ? [normalize(n)] : keep ? [n] : tableRows(n)));
    if (had && !out.content.length) out.content = [{ type: "paragraph" }];
  }
  return out;
}

/** 解析前先把 ####～###### 改成 ###（程式碼區塊裡的不動），不然會被當成一般段落 */
function clampHeadings(text: string): string {
  let fence = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s{0,3}(```|~~~)/.test(line)) fence = !fence;
      return fence ? line : line.replace(/^(\s{0,3})#{4,6}(?=\s|$)/, "$1###");
    })
    .join("\n");
}

const hasTable = (n: JSONContent): boolean => n.type === MD_TABLE || !!n.content?.some(hasTable);

/** 貼上的純文字要不要當成 Markdown：有任何一種語法，或有表格 */
export const isMarkdown = (text: string) => MARKDOWN_HINT.test(text) || (/\|/.test(text) && /-/.test(text) && hasTable(md().parse(text)));

/** keepTables：最外層的表格留成 MD_TABLE（Word 有真的表格），不然都變成一列一段 */
export function markdownToJSON(text: string, keepTables = false): JSONContent {
  if (!text.trim()) return EMPTY;
  const doc = normalize(md().parse(clampHeadings(text)), keepTables);
  return doc.content?.length ? doc : EMPTY;
}

/** 連結寫成「@名字」；doc 是資料所在的 Yjs 文件，用來查名字。link 可以換掉連結的寫法（AI 讀的時候附上 id） */
export function jsonToMarkdown(json: JSONContent, doc: Y.Doc | null = null, link?: (id: string, name: string) => string): string {
  const plain = (n: JSONContent): JSONContent => {
    if (n.type === CARD_LINK) {
      const name = linkName(linkTarget(doc, n.attrs?.id), doc);
      return { type: "text", text: link ? link(String(n.attrs?.id ?? ""), name) : `@${name}`, marks: n.marks };
    }
    if (n.type === IMAGE) {
      const m = lookup(doc, "media", n.attrs?.media);
      const info = m instanceof Y.Map ? { kind: m.get("kind") ?? "image", url: m.get("url") } : {};
      return { ...n, attrs: { ...n.attrs, ...info, name: mediaName(doc, n.attrs?.media).replace(/[[\]\n]/g, " ") } };
    }
    return n.content ? { ...n, content: n.content.filter((c) => c.type !== PAGE_BREAK).map(plain) } : n;
  };
  return md().serialize(plain({ ...json, content: flatten(json.content) }));
}

/** 新建一個裝好 Markdown 內容的 Yjs 文件片段（還沒放進文件，放進 Y.Map 時才生效） */
export function fragmentFromMarkdown(text: string): Y.XmlFragment {
  // 先在暫時的文件裡轉好再複製出來，因為還沒放進文件的片段不能直接寫入
  const tmp = new Y.Doc();
  const frag = tmp.getXmlFragment("tmp");
  prosemirrorJSONToYXmlFragment(schema, markdownToJSON(text), frag);
  return frag.clone();
}

/** 新建一個裝好這份文件內容的 Yjs 文件片段 */
export function fragmentFromJSON(json: JSONContent, as = schema): Y.XmlFragment {
  const tmp = new Y.Doc();
  const frag = tmp.getXmlFragment("tmp");
  prosemirrorJSONToYXmlFragment(as, json, frag);
  return frag.clone();
}

/** 文件的內容，分成章節 */
export const docFragment = (content: JSONContent[]) => fragmentFromJSON({ type: "doc", content: toChapters(content) }, docSchema);

/** 可以插進文件某一章的區塊 */
export function blocksFromJSON(content: JSONContent[]): Y.XmlElement[] {
  const frag = new Y.Doc().getXmlFragment("tmp");
  prosemirrorJSONToYXmlFragment(docSchema, { type: "doc", content: [{ type: "chapter", content }] }, frag);
  return (frag.get(0) as unknown as Y.XmlElement).toArray().map((el) => (el as Y.XmlElement).clone() as Y.XmlElement);
}

/** 把已經在文件裡的片段整個換成這份內容（還沒放進文件的片段讀不到子節點，所以直接寫進目標） */
export function writeFragment(frag: Y.XmlFragment, json: JSONContent) {
  if (frag.length) frag.delete(0, frag.length);
  prosemirrorJSONToYXmlFragment(schema, json, frag);
}

/** 新卡片的內容：一個空的標題 1，游標放進去打字就是名字 */
export const NEW_CARD: JSONContent = { type: "doc", content: [{ type: "heading", attrs: { level: 1 } }] };

/** 一段文字（段落、標題、清單項目裡的段落…），連結已經換成對方的名字 */
interface Para {
  /** 在文件最外層的標題裡 */
  heading: boolean;
  text: string;
  /** 這一段連到的卡片 */
  links: string[];
  /** 圖片區塊：媒體 id（文字是「🖼 名字」，不能當卡片名字） */
  media?: string;
}

/** 把內文拆成一段一段；depth 是第幾層（名字裡的連結只展開一層，互相連到也不會無限循環） */
function paragraphs(frag: Y.XmlFragment, depth: number): Para[] {
  const out: Para[] = [];
  const walk = (el: Y.XmlFragment | Y.XmlElement, heading: boolean) => {
    let text = "";
    let inline = false;
    const links: string[] = [];
    for (const child of el.toArray()) {
      if (child instanceof Y.XmlText) {
        inline = true;
        for (const op of child.toDelta() as { insert: unknown }[]) if (typeof op.insert === "string") text += op.insert;
      } else if (child instanceof Y.XmlElement) {
        if (child.nodeName === "hardBreak") {
          inline = true;
          text += "\n";
        } else if (child.nodeName === CARD_LINK) {
          inline = true;
          const id = child.getAttribute("id") ?? "";
          links.push(id);
          if (depth < 1) text += linkName(linkTarget(frag.doc, id), frag.doc);
        } else if (child.nodeName === IMAGE) {
          const id = child.getAttribute("media") ?? "";
          out.push({ heading: false, text: `${mediaGlyph(frag.doc, id)} ${mediaName(frag.doc, id)}`, links: [], media: id });
        } else walk(child, heading || (el === frag && child.nodeName === "heading"));
      }
    }
    if (inline) out.push({ heading, text, links });
  };
  walk(frag, false);
  return out;
}

/** 文件的名字：最外層第一個有字的標題；沒有標題就是第一個非空白行。找到就停，長文件打字才快 */
export function fragmentTitle(frag: Y.XmlFragment): string {
  let first = "";
  for (const el of frag.toArray()) {
    if (!(el instanceof Y.XmlElement)) continue;
    const isHeading = el.nodeName === "heading";
    if (!isHeading && first) continue;
    const line = paragraphs(el, 0).flatMap((p) => p.text.split("\n")).find((l) => l.trim())?.trim() ?? "";
    if (isHeading && line) return line;
    first ||= line;
  }
  return first;
}

/** 連結的對象：名字（沒有名字是空字串）；卡片不在了是 null */
export function linkTarget(doc: Y.Doc | null, id: string): string | null {
  const card = lookup(doc, "cards", id);
  if (!(card instanceof Y.Map)) return null;
  const body = card.get("body");
  return body instanceof Y.XmlFragment ? cardOutline(body, 1).name : "";
}

/** 連結顯示的文字；拆開的工作區找不到的卡片不透露是刪掉了還是沒分享 */
export const linkName = (target: string | null, doc?: Y.Doc | null) => (target === null ? (isPartial(doc) ? "沒有權限的卡片" : "已刪除的卡片") : target || "未命名卡片");

const KIND_NAME: Record<string, string> = { image: "圖片", video: "影片", embed: "影片", pdf: "PDF", web: "網頁", audio: "音訊", file: "檔案" };
const KIND_GLYPH: Record<string, string> = { image: "🖼", video: "▶", embed: "▶", pdf: "📄", web: "🔗", audio: "♪", file: "📎" };

/** 媒體區塊顯示的名字 */
export function mediaName(doc: Y.Doc | null, id: string): string {
  const m = lookup(doc, "media", id);
  return m instanceof Y.Map ? (m.get("name") as string) || KIND_NAME[(m.get("kind") as string) ?? "image"] || "圖片" : "已從媒體庫刪除";
}

/** 摘要裡媒體前面的小圖示 */
function mediaGlyph(doc: Y.Doc | null, id: string): string {
  const m = lookup(doc, "media", id);
  return KIND_GLYPH[(m instanceof Y.Map ? (m.get("kind") as string) : null) ?? "image"] ?? "🖼";
}

/** 內容裡面有連結或圖片的，文字會跟著別張卡片、媒體庫變，不能記住 */
const hasLinks = (ps: Para[]) => ps.some((p) => p.links.length > 0 || p.media !== undefined);

/** 內文用到哪些媒體（照出現順序） */
export function mediaIds(frag: Y.XmlFragment): string[] {
  const out: string[] = [];
  const walk = (el: Y.XmlFragment | Y.XmlElement) => {
    for (const c of el.toArray())
      if (c instanceof Y.XmlElement) {
        if (c.nodeName === IMAGE) out.push(c.getAttribute("media") ?? "");
        else walk(c);
      }
  };
  walk(frag);
  return out;
}

/** 記住算好的結果，內容改了就忘掉 */
function remember<T>(cache: WeakMap<Y.XmlFragment, T>, frag: Y.XmlFragment, value: T) {
  if (!frag.doc) return;
  cache.set(frag, value);
  const clear = () => {
    cache.delete(frag);
    frag.unobserveDeep(clear);
  };
  frag.observeDeep(clear);
}

const linksCache = new WeakMap<Y.XmlFragment, string[]>();

/** 內文連到哪些卡片（照出現順序，可能重複） */
export function linkIds(frag: Y.XmlFragment): string[] {
  const hit = linksCache.get(frag);
  if (hit) return hit;
  const ids = paragraphs(frag, 1).flatMap((p) => p.links);
  remember(linksCache, frag, ids);
  return ids;
}

/** 第一段提到這張卡片的文字；沒有提到是 null */
export function mentionOf(frag: Y.XmlFragment, cardId: string): string | null {
  if (!linkIds(frag).includes(cardId)) return null;
  return paragraphs(frag, 0).find((p) => p.links.includes(cardId))?.text.trim() ?? null;
}

const outlineCache = new WeakMap<Y.XmlFragment, { name: string; rest: string }>();

/**
 * 卡片的名字與名字之後的內容（spec「卡片名字改成內容的第一個標題」）。
 * 名字＝整份內容的第一個標題；沒有標題時用第一個非空白行；都沒有是空字串。
 * rest＝拿掉名字那一行之後的純文字，給列表的摘要用。
 */
export function cardOutline(frag: Y.XmlFragment, depth = 0): { name: string; rest: string } {
  const hit = outlineCache.get(frag);
  if (hit) return hit;
  const ps = paragraphs(frag, depth);
  const all = ps.flatMap((p) => p.text.split("\n").map((text) => ({ text, heading: p.heading, image: p.media !== undefined })));
  const pick = all.find((l) => l.heading && l.text.trim()) ?? all.find((l) => !l.image && l.text.trim());
  const out = {
    name: pick?.text.trim() ?? "",
    rest: all
      .filter((l) => l !== pick)
      .map((l) => l.text)
      .join("\n")
      .trim(),
  };
  if (!hasLinks(ps)) remember(outlineCache, frag, out);
  return out;
}

/** 內容裡第一個有字的標題；沒有是空字串（標註卡片用來判斷有沒有自己取名字） */
export function cardHeading(frag: Y.XmlFragment): string {
  const h = paragraphs(frag, 0).find((p) => p.heading && p.text.trim());
  return h ? h.text.split("\n")[0].trim() : "";
}

export function fragmentToJSON(frag: Y.XmlFragment): JSONContent {
  return yXmlFragmentToProsemirrorJSON(frag);
}

export function fragmentToMarkdown(frag: Y.XmlFragment, link?: (id: string, name: string) => string): string {
  return jsonToMarkdown(fragmentToJSON(frag), frag.doc, link);
}

const textCache = new WeakMap<Y.XmlFragment, string>();

/** 純文字（給搜尋、摘要、判斷是不是空的）：每個區塊一行 */
export function fragmentText(frag: Y.XmlFragment): string {
  const hit = textCache.get(frag);
  if (hit !== undefined) return hit;
  const ps = paragraphs(frag, 0);
  const text = ps.map((p) => p.text).join("\n");
  if (!hasLinks(ps)) remember(textCache, frag, text);
  return text;
}
