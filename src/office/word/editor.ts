// Word 的編輯器：按鍵、清單編號與表格的樣子、改格式的動作。
/// <reference lib="es2022.intl" />
import { baseKeymap, chainCommands, createParagraphNear, deleteSelection, joinBackward, joinForward, newlineInCode, selectNodeBackward, selectNodeForward } from "@tiptap/pm/commands";
import { history, isHistoryTransaction, redo, undo } from "@tiptap/pm/history";
import { keymap } from "@tiptap/pm/keymap";
import type { Mark, Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { CellSelection, cellAround, goToNextCell, nextCell, TableMap } from "@tiptap/pm/tables";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { TextState } from "../ui";
import { bodyPpr, boxOf, CODE_RUN, doneRun, isCode, isQuote, isRule, listOf, paint, paras, splitAt, todoInd, todoLevel, turn } from "./blocks";
import { attr, child, els } from "../xml";
import { citePlugin, eraseCite } from "./cite";
import { PLAIN, trackedJoin } from "./changes";
import { rowH } from "./tableEdit";
import type { WordFile } from "./file";
import { enterMark, isMono, leaveBlock, monoPlugin, rules, undoRule } from "./markdown";
import { colW, keepSect, pageAt, regionsOf } from "./cols";
import { bodyW, pageOfSection, rprOf } from "./schema";
import { border, changePara, changeRun, formatNumber, runCss, shadeOf, withoutSect, type ParaChange, type RunChange } from "./styles";
import { addRow, cellPlugin, freshPr, repeats } from "./tableStyle";
import { hasSect } from "./write";


// ---------- 清單編號、表格的樣子 ----------

/** 每個段落前面的編號，和表格每一格的框線、底色 */
export function looks(doc: PMNode, f: WordFile): Decoration[] {
  const out: Decoration[] = [];
  const { styles } = f.look;
  // 多欄的列：排成一長條，每一段只有一欄寬（flow.ts 算好再移過去）
  regionsOf(doc).forEach((list, row) => {
    if (!list) return;
    const s = doc.child(row);
    const page = pageOfSection(s);
    let pos = doc.resolve(0).posAtIndex(row);
    out.push(Decoration.node(pos, pos + s.nodeSize, { class: "wd-flow" }));
    pos++;
    s.forEach((n, o, k) => {
      const r = list.find((x) => k >= x.from && k < x.to)!;
      if (r.cols.n > 1) out.push(Decoration.node(pos + o, pos + o + n.nodeSize, { style: `--out:${bodyW(page) - colW(page, r.cols)}px` }));
    });
  });
  const counts = new Map<string, number[]>();
  let prev: { style?: string; contextual?: boolean; pos: number; node: PMNode } | null = null;
  doc.descendants((n, pos) => {
    if (n.type.name === "table") {
      tableLook(n, f).forEach(({ style }, at) => style && out.push(Decoration.node(pos + 1 + at, pos + 1 + at + n.nodeAt(at)!.nodeSize, { style })));
      const w = tableCss(n, f);
      // 每頁重複標題列：瀏覽器分欄時會自己重複表頭
      const rep = n.childCount > 1 && repeats(n.firstChild!);
      out.push(Decoration.node(pos, pos + n.nodeSize, { style: w, ...(rep && { class: "wd-rep" }) }));
      n.forEach((r, o, y) => {
        const h = rowH(r);
        const head = rep && !y;
        if (h || head) out.push(Decoration.node(pos + 1 + o, pos + 1 + o + r.nodeSize, { ...(h && { style: `height:${h}px` }), ...(head && { class: "wd-rep-head" }) }));
      });
      prev = null;
      return true;
    }
    if (n.type.name !== "paragraph") return n.type.name !== "opaque";
    const { p } = styles.paraOf(n.attrs.ppr);
    let css = "";
    const box = boxOf(n);
    if (box) out.push(Decoration.inline(pos + 1 + box.at, pos + 2 + box.at, { class: "wd-todo" }));
    if (p.num && p.num !== "0") {
      const lvl = p.lvl ?? 0;
      const l = f.numbering.level(p.num, lvl);
      if (l) {
        const c = counts.get(p.num) ?? [];
        c.length = Math.max(c.length, lvl + 1);
        for (let i = 0; i < lvl; i++) c[i] ??= f.numbering.level(p.num, i)?.start ?? 1;
        c[lvl] = c[lvl] === undefined ? l.start : c[lvl] + 1;
        c.length = lvl + 1;
        counts.set(p.num, c);
        const label = l.fmt === "bullet" ? bullet(l.text) : l.text.replace(/%(\d)/g, (_, k) => formatNumber(c[Number(k) - 1] ?? 1, f.numbering.level(p.num, Number(k) - 1)?.fmt ?? "decimal"));
        const own = styles.readPara(styles.bit(n.attrs.ppr));
        const left = own.left ?? l.left ?? p.left ?? 0;
        const first = own.first ?? l.first ?? p.first ?? 0;
        css = `margin-left:${left}pt;text-indent:${first}pt;--hang:${Math.max(0, -first)}pt`;
        out.push(Decoration.node(pos, pos + n.nodeSize, { class: "wd-num", "data-num": label }));
      }
    }
    // 同一種樣式的段落之間不留間距
    if (prev && p.contextual && prev.style === p.style && prev.pos + prev.node.nodeSize === pos) {
      css += ";margin-top:0";
      if (prev.contextual) out.push(Decoration.node(prev.pos, pos, { style: "margin-bottom:0" }));
    }
    // 空的段落：高度照段落記號的字級
    if (!n.childCount) {
      const mark = child(styles.bit(n.attrs.ppr), "w:rPr");
      if (mark) css += `;${runCss({ size: styles.readRun(mark).size })}`;
    }
    if (css) out.push(Decoration.node(pos, pos + n.nodeSize, { style: css }));
    prev = { style: p.style, contextual: p.contextual, pos, node: n };
    return false;
  });
  return out;
}
/** Symbol、Wingdings 字型的符號在別的字型裡看不到，換成長得像的 */
const bullet = (t: string) => t.replace(/[-]/g, (c) => ({ "": "•", "": "▪", "": "■", "": "➢", "": "✓", "": "❖", "": "●", "": "◆" })[c] ?? "•").replace(/^o$/, "◦");

function tableStyles(n: PMNode, f: WordFile) {
  const pr = f.look.styles.bit(n.attrs.pr);
  const chain = [];
  for (let id = attr(child(pr, "w:tblStyle"), "w:val"), i = 0; id && i < 10; i++) {
    const s = f.look.styles.list.get(id);
    if (!s) break;
    chain.unshift(s.el);
    id = s.based;
  }
  return { pr, chain };
}

function tableCss(n: PMNode, f: WordFile): string {
  const { pr } = tableStyles(n, f);
  const widths = colWidths(n);
  const tw = child(pr, "w:tblW");
  const pct = attr(tw, "w:type") === "pct" ? Number(attr(tw, "w:w")?.replace("%", "")) / (attr(tw, "w:w")?.includes("%") ? 1 : 50) : 0;
  const jc = attr(child(pr, "w:jc"), "w:val");
  const ind = Number(attr(child(pr, "w:tblInd"), "w:w") ?? 0) / 15;
  const all = "(100% - var(--out, 0px))";
  const w = pct ? `${all} * ${pct / 100}` : `${widths.reduce((a, b) => a + b, 0)}px`;
  const left = jc === "center" ? `max(0px, calc((${all} - ${w}) / 2))` : jc === "right" || jc === "end" ? `max(0px, calc(${all} - ${w}))` : `${ind}px`;
  return `width:calc(${w});margin-left:${left}`;
}
function colWidths(n: PMNode): number[] {
  const out: number[] = [];
  n.firstChild?.forEach((c) => out.push(...((c.attrs.colwidth as number[] | null) ?? Array(c.attrs.colspan as number).fill(100))));
  return out;
}

/** 一格的 CSS，和框線、底色 */
interface CellStyle {
  style: string;
  b: Record<string, string | undefined>;
  shade?: string;
  /** 內距：上右下左 */
  pad: number[];
  va: "t" | "ctr" | "b";
}
const looked = new WeakMap<PMNode, Map<number, CellStyle>>();
/** 每一格的樣子；key 是格子在表格裡的位置 */
export function tableLook(n: PMNode, f: WordFile): Map<number, CellStyle> {
  const had = looked.get(n);
  if (had) return had;
  const out = new Map<number, CellStyle>();
  const { pr, chain } = tableStyles(n, f);
  const look = child(pr, "w:tblLook");
  const bits = parseInt(attr(look, "w:val") ?? "04A0", 16);
  const flag = (k: string, bit: number) => (attr(look, k) !== undefined ? ["1", "true"].includes(attr(look, k)!) : !!(bits & bit));
  const on = { firstRow: flag("w:firstRow", 0x20), lastRow: flag("w:lastRow", 0x40), firstCol: flag("w:firstColumn", 0x80), lastCol: flag("w:lastColumn", 0x100), band: !flag("w:noHBand", 0x200) };
  const base = [...chain.map((s) => child(child(s, "w:tblPr"), "w:tblBorders")), child(pr, "w:tblBorders")];
  const side = (k: string) => base.reduce<string | undefined>((v, b) => border(child(b, `w:${k}`)) ?? v, undefined);
  const edge = { top: side("top"), left: side("left") ?? side("start"), bottom: side("bottom"), right: side("right") ?? side("end"), h: side("insideH"), v: side("insideV") };
  const mar = [...chain.map((s) => child(child(s, "w:tblPr"), "w:tblCellMar")), child(pr, "w:tblCellMar")].filter(Boolean).pop();
  const pad = (k: string, d: number) => Number(attr(child(mar, `w:${k}`), "w:w") ?? d) / 15;
  const rows = n.childCount;
  n.forEach((r, ro, y) => {
    r.forEach((c, co, x) => {
      const lastRow = y + (c.attrs.rowspan as number) >= rows;
      const lastCol = x === r.childCount - 1;
      const b: Record<string, string | undefined> = { top: y ? edge.h : edge.top, bottom: lastRow ? edge.bottom : edge.h, left: x ? edge.v : edge.left, right: lastCol ? edge.right : edge.v };
      let shade: string | undefined;
      let text = "";
      const band = on.band ? ((y - (on.firstRow ? 1 : 0)) % 2 === 0 ? "band1Horz" : "band2Horz") : "";
      const parts = [band, on.firstCol && !x && "firstCol", on.lastCol && lastCol && "lastCol", on.lastRow && lastRow && "lastRow", on.firstRow && !y && "firstRow"].filter(Boolean);
      for (const s of chain) {
        shade = shadeOf(child(s, "w:tcPr")) ?? shade;
        for (const p of parts) {
          const t = els(s, "w:tblStylePr").find((k) => attr(k, "w:type") === p);
          if (!t) continue;
          const tc = child(t, "w:tcPr");
          shade = shadeOf(tc) ?? shade;
          for (const k of ["top", "bottom", "left", "right"]) b[k] = border(child(child(tc, "w:tcBorders"), `w:${k}`)) ?? b[k];
          text += `;${runCss(f.look.styles.readRun(child(t, "w:rPr")))}`;
        }
      }
      const own = f.look.styles.bit(c.attrs.pr);
      const tb = child(own, "w:tcBorders");
      for (const k of ["top", "bottom", "left", "right"]) b[k] = border(child(tb, `w:${k}`)) ?? b[k];
      shade = shadeOf(own) ?? shade;
      const va = attr(child(own, "w:vAlign"), "w:val");
      const tm = child(own, "w:tcMar");
      const side = (k: string, d: number, alias = "") => {
        const w = attr(child(tm, `w:${k}`) ?? child(tm, `w:${alias}`), "w:w");
        return w === undefined ? pad(k, d) : Number(w) / 15;
      };
      const pads = [side("top", 0), side("right", 108, "end"), side("bottom", 0), side("left", 108, "start")];
      const cw = c.attrs.colwidth as number[] | null;
      out.set(
        ro + 1 + co,
        { b, shade, pad: pads, va: va === "center" ? "ctr" : va === "bottom" ? "b" : "t", style: [`padding:${pads.map((n) => `${n}px`).join(" ")}`, cw && `width:${cw.reduce((p, q) => p + q, 0)}px`, ...Object.entries(b).map(([k, v]) => v && `border-${k}:${v}`), shade && `background:${shade}`,
        // 縮放後相鄰兩格的底色中間會露出一條縫
        shade && !lastCol && (b.right ?? "none") === "none" && `box-shadow:0.6px 0 0 ${shade}`, va && `vertical-align:${va === "center" ? "middle" : va}`, text.slice(1)].filter(Boolean).join(";") },
      );
    });
  });
  looked.set(n, out);
  return out;
}

const lookKey = new PluginKey<DecorationSet>("wdLook");
export const lookPlugin = (f: WordFile) =>
  new Plugin<DecorationSet>({
    key: lookKey,
    state: {
      init: (_, s) => DecorationSet.create(s.doc, looks(s.doc, f)),
      apply: (tr, old) => (tr.docChanged ? DecorationSet.create(tr.doc, looks(tr.doc, f)) : old),
    },
    props: { decorations: (s) => lookKey.getState(s) },
  });

// ---------- 動作 ----------

/** 改選取的文字；沒有選取時，之後打的字用新的格式 */
export const setRun = (f: WordFile, c: RunChange): Command => (state, dispatch) => {
  if (!dispatch) return true;
  const { r } = state.schema.marks;
  const tr = state.tr;
  const { empty, ranges } = state.selection;
  if (empty) {
    const marks = state.storedMarks ?? state.selection.$from.marks();
    const next = changeRun(f.look.styles, rprOf(marks), c);
    const rest = marks.filter((m) => m.type !== r);
    dispatch(tr.setStoredMarks(next ? r.create({ rpr: next }).addToSet(rest) : rest));
    return true;
  }
  for (const { $from, $to } of ranges) paint(tr, f, $from.pos, $to.pos, c);
  dispatch(tr);
  return true;
};

export const setPara = (f: WordFile, c: ParaChange): Command => (state, dispatch) => {
  const list = paras(state);
  if (!list.length) return false;
  if (dispatch) {
    const tr = state.tr;
    for (const { n, pos } of list) tr.setNodeMarkup(pos, undefined, { ...n.attrs, ppr: changePara(f.look.styles, n.attrs.ppr, c) });
    dispatch(tr.setStoredMarks(state.storedMarks));
  }
  return true;
};

export const setList = (f: WordFile, want: "bullet" | "number" | null): Command => (want ? turn(f, want) : setPara(f, { num: null }));

/** 清單、待辦往裡或往外一層 */
const shiftLevel = (f: WordFile, by: number): Command => (state, dispatch) => {
  const { styles } = f.look;
  const list = paras(state).filter(({ n }) => listOf(f, n.attrs.ppr) || boxOf(n));
  if (!list.length) return false;
  if (dispatch) {
    const tr = state.tr;
    for (const { n, pos } of list) {
      const { p } = styles.paraOf(n.attrs.ppr);
      const isList = !!listOf(f, n.attrs.ppr);
      const lvl = Math.min(8, Math.max(0, (isList ? (p.lvl ?? 0) : todoLevel(styles, n)) + by));
      if (!isList) tr.setNodeAttribute(pos, "ppr", changePara(styles, n.attrs.ppr, { ind: todoInd(lvl) }));
      else if (f.numbering.level(p.num, lvl)) tr.setNodeMarkup(pos, undefined, { ...n.attrs, ppr: changePara(styles, n.attrs.ppr, { num: { id: p.num!, lvl } }) });
    }
    dispatch(tr);
  }
  return true;
};

/** Enter：分成兩段。標題後面接內文；空的清單項目、待辦、引用離開；程式碼裡是換行 */
const split = (f: WordFile): Command => (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  const n = $from.parent;
  const { styles } = f.look;
  if (n.type.name !== "paragraph") return false;
  const box = boxOf(n);
  if (empty && (box ? n.content.size <= box.at + 2 : !n.content.size && (listOf(f, n.attrs.ppr) || isQuote(styles, n)))) return turn(f, "text")(state, dispatch, view);
  if (isCode(styles, n)) {
    const last = n.lastChild;
    const leave = empty && $from.parentOffset === n.content.size && last?.type.name === "br" && !last.attrs.kind;
    if (!dispatch) return true;
    if (!leave) return dispatch(state.tr.replaceSelectionWith(state.schema.nodes.br.create(), true).scrollIntoView()), true;
    const tr = state.tr.delete($from.pos - 1, $from.pos);
    if (splitAt(tr, f, bodyPpr(f, n))) dispatch(tr.setStoredMarks([]).scrollIntoView());
    return true;
  }
  if (!dispatch) return true;
  const tr = state.tr.deleteSelection();
  const $p = tr.selection.$from;
  const marks = state.storedMarks ?? $p.marks();
  const cur = $p.parent;
  const here = boxOf(cur);
  // 游標在方框前面：整個待辦往下推
  const todo = here && $p.parentOffset >= here.at + 2 ? here : null;
  const next = styles.list.get(styles.paraOf(cur.attrs.ppr).p.style ?? "")?.next;
  const atEnd = $p.parentOffset === cur.content.size && $p.parentOffset > 0;
  const change = atEnd && !isQuote(styles, cur) && !!next && next !== styles.paraOf(cur.attrs.ppr).p.style;
  const ppr = withoutBreak(cur.attrs.ppr, f);
  if (!splitAt(tr, f, isRule(styles, cur) ? bodyPpr(f, cur) : change ? changePara(styles, ppr, { style: next }) : ppr)) return false;
  if (todo) {
    const { $from: $n } = tr.selection;
    const end = $n.end();
    // 打勾的樣子不帶到下一項
    if (todo.done && $n.pos < end) paint(tr, f, $n.pos, end, (r) => doneRun(styles, r, false));
    tr.insert($n.start(), state.schema.text("☐ "));
    tr.setStoredMarks(todo.done ? [] : marks);
  } else if (!change) tr.ensureMarks(marks);
  dispatch(tr.scrollIntoView());
  return true;
};
const withoutBreak = (ppr: string | null, f: WordFile) => (f.look.styles.readPara(f.look.styles.bit(ppr)).breakBefore ? changePara(f.look.styles, ppr, { breakBefore: false }) : ppr);

/** 換頁、換欄：從游標的地方開始新的一頁或一欄 */
export const pageBreak = (f: WordFile, kind: "page" | "column" = "page"): Command => (state, dispatch, view) => {
  for (let d = state.selection.$from.depth; d > 0; d--) if (state.selection.$from.node(d).type.name === "table") return false;
  if (!dispatch || !view) return true;
  dispatch(state.tr.replaceSelectionWith(state.schema.nodes.br.create({ kind }), false));
  return split(f)(view.state, view.dispatch, view);
};

export function insertTable(f: WordFile): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    const { paragraph, table, table_row, table_cell } = state.schema.nodes;
    if ($from.depth !== 2) return false; // 表格裡不再放表格
    if (!dispatch) return true;
    const page = pageAt(state.doc, $from.pos);
    const w = Math.floor(bodyW(page) / 3);
    const t = table.create({ pr: freshPr(f, state.doc) }, [0, 1, 2].map(() => table_row.create(null, [0, 1, 2].map(() => table_cell.create({ colwidth: [w] }, paragraph.create())))));
    dispatch(putTable(f, state, t).scrollIntoView());
    return true;
  };
}

