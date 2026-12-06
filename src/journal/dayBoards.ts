import { call, hasBackend } from "../shell/backend";
import { localDeskStore } from "../desk/store";
import {
  addCard,
  addEdge,
  boundsOf,
  cardRect,
  isEmptyBoard,
  isLinkRef,
  parseBoard,
  readingOrder,
  serializeBoard,
  updateCard,
  updateEdge,
  type Board,
  type Card,
  type CardRef,
  type Edge,
} from "../desk/board";
import type { DocStore } from "./useJournals";
import { citeRemark } from "../drawer/citeRef";
import { isAnnotation } from "../drawer/model";
import { taskRows, taskTitle } from "../desk/taskCard";

/**
 * 日記每一天的白板（Journal 的 Whiteboard 分頁）。
 *
 * - 存在 `journals/boards/2026_11_17.json`（Rust `day_board_list`／`day_board_read`／`day_board_write`），
 *   只有前端時存在 localStorage（`banyan.dayBoard.日期`）。內容是白板的 JSON，和 Desk 檔案的 `board` 同一種格式。
 * - 用 `useDocs` 管理，鍵是日期（`YYYY-MM-DD`）。白板空了寫空字串（檔案刪掉）。
 * - Desk 的白板可以放「某天的白板」卡片（`CardRef` 的 `dayboard`），顯示縮圖，連按兩下打開那天。
 * - Cards 分頁把所有日子白板上的卡片集中在一起（`gatherCards`），可以搜尋。
 */

export function defaultDayBoardStore(): DocStore {
  return hasBackend()
    ? {
        list: () => call<string[]>("day_board_list"),
        read: (date) => call<string>("day_board_read", { date }),
        write: (date, content) => call<void>("day_board_write", { date, content }),
      }
    : localDeskStore(window.localStorage, "banyan.dayBoard.");
}

/** 記住畫面位置用的名稱（和 Desk 檔案共用 `desk/store.ts` 的 camera，加前綴才不會撞名） */
export const dayBoardName = (date: string) => `day:${date}`;

/** 白板 JSON → 要存的內容：空的白板是空字串（不留檔案） */
export function dayBoardContent(json: string): string {
  const b = parseBoard(json);
  return isEmptyBoard(b) ? "" : serializeBoard(b);
}

/** 集中起來的一張卡片 */
export interface GatheredCard {
  date: string;
  card: Card;
  /** 卡片的種類（顯示圖示、篩選用） */
  kind: CardRef["kind"];
  /** 標題（頁面名稱、日期；便利貼、程式碼是第一行） */
  title: string;
  /** 內文摘要（一行） */
  snippet: string;
  /** 第一張圖片（`media/…`、網址；Card Library 顯示用） */
  image?: string;
  /** 內容裡的 `#標籤`（不分大小寫去重複，照出現順序） */
  tags: string[];
}

/** 文件內容的讀法（頁面、日記的卡片要拿內容當摘要；沒讀進來就是 undefined） */
export interface CardSources {
  page: (name: string) => string | undefined;
  day: (date: string) => string | undefined;
  dayTitle: (date: string) => string;
}

const MAX_SNIPPET = 160;

