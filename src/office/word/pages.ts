// Word 的全螢幕分頁（Design/office-spec.md「全螢幕」）：紙往下一頁一頁排，分頁和白板上相同。
// 用看不見的編輯器照多欄排一次，量出每一頁從哪裡開始；畫面上的編輯器在那些地方插一段空白，把下一頁推到下一張紙。
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import type { Mapping } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";
import { looks as marksOf } from "./changes";
import { lookPlugin } from "./editor";
import type { WordFile } from "./file";
import { colW, gapOf, regionsOf, type Region } from "./cols";
import { place, type Slot, type Unit, type Zone } from "./flow";
import { bodyH, bodyW, PAGE_GAP, pageOfSection, type PageSetup } from "./schema";

export interface Cut {
  /** 第幾頁（從 0 開始） */
  page: number;
  pos: number;
  kind: "block" | "inline" | "row";
  cols: number;
  /** 離內文上緣多少 */
  y: number;
  /** 這一頁的開頭重複標題列 */
  head?: boolean;
}
export interface Flow {
  page: PageSetup;
  pages: number;
  /** 這一列第一張紙的上緣 */
  top: number;
  /** 這一列內容的開頭 */
  start: number;
  cuts: Cut[];
  /** 多欄的列：每一段在哪裡 */
  plan?: Plan;
}
/** 這一段（或它的一部分）在第幾頁的哪裡：從紙的左上角算 */
export interface Piece {
  /** 這一列的第幾個區塊 */
  k: number;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Plan {
  pieces: Piece[];
  /** 分隔線 */
  lines: { page: number; x: number; y: number; h: number }[];
  /** 跨欄的段落：底色和框線一欄畫一塊 */
  boxes: { page: number; x: number; y: number; w: number; h: number; css: Record<string, string> }[];
  /** 每一頁從哪裡開始 */
  turns: { page: number; pos: number }[];
  moves: { from: number; to: number; kind: "node" | "text" | "row" | "split"; x: number; y: number; top?: boolean }[];
}
/** 這個位置在這一列的第幾頁 */
export const pageIn = (f: Flow, pos: number) => [...f.cuts, ...(f.plan?.turns ?? [])].reduce((n, c) => (c.pos <= pos ? Math.max(n, c.page) : n), 0);

const topOf = (v: EditorView, c: Pick<Cut, "pos" | "kind">): number | null => {
  if (c.kind === "inline") return v.coordsAtPos(c.pos, 1).top;
  const d = v.nodeDOM(c.pos);
  return d instanceof HTMLElement ? (d.getClientRects()[0]?.top ?? null) : null;
};

export class Mirror {
  private host = document.createElement("div");
  private view: EditorView;
  private look: Plugin;
  private marks = new Plugin({ props: { decorations: (s) => marksOf(s.doc) } });
  constructor(
    f: WordFile,
    /** 紙往下排（全螢幕）；不然是往右排，而且只量多欄的列 */
    private down: boolean,
  ) {
    this.host.className = "wd-view wd-mirror";
    document.body.append(this.host);
    this.look = lookPlugin(f);
    this.view = new EditorView(this.host, { state: this.state(f.doc), editable: () => false, attributes: { class: "wd-body" } });
  }
  private state = (doc: PMNode) => EditorState.create({ doc, plugins: [this.look, this.marks] });

