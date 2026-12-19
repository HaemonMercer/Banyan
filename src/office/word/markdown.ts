// Word 裡打 Markdown（Design/office-spec.md「Markdown：和卡片一樣」）：符號轉換、⌘Z 還原、貼上和複製。紙上只留下 Word 的格式。
import type { JSONContent } from "@tiptap/core";
import { closeHistory, undo } from "@tiptap/pm/history";
import { InputRule, inputRules } from "@tiptap/pm/inputrules";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { BOLD_STAR, BOLD_UNDERSCORE, ITALIC_STAR, ITALIC_UNDERSCORE, LINK, STRIKE } from "../../editor/extensions";
import { isMarkdown, jsonToMarkdown, markdownToJSON, tableCells } from "../../editor/markdown";
import { MD_TABLE } from "../../editor/tables";
import { bodyPpr, boxOf, CODE_RUN, isCode, isQuote, isRule, LINK_RUN, listOf, MONO, paint, splitAt, turn, type Kind } from "./blocks";
import { nested, toWord } from "./cards";
import { keepSect, pageAt } from "./cols";
import type { WordFile } from "./file";
import { bodyW, linkAttrs, rprOf } from "./schema";
import { changePara, changeRun, CODE_BG, withoutSect, type RunChange } from "./styles";
import { freshPr } from "./tableStyle";
import { hasSect } from "./write";

/** 行內程式碼的格式 */
export const isMono = (f: WordFile, rpr: string | null) => {
  const r = f.look.styles.runOf(rpr);
  return r.latin === MONO && r.hl?.toUpperCase() === CODE_BG;
};

/** 這個範圍裡有看不懂的東西、或修訂刪掉的字：不轉換 */
function fixed(doc: PMNode, from: number, to: number): boolean {
  let hit = false;
  doc.nodesBetween(from, to, (n) => void (hit ||= ["raw", "cite", "image"].includes(n.type.name) || n.marks.some((m) => m.type.name === "del")));
  return hit;
}

/** 先做 tr，再做 cmd，合成一步 */
function then(state: EditorState, tr: Transaction, cmd: Command): Transaction | null {
  let out: Transaction | null = null;
  cmd(state.apply(tr), (t) => (out = t));
  if (!out) return null;
  const more = out as Transaction;
  more.steps.forEach((s) => tr.step(s));
  if (more.storedMarksSet) tr.setStoredMarks(more.storedMarks);
  return tr;
}

