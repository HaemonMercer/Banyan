// Word 內容在編輯器裡的樣子。格式都存成原檔的 XML（ppr、rpr），顯示時才換算成 CSS。
import { Schema, type DOMOutputSpec, type Mark, type Node as PMNode } from "@tiptap/pm/model";
import { segText, type Seg } from "../../refs/cite/engine";
import { paraCss, runCss, type Styles } from "./styles";

/** 顯示時要用到的東西：樣式、圖片網址、格線 */
export interface Look {
  styles: Styles;
  /** 圖片的關聯 id → 網址 */
  urls: Map<string, string>;
  grid: number;
}

export function wordSchema(look: Look) {
  return new Schema({
    nodes: {
      /** notes：註解（comments.ts）；track：追蹤修訂（changes.ts）；tail：最後一節的設定（cols.ts）；cite：引用格式（cite.ts） */
      doc: { content: "section+", attrs: { notes: { default: "" }, track: { default: false }, tail: { default: "" }, cite: { default: "" } } },
      /** 一列：一章或紙張不同的一節。page 是這一列的紙張（JSON） */
      section: { content: "block+", attrs: { page: { default: "" } }, isolating: true, toDOM: (n) => ["section", { style: n.attrs.page ? pageVars(JSON.parse(n.attrs.page as string)) : "" }, 0], parseDOM: [{ tag: "section" }] },
      paragraph: {
        group: "block",
        content: "inline*",
        // src：原檔的第幾個；pre、post：頭尾看不見的東西（書籤、註解的範圍）；bib：參考文獻清單裡的一段，值是功能變數的代碼（cite.ts）
        attrs: { src: { default: null }, ppr: { default: null }, pre: { default: "" }, post: { default: "" }, bib: { default: null } },
        toDOM: (n): DOMOutputSpec => {
          const { p, r } = look.styles.paraOf(n.attrs.ppr);
          return ["p", { style: paraCss(p, r, look.grid), "data-ppr": n.attrs.ppr ?? "", "data-h": look.styles.heading(n.attrs.ppr) || null, ...(n.attrs.bib !== null && { "data-bib": n.attrs.bib, class: "wd-bib", contenteditable: "false" }) }, 0];
        },
        parseDOM: [
          { tag: "p[data-ppr]", priority: 60, getAttrs: (d) => ({ ppr: (d as HTMLElement).getAttribute("data-ppr") || null, bib: (d as HTMLElement).getAttribute("data-bib") }) },
          ...[1, 2, 3, 4, 5, 6].map((h) => ({ tag: `h${h}`, getAttrs: () => ({ ppr: headingPpr(look.styles, h) }) })),
          { tag: "p" },
          { tag: "li" },
          { tag: "div" },
        ],
      },
      table: { group: "block", content: "table_row+", tableRole: "table", isolating: true, attrs: { src: { default: null }, pr: { default: "" } }, toDOM: (n) => ["table", { "data-pr": n.attrs.pr || null }, ["tbody", 0]], parseDOM: [{ tag: "table", getAttrs: (d) => ({ pr: (d as HTMLElement).dataset.pr ?? "" }) }] },
      table_row: { content: "table_cell+", tableRole: "row", attrs: { pr: { default: "" } }, toDOM: () => ["tr", 0], parseDOM: [{ tag: "tr" }] },
      table_cell: {
        content: "block+",
        tableRole: "cell",
        isolating: true,
        attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null }, pr: { default: "" } },
        toDOM: (n) => ["td", { colspan: n.attrs.colspan, rowspan: n.attrs.rowspan, "data-pr": n.attrs.pr || null }, 0],
        parseDOM: [{ tag: "td,th", getAttrs: (d) => ({ colspan: Number((d as HTMLElement).getAttribute("colspan") ?? 1), rowspan: Number((d as HTMLElement).getAttribute("rowspan") ?? 1), pr: (d as HTMLElement).dataset.pr ?? cellPrOf(d as HTMLElement) }) }],
      },
      /** 看得到但不能改的區塊（目錄、內容控制項）：存檔寫回 xml */
      frame: { group: "block", content: "block+", atom: true, isolating: true, selectable: true, attrs: { xml: {}, label: { default: "" } }, toDOM: (n) => ["div", { class: "wd-frame", contenteditable: "false", title: n.attrs.label || "這個內容只能看" }, ["div", 0]] },
      /** Banyan 不認得的區塊 */
      opaque: { group: "block", atom: true, attrs: { xml: {}, label: { default: "" } }, toDOM: (n) => ["div", { class: `wd-opaque${n.attrs.label ? "" : " none"}`, contenteditable: "false" }, n.attrs.label as string] },
      text: { group: "inline" },
      tab: { group: "inline", inline: true, toDOM: () => ["span", { class: "wd-tab" }, "\t"], parseDOM: [{ tag: "span.wd-tab" }] },
      /** 換行；page 是換頁，column 是換欄 */
      br: { group: "inline", inline: true, selectable: false, attrs: { kind: { default: "" } }, toDOM: (n) => (n.attrs.kind ? ["span", { class: `wd-page-br${n.attrs.kind === "column" ? " col" : ""}` }] : ["br"]), parseDOM: [{ tag: "br" }] },
      image: {
        group: "inline",
        inline: true,
        draggable: true,
        attrs: { xml: {}, rid: { default: "" }, w: { default: 0 }, h: { default: 0 }, place: { default: "" }, alt: { default: "" } },
        toDOM: (n): DOMOutputSpec => {
          const url = look.urls.get(n.attrs.rid as string);
          const size = `width:${n.attrs.w}px;height:${n.attrs.h}px;${n.attrs.place}`;
          return url ? ["img", { src: url, alt: n.attrs.alt, style: size, draggable: "false" }] : ["span", { class: "wd-opaque", style: `${size};display:inline-flex` }, "不支援的圖片"];
        },
      },
      /** 文獻引用：data 是書目（CSL_CITATION 的 JSON），segs 是排好的字（Seg[] 的 JSON） */
      cite: {
        group: "inline",
        inline: true,
        atom: true,
        draggable: false,
        attrs: { data: {}, segs: { default: "[]" } },
        toDOM: (n) => ["span", { class: "wd-cite", contenteditable: "false", "data-cite": n.attrs.data, "data-segs": n.attrs.segs }, ...segsIn(n).map((s): DOMOutputSpec => ["span", { style: `${s.b ? "font-weight:bold;" : ""}${s.i ? "font-style:italic;" : ""}${s.sup ? "vertical-align:super;font-size:0.65em;" : ""}` }, s.t])],
        parseDOM: [{ tag: "span.wd-cite", priority: 70, getAttrs: (d) => ({ data: (d as HTMLElement).dataset.cite, segs: (d as HTMLElement).dataset.segs }) }],
      },
      /** 看得到但不能改、或看不見的小東西（功能變數的標記、註腳編號、公式…） */
      raw: { group: "inline", inline: true, atom: true, attrs: { xml: {}, text: { default: "" }, kind: { default: "" } }, toDOM: (n) => ["span", { class: `wd-raw ${n.attrs.kind}${n.attrs.text ? "" : " none"}`, contenteditable: "false" }, n.attrs.text as string] },
    },
    marks: {
      /** 註解的範圍；一段字可以有好幾則 */
      comment: { attrs: { id: {} }, inclusive: false, excludes: "", toDOM: () => ["span", 0] },
      link: {
        attrs: { open: {}, href: { default: "" } },
        inclusive: false,
        toDOM: (m) => ["span", { class: "wd-link", "data-href": m.attrs.href }, 0],
        parseDOM: [
          // 可能是別份檔案的，原本的關聯 id 不能用；連到檔案裡書籤的照書籤名字
          {
            tag: "span.wd-link",
            getAttrs: (d) => {
              const href = (d as HTMLElement).dataset.href ?? "";
              return linkAttrs(href) ?? (href.startsWith("#") && { href, open: JSON.stringify({ "w:anchor": href.slice(1) }) });
            },
          },
          { tag: "a[href]", getAttrs: (d) => linkAttrs((d as HTMLElement).getAttribute("href") ?? "") ?? false },
        ],
      },
      /** 修訂：新增、刪除的文字。tag 是檔案裡的寫法（搬移是 moveTo、moveFrom） */
      ins: { attrs: { open: {}, tag: { default: "w:ins" } }, toDOM: () => ["span", { class: "wd-ins" }, 0] },
      del: { attrs: { open: {}, tag: { default: "w:del" } }, inclusive: false, toDOM: () => ["span", { class: "wd-del" }, 0] },
      r: {
        attrs: { rpr: {} },
        toDOM: (m) => ["span", { style: runCss(look.styles.runOf(m.attrs.rpr)), "data-rpr": m.attrs.rpr }, 0],
        parseDOM: [
          { tag: "span[data-rpr]", priority: 60, getAttrs: (d) => ({ rpr: (d as HTMLElement).getAttribute("data-rpr") }) },
          { tag: "strong,b", getAttrs: () => ({ rpr: "<w:rPr><w:b/><w:bCs/></w:rPr>" }) },
          { tag: "em,i", getAttrs: () => ({ rpr: "<w:rPr><w:i/><w:iCs/></w:rPr>" }) },
          { tag: "s,strike", getAttrs: () => ({ rpr: "<w:rPr><w:strike/></w:rPr>" }) },
          { tag: "u", getAttrs: () => ({ rpr: '<w:rPr><w:u w:val="single"/></w:rPr>' }) },
        ],
      },
    },
  });
}