  measure(doc: PMNode): Flow[] {
    if (doc !== this.view.state.doc) this.view.updateState(this.state(doc));
    const v = this.view;
    const sections = [...v.dom.querySelectorAll<HTMLElement>(":scope > section")];
    const out: Flow[] = [];
    let top = 0;
    doc.forEach((s, offset, i) => {
      const dom = sections[i];
      const page = pageOfSection(s);
      const step = page.w + PAGE_GAP;
      const regions = regionsOf(doc)[i];
      if (regions) {
        const { plan, pages } = this.plan(dom, s, offset + 1, page, regions);
        out.push({ page, pages, top, start: offset + 1, cuts: [], plan });
        top += pages * (page.h + PAGE_GAP);
        return;
      }
      if (!this.down) return void out.push({ page, pages: 0, top, start: offset + 1, cuts: [] });
      const box = dom.getBoundingClientRect();
      const pages = Math.max(1, Math.round((dom.scrollWidth + step - bodyW(page)) / step));
      const at = (r: { left: number }) => Math.floor((r.left - box.left + step / 4) / step);
      const find = (parent: PMNode, start: number, n: number): (Omit<Cut, "page" | "y"> & { at?: number }) | null => {
        let pos = start;
        for (let k = 0; k < parent.childCount; k++) {
          const node = parent.child(k);
          const d = v.nodeDOM(pos);
          const rects = d instanceof HTMLElement ? [...d.getClientRects()] : [];
          const row = node.type.name === "table_row";
          const here = { pos, kind: row ? ("row" as const) : ("block" as const), cols: row ? node.childCount : 1 };
          if (rects.length) {
            if (at(rects[0]) >= n) return here;
            if (at(rects[rects.length - 1]) >= n) {
              if (node.isTextblock) {
                let a = pos + 1;
                let z = pos + node.nodeSize - 1;
                const end = z;
                while (a < z) {
                  const mid = (a + z) >> 1;
                  if (at(v.coordsAtPos(mid, 1)) >= n) z = mid;
                  else a = mid + 1;
                }
                // 引用跨到下一頁：整個引用移過去，不能從中間切
                const whole = a > pos + 1 && v.state.doc.resolve(a).nodeBefore?.type.name === "cite" ? v.nodeDOM(a - 1) : null;
                const next = whole instanceof HTMLElement ? [...whole.getClientRects()].find((r) => at(r) >= n) : null;
                if (next) return a - 1 === pos + 1 ? { ...here, at: next.top } : { pos: a - 1, kind: "inline", cols: 1, at: next.top };
                if (a < end || at(v.coordsAtPos(a, 1)) >= n) return { pos: a, kind: "inline", cols: 1 };
              } else if (node.type.name === "table") {
                const r = find(node, pos + 1, n);
                if (r) return r;
              }
            }
          }
          pos += node.nodeSize;
        }
        return null;
      };
      const cuts: Cut[] = [];
      for (let n = 1; n < pages; n++) {
        const c = find(s, offset + 1, n);
        if (!c || cuts.some((x) => x.pos === c.pos)) continue;
        const y = c.at ?? topOf(v, c);
        const first = c.kind === "row" ? v.nodeDOM(v.state.doc.resolve(c.pos).start()) : null;
        const head = first instanceof HTMLElement && first.classList.contains("wd-rep-head") && first.getClientRects().length > 1;
        if (y !== null) cuts.push({ pos: c.pos, kind: c.kind, cols: c.cols, page: n, y: y - box.top, ...(head && { head }) });
      }
      out.push({ page, pages, top, start: offset + 1, cuts });
      top += pages * (page.h + PAGE_GAP);
    });
    return out;
  }
  /** 多欄的一列：量出每一行，排好之後算每一段要移多少 */
  private plan(dom: HTMLElement, s: PMNode, start: number, page: PageSetup, regions: Region[]): { plan: Plan; pages: number } {
    const v = this.view;
    const { top: base, left: edge } = dom.getBoundingClientRect();
    interface Own extends Unit {
      k: number;
      pos: number;
      /** 段落、表格裡的第幾行 */
      line: number;
      /** 上下合併的格子連起來的幾列，不能分開 */
      rows?: number;
      kind: "block" | "text" | "row";
    }
    const units: Own[] = [];
    const zones: Zone[] = regions.map((r) => ({ from: 0, to: 0, n: r.cols.n, cont: r.cont }));
    let force: Unit["force"];
    /** 有底色、框線的段落 */
    const skins = new Map<number, { x: number; w: number; css: Record<string, string> }>();
    s.forEach((n, o, k) => {
      const z = regions.findIndex((r) => k >= r.from && k < r.to);
      if (regions[z].from === k) zones[z].from = units.length;
      const pos = start + o;
      const d = v.nodeDOM(pos);
      const r = d instanceof HTMLElement ? d.getBoundingClientRect() : null;
      if (d instanceof HTMLElement && r && (r.height || r.width)) {
        const css = getComputedStyle(d);
        const mt = parseFloat(css.marginTop) || 0;
        if (css.breakBefore === "column") force = "page";
        const mb = parseFloat(css.marginBottom) || 0;
        const keep = css.breakAfter === "avoid";
        const put = (top: number, bottom: number, line: number, kind: Own["kind"], at: number, f?: Unit["force"]) => units.push({ top: top - base, bottom: bottom - base, k, line, kind, pos: at, mt: line ? 0 : mt, mb, keep, force: f });
        if (n.type.name === "table") {
          let until = 0;
          n.forEach((tr, ro, y) => {
            const row = v.nodeDOM(pos + 1 + ro);
            const b = row instanceof HTMLElement ? row.getBoundingClientRect() : r;
            const last = units[units.length - 1];
            // 連起來比一頁還高就只好分開
            if (y < until && b.bottom - base - last.top <= bodyH(page)) {
              last.bottom = b.bottom - base;
              last.rows = y - last.line + 1;
            } else put(b.top, b.bottom, y, "row", pos + 1 + ro, y ? undefined : force);
            tr.forEach((c) => void (until = Math.max(until, y + (c.attrs.rowspan as number))));
          });
          force = undefined;
        } else if (n.isTextblock) {
          const sides = ["top", "right", "bottom", "left"].map((k) => `border-${k}`);
          if (css.backgroundColor !== "rgba(0, 0, 0, 0)" || sides.some((k) => parseFloat(css.getPropertyValue(`${k}-width`)))) skins.set(k, { x: r.left - edge, w: r.width, css: { background: css.backgroundColor, boxShadow: css.boxShadow, ...Object.fromEntries(sides.map((k) => [k.replace(/-./, (m) => m[1].toUpperCase()), css.getPropertyValue(k)])) } });
          const { lines, after } = linesOf(d, r);
          lines.forEach((l, i) => put(l.top, l.bottom, i, "text", pos, i ? l.force : force));
          force = after;
        } else {
          put(r.top, r.bottom, 0, "block", pos, force);
          force = undefined;
        }
      }
      if (regions[z].to === k + 1) zones[z].to = units.length;
    });
    const { slots, pages } = place(units, zones, bodyH(page));

    /** 段落裡某一行的開頭 */
    const lineStart = (u: Own) => {
      const n = v.state.doc.nodeAt(u.pos)!;
      let a = u.pos + 1;
      let z = u.pos + n.nodeSize - 1;
      while (a < z) {
        const mid = (a + z) >> 1;
        const c = v.coordsAtPos(mid, 1);
        if ((c.top + c.bottom) / 2 - base >= u.top) z = mid;
        else a = mid + 1;
      }
      return a;
    };
    const plan: Plan = { pieces: [], lines: [], boxes: [], turns: [], moves: [] };
    const shift = (t: Slot) => {
      const { cols } = regions[t.zone];
      const x = t.col * (colW(page, cols) + gapOf(cols));
      return {
        x: x + (this.down ? 0 : t.page * (page.w + PAGE_GAP)),
        y: t.y - units[t.from].top + (this.down ? t.page * (page.h + PAGE_GAP) : 0),
        left: page.left + x,
        w: colW(page, cols),
      };
    };
    /** 每一段的第一部分移了多少 */
    const home = new Map<number, { x: number; y: number }>();
    /** 還沒寫出去的後半段文字 */
    let tail: Plan["moves"][number] | null = null;
    for (const t of slots) {
      const to = shift(t);
      for (let i = t.from; i < t.to; ) {
        const u = units[i];
        let j = i;
        while (j < t.to && units[j].k === u.k) j++;
        const end = units[j - 1];
        plan.pieces.push({ k: u.k, page: t.page, x: to.left, y: page.top + t.y + u.top - units[t.from].top, w: to.w, h: end.bottom - u.top });
        const n = s.child(u.k);
        const had = home.get(u.k);
        let first = u.pos;
        if (!had) {
          home.set(u.k, { x: to.x, y: to.y });
          const at = u.kind === "row" ? u.pos - 1 : u.pos;
          plan.moves.push({ from: at, to: at + n.nodeSize, kind: "node", x: to.x, y: to.y });
        } else if (u.kind === "text") {
          first = lineStart(u);
          if (tail) tail.to = first;
          else plan.moves.push({ from: u.pos, to: u.pos + n.nodeSize, kind: "split", x: 0, y: 0 }, { from: u.pos + 1, to: first, kind: "text", x: 0, y: 0 });
          tail = { from: first, to: u.pos + n.nodeSize - 1, kind: "text", x: to.x - had.x, y: to.y - had.y };
          plan.moves.push(tail);
          // 段落最後的「¶」跟著最後一部分
          Object.assign(plan.moves.find((m) => m.kind === "split" && m.from === u.pos)!, { x: tail.x, y: tail.y });
        } else if (u.kind === "row") {
          const at = units.find((x) => x.k === u.k)!.pos - 1;
          if (!plan.moves.some((m) => m.kind === "split" && m.from === at)) plan.moves.push({ from: at, to: at + n.nodeSize, kind: "split", x: 0, y: 0 });
          for (let q = i; q < j; q++) {
            let from = units[q].pos;
            for (let y = 0; y < (units[q].rows ?? 1); y++) {
              const end = from + n.child(units[q].line + y).nodeSize;
              plan.moves.push({ from, to: end, kind: "row", x: to.x - had.x, y: to.y - had.y, top: q === i && !y });
              from = end;
            }
          }
        }
        if (i === t.from && t.page && !plan.turns.some((x) => x.page === t.page)) plan.turns.push({ page: t.page, pos: first });
        if (end.k !== units[j]?.k) tail = null;
        i = j;
      }
    }
    skins.forEach(({ x, w, css }, k) => {
      const mine = plan.pieces.filter((p) => p.k === k);
      if (mine.length > 1) mine.forEach((p, i) => plan.boxes.push({ page: p.page, x: p.x + x, y: p.y, w, h: p.h, css: { ...css, ...(i && { borderTop: "none" }), ...(i < mine.length - 1 && { borderBottom: "none" }) } }));
    });
    // 分隔線：和這一塊在這一頁最高的那一欄一樣高
    regions.forEach((r, z) => {
      if (!r.cols.sep || r.cols.n < 2) return;
      for (const p of new Set(slots.filter((t) => t.zone === z).map((t) => t.page))) {
        const mine = slots.filter((t) => t.zone === z && t.page === p);
        const y = Math.min(...mine.map((t) => t.y));
        const h = Math.max(...mine.map((t) => t.y + units[t.to - 1].bottom - units[t.from].top)) - y;
        const step = colW(page, r.cols) + gapOf(r.cols);
        for (let c = 1; c < r.cols.n; c++) plan.lines.push({ page: p, x: page.left + c * step - gapOf(r.cols) / 2, y: page.top + y, h });
      }
    });
    return { plan, pages };
  }
  destroy() {
    this.view.destroy();
    this.host.remove();
  }
}

/** 段落裡每一行的上下緣，接在一起沒有縫；after 是最後的換頁、換欄 */
function linesOf(p: HTMLElement, box: DOMRect) {
  const rows: { top: number; bottom: number; force?: Unit["force"] }[] = [];
  let force: Unit["force"];
  const range = document.createRange();
  const add = (r: DOMRect) => {
    if (!r.height) return;
    const last = rows[rows.length - 1];
    const mid = (r.top + r.bottom) / 2;
    if (!last || mid > last.bottom || force) {
      rows.push({ top: r.top, bottom: r.bottom, force });
      force = undefined;
    } else if (mid >= last.top) {
      last.top = Math.min(last.top, r.top);
      last.bottom = Math.max(last.bottom, r.bottom);
    }
  };
  const walk = (e: Node) => {
    for (const c of e.childNodes) {
      if (c instanceof Text) {
        range.selectNodeContents(c);
        for (const r of range.getClientRects()) add(r);
      } else if (!(c instanceof HTMLElement)) continue;
      else if (c.classList.contains("wd-page-br")) {
        // 段落一開頭就換：前面算一行空的
        if (!rows.length) rows.push({ top: box.top, bottom: box.top });
        force = c.classList.contains("col") ? "column" : "page";
      }
      else if (c.classList.contains("ProseMirror-separator") || c.classList.contains("ProseMirror-trailingBreak")) continue;
      else if (c.tagName === "IMG" || c.tagName === "BR" || c.classList.contains("shape") || c.classList.contains("wd-opaque")) {
        const css = getComputedStyle(c);
        if (css.float === "none" && css.position !== "absolute") for (const r of c.getClientRects()) add(r);
      } else walk(c);
    }
  };
  walk(p);
  if (!rows.length) rows.push({ top: box.top, bottom: box.bottom });
  const edge = (i: number) => (rows[i - 1].bottom > rows[i - 1].top ? (rows[i - 1].bottom + rows[i].top) / 2 : rows[i - 1].top);
  const lines = rows.map((r, i) => ({ force: r.force, top: i ? edge(i) : box.top, bottom: i < rows.length - 1 ? edge(i + 1) : box.bottom }));
  return { lines, after: force };
}

/** 畫面上的編輯器現在怎麼排的（把手、拖放要知道每一段在哪裡） */
export const plans = new WeakMap<EditorView, Flow[]>();

const moveKey = new PluginKey<DecorationSet>("wdMoves");
export const movePlugin = () =>
  new Plugin<DecorationSet>({
    key: moveKey,
    state: { init: () => DecorationSet.empty, apply: (tr, set) => (tr.getMeta(moveKey) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc) },
    props: { decorations: (s) => moveKey.getState(s) },
    view: (v) => new Caret(v),
  });
/** 段落接到別欄、別頁的部分：瀏覽器會把閃爍的游標畫在原本那一欄裡，所以自己畫 */
class Caret {
  private el = document.createElement("i");
  private later = () => void setTimeout(() => !this.view.isDestroyed && this.update());
  constructor(private view: EditorView) {
    this.el.className = "wd-caret";
    this.el.hidden = true;
    view.dom.parentElement?.append(this.el);
    view.dom.addEventListener("focus", this.later);
    view.dom.addEventListener("blur", this.later);
  }
  update() {
    const { view: v, el } = this;
    const { $head, empty } = v.state.selection;
    const p = empty && v.hasFocus() && v.editable && $head.parent.isTextblock ? v.nodeDOM($head.before()) : null;
    const on = p instanceof HTMLElement && p.classList.contains("wd-split");
    el.hidden = !on;
    v.dom.style.caretColor = on ? "transparent" : "";
    if (!on) return;
    const host = el.parentElement!;
    const box = host.getBoundingClientRect();
    const z = box.width / host.offsetWidth || 1;
    const c = v.coordsAtPos($head.pos);
    Object.assign(el.style, { left: `${(c.left - box.left) / z}px`, top: `${(c.top - box.top) / z}px`, height: `${(c.bottom - c.top) / z}px` });
    // 動了就從亮的開始
    el.getAnimations().forEach((a) => (a.currentTime = 0));
  }
  destroy() {
    this.view.dom.removeEventListener("focus", this.later);
    this.view.dom.removeEventListener("blur", this.later);
    this.el.remove();
  }
}
/** 把多欄的每一段移到自己的位置 */
export function placeMoves(v: EditorView, flows: Flow[]) {
  plans.set(v, flows);
  const list = flows.flatMap((f) =>
    (f.plan?.moves ?? []).map((m) => {
      if (m.kind === "split") return Decoration.node(m.from, m.to, { class: "wd-split", style: `--ex:${m.x}px;--ey:${m.y}px` });
      const style = `position:relative;left:${m.x}px;top:${m.y}px`;
      return m.kind === "text" ? Decoration.inline(m.from, m.to, { style }, { inclusiveStart: true, inclusiveEnd: true }) : Decoration.node(m.from, m.to, { style, ...(m.top && { class: "wd-top" }) });
    }),
  );
  if (!list.length && moveKey.getState(v.state) === DecorationSet.empty) return;
  v.dispatch(v.state.tr.setMeta(moveKey, list.length ? DecorationSet.create(v.state.doc, list) : DecorationSet.empty).setMeta("addToHistory", false));
}

const gapKey = new PluginKey<DecorationSet>("wdGaps");
export const gapPlugin = () =>
  new Plugin<DecorationSet>({
    key: gapKey,
    state: { init: () => DecorationSet.empty, apply: (tr, set) => (tr.getMeta(gapKey) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc) },
    props: { decorations: (s) => gapKey.getState(s) },
  });

function gap(c: Cut, v: EditorView): HTMLElement {
  const e = document.createElement(c.kind === "row" ? "tr" : c.kind === "inline" ? "span" : "div");
  e.className = "wd-gap";
  e.contentEditable = "false";
  let tall = e;
  if (c.kind === "row") {
    const td = document.createElement("td");
    td.colSpan = Math.max(1, c.cols);
    e.append(td);
    tall = document.createElement("div");
    td.append(tall);
    const first = c.head && v.nodeDOM(v.state.doc.resolve(c.pos).start());
    if (first instanceof HTMLElement) {
      const t = document.createElement("table");
      t.className = "wd-rep";
      t.style.width = "100%";
      t.append(document.createElement("tbody"));
      t.firstChild!.appendChild(first.cloneNode(true));
      td.append(t);
    }
  }
  tall.dataset.gap = "";
  tall.style.height = "40px";
  return e;
}

/** 標題列改了就重畫 */
function headKey(doc: PMNode, pos: number): string {
  const t = doc.resolve(pos).parent;
  return `${t.attrs.pr}${JSON.stringify(t.firstChild!.toJSON())}`;
}
/** 把空白插進畫面上的編輯器 */
export function placeGaps(v: EditorView, flows: Flow[]) {
  const width = Math.max(...flows.map((f) => f.page.w));
  const doc = v.state.doc;
  const list = flows.flatMap((f, i) => {
    const s = doc.child(i);
    const tall = f.pages * (f.page.h + PAGE_GAP) - PAGE_GAP - f.page.top - f.page.bottom;
    return [
      Decoration.node(f.start - 1, f.start - 1 + s.nodeSize, { style: `--mh:${Math.max(bodyH(f.page), tall)}px;--dx:${(width - f.page.w) / 2}px` }),
      ...f.cuts.map((c) => Decoration.widget(c.pos, () => gap(c, v), { side: -1, key: `${i}/${c.page}/${c.kind}/${c.cols}${c.head ? headKey(doc, c.pos) : ""}`, ignoreSelection: true })),
    ];
  });
  v.dispatch(v.state.tr.setMeta(gapKey, DecorationSet.create(doc, list)).setMeta("addToHistory", false));
}

/** 量每一段空白要多高，下一頁的內容才會剛好在下一張紙上 */
export function fitGaps(v: EditorView, flows: Flow[], zoom: number) {
  const gaps = [...v.dom.querySelectorAll<HTMLElement>("[data-gap]")];
  const sections = v.dom.querySelectorAll<HTMLElement>(":scope > section");
  let n = 0;
  flows.forEach((f, i) => {
    for (const c of f.cuts) {
      const g = gaps[n++];
      const got = g && topOf(v, c);
      if (got === null || got === undefined || !sections[i]) continue;
      const want = sections[i].getBoundingClientRect().top + (c.page * (f.page.h + PAGE_GAP) + c.y) * zoom;
      if (Math.abs(want - got) > 0.3) g.style.height = `${Math.max(0, parseFloat(g.style.height) + (want - got) / zoom)}px`;
    }
  });
}
export const mapFlows = (flows: Flow[], m: Mapping): Flow[] => flows.map((f) => ({ ...f, start: m.map(f.start, -1), cuts: f.cuts.map((c) => ({ ...c, pos: m.map(c.pos, 1) })), plan: f.plan && { ...f.plan, turns: f.plan.turns.map((t) => ({ ...t, pos: m.map(t.pos, 1) })) } }));