/**
 * 表格放在游標那一段的下一段，游標放進第一格。空的段落換成表格；
 * 游標在表格裡（格子裡不能再放表格）：放在那個表格後面
 */
/** 放進表格（或好幾段）；after 時游標在最後一個後面那一段，不然在表格的第一格 */
export function putTable(f: WordFile, state: EditorState, t: PMNode | PMNode[], after = false): Transaction {
  const list = Array.isArray(t) ? t : [t];
  const size = list.reduce((n, x) => n + x.nodeSize, 0);
  const { $from } = state.selection;
  const { paragraph } = state.schema.nodes;
  const end = (tr: Transaction, at: number) => tr.setSelection(TextSelection.near(tr.doc.resolve(after ? Math.min(tr.doc.content.size, at + size + 1) : at + 3)));
  if ($from.depth !== 2) {
    const after = $from.depth > 2 ? $from.after(2) : $from.pos;
    return end(state.tr.insert(after, [...list, paragraph.create()]), after);
  }
  const empty = !$from.parent.content.size;
  const at = empty ? $from.before() : $from.after();
  const tr = state.tr;
  // 分節的記號要在表格後面：空的段落留著當後面那一段，有字的就把記號移過去
  const sect = hasSect($from.parent);
  if (empty && sect) tr.insert(at, list);
  else {
    if (empty) tr.delete(at, $from.after());
    tr.insert(at, [...list, paragraph.create({ ppr: keepSect($from.parent) })]);
    if (sect) tr.setNodeAttribute($from.before(), "ppr", withoutSect(f.look.styles, $from.parent.attrs.ppr));
  }
  return end(tr, at);
}

