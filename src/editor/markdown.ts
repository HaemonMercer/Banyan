import MarkdownIt, { type Token } from "markdown-it";
import { isCheckLine, lineTask, type TaskState } from "../bujo/tasks";
import { lineWhen, type When } from "../bujo/time";

/**
 * CommonMark 解析與渲染。
 *
 * 文件本體永遠是一段 Markdown 字串；「區塊」只是從 markdown-it（CommonMark 模式）
 * 的 token 串切出來的視圖。每個區塊記住自己在原始碼的行範圍，編輯時只改那幾行，
 * 其他行一個字元都不動。
 */

// 另外開了 GFM 的表格（| 表格，`table.ts`）：CommonMark 規格的 652 個範例沒有一個受影響（規格測試照樣逐字相同）。
export const md = new MarkdownIt("commonmark").enable("table");

// markdown-it 對空的 blockquote 輸出 `<blockquote></blockquote>`，
// 規格要求中間有換行（規格範例 218、239、240）。
md.renderer.rules.blockquote_open = (tokens, idx, options, _env, self) => {
  const html = self.renderToken(tokens, idx, options);
  return html.endsWith("\n") ? html : html + "\n";
};

export type UnitKind =
  | "paragraph"
  | "heading"
  | "code"
  | "quote"
  | "item"
  | "hr"
  | "html"
  | "source";

/**
 * 畫面上的一個區塊：頂層區塊，或清單裡的一個項目。
 * 子清單的項目也是自己一個區塊（像 Word、Google 文件，每一項都能編輯、縮排）：
 * 有子清單的項目只佔自己那幾行（`end`），連同子清單到 `list.group`。
 */
export interface Unit {
  kind: UnitKind;
  /** 起始行（含），0 起算 */
  start: number;
  /** 結束行（不含），已去掉尾端空白行 */
  end: number;
  /** 這個區塊自己的 HTML（清單項目是 `<li>` 內部的 HTML） */
  html: string;
  level?: number;
  list?: ListInfo;
  /** 版面標籤（`<div class="columns">` 等單行 HTML 區塊） */
  tag?: Tag;
  /** 子彈筆記的任務狀態（清單項目第一行有 `[ ]`、`[x]`… 時） */
  task?: TaskState;
  /** 待辦清單的核取方塊（`* [ ]`），不是子彈筆記的任務 */
  check?: boolean;
  /** 只有一行的子彈筆記任務：行首的時間與行尾的排程日期（畫面上用標籤顯示） */
  when?: When;
  /** 在清單裡的層數（畫面往右移幾層）：子清單的項目是 depth，項目裡的段落等等比項目深一層 */
  nest?: number;
  /** 項目裡的段落等等（不是項目）：所在的頂層清單（它的起始行） */
  inList?: number;
}

// ─── 版面：縮排與多欄 ─────────────────────────────────────────────
//
// CommonMark 沒有欄位與縮排，用 HTML 區塊包起來（每個標籤自成一行、前後空行，
// 中間的內容照常當 Markdown 解析）：
//
//   <div class="columns">          <div class="indent">
//                                  
//   <div class="column">           內容
//                                  
//   內容                            </div>
//
//   </div>
//
//   </div>
//
// 標籤仍是 CommonMark 的 HTML 區塊，渲染結果與規格一致；編輯器只是把它們藏起來，
// 改用欄位與縮排顯示。

export type ContainerKind = "columns" | "column" | "indent" | "bg" | "align" | "cap" | "size" | "box";

export type Tag =
  | { type: "open"; kind: ContainerKind | "div"; width?: number; color?: string; name?: string }
  | { type: "close" };

const LAYOUT_OPEN =
  /^<div class="(columns|column|indent|bg-([a-z]+)|align-(left|center|right)|caption-(top)|width-(25|50|75|100))"(?: style="flex: ?(\d+(?:\.\d+)?)")?>[ \t]*$/;
