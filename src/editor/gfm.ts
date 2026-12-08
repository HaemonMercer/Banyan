/**
 * 外來的 Markdown 檔案（Drawer 打開的 .md）用的語法：CommonMark 加上 GitHub／Obsidian 常用的擴充。
 * Banyan 自己的文件照舊是 CommonMark（`markdown.ts` 的 `md`，規格測試要求），只有顯示外來的檔案用這個。
 *
 * - markdown-it 的 `default` 預設：表格、刪除線；`linkify`：網址自動連結。
 * - 註腳 `[^1]`＋`[^1]: 內容`：照第一次引用的順序編號，內容排在最後的 `.md-footnotes`。
 * - 提示框 `> [!NOTE] 標題`（GitHub alerts；Obsidian callouts 的種類對到同樣五種，`+`／`-` 可以收合）。
 * - 螢光筆 `==文字==`（`<mark>`）。
 * - 標題有 id（`md-`＋GitHub 的 slug，前綴避開 DOMPurify 的 DOM clobbering 檢查），`[…](#標題)` 可以跳。
 * - 中文斷行：兩個中日文字之間的換行不變成空格（手動換行的中文檔案不會多出空白）。
 *
 * 產生的 id 一律加 `ANCHOR` 前綴；連結的 `href` 照原文（`#標題`、`#fn-1`），點了用 `anchorTarget` 找。
 */
import markdownit, { type MarkdownIt, type StateBlock, type StateCore, type StateInline, type Token } from "markdown-it";

/** 產生的 id 的前綴 */
export const ANCHOR = "md-";

/** GitHub 的標題 slug：小寫、拿掉標點、空白換成 `-`（中文照留）。 */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** 頁內連結 `#…` 對到的 id（先照原文，再照 slug；找不到是 null）。 */
export function anchorTarget(root: ParentNode, href: string): Element | null {
  if (!href.startsWith("#") || href.length < 2) return null;
  let frag = href.slice(1);
  try {
    frag = decodeURIComponent(frag);
  } catch {
    // 不合法的 % 編碼照原文找
  }
  const els = [...root.querySelectorAll("[id]")];
  for (const id of [frag, slugify(frag)]) {
    const el = els.find((e) => e.id === ANCHOR + id);
    if (el) return el;
  }
  return null;
}

let parser: MarkdownIt | null = null;

/** 渲染外來的 Markdown 檔案（HTML 還沒清理，交給 `renderEmbedded` 處理）。 */
export function renderGfm(source: string): string {
  parser ??= markdownit("default", { html: true, linkify: true })
    .use(footnotes)
    .use(highlight)
    .use(alerts)
    .use(anchors)
    .use(cjkBreaks);
  const env: FootnoteEnv = {};
  return parser.render(source, env) + footnoteSection(parser, env);
}

/* ─── 註腳 ─── */

type FootnoteEnv = {
  /** 定義：標籤 → 原文 */
  fnDefs?: Map<string, string>;
  /** 有被引用的標籤，照第一次引用的順序（編號＝位置＋1） */
  fnOrder?: string[];
};

const FN_DEF = /^\[\^([^\]\s]+)\]:[ \t]?/;