/** 表格後面空的段落有分節的記號：⌫ 不刪掉它，游標回到表格裡 */
const keepBreak: Command = (state, dispatch) => {
  const { empty, $from } = state.selection;
  if (!empty || $from.depth !== 2 || $from.parent.content.size || !hasSect($from.parent)) return false;
  const before = state.doc.resolve($from.before());
  if (!before.nodeBefore || before.nodeBefore.type.name === "paragraph") return false;
  dispatch?.(state.tr.setSelection(Selection.near(before, -1)).scrollIntoView());
  return true;
};

/** 兩段接成一段（⌫、刪掉或換掉跨段的字）時，編輯器只留前一段的設定：後一段的分節記號要補回來 */
const sectPlugin = () =>
  new Plugin({
    appendTransaction: (trs, _, state) => {
      const tr = state.tr;
      trs.forEach((t, n) => {
        if (!t.docChanged || t.getMeta(PLAIN) || isHistoryTransaction(t)) return;
        t.steps.forEach((step, i) => {
          if (!(step instanceof ReplaceStep) || step.from === step.to) return;
          const [$a, $b] = [t.docs[i].resolve(step.from), t.docs[i].resolve(step.to)];
          if ($a.parent === $b.parent || $a.parent.type.name !== "paragraph" || !hasSect($b.parent)) return;
          let pos = t.mapping.slice(i).map(step.to);
          for (const later of trs.slice(n + 1)) pos = later.mapping.map(pos);
          const $p = tr.doc.resolve(pos);
          if ($p.depth === 2 && $p.parent.type.name === "paragraph" && !hasSect($p.parent)) tr.setNodeAttribute($p.before(), "ppr", keepSect($b.parent, $p.parent.attrs.ppr));
        });
      });
      return tr.docChanged ? tr : null;
    },
  });

