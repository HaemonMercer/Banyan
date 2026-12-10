// Markdown 文字 ↔ 編輯器文件 ↔ Yjs 的轉換。資料層（搬移舊資料、建卡片）、貼上與複製都用這裡。
import { getSchema, type JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { syntaxExtensions } from "./extensions";

export const schema = getSchema(syntaxExtensions);

let manager: MarkdownManager | null = null;
const md = () => (manager ??= new MarkdownManager({ extensions: syntaxExtensions }));

const EMPTY: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

/** 標題只有 3 級：#### 以下當標題 3 */
function normalize(node: JSONContent): JSONContent {
  const out: JSONContent = { ...node };
  if (out.type === "heading" && (out.attrs?.level ?? 1) > 3) out.attrs = { ...out.attrs, level: 3 };
  if (out.content) out.content = out.content.map(normalize);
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

export function markdownToJSON(text: string): JSONContent {
  if (!text.trim()) return EMPTY;
  const doc = normalize(md().parse(clampHeadings(text)));
  return doc.content?.length ? doc : EMPTY;
}

export function jsonToMarkdown(doc: JSONContent): string {
  return md().serialize(doc);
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
export function fragmentFromJSON(json: JSONContent): Y.XmlFragment {
  const tmp = new Y.Doc();
  const frag = tmp.getXmlFragment("tmp");
  prosemirrorJSONToYXmlFragment(schema, json, frag);
  return frag.clone();
}

/** 把已經在文件裡的片段整個換成這份內容（還沒放進文件的片段讀不到子節點，所以直接寫進目標） */
export function writeFragment(frag: Y.XmlFragment, json: JSONContent) {
  if (frag.length) frag.delete(0, frag.length);
  prosemirrorJSONToYXmlFragment(schema, json, frag);
}

/** 新卡片的內容：一個空的標題 1，游標放進去打字就是名字 */
export const NEW_CARD: JSONContent = { type: "doc", content: [{ type: "heading", attrs: { level: 1 } }] };

/** 一個區塊（段落、標題、清單…）的純文字，每行一個元素 */
function blockLines(el: Y.XmlElement): string[] {
  const lines: string[] = [];
  const walk = (e: Y.XmlElement) => {
    let line = "";
    let inline = false;
    for (const child of e.toArray()) {
      if (child instanceof Y.XmlText) {
        inline = true;
        for (const op of child.toDelta() as { insert: unknown }[]) if (typeof op.insert === "string") line += op.insert;
      } else if (child instanceof Y.XmlElement) {
        if (child.nodeName === "hardBreak") {
          inline = true;
          line += "\n";
        } else walk(child);
      }
    }
    if (inline) lines.push(...line.split("\n"));
  };
  walk(el);
  return lines;
}

/**
 * 卡片的名字與名字之後的內容（spec「卡片名字改成內容的第一個標題」）。
 * 名字＝整份內容的第一個標題；沒有標題時用第一個非空白行；都沒有是空字串。
 * rest＝拿掉名字那一行之後的純文字，給列表的摘要用。
 */
export function cardOutline(frag: Y.XmlFragment): { name: string; rest: string } {
  const hit = outlineCache.get(frag);
  if (hit) return hit;
  const blocks = frag.toArray().filter((c): c is Y.XmlElement => c instanceof Y.XmlElement).map((el) => ({ heading: el.nodeName === "heading", lines: blockLines(el) }));
  const all = blocks.flatMap((b, bi) => b.lines.map((text, li) => ({ text, bi, li, heading: b.heading })));
  const pick = all.find((l) => l.heading && l.text.trim()) ?? all.find((l) => l.text.trim());
  const out = {
    name: pick?.text.trim() ?? "",
    rest: all
      .filter((l) => l !== pick)
      .map((l) => l.text)
      .join("\n")
      .trim(),
  };
  if (frag.doc) {
    outlineCache.set(frag, out);
    const clear = () => {
      outlineCache.delete(frag);
      frag.unobserveDeep(clear);
    };
    frag.observeDeep(clear);
  }
  return out;
}
const outlineCache = new WeakMap<Y.XmlFragment, { name: string; rest: string }>();

export function fragmentToJSON(frag: Y.XmlFragment): JSONContent {
  return yXmlFragmentToProsemirrorJSON(frag);
}

export function fragmentToMarkdown(frag: Y.XmlFragment): string {
  return jsonToMarkdown(fragmentToJSON(frag));
}

const textCache = new WeakMap<Y.XmlFragment, string>();

/** 純文字（給搜尋、摘要、判斷是不是空的）：每個區塊一行 */
export function fragmentText(frag: Y.XmlFragment): string {
  const hit = textCache.get(frag);
  if (hit !== undefined) return hit;
  const lines: string[] = [];
  const walk = (el: Y.XmlFragment | Y.XmlElement) => {
    let line = "";
    let inline = false;
    for (const child of el.toArray()) {
      if (child instanceof Y.XmlText) {
        inline = true;
        for (const op of child.toDelta() as { insert: unknown }[]) if (typeof op.insert === "string") line += op.insert;
      } else if (child instanceof Y.XmlElement) {
        if (child.nodeName === "hardBreak") {
          inline = true;
          line += "\n";
        } else walk(child);
      }
    }
    if (inline) lines.push(line);
  };
  walk(frag);
  const text = lines.join("\n");
  if (frag.doc) {
    textCache.set(frag, text);
    const clear = () => {
      textCache.delete(frag);
      frag.unobserveDeep(clear);
    };
    frag.observeDeep(clear);
  }
  return text;
}
