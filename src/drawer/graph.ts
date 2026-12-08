/**
 * Drawer 的關聯圖（Graph 頁）：文獻、引用它們的文件與卡片，以及它們之間的連結。
 *
 * 節點有五種：文獻（條目）、頁面、日記、Dock 文件（Markdown 的 note／word／slides）、白板卡片
 * （Desk 檔案的白板與每天的白板）。邊有兩種：`cite`（文件或卡片引用了文獻：`[[@引用鍵]]`、
 * `[[@引用鍵#r1]]`、卡片的 `cites`）與 `link`（文件之間的 `[[…]]`、卡片指向的頁面或日記）。
 *
 * 只畫和文獻有關的東西：有引用文獻的文件與卡片、被引用的文獻；`link` 只畫在這些節點之間，
 * 否則整個知識庫都會被拉進來。條目的筆記頁 `@引用鍵` 算是條目本身（筆記裡的引用＝文獻之間的關聯）。
 *
 * 純函式：資料從 App 的記憶體來（`useDocs` 的 contents），不讀檔。
 */
import { searchWords } from "../util/basics";
import { creatorSummary, parseCiteName, yearOf, type Item } from "./model";
import { extractRefs, pageKey } from "../pages/pageRef";
import { isDateKey } from "../journal/journal";
import { cardCites, parseBoard, readingOrder, sectionCites, type Board } from "../desk/board";
import { isDataKind, parseFile } from "../desk/file";
import { docLinkName, linkKey } from "../desk/docLinks";
import { describeCard, type CardSources } from "../journal/dayBoards";

export type GraphKind = "item" | "page" | "day" | "doc" | "card";

/** 點了節點要打開的東西 */
export type GraphTarget =
  | { kind: "item"; id: string }
  | { kind: "page"; name: string }
  | { kind: "day"; date: string }
  | { kind: "doc"; file: string; doc: string }
  /** 白板上的一張卡片：`board` 是它所在的白板（某天的白板或 Desk 檔案的白板） */
  | { kind: "card"; board: { kind: "day"; date: string } | { kind: "file"; name: string }; card: string };

export interface GraphNode {
  id: string;
  kind: GraphKind;
  label: string;
  /** 第二行：作者與年份、所在的檔案或白板 */
  detail: string;
  target: GraphTarget;
}