/** 表格的 ↑↓：到上下那一格，最上最下就離開表格；從外面進去也是（瀏覽器會照順序跳到隔壁格） */
export const rowKey = (dir: 1 | -1): Command => (state, dispatch, view) => {
  const { $head, empty } = state.selection;
  if (!empty || !view || !$head.parent.isTextblock || !view.endOfTextblock(dir > 0 ? "down" : "up")) return false;
  const x = view.coordsAtPos($head.pos).left;
  const $cell = cellAround($head);
  /** 往 dir 的方向從哪裡開始找 */
  let from: number;
  const edge = (pos: number, size: number) => (dir > 0 ? pos + 1 : pos + size - 1);
  if ($cell) {
    // 格子裡還有別的段落：留給瀏覽器
    if ($head.index($cell.depth + 1) !== (dir > 0 ? $cell.nodeAfter!.childCount - 1 : 0)) return false;
    const $next = nextCell($cell, "vert", dir);
    from = $next ? edge($next.pos, $next.nodeAfter!.nodeSize) : dir > 0 ? $cell.after(-1) : $cell.before(-1);
  } else {
    const at = dir > 0 ? $head.after() : $head.before();
    const table = dir > 0 ? state.doc.resolve(at).nodeAfter : state.doc.resolve(at).nodeBefore;
    if (table?.type.name !== "table") return false;
    const map = TableMap.get(table);
    const start = dir > 0 ? at + 1 : at - table.nodeSize + 1;
    const cells = map.cellsInRect({ left: 0, right: map.width, top: dir > 0 ? 0 : map.height - 1, bottom: dir > 0 ? 1 : map.height });
    // 左右位置在哪一格
    const cell = cells.filter((c, i) => !i || view.coordsAtPos(start + c + 2).left <= x).pop()!;
    from = edge(start + cell, table.nodeAt(cell)!.nodeSize);
  }
  const sel = Selection.findFrom(state.doc.resolve(from), dir, true);
  if (!sel) return false;
  if (!dispatch) return true;
  // 留在差不多的左右位置
  const { $head: $to } = sel;
  const y = view.coordsAtPos($to.pos);
  let [best, least] = [$to.pos, Infinity];
  for (let p = $to.start(); p <= $to.end(); p++) {
    const c = view.coordsAtPos(p);
    if (c.top >= y.bottom || c.bottom <= y.top) continue;
    if (Math.abs(c.left - x) < least) [best, least] = [p, Math.abs(c.left - x)];
  }
  dispatch(state.tr.setSelection(TextSelection.create(state.doc, best)).scrollIntoView());
  return true;
};