/** 自訂顏色的區塊背景：<div class="bg" style="background: #rrggbb"> */
const BG_HEX = /^<div class="bg" style="background: (#[0-9a-f]{6})">[ \t]*$/i;
const DIV_OPEN = /^<div\b[^>]*>[ \t]*$/i;
const BOX_OPEN = /^<div class="box"(?: data-style="([^"<>&]*)")? style="([^"<>]*)">[ \t]*$/;
const DIV_CLOSE =/^<\/div>[ \t]*$/i;

export function parseTag(line: string): Tag | undefined {
  const m = LAYOUT_OPEN.exec(line);
  if (m) {
    // 區塊背景：<div class="bg-blue">
    if (m[2]) return { type: "open", kind: "bg", color: m[2] };
    // 對齊：<div class="align-center">（color 欄位放對齊方式）
    if (m[3]) return { type: "open", kind: "align", color: m[3] };
    // 圖說位置：<div class="caption-top">（圖說在圖片上方；沒有就是下方）
    if (m[4]) return { type: "open", kind: "cap", color: m[4] };
    // 圖片、影片的寬度：<div class="width-50">（佔版面寬度的百分比；沒有就是原始大小）
    if (m[5]) return { type: "open", kind: "size", color: m[5] };
    return { type: "open", kind: m[1] as ContainerKind, width: m[6] ? Number(m[6]) : undefined };
  }
  const bg = BG_HEX.exec(line);
  if (bg) return { type: "open", kind: "bg", color: bg[1].toLowerCase() };
  // 區塊樣式（`blockStyle.ts`）：<div class="box" style="margin: …; padding: …">（color 欄位放 style 的內容）
  const box = BOX_OPEN.exec(line);
  if (box) return { type: "open", kind: "box", color: box[2], ...(box[1] ? { name: box[1] } : {}) };
  if (DIV_OPEN.test(line)) return { type: "open", kind: "div" };
  if (DIV_CLOSE.test(line)) return { type: "close" };
  return undefined;
}

/** name：區塊樣式套用的已存樣式名稱（只有 box 用，`data-style`） */
export function openTag(kind: ContainerKind, width?: number, color?: string, name?: string): string {
  if (kind === "bg") return color && color.startsWith("#") ? `<div class="bg" style="background: ${color}">` : `<div class="bg-${color ?? "gray"}">`;
  if (kind === "align") return `<div class="align-${color ?? "center"}">`;
  if (kind === "size") return `<div class="width-${color ?? "100"}">`;
  if (kind === "cap") return `<div class="caption-${color ?? "top"}">`;
  if (kind === "box") return `<div class="box"${name ? ` data-style="${name}"` : ""} style="${color ?? ""}">`;
  return width !== undefined && Math.abs(width - 1) > 0.005
    ? `<div class="${kind}" style="flex: ${+width.toFixed(2)}">`
    : `<div class="${kind}">`;
}

export interface Container {
  type: "container";
  kind: ContainerKind;
  open: Unit;
  close: Unit;
  /** 欄寬比例（flex-grow），預設 1 */
  width: number;
  /** 區塊背景的顏色（kind 為 bg 時） */
  color?: string;
  /** 區塊樣式套用的已存樣式名稱（kind 為 box 時，`data-style`） */
  name?: string;
  children: TreeNode[];
}

export interface Leaf {
  type: "leaf";
  unit: Unit;
}

export type TreeNode = Container | Leaf;

/** 依標籤把區塊組成樹；沒配對的標籤當一般 HTML 區塊。 */
export function buildTree(units: Unit[]): TreeNode[] {
  interface Frame {
    kind: ContainerKind | "div";
    open: Unit | null;
    width: number;
    color?: string;
    name?: string;
    children: TreeNode[];
  }
  const stack: Frame[] = [{ kind: "div", open: null, width: 1, children: [] }];
  const leaf = (unit: Unit): Leaf => ({ type: "leaf", unit });
  for (const u of units) {
    const top = stack[stack.length - 1];
    if (u.tag?.type === "open") {
      stack.push({ kind: u.tag.kind, open: u, width: u.tag.width ?? 1, color: u.tag.color, name: u.tag.name, children: [] });
    } else if (u.tag?.type === "close" && stack.length > 1) {
      stack.pop();
      const parent = stack[stack.length - 1];
      if (top.kind === "div") parent.children.push(leaf(top.open!), ...top.children, leaf(u));
      else
        parent.children.push({
          type: "container",
          kind: top.kind,
          open: top.open!,
          close: u,
          width: top.width,
          color: top.color,
          ...(top.name ? { name: top.name } : {}),
          children: top.children,
        });
    } else {
      top.children.push(leaf(u));
    }
  }
  while (stack.length > 1) {
    const f = stack.pop()!;
    stack[stack.length - 1].children.push(leaf(f.open!), ...f.children);
  }
  return stack[0].children;
}

/** 樹中所有看得到的區塊（不含版面標籤），依文件順序。 */
export function leaves(nodes: TreeNode[], out: Unit[] = []): Unit[] {
  for (const n of nodes) {
    if (n.type === "leaf") out.push(n.unit);
    else leaves(n.children, out);
  }
  return out;
}

export interface Located {
  leaf: Leaf;
  siblings: TreeNode[];
  index: number;
  /** 由外到內的容器 */
  ancestors: Container[];
}

/** 找出起始行為 start 的區塊在樹中的位置。 */
export function locate(nodes: TreeNode[], start: number, ancestors: Container[] = []): Located | null {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.type === "leaf") {
      if (n.unit.start === start) return { leaf: n, siblings: nodes, index: i, ancestors };
    } else {
      const found = locate(n.children, start, [...ancestors, n]);
      if (found) return found;
    }
  }
  return null;
}