function footnotes(md: MarkdownIt) {
  // 定義：`[^標籤]: 內容`，後面縮排的行（中間可以有空行）也是它的；要排在 reference 前面，不然會被當成連結定義
  md.block.ruler.before(
    "reference",
    "footnote_def",
    (state: StateBlock, startLine: number, endLine: number, silent: boolean) => {
      const start = state.bMarks[startLine] + state.tShift[startLine];
      if (state.sCount[startLine] - state.blkIndent >= 4) return false;
      const first = state.src.slice(start, state.eMarks[startLine]);
      const m = FN_DEF.exec(first);
      if (!m) return false;
      if (silent) return true;
      const lines = [first.slice(m[0].length)];
      let line = startLine + 1;
      for (; line < endLine; line++) {
        const text = state.src.slice(state.bMarks[line], state.eMarks[line]);
        if (!text.trim()) {
          // 空行：下一個非空行有縮排才繼續
          let next = line + 1;
          while (next < endLine && state.isEmpty(next)) next++;
          if (next < endLine && state.sCount[next] - state.blkIndent >= 2) {
            lines.push("");
            continue;
          }
          break;
        }
        if (state.sCount[line] - state.blkIndent >= 2) lines.push(text.replace(/^(?: {1,4}|\t)/, ""));
        else if (lines[lines.length - 1] !== "" && !FN_DEF.test(text.trim())) lines.push(text); // 段落延續
        else break;
      }
      const env = state.env as FootnoteEnv;
      env.fnDefs ??= new Map();
      const label = m[1].toLowerCase();
      if (!env.fnDefs.has(label)) env.fnDefs.set(label, lines.join("\n"));
      state.line = line;
      return true;
    },
    { alt: ["paragraph", "reference"] },
  );

  // 引用：`[^標籤]`（有定義才算）
  md.inline.ruler.after("image", "footnote_ref", (state: StateInline, silent: boolean) => {
    if (state.src.charCodeAt(state.pos) !== 0x5b /* [ */ || state.src.charCodeAt(state.pos + 1) !== 0x5e /* ^ */) return false;
    const m = /^\[\^([^\]\s]+)\]/.exec(state.src.slice(state.pos, state.posMax));
    const env = state.env as FootnoteEnv;
    const label = m?.[1].toLowerCase();
    if (!m || !label || !env.fnDefs?.has(label)) return false;
    if (!silent) {
      env.fnOrder ??= [];
      let n = env.fnOrder.indexOf(label);
      const first = n < 0;
      if (first) n = env.fnOrder.push(label) - 1;
      const token = state.push("footnote_ref", "", 0);
      token.meta = { n: n + 1, first };
    }
    state.pos += m[0].length;
    return true;
  });

  md.renderer.rules.footnote_ref = (tokens, idx) => {
    const { n, first } = tokens[idx].meta as { n: number; first: boolean };
    const id = first ? ` id="${ANCHOR}fnref-${n}"` : "";
    return `<sup class="md-fn-ref"><a href="#fn-${n}"${id}>${n}</a></sup>`;
  };
}

/** 所有被引用的註腳（註腳裡再引用的也照順序接在後面）；沒有就是空字串。 */
function footnoteSection(md: MarkdownIt, env: FootnoteEnv): string {
  const order = env.fnOrder;
  if (!order?.length) return "";
  const items: string[] = [];
  for (let i = 0; i < order.length; i++) {
    const back = ` <a href="#fnref-${i + 1}" class="md-fn-back" aria-label="Back to reference">↩</a>`;
    let body = md.render(env.fnDefs!.get(order[i]) ?? "", env).trim();
    // 返回連結放在最後一段的結尾
    body = /<\/p>$/.test(body) ? body.replace(/<\/p>$/, `${back}</p>`) : `${body}<p>${back.trim()}</p>`;
    items.push(`<li id="${ANCHOR}fn-${i + 1}">${body}</li>`);
  }
  return `<section class="md-footnotes"><ol>${items.join("")}</ol></section>\n`;
}

/* ─── 螢光筆 ==文字== ─── */

function highlight(md: MarkdownIt) {
  md.inline.ruler.before("emphasis", "mark", (state: StateInline, silent: boolean) => {
    const { pos, src } = state;
    if (src.charCodeAt(pos) !== 0x3d || src.charCodeAt(pos + 1) !== 0x3d) return false;
    if (pos > 0 && src.charCodeAt(pos - 1) === 0x3d) return false; // `===` 不算
    const m = /^==(?=[^\s=])([\s\S]*?[^\s=\\])==(?!=)/.exec(src.slice(pos, state.posMax));
    if (!m) return false;
    if (!silent) {
      const max = state.posMax;
      state.push("mark_open", "mark", 1).markup = "==";
      state.pos = pos + 2;
      state.posMax = pos + 2 + m[1].length;
      state.md.inline.tokenize(state);
      state.push("mark_close", "mark", -1).markup = "==";
      state.posMax = max;
    }
    state.pos = pos + m[0].length;
    return true;
  });
}

/* ─── 提示框 > [!NOTE] ─── */

/** GitHub 的五種；Obsidian 的種類對到其中一種（顏色），標題照它自己的名字。 */
const ALERT_KIND: Record<string, string> = {
  note: "note", info: "note", todo: "note", abstract: "note", summary: "note", tldr: "note", example: "note", quote: "note", cite: "note",
  tip: "tip", hint: "tip", success: "tip", check: "tip", done: "tip",
  important: "important",
  warning: "warning", question: "warning", help: "warning", faq: "warning", attention: "warning",
  caution: "caution", danger: "caution", error: "caution", failure: "caution", fail: "caution", missing: "caution", bug: "caution",
};