export interface GraphEdge {
  /** 引用的一方（文件、卡片）；`link` 是連結出去的一方 */
  from: string;
  to: string;
  kind: "cite" | "link";
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphInput {
  /** 文獻庫的條目（垃圾桶裡的、沒有引用鍵的不算） */
  items: Item[];
  journals: Record<string, string>;
  pages: Record<string, string>;
  /** Desk 檔案的 JSON（鍵是檔名） */
  files: Record<string, string>;
  /** 每天的白板 JSON（鍵是日期） */
  dayBoards: Record<string, string>;
  dayTitle: (date: string) => string;
  /** 也畫沒有被引用的文獻 */
  allItems?: boolean;
}

export const itemNode = (id: string) => `i:${id}`;
const pageNode = (name: string) => `p:${pageKey(name)}`;
const dayNode = (date: string) => `d:${date}`;
const docNode = (file: string, id: string) => `o:${file}/${id}`;
const cardNode = (where: string, id: string) => `c:${where}/${id}`;

/** 作者與年份：`Smith et al. · 2020`（給節點的第二行） */
const itemDetail = (it: Item) => [creatorSummary(it), yearOf(it.date)].filter(Boolean).join(" · ");

interface Holder {
  node: GraphNode;
  /** 引用的條目（節點 id） */
  cites: Set<string>;
  /** 連到的節點 id（可能不在圖上，最後才篩） */
  links: Set<string>;
}

export function buildGraph(input: GraphInput): Graph {
  const items = input.items.filter((i) => !i.trashed && i.key);
  const byKey = new Map(items.map((i) => [i.key.toLowerCase(), i]));
  const pageKeys = new Set(Object.keys(input.pages).map(pageKey));

  // Dock 文件連結 `[[檔案/標題]]`：和頁面同名時頁面優先（跟編輯器的 `setDocLinks` 一樣）
  const docByLink = new Map<string, string>();
  const files = Object.entries(input.files).map(([name, json]) => ({ name, file: parseFile(json) }));
  for (const { name, file } of files) {
    for (const d of file.docs) {
      const k = linkKey(docLinkName(name, d.title));
      if (!pageKeys.has(k) && !docByLink.has(k)) docByLink.set(k, docNode(name, d.id));
    }
  }

  const nodes = new Map<string, GraphNode>();
  for (const it of items) {
    nodes.set(itemNode(it.id), { id: itemNode(it.id), kind: "item", label: it.title.trim() || "Untitled", detail: itemDetail(it) || it.key, target: { kind: "item", id: it.id } });
  }
  const holders = new Map<string, Holder>();
  const holder = (node: GraphNode): Holder => {
    let h = holders.get(node.id);
    if (!h) holders.set(node.id, (h = { node, cites: new Set(), links: new Set() }));
    return h;
  };

  /** 名稱 → 條目節點（不認得就是 null） */
  const citeOf = (name: string): string | null => {
    const c = parseCiteName(name);
    const it = c && byKey.get(c.key.toLowerCase());
    return it ? itemNode(it.id) : null;
  };
  /** 名稱 → 連結的節點 id（頁面、日記、Dock 文件） */
  const linkOf = (name: string): string => {
    if (isDateKey(name.trim())) return dayNode(name.trim());
    const k = pageKey(name);
    if (pageKeys.has(k)) return pageNode(name);
    // Excel 的表格、圖表 `檔案/標題#^id` 也算那份文件
    return docByLink.get(linkKey(name.replace(/#\^[^#]*$/, ""))) ?? pageNode(name);
  };
  const scan = (h: Holder, source: string) => {
    if (!source.includes("[[")) return;
    for (const name of extractRefs(source)) {
      const cite = citeOf(name);
      if (cite) h.cites.add(cite);
      else h.links.add(linkOf(name));
    }
  };

  // 頁面：條目的筆記頁 `@引用鍵` 就是條目本身
  for (const [name, content] of Object.entries(input.pages)) {
    const self = citeOf(name);
    const node = self ? nodes.get(self)! : { id: pageNode(name), kind: "page" as const, label: name, detail: "Page", target: { kind: "page" as const, name } };
    scan(holder(node), content);
  }
  for (const [date, content] of Object.entries(input.journals)) {
    scan(holder({ id: dayNode(date), kind: "day", label: input.dayTitle(date), detail: "Journal", target: { kind: "day", date } }), content);
  }
  for (const { name, file } of files) {
    for (const d of file.docs) {
      if (isDataKind(d.kind)) continue;
      scan(holder({ id: docNode(name, d.id), kind: "doc", label: d.title, detail: name, target: { kind: "doc", file: name, doc: d.id } }), d.content);
    }
  }

  // 白板卡片
  const src: CardSources = {
    page: (n) => input.pages[n],
    day: (d) => input.journals[d],
    dayTitle: input.dayTitle,
  };
  type BoardAt = Extract<GraphTarget, { kind: "card" }>["board"];
  const cards = (where: string, board: BoardAt, b: Board, detail: string) => {
    // 文獻區段裡的卡片也算引用那個條目（`Section.cite`）
    const filed = sectionCites(b);
    for (const card of readingOrder(b.cards)) {
      // 引用另一天白板上的卡片：引用存在原本那張上，這張只是參照
      if (card.ref.kind === "daycard") continue;
      const h: Holder = {
        node: { id: cardNode(where, card.id), kind: "card", label: describeCard(card, src).title, detail, target: { kind: "card", board, card: card.id } },
        cites: new Set(),
        links: new Set(),
      };
      for (const c of cardCites(card, filed) ?? []) {
        const n = citeOf(`@${c}`);
        if (n) h.cites.add(n);
      }
      if (card.ref.kind === "note") scan(h, card.text);
      // 標註卡片：算是引用那個條目
      if (card.ref.kind === "annot") {
        const n = citeOf(card.ref.name);
        if (n) h.cites.add(n);
      }
      if (card.ref.kind === "page") h.links.add(pageNode(card.ref.name));
      if (card.ref.kind === "day") h.links.add(dayNode(card.ref.date));
      if (h.cites.size) holders.set(h.node.id, h);
    }
  };
  for (const [date, json] of Object.entries(input.dayBoards)) cards(`d:${date}`, { kind: "day", date }, parseBoard(safeJson(json)), `${input.dayTitle(date)} whiteboard`);
  for (const { name, file } of files) cards(`f:${name}`, { kind: "file", name }, file.board, `${name} · Whiteboard`);

  // 圖上的節點：有引用文獻的、被引用的文獻（要的話所有文獻）
  const shown = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const addEdge = (from: string, to: string, kind: GraphEdge["kind"]) => {
    if (from === to) return;
    const k = from < to ? `${from}|${to}` : `${to}|${from}`;
    if (seen.has(k)) return;
    seen.add(k);
    edges.push({ from, to, kind });
  };
  for (const h of holders.values()) {
    if (!h.cites.size) continue;
    shown.set(h.node.id, h.node);
    for (const c of h.cites) {
      shown.set(c, nodes.get(c)!);
      addEdge(h.node.id, c, "cite");
    }
  }
  if (input.allItems) for (const [id, n] of nodes) shown.set(id, n);
  for (const h of holders.values()) {
    if (!shown.has(h.node.id)) continue;
    for (const l of h.links) if (shown.has(l)) addEdge(h.node.id, l, "link");
  }
  // 次序固定（版面才穩定）：文獻在前，其他照種類與名稱
  const order: GraphKind[] = ["item", "doc", "page", "day", "card"];
  const list = [...shown.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.id.localeCompare(b.id));
  return { nodes: list, edges };
}

function safeJson(json: string): unknown {
  try {
    return JSON.parse(json || "{}");
  } catch {
    return {};
  }
}

/** 每個節點連到的節點 id */
export function neighbors(g: Graph): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>(g.nodes.map((n) => [n.id, new Set()]));
  for (const e of g.edges) {
    m.get(e.from)?.add(e.to);
    m.get(e.to)?.add(e.from);
  }
  return m;
}

/** 只留某些種類的節點（邊跟著拿掉） */
export function filterGraph(g: Graph, kinds: ReadonlySet<GraphKind>): Graph {
  const nodes = g.nodes.filter((n) => kinds.has(n.kind));
  const ids = new Set(nodes.map((n) => n.id));
  return { nodes, edges: g.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) };
}

/** 搜尋：每個詞都出現在名稱或第二行的節點 id */
export function searchGraph(g: Graph, query: string): Set<string> {
  const words = searchWords(query);
  const out = new Set<string>();
  if (!words.length) return out;
  for (const n of g.nodes) {
    const t = `${n.label} ${n.detail}`.toLowerCase();
    if (words.every((w) => t.includes(w))) out.add(n.id);
  }
  return out;
}

/* ─── 版面：力導向（Fruchterman–Reingold），起始位置由 id 決定，同樣的圖每次排出一樣的結果 ─── */

export interface Point {
  x: number;
  y: number;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 排版面：相連的互相吸引、所有節點互相排斥，再往中心拉一點（不相連的群組不會飄走）。
 * 大圖減少迴圈次數（n² × 次數有上限），畫面才不會卡住。
 */
export function layoutGraph(g: Graph, spacing = 80): Map<string, Point> {
  const n = g.nodes.length;
  const pos = g.nodes.map((node) => {
    const h = hash(node.id);
    const a = ((h % 3600) / 3600) * Math.PI * 2;
    const r = spacing * Math.sqrt(n) * (0.3 + ((h >>> 12) % 1000) / 1400);
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  });
  const index = new Map(g.nodes.map((node, i) => [node.id, i]));
  const links = g.edges.map((e) => [index.get(e.from)!, index.get(e.to)!] as const);
  const k = spacing;
  const iters = Math.max(40, Math.min(300, Math.floor(2e7 / Math.max(1, n * n))));
  let temp = k * Math.sqrt(n) * 0.5 + k;
  const cool = temp / (iters + 1);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  const far2 = (k * 3) ** 2;
  for (let it = 0; it < iters; it++) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let x = pos[i].x - pos[j].x;
        let y = pos[i].y - pos[j].y;
        let d2 = x * x + y * y;
        if (d2 < 0.01) {
          // 疊在一起：依次序推開
          x = ((i - j) % 7) * 0.1 + 0.1;
          y = 0.1;
          d2 = x * x + y * y;
        }
        // 離很遠的不再互相排斥：不相連的節點、群組才不會被推到老遠
        if (d2 > far2) continue;
        const f = (k * k) / d2;
        dx[i] += x * f;
        dy[i] += y * f;
        dx[j] -= x * f;
        dy[j] -= y * f;
      }
    }
    for (const [a, b] of links) {
      const x = pos[a].x - pos[b].x;
      const y = pos[a].y - pos[b].y;
      const d = Math.sqrt(x * x + y * y) || 0.01;
      const f = d / k;
      dx[a] -= x * f;
      dy[a] -= y * f;
      dx[b] += x * f;
      dy[b] += y * f;
    }
    for (let i = 0; i < n; i++) {
      dx[i] -= pos[i].x * 0.03;
      dy[i] -= pos[i].y * 0.03;
      const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) || 1;
      const step = Math.min(d, temp);
      pos[i].x += (dx[i] / d) * step;
      pos[i].y += (dy[i] / d) * step;
    }
    temp = Math.max(1, temp - cool);
  }
  return new Map(g.nodes.map((node, i) => [node.id, { x: Math.round(pos[i].x * 10) / 10, y: Math.round(pos[i].y * 10) / 10 }]));
}

/** 所有點的範圍（空的圖是 0） */
export function graphBounds(points: Iterable<Point>): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return x0 === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