export const segsIn = (n: PMNode) => JSON.parse(n.attrs.segs as string) as Seg[];
/** 不是文字的小東西代表的字 */
export const leafText = (n: PMNode): string => (n.type.name === "cite" ? segText(segsIn(n)) : n.type.name === "raw" ? (n.attrs.text as string) : n.type.name === "tab" ? "\t" : "");

/** 還沒有關聯 id 的連結：存檔時才給 */
export const NEW_LINK = "new";
/** 只收網頁和信箱；沒寫 https:// 的補上 */
export function linkAttrs(raw: string): { href: string; open: string } | null {
  const s = raw.trim();
  const href = /^(https?:\/\/|mailto:)\S+$/i.test(s) ? s : /^[^\s:/@#]+\.[^\s:/@]{2,}(\/\S*)?$/.test(s) ? `https://${s}` : "";
  return href ? { href, open: NEW_LINK } : null;
}

const headingPpr = (s: Styles, n: number) => {
  const id = s.headingId(n);
  return id ? `<w:pPr><w:pStyle w:val="${id}"/></w:pPr>` : null;
};
export const rprOf = (marks: readonly Mark[]): string | null => (marks.find((m) => m.type.name === "r")?.attrs.rpr as string | undefined) ?? null;

/** 一張紙：像素 */
export interface PageSetup {
  w: number;
  h: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
  header: number;
  footer: number;
  /** 頁首、頁尾的關聯 id */
  head?: string;
  foot?: string;
  /** 改過的：存檔時寫回分節的設定。紙張用 twips 記，不會有誤差 */
  own?: { w?: number; h?: number; m?: number };
}
export const pageOfSection = (n: PMNode | null | undefined) => JSON.parse((n?.attrs.page as string) || "{}") as PageSetup;
export const PAGE_GAP = 24;
/** 內文的高度；頁尾比邊界高時先不管 */
export const bodyH = (p: PageSetup) => Math.max(60, p.h - p.top - p.bottom);
export const bodyW = (p: PageSetup) => Math.max(60, p.w - p.left - p.right);
const pageVars = (p: PageSetup) => `width:${bodyW(p)}px;height:${bodyH(p)}px;column-width:${bodyW(p)}px;column-gap:${p.left + p.right + PAGE_GAP}px;margin:${p.top}px 0 ${p.bottom}px ${p.left}px`;

export type WordDoc = PMNode;

/** 從網頁貼進來的格子：底色和框線變成格子的設定 */
function cellPrOf(d: HTMLElement): string {
  const hex = (css: string) => {
    const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(css);
    return m && m[4] !== "0" ? m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase() : /^#[0-9a-f]{6}$/i.test(css) ? css.slice(1).toUpperCase() : "";
  };
  const s = d.style;
  const sides = (["top", "left", "bottom", "right"] as const).flatMap((k) => {
    const w = parseFloat(s.getPropertyValue(`border-${k}-width`));
    const kind = s.getPropertyValue(`border-${k}-style`);
    if (!w || !kind || kind === "none" || kind === "hidden") return [];
    return [`<w:${k} w:val="${{ dashed: "dashed", dotted: "dotted", double: "double" }[kind] ?? "single"}" w:sz="${Math.max(2, Math.round((s.getPropertyValue(`border-${k}-width`).endsWith("pt") ? w : w * 0.75) * 8))}" w:space="0" w:color="${hex(s.getPropertyValue(`border-${k}-color`)) || "auto"}"/>`];
  });
  const fill = hex(s.backgroundColor);
  if (!sides.length && !fill) return "";
  return `<w:tcPr>${sides.length ? `<w:tcBorders>${sides.join("")}</w:tcBorders>` : ""}${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""}</w:tcPr>`;
}