export function rules(f: WordFile): Plugin {
  const { styles } = f.look;
  /** 段落開頭的符號 */
  const block = (re: RegExp, kind: (m: RegExpMatchArray) => Kind, o: (m: RegExpMatchArray) => { start?: number; done?: boolean } = () => ({}), inList = false) =>
    new InputRule(re, (state, m, start, end) => {
      const n = state.selection.$from.parent;
      if (n.type.name !== "paragraph" || isCode(styles, n) || fixed(state.doc, start, end) || (!inList && listOf(f, n.attrs.ppr))) return null;
      return then(state, closeHistory(state.tr).delete(start, end), turn(f, kind(m), o(m)));
    });
  /** 行內的符號：m[1] 是整個，m[2] 是裡面的字 */
  const inline = (re: RegExp, act: (tr: Transaction, a: number, b: number, m: RegExpMatchArray) => boolean | void, span = (m: RegExpMatchArray) => [(m[1].length - m[2].length) / 2, m[2].length]) =>
    new InputRule(re, (state, m, start, end) => {
      const { $from } = state.selection;
      const marks = state.storedMarks ?? $from.marks();
      const [open, size] = span(m);
      const a = start + open;
      const b = a + size;
      if (b > end || isCode(styles, $from.parent) || isMono(f, rprOf(marks)) || fixed(state.doc, start, end)) return null;
      const tr = closeHistory(state.tr).delete(b, end);
      if (act(tr, a, b, m) === false) return null;
      return tr.delete(start, a).setStoredMarks(marks);
    });
  const look = (re: RegExp, c: RunChange) => inline(re, (tr, a, b) => paint(tr, f, a, b, c));
  return inputRules({
    rules: [
      block(/^(#{1,6})\s$/, (m) => `h${Math.min(3, m[1].length)}` as Kind),
      block(/^[-*+]\s$/, () => "bullet"),
      block(/^(\d{1,9})[.)]\s$/, () => "number", (m) => ({ start: Number(m[1]) })),
      // 「- [ ] 」：先變成清單，再變成待辦
      block(/^\[([ xX]?)\]\s$/, () => "todo", (m) => ({ done: /x/i.test(m[1]) }), true),
      block(/^>\s$/, () => "quote"),
      look(BOLD_STAR, { b: true }),
      look(BOLD_UNDERSCORE, { b: true }),
      look(ITALIC_STAR, { i: true }),
      look(ITALIC_UNDERSCORE, { i: true }),
      look(STRIKE, { strike: true }),
      look(/(?<!`)(`([^`]+)`)$/, CODE_RUN),
      inline(LINK, (tr, a, b, m) => link(tr, f, a, b, m[2]), (m) => [1, m[1].length]),
    ],
  });
}

/** 加上連結；網址不能用是 false */
function link(tr: Transaction, f: WordFile, from: number, to: number, url: string): boolean {
  const attrs = linkAttrs(url);
  if (!attrs) return false;
  tr.addMark(from, to, f.schema.marks.link.create(attrs));
  paint(tr, f, from, to, LINK_RUN);
  return true;
}

/** 剛轉換完的 ⌘Z：變回打的符號（轉換自己是一步），再補上最後打的那個字 */
export const undoRule: Command = (state, dispatch, view) => {
  const plugin = state.plugins.find((p) => (p.spec as { isInputRules?: boolean }).isInputRules);
  const last = plugin?.getState(state) as { text: string } | null | undefined;
  if (!last || !undo(state)) return false;
  if (!dispatch || !view) return true;
  undo(state, dispatch);
  if (last.text) view.dispatch(view.state.tr.insertText(last.text).scrollIntoView());
  return true;
};

/** 這一段變成分隔線，後面接一段內文 */
export const makeRule = (f: WordFile): Command => (state, dispatch) => {
  const { $from } = state.selection;
  const n = $from.parent;
  if (n.type.name !== "paragraph") return false;
  if (!dispatch) return true;
  const { styles } = f.look;
  const at = $from.before();
  const tr = closeHistory(state.tr).delete($from.start(), $from.end());
  if (!splitAt(tr, f, bodyPpr(f, n))) return false;
  const line = tr.doc.nodeAt(at)!;
  tr.setNodeAttribute(at, "ppr", changePara(styles, bodyPpr(f, line), { rule: true }));
  dispatch(tr.setStoredMarks([]).scrollIntoView());
  return true;
};

/** 打完 --- 或 ``` 按 Enter */
export const enterMark = (f: WordFile): Command => (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const n = $from.parent;
  if (!empty || n.type.name !== "paragraph" || $from.parentOffset !== n.content.size || isCode(f.look.styles, n) || fixed(state.doc, $from.start(), $from.end())) return false;
  const text = n.textBetween(0, n.content.size, undefined, "\ufffc");
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(text)) return makeRule(f)(state, dispatch, view);
  if (!/^```[\w+-]*$/.test(text)) return false;
  const tr = then(state, closeHistory(state.tr).delete($from.start(), $from.end()), turn(f, "code"));
  if (tr) dispatch?.(tr.scrollIntoView());
  return !!tr;
};

/** 在標題、引用、清單、待辦的開頭按 ⌫：先變回內文；前面是分隔線就拿掉那條線 */
export const leaveBlock = (f: WordFile): Command => (state, dispatch, view) => {
  const { empty, $from } = state.selection;
  const n = $from.parent;
  if (!empty || n.type.name !== "paragraph") return false;
  const { styles } = f.look;
  const box = boxOf(n);
  if (box && $from.parentOffset <= box.at + 2) return turn(f, "text")(state, dispatch, view);
  if ($from.parentOffset) return false;
  if (listOf(f, n.attrs.ppr) || styles.heading(n.attrs.ppr) || isQuote(styles, n) || isRule(styles, n) || (isCode(styles, n) && !n.content.size)) return turn(f, "text")(state, dispatch, view);
  const at = $from.before();
  const line = state.doc.resolve(at).nodeBefore;
  if (line?.type.name !== "paragraph" || !isRule(styles, line) || hasSect(line)) return false;
  dispatch?.(state.tr.delete(at - line.nodeSize, at).scrollIntoView());
  return true;
};

/** 空的程式碼段落：接著打的字用等寬字 */
export const monoPlugin = (f: WordFile) =>
  new Plugin({
    appendTransaction: (_, __, state) => {
      const { $from, empty } = state.selection;
      const n = $from.parent;
      if (!empty || n.type.name !== "paragraph" || n.content.size || !isCode(f.look.styles, n) || rprOf(state.storedMarks ?? [])) return null;
      return state.tr.setStoredMarks([state.schema.marks.r.create({ rpr: changeRun(f.look.styles, null, { font: MONO })! })]);
    },
  });

// ---------- 貼上、複製 ----------

/** 把段落放到游標的地方 */
export function putBlocks(state: EditorState, f: WordFile, nodes: PMNode[]): Transaction {
  const tr = state.tr.deleteSelection();
  // 只有一段一般的字：接在游標後面
  if (nodes.length === 1 && !nodes[0].attrs.ppr) return tr.replaceSelection(new Slice(Fragment.from(nodes[0].content), 0, 0)).scrollIntoView();
  let { $from } = tr.selection;
  const n = $from.parent;
  if ($from.parentOffset && $from.parentOffset < n.content.size) {
    splitAt(tr, f, n.attrs.ppr);
    $from = tr.selection.$from;
  }
  const cur = $from.parent;
  const [a, z] = !cur.content.size ? [$from.before(), $from.after()] : $from.parentOffset ? [$from.after(), $from.after()] : [$from.before(), $from.before()];
  const last = nodes[nodes.length - 1];
  // 分節的記號要留在最後一段上
  const move = hasSect(cur) && (!cur.content.size || a === $from.after());
  const all = move ? [...nodes.slice(0, -1), last.type.create({ ...last.attrs, ppr: keepSect(cur, last.attrs.ppr) }, last.content)] : nodes;
  if (move && cur.content.size) tr.setNodeAttribute($from.before(), "ppr", withoutSect(f.look.styles, cur.attrs.ppr));
  tr.replaceWith(a, z, all);
  const end = a + all.reduce((s, k) => s + k.nodeSize, 0) - 1;
  return tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView();
}

/** Markdown → 段落；表格變成真的 Word 表格（游標已經在表格裡的話，一列一段） */
export async function markdownBlocks(f: WordFile, doc: PMNode, at: number, text: string): Promise<PMNode[]> {
  const { paragraph, table, table_row, table_cell } = f.schema.nodes;
  const $at = doc.resolve(at);
  let inTable = false;
  for (let d = $at.depth; d > 0; d--) inTable ||= $at.node(d).type === table;
  const page = pageAt(doc, at);
  const word = (list: JSONContent[]) => toWord(f, list, page, { picture: async () => null, cardName: () => "", mediaName: () => "" });
  const out: PMNode[] = [];
  for (const b of markdownToJSON(text, !inTable).content ?? []) {
    if (b.type !== MD_TABLE) {
      out.push(...(await word([b])));
      continue;
    }
    const rows = tableCells(b);
    if (!rows.some((r) => r.some((c) => c.length))) continue;
    const cols = Math.max(...rows.map((r) => r.length));
    const w = Math.floor(bodyW(page) / cols);
    const made: PMNode[] = [];
    for (const r of rows) {
      const cells: PMNode[] = [];
      for (let i = 0; i < cols; i++) cells.push(table_cell.create({ colwidth: [w] }, r[i]?.length ? await word([{ type: "paragraph", content: r[i] }]) : paragraph.create()));
      made.push(table_row.create(null, cells));
    }
    // 兩個表格之間、檔案最後都要有一段，不然 Word 會把表格黏在一起
    out.push(table.create({ pr: freshPr(f, doc) }, made), paragraph.create());
  }
  return out;
}

/** 貼上文字：程式碼裡照原樣；選了字貼網址變連結；Markdown 轉成排版。不歸這裡管的是 false */
export function pasteText(v: EditorView, f: WordFile, data: DataTransfer): boolean {
  const text = data.getData("text/plain");
  const html = data.getData("text/html");
  const { state } = v;
  const { $from, $to, from, to, empty } = state.selection;
  if (!text || $from.parent.type.name !== "paragraph") return false;
  if (isCode(f.look.styles, $from.parent) && $from.sameParent($to)) {
    const r = f.schema.marks.r.create({ rpr: changeRun(f.look.styles, null, { font: MONO })! });
    const row = text.replace(/\r\n?/g, "\n").split("\n").flatMap((t, i) => [...(i ? [f.schema.nodes.br.create(null, undefined, [r])] : []), ...(t ? [f.schema.text(t, [r])] : [])]);
    v.dispatch(state.tr.replaceSelection(new Slice(Fragment.from(row), 0, 0)).scrollIntoView());
    return true;
  }
  if (!empty && $from.sameParent($to) && /^(https?:\/\/|mailto:)\S+$/i.test(text.trim())) {
    const tr = state.tr;
    if (!link(tr, f, from, to, text)) return false;
    v.dispatch(tr.setSelection(TextSelection.create(tr.doc, to)).setStoredMarks([]));
    return true;
  }
  // 卡片複製出來的也帶著 Markdown；Word 自己的照原本的格式貼
  const card = /data-pm-slice/.test(html) && !/data-ppr|wd-/.test(html);
  if ((html && !card) || !isMarkdown(text)) return false;
  void markdownBlocks(f, state.doc, from, text).then((nodes) => {
    if (nodes.length && !v.isDestroyed) v.dispatch(putBlocks(v.state, f, nodes));
  });
  return true;
}

/** 複製：純文字的那一份是 Markdown */
export function copyText(f: WordFile, slice: Slice): string {
  const blocks: PMNode[] = [];
  const walk = (list: Fragment) => {
    if (list.firstChild?.isInline) return void blocks.push(f.schema.nodes.paragraph.create(null, list));
    list.forEach((n) => (n.type.name === "section" || n.type.name === "frame" ? walk(n.content) : blocks.push(n)));
  };
  // 選了幾格：複製出來的是表格的列
  const rows = slice.content.firstChild?.type.name === "table_row";
  walk(rows ? Fragment.from(f.schema.nodes.table.create(null, slice.content)) : slice.content);
  return jsonToMarkdown({ type: "doc", content: nested(f, blocks) }).trim();
}