const ALERT = /^\[!([a-z]+)\]([+-]?)[ \t]*/i;

function alerts(md: MarkdownIt) {
  md.core.ruler.after("inline", "alerts", (state: StateCore) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length - 2; i++) {
      if (tokens[i].type !== "blockquote_open" || tokens[i + 1].type !== "paragraph_open") continue;
      const inline = tokens[i + 2];
      const children = inline.children ?? [];
      const head = children[0];
      const m = head?.type === "text" ? ALERT.exec(head.content) : null;
      const name = m?.[1].toLowerCase();
      if (!m || !name || !ALERT_KIND[name]) continue;
      // 標題：同一行標記後面的字（可以有行內格式），沒有就用種類名稱
      head.content = head.content.slice(m[0].length);
      const brk = children.findIndex((c) => c.type === "softbreak" || c.type === "hardbreak");
      const titleTokens = children.slice(0, brk < 0 ? children.length : brk);
      const rest = brk < 0 ? [] : children.slice(brk + 1);
      const custom = md.renderer.renderInline(titleTokens, md.options, state.env).trim();
      const title = custom || name[0].toUpperCase() + name.slice(1);
      const fold = m[2];
      const close = findClose(tokens, i);
      const open = tokens[i];
      open.attrJoin("class", `md-alert md-alert-${ALERT_KIND[name]}`);
      if (fold) {
        open.tag = tokens[close].tag = "details";
        if (fold === "+") open.attrSet("open", "");
      }
      const titleToken = new state.Token("html_block", "", 0);
      titleToken.content = fold
        ? `<summary class="md-alert-title">${title}</summary>\n`
        : `<p class="md-alert-title">${title}</p>\n`;
      if (rest.length) {
        inline.children = rest;
        inline.content = inline.content.replace(/^[^\n]*\n?/, "");
        tokens.splice(i + 1, 0, titleToken);
      } else {
        // 第一段只有標記：整段換成標題
        tokens.splice(i + 1, 3, titleToken);
      }
    }
  });
}

/** 和 `tokens[open]` 成對的關閉標記。 */
function findClose(tokens: Token[], open: number): number {
  let depth = 0;
  for (let j = open; j < tokens.length; j++) {
    depth += tokens[j].nesting;
    if (depth === 0) return j;
  }
  return tokens.length - 1;
}

/* ─── 標題 id ─── */

function anchors(md: MarkdownIt) {
  md.core.ruler.push("anchors", (state: StateCore) => {
    const used = new Map<string, number>();
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length - 1; i++) {
      if (tokens[i].type !== "heading_open") continue;
      const text = (tokens[i + 1].children ?? [])
        .filter((c) => c.type === "text" || c.type === "code_inline")
        .map((c) => c.content)
        .join("");
      const base = slugify(text) || "section";
      const n = used.get(base) ?? 0;
      used.set(base, n + 1);
      tokens[i].attrSet("id", ANCHOR + (n ? `${base}-${n}` : base));
    }
  });
}

/* ─── 中文斷行 ─── */

/** 中日文字與全形標點（韓文詞之間本來就有空格，不算） */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u;

function cjkBreaks(md: MarkdownIt) {
  md.core.ruler.push("cjk_breaks", (state: StateCore) => {
    for (const block of state.tokens) {
      const kids = block.children;
      if (!kids) continue;
      for (let i = 1; i < kids.length - 1; i++) {
        if (kids[i].type !== "softbreak") continue;
        const before = edgeText(kids, i, -1);
        const after = edgeText(kids, i, 1);
        if (before && after && CJK.test(before.slice(-1)) && CJK.test(after[0])) {
          kids[i].type = "text";
          kids[i].content = "";
        }
      }
    }
  });
}

/** 換行前（`dir` -1）或後（1）最近的文字，略過粗體、連結這類標記。 */
function edgeText(kids: Token[], at: number, dir: 1 | -1): string {
  for (let j = at + dir; j >= 0 && j < kids.length; j += dir) {
    const k = kids[j];
    if (k.type === "text" || k.type === "code_inline") {
      if (k.content) return k.content;
      continue;
    }
    if (k.nesting === 0) return ""; // 圖片、換行、HTML：不處理
  }
  return "";
}