/** 游標所在的詞 */
export function wordAt($p: ResolvedPos): [number, number] {
  const at = $p.parentOffset;
  const parts = [...new Intl.Segmenter("zh-Hant", { granularity: "word" }).segment($p.parent.textBetween(0, $p.parent.content.size, undefined, "\ufffc"))];
  const hit = parts.find((w) => at >= w.index && at < w.index + w.segment.length) ?? parts[parts.length - 1];
  return hit ? [$p.start() + hit.index, $p.start() + hit.index + hit.segment.length] : [$p.pos, $p.pos];
}

/** ⇧⌘S、⌘E */
const strike = (f: WordFile): Command => (s, d, v) => setRun(f, { strike: f.look.styles.runOf(rprOf(runMarks(s))).strike ? null : true })(s, d, v);
const mono = (f: WordFile): Command => (s, d, v) => isCode(f.look.styles, s.selection.$from.parent) || setRun(f, isMono(f, rprOf(runMarks(s))) ? { font: null, hl: null } : CODE_RUN)(s, d, v);

const toggle = (f: WordFile, k: "b" | "i" | "u"): Command => (s, d, v) => setRun(f, { [k]: !textState(s, f)[k] })(s, d, v);

/** 選了整個表格時按 ⌫ 或 Delete：刪掉整個表格（不然只會清掉格子的字）。同步的表格也可以這樣刪 */
export const dropWholeTable: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof CellSelection) || !sel.isRowSelection() || !sel.isColSelection()) return false;
  const $t = sel.$anchorCell;
  const depth = (() => {
    for (let d = $t.depth; d > 0; d--) if ($t.node(d).type.name === "table") return d;
    return -1;
  })();
  if (depth < 0) return false;
  const from = $t.before(depth);
  const to = $t.after(depth);
  if (dispatch) {
    // 分節裡只有這個表格：換成空的段落
    const tr = $t.node(depth - 1).childCount > 1 ? state.tr.delete(from, to) : state.tr.replaceWith(from, to, state.schema.nodes.paragraph.create());
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)))).scrollIntoView());
  }
  return true;
};

