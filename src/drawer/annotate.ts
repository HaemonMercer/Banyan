/**
 * 附件裡的標註（`model.ts` 的 `Annotation`）：在預覽的 DOM 裡找原文、畫劃記、讀選取。
 *
 * 標註只記原文（不記 DOM 位置），顯示時在畫面上的文字裡找（空白不計較，`findQuote`），
 * 所以檔案重新排版（電子書換字級、視窗變寬）也找得到。劃記用 CSS Custom Highlight API
 * （`CSS.highlights`，不動 DOM，React 畫的內容不受影響），樣式是 `drawer.css` 的 `::highlight(anno-*)`。
 */
import { ANNO_COLORS, type Annotation, type AnnoColor } from "./model";

const isSpace = (c: string) => /\s/.test(c);

/** 摺疊空白後的文字，和每個字在原文的位置 */
function squash(text: string): { s: string; at: number[] } {
  let s = "";
  const at: number[] = [];
  let space = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (isSpace(c)) {
      if (!space && s) {
        s += " ";
        at.push(i);
      }
      space = true;
      continue;
    }
    space = false;
    s += c;
    at.push(i);
  }
  return { s, at };
}

/** 原文在 text 裡的位置（空白的多寡、換行不計較，不分大小寫）；找不到是 null。 */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const q = squash(quote).s.trim().toLowerCase();
  if (!q) return null;
  const t = squash(text);
  const i = t.s.toLowerCase().indexOf(q);
  if (i < 0) return null;
  return { start: t.at[i], end: t.at[i + q.length - 1] + 1 };
}

/** 選取的文字整理成原文：前後空白拿掉、連續的空白行變成一個換行。 */
export function cleanQuote(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .replace(/ ?\n[\n ]*/g, "\n")
    .trim();
}

/* ─── DOM ─── */

/** 不算進原文的地方（預覽自己的按鈕、頁碼） */
const SKIP = "script, style, button, .dr-pv-num, .bk-end";

/** 文字節點與換行（`<br>`），照文件順序 */
function textNodes(root: Node): (Text | "br")[] {
  const out: (Text | "br")[] = [];
  const doc = root.ownerDocument ?? document;
  const walk = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      if (n.nodeType === 1) return (n as Element).tagName === "BR" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      return n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n.nodeType === 1 ? "br" : (n as Text));
  return out;
}

/** 段落這類區塊：前後的文字中間算一個換行（選取的文字也是這樣，否則跨段落的原文對不起來） */
const BLOCK = "p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th, tr, dt, dd, figcaption, section, article, aside, header, footer";

/** 在 root 的文字裡找每段原文，回傳 DOM 範圍（找不到的是 null）。 */
export function quoteRanges(root: Node, quotes: string[]): (Range | null)[] {
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = "";
  let block: Element | null | undefined;
  for (const n of textNodes(root)) {
    if (n === "br") {
      text += "\n";
      continue;
    }
    nodes.push(n);
    const b = n.parentElement?.closest(BLOCK);
    if (block !== undefined && b !== block) text += "\n";
    block = b;
    starts.push(text.length);
    text += n.data;
  }
  /** 全文的位置 → 哪個文字節點的第幾個字 */
  const locate = (pos: number, end: boolean): [Text, number] => {
    let lo = 0;
    let hi = nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      // 結尾剛好在節點的開頭時算前一個節點的最後（範圍才不會多包一個空節點）
      if (starts[mid] < pos || (!end && starts[mid] === pos)) lo = mid;
      else hi = mid - 1;
    }
    return [nodes[lo], pos - starts[lo]];
  };
  const doc = root.ownerDocument ?? document;
  return quotes.map((q) => {
    const hit = nodes.length ? findQuote(text, q) : null;
    if (!hit) return null;
    const r = doc.createRange();
    const [a, ao] = locate(hit.start, false);
    const [b, bo] = locate(hit.end, true);
    r.setStart(a, ao);
    r.setEnd(b, bo);
    return r;
  });
}

/** 選取所在的位置說明：最近的 `data-anno-page`（投影片的編號、電子書的章名），電子書另有 `data-anno-ch`。 */
export function placeOf(node: Node | null): { page: string; ch?: number } {
  const el = node instanceof Element ? node : node?.parentElement;
  const host = el?.closest<HTMLElement>("[data-anno-page]");
  const ch = host?.dataset.annoCh;
  return { page: host?.dataset.annoPage ?? "", ...(ch !== undefined && /^\d+$/.test(ch) ? { ch: Number(ch) } : {}) };
}

/** root 裡選取的文字（沒有選取、選取不在 root 裡就是 null）。 */
export function selectionIn(root: HTMLElement): { quote: string; rect: DOMRect; page: string; ch?: number } | null {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.commonAncestorContainer)) return null;
  const quote = cleanQuote(sel.toString());
  if (!quote) return null;
  return { quote, rect: r.getBoundingClientRect(), ...placeOf(r.startContainer) };
}

/* ─── 劃記 ─── */

const hlName = (c: AnnoColor) => `anno-${c}`;
const FOCUS = "anno-focus";

interface HighlightsLike {
  set(name: string, h: unknown): void;
  delete(name: string): void;
}

const registry = (): { hl: HighlightsLike; make: (rs: Range[]) => unknown } | null => {
  const css = (globalThis as { CSS?: { highlights?: HighlightsLike } }).CSS;
  const H = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  return css?.highlights && H ? { hl: css.highlights, make: (rs) => new H(...rs) } : null;
};

/** 在畫面上劃記標註（同一種顏色一組）；focus 是正在看的那一個。沒有 Highlight API 就什麼都不做。 */
export function paintAnnotations(root: Node, list: Annotation[], focus: string | null): Map<string, Range> {
  const found = new Map<string, Range>();
  const ranges = quoteRanges(root, list.map((a) => a.quote));
  list.forEach((a, i) => {
    const r = ranges[i];
    if (r) found.set(a.id, r);
  });
  const reg = registry();
  if (!reg) return found;
  for (const c of ANNO_COLORS) {
    const rs = list.filter((a) => a.color === c && found.has(a.id)).map((a) => found.get(a.id)!);
    if (rs.length) reg.hl.set(hlName(c), reg.make(rs));
    else reg.hl.delete(hlName(c));
  }
  const f = focus ? found.get(focus) : undefined;
  if (f) reg.hl.set(FOCUS, reg.make([f]));
  else reg.hl.delete(FOCUS);
  return found;
}

export function clearAnnotations(): void {
  const reg = registry();
  if (!reg) return;
  for (const c of ANNO_COLORS) reg.hl.delete(hlName(c));
  reg.hl.delete(FOCUS);
}

/** 畫面上的一點落在哪個標註上（點劃記選取它）。 */
export function annotationAt(found: Map<string, Range>, x: number, y: number): string | null {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const p = doc.caretRangeFromPoint?.(x, y);
  if (!p) return null;
  for (const [id, r] of found) {
    try {
      if (r.isPointInRange(p.startContainer, p.startOffset)) return id;
    } catch {
      /* 節點已經不在文件裡 */
    }
  }
  return null;
}