/** Markdown → 一行純文字（拿掉標題記號、清單記號、強調記號、任務標記） */
export function plainLines(md: string): string[] {
  return md
    .split("\n")
    .map((l) =>
      l
        .replace(/^\s*(#{1,6}\s+|[-*+]\s+(\{[ x<o-]?\}\s*|\[[ xX]\]\s*)?|\d+[.)]\s+|>\s?)/, "")
        .replace(/[*_`~]+/g, "")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/!?\[\[([^\]]+)\]\]/g, "$1")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/<[^>]+>/g, "")
        .trim(),
    )
    .filter(Boolean);
}

const clip = (s: string) => (s.length > MAX_SNIPPET ? s.slice(0, MAX_SNIPPET - 1) + "…" : s);

/** 一張卡片的標題與摘要 */
export function describeCard(card: Card, src: CardSources): { title: string; snippet: string } {
  const r = card.ref;
  switch (r.kind) {
    case "note": {
      const [first = "", ...rest] = plainLines(card.text);
      return { title: first || "Empty note", snippet: clip(rest.join(" ")) };
    }
    case "code": {
      const lines = card.text.split("\n").filter((l) => l.trim());
      return { title: r.lang ? `Code · ${r.lang}` : "Code", snippet: clip(lines.slice(0, 3).join(" ").trim()) };
    }
    case "task": {
      const rows = taskRows(card.text);
      const left = rows.filter((x) => x.state === "open" || x.state === "scheduled").length;
      return { title: `${taskTitle(card.text) || "Tasks"} · ${left} open`, snippet: clip(rows.map((x) => plainLines(x.text).join(" ")).filter(Boolean).join(" · ")) };
    }
    case "page":
      return { title: r.name, snippet: clip(plainLines(src.page(r.name) ?? "").filter((l) => l !== r.name).join(" ")) };
    case "day":
      return { title: src.dayTitle(r.date), snippet: clip(plainLines(src.day(r.date) ?? "").join(" ")) };
    case "media":
      return { title: r.type === "image" ? "Image" : "Video", snippet: r.src.startsWith("data:") ? "" : r.src.split("/").pop() ?? "" };
    case "draw":
      return { title: "Diagram", snippet: "" };
    case "sheet":
      return { title: "Table", snippet: "" };
    case "dayboard":
      return { title: `${src.dayTitle(r.date)} whiteboard`, snippet: "" };
    case "daycard":
      return { title: `Card from ${src.dayTitle(r.date)}`, snippet: "" };
    case "daysection":
      return { title: `Section from ${src.dayTitle(r.date)}`, snippet: "" };
    case "annot": {
      // Drawer 的標註：原文當標題、評論當摘要
      const rm = citeRemark(r.name);
      const a = rm && isAnnotation(rm.remark) ? rm.remark : null;
      const one = (s: string) => s.trim().replace(/\s+/g, " ");
      return { title: clip(one(a?.quote ?? "")) || "Annotation", snippet: clip(one(a?.text ?? "")) };
    }
  }
}

/**
 * 所有日子白板上的卡片：新的日子在前，同一天照閱讀順序（由上到下、由左到右）。
 * 心智圖不是卡片，不算進來。
 */
export function gatherCards(contents: Record<string, string>, src: CardSources): GatheredCard[] {
  const out: GatheredCard[] = [];
  const dates = Object.keys(contents).sort().reverse();
  for (const date of dates) {
    const b = parseBoard(contents[date] || "{}");
    for (const card of readingOrder(b.cards)) {
      out.push({ date, card, kind: card.ref.kind, ...describeCard(card, src), ...cardExtras(card, src) });
    }
  }
  return out;
}

/** 卡片挑選器可以單獨引用的卡片種類（頁面、日記本來就能直接放；參照的卡片不再參照） */
export const referable = (k: CardRef["kind"]) => k === "note" || k === "code" || k === "task" || k === "media" || k === "draw" || k === "sheet";

/** 某天白板上的一張卡片（找不到就是 undefined） */
export function dayCardOf(contents: Record<string, string>, date: string, id: string): Card | undefined {
  const j = contents[date];
  return j ? parseBoard(j).cards.find((c) => c.id === id) : undefined;
}

/** 搜尋：每個詞（空白分開）都要出現在標題、摘要、日期或內容裡（不分大小寫） */
export function filterCards(list: GatheredCard[], query: string, src: CardSources): GatheredCard[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((g) => {
    const r = g.card.ref;
    const body = r.kind === "page" ? src.page(r.name) ?? "" : r.kind === "day" ? src.day(r.date) ?? "" : g.card.text.length < 20000 ? g.card.text : "";
    const hay = `${g.title}\n${g.snippet}\n${g.date}\n${src.dayTitle(g.date)}\n${body}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Markdown 裡的第一張圖片：`![…](路徑)` 或 `<img src="…">` */
export function firstImage(md: string): string | undefined {
  const m = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|<img\b[^>]*\bsrc=["']([^"']+)["']/i.exec(md);
  return m ? (m[1] ?? m[2]) : undefined;
}

/**
 * 內容裡的 `#標籤`：# 前面是開頭或空白，後面接著不是空白與標點的字（`# 標題` 的 # 後面是空白，不算）。
 * 程式碼區塊裡的不算。
 */
export function findTags(md: string): string[] {
  const text = md.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/(^|[\s(（])#([^\s#.,;:!?()[\]{}<>"'`，。、；：！？（）「」『』【】]+)/g)) {
    const k = m[2].toLowerCase();
    if (/^\d+$/.test(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(m[2]);
  }
  return out;
}

/** 卡片的圖片與標籤（便利貼看自己的內容，頁面、日記看那份文件，圖片卡片就是那張圖） */
function cardExtras(card: Card, src: CardSources): { image?: string; tags: string[] } {
  const r = card.ref;
  const md = r.kind === "note" ? card.text : r.kind === "page" ? src.page(r.name) ?? "" : r.kind === "day" ? src.day(r.date) ?? "" : "";
  const image = r.kind === "media" ? (r.type === "image" ? r.src : undefined) : firstImage(md);
  return { ...(image ? { image } : {}), tags: findTags(md) };
}

/** Card Library 的種類篩選（一個選項可以包含好幾種卡片） */
export const CARD_TYPES: { id: string; label: string; kinds: CardRef["kind"][] }[] = [
  { id: "note", label: "Notes", kinds: ["note"] },
  { id: "page", label: "Pages", kinds: ["page"] },
  { id: "day", label: "Journals", kinds: ["day"] },
  { id: "media", label: "Images & video", kinds: ["media"] },
  { id: "code", label: "Code", kinds: ["code"] },
  { id: "task", label: "Tasks", kinds: ["task"] },
  { id: "draw", label: "Diagrams", kinds: ["draw"] },
  { id: "sheet", label: "Tables", kinds: ["sheet"] },
  { id: "board", label: "Whiteboards", kinds: ["dayboard"] },
];

/** 日期範圍（卡片所在的那一天） */
export type DateRange = "any" | "today" | "week" | "month";
export const DATE_RANGES: { id: DateRange; label: string; days: number }[] = [
  { id: "any", label: "Any time", days: Infinity },
  { id: "today", label: "Today", days: 1 },
  { id: "week", label: "Last 7 days", days: 7 },
  { id: "month", label: "Last 30 days", days: 30 },
];

export interface LibraryFilter {
  /** 選了的種類（`CARD_TYPES` 的 id；空的＝全部） */
  types: string[];
  range: DateRange;
  /** 選了的標籤（有任何一個就算；不分大小寫） */
  tags: string[];
}
export const NO_FILTER: LibraryFilter = { types: [], range: "any", tags: [] };
export const isFiltered = (f: LibraryFilter) => f.types.length > 0 || f.range !== "any" || f.tags.length > 0;

/** 兩個 `YYYY-MM-DD` 差幾天（a − b） */
function daysBetween(a: string, b: string): number {
  const t = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.round((t(a) - t(b)) / 86400000);
}

/** 依種類、日期、標籤篩選（now 是今天） */
export function applyLibraryFilter(list: GatheredCard[], f: LibraryFilter, now: string): GatheredCard[] {
  const kinds = new Set(CARD_TYPES.filter((t) => f.types.includes(t.id)).flatMap((t) => t.kinds));
  const days = DATE_RANGES.find((r) => r.id === f.range)?.days ?? Infinity;
  const tags = new Set(f.tags.map((t) => t.toLowerCase()));
  return list.filter(
    (g) =>
      (!kinds.size || kinds.has(g.kind)) &&
      (days === Infinity || (daysBetween(now, g.date) < days && daysBetween(now, g.date) >= 0)) &&
      (!tags.size || g.tags.some((t) => tags.has(t.toLowerCase()))),
  );
}

/** 所有標籤與用了幾張卡片（多的在前，一樣多照名稱） */
export function tagCounts(list: GatheredCard[]): { tag: string; count: number }[] {
  const m = new Map<string, { tag: string; count: number }>();
  for (const g of list) {
    for (const t of g.tags) {
      const k = t.toLowerCase();
      const e = m.get(k);
      if (e) e.count++;
      else m.set(k, { tag: t, count: 1 });
    }
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export type CardSort = "newest" | "oldest" | "title";
export const CARD_SORTS: { id: CardSort; label: string }[] = [
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
  { id: "title", label: "Title A–Z" },
];

/** 排序：日期新到舊（同一天照白板的閱讀順序）、舊到新、標題 */
export function sortCards(list: GatheredCard[], by: CardSort): GatheredCard[] {
  if (by === "newest") return list;
  if (by === "title") return [...list].sort((a, b) => a.title.localeCompare(b.title) || b.date.localeCompare(a.date));
  // 舊到新：日期反過來，同一天的順序不變
  return [...list].map((g, i) => ({ g, i })).sort((a, b) => a.g.date.localeCompare(b.g.date) || a.i - b.i).map((x) => x.g);
}

/** 依日期分組（保持原本的順序） */
export function groupByDate(list: GatheredCard[]): { date: string; cards: GatheredCard[] }[] {
  const out: { date: string; cards: GatheredCard[] }[] = [];
  for (const g of list) {
    const last = out[out.length - 1];
    if (last?.date === g.date) last.cards.push(g);
    else out.push({ date: g.date, cards: [g] });
  }
  return out;
}

/** 某一天要放的卡片與它們之間的連線 */
export interface DayPick {
  date: string;
  cards: Card[];
  edges?: Edge[];
}

/** 好幾天的卡片一起放時，每天一組，組與組上下的間距 */
const GROUP_GAP = 60;

/**
 * 某天白板上的卡片放到另一張白板（Desk 檔案的白板）：一律是參照——頁面、日記、某天的白板、已經是參照的卡片照原本的參照，
 * 其他（便利貼、程式碼、媒體、圖表、表格）變成 `daycard`。同一天的卡片彼此的相對位置與大小不變，它們之間的連線也一起帶過去；
 * 好幾天時每天一組、照給的順序由上往下排。沒給 at（左上角）就放在既有內容的右邊、上緣對齊。
 * 已經在白板上的不再加（連線接到原本那張）。ids 是新加的卡片。
 */
export function placeJournalCards(target: Board, picks: DayPick[], at?: { x: number; y: number }): { board: Board; added: number; ids: string[] } {
  const groups = picks.filter((p) => p.cards.length);
  if (!groups.length) return { board: target, added: 0, ids: [] };
  const have = boundsOf([...target.cards.map((c) => cardRect(c)), ...target.sections]);
  const x0 = at ? at.x : have ? have.x + have.w + 80 : 0;
  let y = at ? at.y : have ? have.y : 0;
  let b = target;
  const newIds: string[] = [];
  for (const g of groups) {
    const from = boundsOf(g.cards.map((c) => cardRect(c)))!;
    const dx = x0 - from.x;
    const dy = y - from.y;
    y += from.h + GROUP_GAP;
    const ids = new Map<string, string>();
    for (const c of g.cards) {
      const ref: CardRef = isLinkRef(c.ref) ? c.ref : { kind: "daycard", date: g.date, card: c.id };
      const res = addCard(b, ref, c.x + dx, c.y + dy);
      b = res.added ? updateCard(res.board, res.id, { w: c.w, h: c.h }) : res.board;
      if (res.added) newIds.push(res.id);
      ids.set(c.id, res.id);
    }
    for (const e of g.edges ?? []) {
      const a = ids.get(e.from);
      const z = ids.get(e.to);
      if (!a || !z) continue;
      const res = addEdge(b, a, z);
      b = res.id && e.label ? updateEdge(res.board, res.id, { label: e.label }) : res.board;
    }
  }
  return { board: b, added: newIds.length, ids: newIds };
}

/** 一天的卡片放到既有內容的右邊（`placeJournalCards` 的一天版） */
export function placeDayCards(target: Board, date: string, cards: Card[], edges: Edge[] = []): { board: Board; added: number } {
  const r = placeJournalCards(target, [{ date, cards, edges }]);
  return { board: r.board, added: r.added };
}

/** 從某天的白板挑出這些卡片（照白板上的順序）與它們之間的連線 */
export function pickFromDay(contents: Record<string, string>, date: string, ids: Iterable<string>): DayPick {
  const day = parseBoard(contents[date] || "{}");
  const want = new Set(ids);
  return { date, cards: day.cards.filter((c) => want.has(c.id)), edges: day.edges.filter((e) => want.has(e.from) && want.has(e.to)) };
}