/** 分節最後是表格：後面補一個空的段落，游標才離得開表格（Word 也是這樣）。不算一步 ⌘Z */
export function tableTails(state: EditorState): Transaction | null {
  const ends: number[] = [];
  state.doc.forEach((sec, off) => void (sec.lastChild?.type.name === "table" && ends.push(off + sec.nodeSize - 1)));
  if (!ends.length) return null;
  const tr = state.tr;
  for (const at of ends.reverse()) tr.insert(at, state.schema.nodes.paragraph.create());
  return tr.setMeta("addToHistory", false);
}
const tailPlugin = () => new Plugin({ appendTransaction: (trs, _old, state) => (trs.some((t) => t.docChanged) ? tableTails(state) : null) });

export function plugins(f: WordFile, exit: () => void): Plugin[] {
  return [
    tailPlugin(),
    citePlugin(f),
    rules(f),
    keymap({
      "Mod-z": chainCommands(undoRule, undo),
      "Shift-Mod-z": redo,
      "Mod-y": redo,
      "Mod-b": toggle(f, "b"),
      "Mod-i": toggle(f, "i"),
      "Mod-u": toggle(f, "u"),
      "Shift-Mod-s": strike(f),
      "Mod-e": mono(f),
      Enter: chainCommands(enterMark(f), split(f)),
      "Shift-Enter": (s, d) => (d?.(s.tr.replaceSelectionWith(s.schema.nodes.br.create(), true).scrollIntoView()), true),
      "Mod-Enter": pageBreak(f),
      Tab: chainCommands(goToNextCell(1), addRow, shiftLevel(f, 1), (s, d) => (d?.(s.tr.replaceSelectionWith(s.schema.nodes.tab.create(), true).scrollIntoView()), true)),
      "Shift-Tab": chainCommands(goToNextCell(-1), shiftLevel(f, -1), () => true),
      Backspace: chainCommands(dropWholeTable, eraseCite(-1), leaveBlock(f), deleteSelection, trackedJoin(-1), keepBreak, joinBackward, selectNodeBackward),
      Delete: chainCommands(dropWholeTable, eraseCite(1), deleteSelection, trackedJoin(1), joinForward, selectNodeForward),
      ArrowDown: rowKey(1),
      ArrowUp: rowKey(-1),
      "Mod-s": () => true,
      Escape: () => (exit(), true),
    }),
    keymap({ ...baseKeymap, Enter: chainCommands(newlineInCode, createParagraphNear) }),
    cellPlugin(),
    history(),
    sectPlugin(),
    monoPlugin(f),
    lookPlugin(f),
  ];
}

