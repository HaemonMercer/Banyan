// Word 的全螢幕分頁（Design/office-spec.md「全螢幕」）：紙往下一頁一頁排，分頁和白板上相同。
// 用看不見的編輯器照多欄排一次，量出每一頁從哪裡開始；畫面上的編輯器在那些地方插一段空白，把下一頁推到下一張紙。
import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import type { Mapping } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";
import { lookPlugin } from "./editor";
import type { WordFile } from "./file";
import { bodyH, bodyW, PAGE_GAP, pageOfSection, type PageSetup } from "./schema";

export interface Cut {
  /** 第幾頁（從 0 開始） */
  page: number;
  pos: number;
  kind: "block" | "inline" | "row";
  cols: number;
  /** 離內文上緣多少 */
  y: number;
}
export interface Flow {
  page: PageSetup;
  pages: number;
  /** 這一列第一張紙的上緣 */
  top: number;
  /** 這一列內容的開頭 */
  start: number;
  cuts: Cut[];
}

const topOf = (v: EditorView, c: Pick<Cut, "pos" | "kind">): number | null => {
  if (c.kind === "inline") return v.coordsAtPos(c.pos, 1).top;
  const d = v.nodeDOM(c.pos);
  return d instanceof HTMLElement ? (d.getClientRects()[0]?.top ?? null) : null;
};

export class Mirror {
  private host = document.createElement("div");
  private view: EditorView;
  private look: Plugin;
  constructor(f: WordFile) {
    this.host.className = "wd-view wd-mirror";
    document.body.append(this.host);
    this.look = lookPlugin(f);
    this.view = new EditorView(this.host, { state: this.state(f.doc), editable: () => false, attributes: { class: "wd-body" } });
  }
  private state = (doc: PMNode) => EditorState.create({ doc, plugins: [this.look] });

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
      const box = dom.getBoundingClientRect();
      const pages = Math.max(1, Math.round((dom.scrollWidth + step - bodyW(page)) / step));
      const at = (r: { left: number }) => Math.floor((r.left - box.left + step / 4) / step);
      const find = (parent: PMNode, start: number, n: number): Omit<Cut, "page" | "y"> | null => {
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
        const y = topOf(v, c);
        if (y !== null) cuts.push({ ...c, page: n, y: y - box.top });
      }
      out.push({ page, pages, top, start: offset + 1, cuts });
      top += pages * step;
    });
    return out;
  }
  destroy() {
    this.view.destroy();
    this.host.remove();
  }
}

const gapKey = new PluginKey<DecorationSet>("wdGaps");
export const gapPlugin = () =>
  new Plugin<DecorationSet>({
    key: gapKey,
    state: { init: () => DecorationSet.empty, apply: (tr, set) => (tr.getMeta(gapKey) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc) },
    props: { decorations: (s) => gapKey.getState(s) },
  });

function gap(c: Cut): HTMLElement {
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
  }
  tall.dataset.gap = "";
  tall.style.height = "40px";
  return e;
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
      ...f.cuts.map((c) => Decoration.widget(c.pos, () => gap(c), { side: -1, key: `${i}/${c.page}/${c.kind}/${c.cols}`, ignoreSelection: true })),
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
export const mapFlows = (flows: Flow[], m: Mapping): Flow[] => flows.map((f) => ({ ...f, start: m.map(f.start, -1), cuts: f.cuts.map((c) => ({ ...c, pos: m.map(c.pos, 1) })) }));