export interface ListInfo {
  ordered: boolean;
  /** 這個項目在有序清單中的編號 */
  number: number;
  /** 同一份清單的識別（清單起始行） */
  listStart: number;
  index: number;
  /** 巢狀的層數：頂層清單的項目是 0，子清單的項目是 1… */
  depth: number;
  /** 所在的頂層清單（它的起始行；欄位、縮排、背景色只能包整份頂層清單） */
  top: number;
  /** 連同子清單的結束行（不含，已去掉尾端空白行）；沒有子清單就是 end */
  group: number;
}

/** 頂層區塊（清單整個算一個），用來組回完整 HTML。 */
interface TopBlock {
  html: string;
  units: Unit[];
}

export interface ParsedDoc {
  lines: string[];
  /** 所有區塊，包含版面標籤 */
  units: Unit[];
  /** 依版面標籤組成的樹 */
  tree: TreeNode[];
  /** 看得到的區塊（不含版面標籤），依文件順序 */
  blocks: Unit[];
  /** markdown-it 的 env（含連結參考定義），渲染單一區塊的行內內容時要用 */
  env: Record<string, unknown>;
  /** 與 md.render(source) 完全相同的 HTML，由區塊組回來 */
  html: string;
}

export const isBlank = (line: string | undefined) => line !== undefined && /^[ \t]*$/.test(line);

function trimEnd(lines: string[], start: number, end: number): number {
  while (end > start + 1 && isBlank(lines[end - 1])) end--;
  return end;
}

function kindOf(token: Token): UnitKind {
  switch (token.type) {
    case "paragraph_open":
      return "paragraph";
    case "heading_open":
      return "heading";
    case "fence":
    case "code_block":
      return "code";
    case "blockquote_open":
      return "quote";
    case "hr":
      return "hr";
    case "html_block":
    // Markdown 表格和 HTML 表格一樣：整個區塊用表格編輯器（`Editor.tsx` 的 tableMode）
    case "table_open":
      return "html";
    default:
      return "paragraph";
  }
}

/** 找出與 tokens[i]（nesting 1）配對的 close token 索引。 */
function closeOf(tokens: Token[], i: number): number {
  const level = tokens[i].level;
  for (let j = i + 1; j < tokens.length; j++) {
    if (tokens[j].level === level && tokens[j].nesting === -1) return j;
  }
  return tokens.length - 1;
}

export function splitLines(source: string): string[] {
  return source.split("\n");
}