/** 選到的第一個字、或接下來打的字的標記 */
function runMarks(s: EditorState): readonly Mark[] {
  const { $from, empty, from, to } = s.selection;
  let marks: readonly Mark[] | null = null;
  if (!empty) s.doc.nodesBetween(from, to, (n) => void (n.isText && (marks ??= n.marks)));
  return marks ?? s.storedMarks ?? $from.marks();
}

/** 游標所在文字現在的格式 */
export function textState(s: EditorState, f: WordFile): TextState & { style: string; line: number } {
  const ppr = (s.selection.$from.parent.attrs.ppr as string | null) ?? null;
  const { p, r } = f.look.styles.paraOf(ppr);
  const marks = runMarks(s);
  const own = { ...r, ...f.look.styles.runOf(rprOf(marks)) };
  return {
    b: !!own.b,
    i: !!own.i,
    u: !!own.u,
    size: own.size ?? 10,
    font: own.ea || own.latin || "",
    color: own.color || "#000000",
    align: { both: "justify", end: "right", start: "left" }[p.align ?? ""] ?? p.align ?? "left",
    list: listOf(f, ppr),
    style: p.style ?? f.look.styles.defaultPara,
    line: p.lineRule === "auto" || !p.lineRule ? (p.line ?? 1) : 0,
  };
}