export function parseDoc(source: string): ParsedDoc {
  const lines = splitLines(source);
  const env: Record<string, unknown> = {};
  const tokens = md.parse(source, env);
  const opts = md.options;
  const render = (slice: Token[]) => md.renderer.render(slice, opts, env);

  /**
   * 一份清單（tokens[i] 是 list open、last 是它的 close）的項目。項目只佔自己的內容（第一個段落），
   * 裡面接著的子清單、段落等等各自是區塊，排在它後面（像 Notion：子清單的項目、拿掉編號的子項目都還在那一層）。
   */
  const listUnits = (i: number, last: number, depth: number, top: number): Unit[] => {
    const ordered = tokens[i].type === "ordered_list_open";
    const first = Number(tokens[i].attrGet("start") ?? 1);
    const map = tokens[i].map ?? [0, 0];
    const units: Unit[] = [];
    let index = 0;
    for (let j = i + 1; j < last; j++) {
      if (tokens[j].type !== "list_item_open") continue;
      const close = closeOf(tokens, j);
      const [s, e] = tokens[j].map ?? [map[0], map[1]];
      // 項目的直接子節點
      const kids: number[] = [];
      for (let k = j + 1; k < close; k++) {
        const x = tokens[k];
        if (x.level !== tokens[j].level + 1 || x.nesting === -1) continue;
        kids.push(k);
        if (x.nesting === 1) k = closeOf(tokens, k);
      }
      const isList = (k: number) => tokens[k].type === "bullet_list_open" || tokens[k].type === "ordered_list_open";
      // 項目自己的內容：第一個子節點（第一個就是子清單時，項目自己是空的）
      const own = kids.length && !isList(kids[0]) ? 1 : 0;
      const rest = kids.slice(own);
      const restLine = rest.length ? (tokens[rest[0]].map?.[0] ?? s) : s;
      const split = rest.length > 0 && restLine > s;
      const group = trimEnd(lines, s, e);
      const end = split ? trimEnd(lines, s, restLine) : group;
      units.push({
        kind: "item",
        start: s,
        end,
        html: render(tokens.slice(j + 1, split ? rest[0] : close)),
        list: { ordered, number: first + index, listStart: map[0], index, depth, top, group },
        ...(depth ? { nest: depth } : {}),
        task: lineTask(lines[s] ?? "")?.state,
        check: isCheckLine(lines[s] ?? "") || undefined,
        when: end - s === 1 ? (lineWhen(lines[s] ?? "") ?? undefined) : undefined,
      });
      if (split) {
        for (const k of rest) {
          const kc = tokens[k].nesting === 1 ? closeOf(tokens, k) : k;
          if (isList(k)) {
            units.push(...listUnits(k, kc, depth + 1, top));
            continue;
          }
          // 項目裡的段落等等：在項目內容的位置（比項目深一層）
          const [a, b] = tokens[k].map ?? [s, e];
          const unit: Unit = { kind: kindOf(tokens[k]), start: a, end: trimEnd(lines, a, b), html: render(tokens.slice(k, kc + 1)), nest: depth + 1, inList: top };
          if (tokens[k].type === "heading_open") unit.level = Number(tokens[k].tag.slice(1));
          units.push(unit);
        }
      }
      index++;
      j = close;
    }
    return units;
  };

  const tops: TopBlock[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const last = t.nesting === 1 ? closeOf(tokens, i) : i;
    const map = t.map ?? [0, 0];

    if (t.type === "bullet_list_open" || t.type === "ordered_list_open") {
      let html = md.renderer.renderToken(tokens, i, opts);
      for (let j = i + 1; j < last; j++) {
        if (tokens[j].type !== "list_item_open") continue;
        const close = closeOf(tokens, j);
        html +=
          md.renderer.renderToken(tokens, j, opts) +
          render(tokens.slice(j + 1, close)) +
          md.renderer.renderToken(tokens, close, opts);
        j = close;
      }
      html += md.renderer.renderToken(tokens, last, opts);
      tops.push({ html, units: listUnits(i, last, 0, map[0]) });
    } else {
      const html = render(tokens.slice(i, last + 1));
      const unit: Unit = { kind: kindOf(t), start: map[0], end: trimEnd(lines, map[0], map[1]), html };
      if (t.type === "heading_open") unit.level = Number(t.tag.slice(1));
      tops.push({ html, units: [unit] });
    }
    i = last;
  }

  const units = tops.flatMap((b) => b.units);

  // 沒有被任何 token 涵蓋的非空白行（連結參考定義）：做成「原始碼」區塊，才看得到、改得到。
  const covered = new Uint8Array(lines.length);
  for (const u of units) covered.fill(1, u.start, Math.max(u.start, u.end));
  for (const t of tokens) if (t.level === 0 && t.map) covered.fill(1, t.map[0], t.map[1]);
  const extra: Unit[] = [];
  for (let l = 0; l < lines.length; l++) {
    if (covered[l] || isBlank(lines[l])) continue;
    let e = l + 1;
    while (e < lines.length && !covered[e] && !isBlank(lines[e])) e++;
    extra.push({ kind: "source", start: l, end: e, html: "" });
    l = e - 1;
  }

  const all = extra.length ? [...units, ...extra].sort((a, b) => a.start - b.start) : units;
  for (const u of all) {
    if (u.kind === "html" && u.end - u.start === 1) u.tag = parseTag(lines[u.start]);
  }
  const tree = buildTree(all);
  return { lines, units: all, tree, blocks: leaves(tree), html: tops.map((b) => b.html).join(""), env };
}

/** 直接用 CommonMark 渲染整份文件（給匯出／測試對照用）。 */
export function renderMarkdown(source: string): string {
  return md.render(source);
}
