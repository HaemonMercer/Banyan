// AI 讀資料的工具（spec「伺服器的 MCP」第一批：search、read、links；read_pdf 在 pdf.ts）。
// 每次看一個工作區（Store），不給 AI 讀的白板上的東西一律看不到（scope.ts）。
// 伺服器（server/src/mcp.ts）透過打包好的 server/gen/ai.js 呼叫這裡；工具的名稱、說明、參數在 tools.json。
import type { JSONContent } from "@tiptap/core";
import { fragmentText, fragmentToMarkdown, jsonToMarkdown } from "../editor/markdown";
import { backlinksOf, boardsWithCard, cardBody, edgeLinksOf } from "../store/actions";
import { computedCards, listText } from "../store/compute";
import { akaHit, altNames } from "../refs/csl";
import { homeOf, rowsOf, textOf, valueOf } from "../store/database";
import { allDatabases, databasesOf } from "../store/dbActions";
import type { Snapshot, Store } from "../store/doc";
import { annotationsOf } from "../store/annotations";
import { docBody, findDoc, wordCount } from "../store/docs";
import { officeKind } from "../store/media";
import type { BoxItem, Calc, Card, DatabaseItem, DbRef, Item, PropDef, Rect } from "../store/model";
import { hiddenNote, hiddenOf, type Hidden } from "./scope";

/** 工具做不了時丟出這個；訊息直接給 AI 看 */
export class ToolError extends Error {}

/** 一次最多回傳多少字 */
export const PART = 20000;
const SNIPPET = 60;

export type Kind = "card" | "idea" | "reference" | "doc" | "board" | "database" | "pdf";
const KINDS: Kind[] = ["card", "idea", "reference", "doc", "board", "database", "pdf"];
const cardKind = (c: Card): Kind => (c.ref ? "reference" : c.idea ? "idea" : "card");

export interface Hit {
  id: string;
  kind: Kind;
  name: string;
  updatedAt: string;
  snippet: string;
}

/** 這次呼叫看到的資料：快照和不給讀的東西 */
export interface View {
  s: Store;
  snap: Snapshot;
  h: Hidden;
}
export const viewOf = (s: Store): View => {
  const snap = s.getSnapshot();
  return { s, snap, h: hiddenOf(snap) };
};

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
export const iso = (t: number) => (t ? new Date(t).toISOString() : "");
export const cardName = (v: View, id: string) => v.snap.cards[id]?.name || "未命名卡片";
export const boardName = (v: View, id: string) => v.snap.boards[id]?.title || "未命名白板";
export const docName = (v: View, id: string) => v.snap.docs[id]?.name || "未命名文件";
export const dbName = (db: DatabaseItem) => db.title || "未命名資料庫";
export const notFound = (id: string) => new ToolError(`找不到這個項目（id: ${id}），可能已經刪除，或不給 AI 讀。請用 search 重新找。`);
export const oneLine = (t: string) => t.replace(/\s+/g, " ").trim();

/** 卡片連結：附上 id 讓 AI 可以接著讀；不給讀的卡片不露出名字。
 *  轉 Markdown 時中括號會被跳脫，所以先放佔位字元，轉完再換成連結 */
const [L0, L1, L2] = ["\uE000", "\uE001", "\uE002"];
const linkOf = (v: View) => (id: string, name: string) =>
  v.h.cards.has(id) ? "@（不給 AI 讀的卡片）" : v.snap.cards[id] ? `${L0}${name}${L1}${id}${L2}` : `@${name}`;
const withLinks = (md: string) =>
  md.replace(/\uE000([^\uE001]*)\uE001([^\uE002]*)\uE002/g, (_, name: string, id: string) => `[@${name.replace(/\\([\\`*_[\]#+\-.!<>])/g, "$1")}](card:${id})`).trim();
export const markdownOf = (v: View, body: Parameters<typeof fragmentToMarkdown>[0]) => withLinks(fragmentToMarkdown(body, linkOf(v)));
/** 內容（JSON）轉成 AI 讀到的 Markdown：和 read 的一樣，edit_card 用來對照 */
export const jsonMarkdown = (v: View, json: JSONContent) => withLinks(jsonToMarkdown(json, null, linkOf(v)));

/** 找到第一個詞附近的一段文字 */
function snippetOf(text: string, terms: string[]): string {
  const flat = oneLine(text);
  const low = flat.toLowerCase();
  const found = terms.map((t) => low.indexOf(t)).filter((i) => i >= 0);
  const at = found.length ? Math.min(...found) : 0;
  const from = Math.max(0, at - SNIPPET / 2);
  const part = flat.slice(from, from + SNIPPET * 2);
  return (from > 0 ? "…" : "") + part + (from + SNIPPET * 2 < flat.length ? "…" : "");
}

/** 長的內容分段：第一段附上開頭的資訊，最後告訴 AI 從哪裡繼續 */
export function paged(head: string[], text: string, offset: number | undefined, empty: string): string {
  const from = Math.max(0, Math.floor(offset ?? 0) || 0);
  if (from > 0 && from >= text.length) throw new ToolError(`offset ${from} 超過內容的長度（${text.length} 字）。`);
  const part = text.slice(from, from + PART);
  const rest = text.length - from - part.length;
  const out = [...(from ? [] : [...head, ""]), part || empty];
  if (rest > 0) out.push("", `（還有 ${rest} 字沒讀，用 offset: ${from + part.length} 繼續）`);
  return out.join("\n");
}

// ---------- 資料庫 ----------

/** 資料庫物件在哪；連結的資料庫回傳它本身，來源另外用 sourceDb */
export function findDb(v: View, id: string): { boardId: string; db: DatabaseItem } | null {
  for (const [boardId, items] of Object.entries(v.snap.items)) {
    const it = items[id];
    if (it?.type === "database") return { boardId, db: it };
  }
  return null;
}

/** 連結的資料庫換成來源；來源不在或不給讀是 null */
export function sourceDb(v: View, id: string): { ref: DbRef; db: DatabaseItem } | null {
  const at = findDb(v, id);
  if (!at || v.h.dbs.has(id)) return null;
  const ref = homeOf(at.boardId, at.db);
  const db = v.snap.items[ref.boardId]?.[ref.dbId];
  return db?.type === "database" && !v.h.dbs.has(db.id) ? { ref, db } : null;
}

function calcText(v: View, c: Calc | undefined): string {
  if (!c) return "";
  switch (c.t) {
    case "num":
      return c.pct ? `${Math.round(c.v * 1000) / 10}%` : String(c.v);
    case "text":
    case "date":
      return c.v;
    case "range":
      return `${c.a} – ${c.b}`;
    case "bool":
      return c.v ? "是" : "否";
    case "list":
      return c.values.map((x) => listText(v.snap, c.prop, x)).join("、");
    case "err":
      return `（錯誤：${c.v}）`;
    default:
      return "";
  }
}

/** 一格的文字；連到不給讀的卡片不露出名字 */
export function cellText(v: View, card: Card | undefined, p: PropDef): string {
  if (!card) return "";
  if (p.type === "formula" || p.type === "rollup") return calcText(v, card.calc?.[p.id]);
  if (p.type === "relation") {
    const ids = (valueOf(card, p) as string[] | undefined) ?? [];
    return ids.map((id) => (v.h.cards.has(id) ? "（不給 AI 讀）" : cardName(v, id))).join("、");
  }
  return textOf(valueOf(card, p), p);
}

export const TYPE_NAMES: Record<string, string> = {
  select: "單選",
  multi: "多選",
  text: "文字",
  number: "數字",
  date: "日期",
  check: "勾選",
  url: "網址",
  created: "建立時間",
  updated: "最後修改",
  relation: "關聯",
  rollup: "彙總",
  formula: "公式",
};

// ---------- search ----------

export interface SearchArgs {
  query?: string;
  kind?: Kind[];
  database?: string;
  where?: Record<string, string>;
  limit?: number;
}

export function search(s: Store, a: SearchArgs | string, limit?: number): { total: number; results: Hit[] } {
  const args: SearchArgs = typeof a === "string" ? { query: a, limit } : a;
  const v = viewOf(s);
  const terms = words(args.query ?? "");
  const max = Math.min(50, Math.max(1, Math.floor(args.limit ?? 20) || 20));
  const kinds = new Set(args.kind?.length ? args.kind.filter((k) => KINDS.includes(k)) : KINDS);
  const where = Object.entries(args.where ?? {}).filter((e): e is [string, string] => typeof e[1] === "string");
  if (where.length && !args.database) throw new ToolError("where 要和 database 一起用：先指定資料庫，才知道欄位是哪些。");

  const hits: { hit: Hit; score: number; t: number }[] = [];
  // 文獻也比對其他名字；靠其他名字對上時，摘要前面寫「又名 …」，AI 才知道為什麼列出來
  const addCard = (c: Card) => {
    const alt = altNames(c.ref);
    const aka = akaHit(c.ref, terms.join(" "));
    add(cardKind(c), c.id, c.name || "未命名卡片", [...alt, c.body].join("\n"), c.updatedAt, (aka ? `又名 ${aka}。` : "") + (c.rest || c.body));
  };
  const add = (kind: Kind, id: string, name: string, text: string, t: number, snippetFrom = text) => {
    if (!kinds.has(kind)) return;
    const low = `${name}\n${text}`.toLowerCase();
    if (!terms.every((x) => low.includes(x))) return;
    const n = name.toLowerCase();
    hits.push({ hit: { id, kind, name, updatedAt: iso(t), snippet: snippetOf(snippetFrom, terms) }, score: terms.filter((x) => n.includes(x)).length, t });
  };

  if (args.database) {
    // 只找這個資料庫的列，可以加欄位條件
    const src = sourceDb(v, args.database);
    if (!src) throw notFound(args.database);
    const cards = computedCards(v.snap, src.ref);
    const props = where.map(([name, want]) => {
      const p = src.db.props.find((x) => x.name === name);
      if (!p) throw new ToolError(`資料庫「${dbName(src.db)}」沒有「${name}」這個欄位。有的欄位：${src.db.props.map((x) => x.name).join("、")}`);
      return { p, want: want.trim().toLowerCase() };
    });
    for (const row of rowsOf(v.snap.items[src.ref.boardId] ?? {}, src.ref.dbId)) {
      const c = cards[row.cardId] ?? v.snap.cards[row.cardId];
      if (!c || v.h.cards.has(c.id)) continue;
      // 條件是空字串：找這一格沒填的
      if (!props.every(({ p, want }) => (want ? cellText(v, c, p).toLowerCase().includes(want) : !cellText(v, c, p)))) continue;
      addCard(c);
    }
  } else {
    for (const c of Object.values(v.snap.cards)) if (!v.h.cards.has(c.id)) addCard(c);
    if (kinds.has("doc"))
      for (const d of Object.values(v.snap.docs)) {
        if (v.h.docs.has(d.id)) continue;
        const body = docBody(s, d.id);
        add("doc", d.id, docName(v, d.id), body ? fragmentText(body) : "", d.updatedAt);
      }
    for (const b of Object.values(v.snap.boards)) if (!v.h.boards.has(b.id)) add("board", b.id, boardName(v, b.id), "", b.updatedAt);
    for (const { boardId, db } of allDatabases(s)) {
      if (v.h.dbs.has(db.id)) continue;
      const n = rowsOf(v.snap.items[boardId] ?? {}, db.id).length;
      add("database", db.id, dbName(db), `${n} 列；欄位：${db.props.map((p) => p.name).join("、")}`, v.snap.boards[boardId]?.updatedAt ?? 0);
    }
    for (const m of Object.values(v.snap.media))
      if (m.kind === "pdf" && !v.h.media.has(m.id)) add("pdf", m.id, m.name || "未命名 PDF", m.pages ? `${m.pages} 頁` : "", m.createdAt);
  }
  hits.sort((a, b) => b.score - a.score || b.t - a.t);
  return { total: hits.length, results: hits.slice(0, max).map((x) => x.hit) };
}

// ---------- read ----------

export function read(s: Store, id: string, offset = 0): string {
  const v = viewOf(s);
  if (v.snap.cards[id]) return readCard(v, id, offset);
  if (v.snap.docs[id]) return readDoc(v, id, offset);
  if (v.snap.boards[id]) return readBoard(v, id, offset);
  if (findDb(v, id)) return readDatabase(v, id, offset);
  if (v.snap.media[id]) return readMedia(v, id);
  throw notFound(id);
}

function attachLines(v: View, c: Card): string[] {
  const ms = (c.attach ?? []).filter((m) => !v.h.media.has(m)).flatMap((m) => (v.snap.media[m] ? [v.snap.media[m]] : []));
  if (!ms.length) return [];
  return ["attachments:", ...ms.map((m) => `- ${m.name || "未命名"}（${m.kind}${m.pages ? `，${m.pages} 頁` : ""}，id: ${m.id}）`)];
}

function readCard(v: View, id: string, offset: number): string {
  const c = v.snap.cards[id];
  const body = cardBody(v.s, id);
  if (!c || !body || v.h.cards.has(id)) throw notFound(id);
  const boards = boardsWithCard(v.s, id).filter((b) => !v.h.boards.has(b));
  const head = [
    `id: ${id}`,
    `kind: ${cardKind(c)}`,
    `updated: ${iso(c.updatedAt)}`,
    `boards: ${boards.length ? boards.map((b) => `${boardName(v, b)}（id: ${b}）`).join("、") : "（沒有放在白板上）"}`,
  ];
  for (const { boardId, db } of databasesOf(v.s, id)) {
    if (v.h.dbs.has(db.id) || db.source) continue;
    const cards = computedCards(v.snap, { boardId, dbId: db.id });
    const vals = db.props.map((p) => [p.name, cellText(v, cards[id], p)] as const).filter(([, x]) => x);
    head.push(`database ${dbName(db)}（id: ${db.id}）：${vals.length ? vals.map(([n, x]) => `${n}＝${x}`).join("；") : "（都沒填）"}`);
  }
  if (c.ref) head.push("reference (CSL-JSON):", "```json", JSON.stringify(c.ref, null, 2), "```", ...attachLines(v, c));
  // 標註卡片（spec「標註就是卡片」）：來源與原文不在內文裡，內文是附註
  if (c.anno && !v.h.media.has(c.anno.media)) {
    const m = v.snap.media[c.anno.media];
    head.push(`annotation: ${c.anno.kind}，在 ${m?.name || "已刪除的檔案"}（media id: ${c.anno.media}）第 ${c.anno.anchor.page} 頁`);
    if (c.anno.quote) head.push("quote:", ...c.anno.quote.split("\n").map((l) => `> ${l}`));
  }
  return paged(head, markdownOf(v, body), offset, "（這張卡片沒有內容）");
}

function readDoc(v: View, id: string, offset: number): string {
  const d = v.snap.docs[id];
  const body = docBody(v.s, id);
  if (!d || !body || v.h.docs.has(id)) throw notFound(id);
  const at = findDoc(v.s, id);
  const head = [
    `id: ${id}`,
    "kind: doc",
    `name: ${docName(v, id)}`,
    `updated: ${iso(d.updatedAt)}`,
    `board: ${at ? `${boardName(v, at.boardId)}（id: ${at.boardId}）` : "（沒有放在白板上）"}`,
    `words: ${wordCount(v.s, id)}`,
  ];
  return paged(head, markdownOf(v, body), offset, "（這份文件沒有內容）");
}

/** PDF 上的標註；每一則就是一張卡片，id 一樣 */
function annotationLines(v: View, media: string): string[] {
  const list = annotationsOf(v.s, media).filter((a) => !v.h.cards.has(a.id));
  return list.length ? ["", "## 標註", ...list.map((a) => `- 第 ${a.anchor.page} 頁 ${a.kind}／${a.color}${a.quote ? `：「${oneLine(a.quote)}」` : ""}${a.note ? `；附註：${oneLine(a.note)}` : ""}（id: ${a.id}）`)] : [];
}

function readMedia(v: View, id: string): string {
  const m = v.snap.media[id];
  if (!m || v.h.media.has(id)) throw notFound(id);
  return [
    `id: ${id}`,
    `kind: ${m.kind}`,
    `name: ${m.name || "未命名"}`,
    ...(m.pages ? [`pages: ${m.pages}`] : []),
    ...(m.url ? [`url: ${m.url}`] : []),
    ...(m.desc ? [`description: ${oneLine(m.desc)}`] : []),
    "",
    m.kind === "pdf" ? "用 read_pdf 讀內文。" : officeKind(m) ? "用 read_office 讀內文。" : m.kind === "image" ? "用 view_image 看這張圖片。" : "這種媒體讀不到內容。",
    ...annotationLines(v, id),
  ].join("\n");
}

const cell = (t: string) => oneLine(t).replace(/\|/g, "\\|");

function readDatabase(v: View, id: string, offset: number): string {
  const at = findDb(v, id);
  const src = sourceDb(v, id);
  if (!at || !src) throw notFound(id);
  const { db, ref } = src;
  const cards = computedCards(v.snap, ref);
  const head = [
    `id: ${id}`,
    "kind: database",
    `name: ${dbName(db)}`,
    `board: ${v.snap.boards[at.boardId] ? `${boardName(v, at.boardId)}（id: ${at.boardId}）` : "（沒有放在白板上）"}`,
    ...(at.db.source ? [`linked to: ${dbName(db)}（id: ${db.id}）；列和欄位都是來源的`] : []),
    "columns:",
    ...db.props.map((p) => `- ${p.name}（${p.ref ? "書目" : TYPE_NAMES[p.type] ?? p.type}）${p.options.length && !p.ref ? `：${p.options.map((o) => o.name).join("、")}` : ""}`),
  ];
  // 檢視是這個物件自己的（連結的資料庫有自己的檢視）
  head.push("views:", ...viewLines({ ...db, views: at.db.views }));
  let hidden = 0;
  const rows: string[] = [];
  for (const row of rowsOf(v.snap.items[ref.boardId] ?? {}, ref.dbId)) {
    const c = cards[row.cardId] ?? v.snap.cards[row.cardId];
    if (!c) continue;
    if (v.h.cards.has(c.id)) {
      hidden++;
      continue;
    }
    rows.push(`| ${cell(c.name || "未命名卡片")} | ${c.id} | ${db.props.map((p) => cell(cellText(v, c, p))).join(" | ")} |`);
  }
  const table = rows.length
    ? [`| 名稱 | id | ${db.props.map((p) => cell(p.name)).join(" | ")} |`, `| --- | --- | ${db.props.map(() => "---").join(" | ")} |`, ...rows].join("\n")
    : "";
  head.push(`rows: ${rows.length}${hiddenNote(hidden)}`);
  return paged(head, table, offset, "（這個資料庫沒有任何一列）");
}

/** 目前的檢視（read 資料庫時附上） */
export function viewLines(db: DatabaseItem): string[] {
  const n = (id: string | null | undefined) => (id === "name" ? "名稱" : (db.props.find((p) => p.id === id)?.name ?? "（已刪除）"));
  return db.views.map((v) => `- ${v.name}（${v.kind}${v.group ? `，依${n(v.group)}分組` : ""}${v.filters.length ? `，${v.filters.length} 個篩選：${v.filters.map((f) => `${n(f.prop)} ${f.op}`).join("、")}` : ""}${v.sorts.length ? `，排序：${v.sorts.map((x) => `${n(x.prop)} ${x.dir}`).join("、")}` : ""}${v.date ? `，日期：${n(v.date)}` : ""}，id: ${v.id}）`);
}

// ---------- 白板 ----------

/** 自動高度的物件沒有量過的高度，先當成這麼高 */
const DEFAULT_H = 120;
const rectOf = (b: BoxItem): Rect => ({ x: b.x, y: b.y, w: b.w, h: b.h ?? DEFAULT_H });
const centerIn = (outer: Rect, r: Rect) => {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h;
};

function readBoard(v: View, id: string, offset: number): string {
  const b = v.snap.boards[id];
  if (!b || v.h.boards.has(id)) throw notFound(id);
  const items = v.snap.items[id] ?? {};
  const all = Object.values(items);
  const boxes = all.filter((i): i is BoxItem => i.type !== "edge");
  let hidden = 0;
  /** 物件看不看得到 */
  const visible = (it: Item): boolean => {
    if (it.type === "card") return !v.h.cards.has(it.cardId);
    if (it.type === "doc") return !v.h.docs.has(it.docId);
    if (it.type === "database") return !v.h.dbs.has(it.id);
    if (it.type === "image") return !v.h.media.has(it.media);
    if (it.type === "board") return !v.h.boards.has(it.boardId);
    return true;
  };
  /** 一行的名稱（連線、區塊用） */
  const label = (it: Item | undefined): string => {
    if (!it) return "（已刪除）";
    if (!visible(it)) return "（不給 AI 讀）";
    switch (it.type) {
      case "card":
        return `「${cardName(v, it.cardId)}」`;
      case "text":
      case "node":
        return `「${oneLine(it.text).slice(0, 40) || "空白"}」`;
      case "section":
        return `區塊「${it.title || "未命名區塊"}」`;
      case "doc":
        return `文件「${docName(v, it.docId)}」`;
      case "database":
        return `資料庫「${dbName(it)}」`;
      case "board":
        return `白板「${boardName(v, it.boardId)}」`;
      case "image":
        return `媒體「${v.snap.media[it.media]?.name || "未命名"}」`;
      case "table":
        return "表格";
      default:
        return "物件";
    }
  };
  /** 物件的 id 和位置：edit_board 用它指定要改哪一個。卡片、子白板可以直接用它們自己的 id */
  const where = (it: BoxItem) => {
    const own = it.type === "card" || it.type === "board" || it.type === "database" || it.type === "doc";
    const pos = it.mindParent && items[it.mindParent] ? "" : `x ${Math.round(it.x)}, y ${Math.round(it.y)}, w ${Math.round(it.w)}${it.h ? `, h ${Math.round(it.h)}` : ""}`;
    const parts = [own ? "" : `item: ${it.id}`, pos, it.color && it.color !== "default" ? it.color : ""].filter(Boolean);
    return parts.length ? ` {${parts.join("; ")}}` : "";
  };
  /** 一個物件的完整寫法 */
  const describe = (it: BoxItem): string[] => {
    const [first, ...more] = plain(it);
    return first === undefined ? [] : [first + where(it), ...more];
  };
  const plain = (it: BoxItem): string[] => {
    switch (it.type) {
      case "card": {
        const c = v.snap.cards[it.cardId];
        return [`- ${c ? cardKind(c) : "card"}「${cardName(v, it.cardId)}」（id: ${it.cardId}）`];
      }
      case "text":
        return [`- 文字：${oneLine(it.text) || "（空白）"}`];
      case "doc":
        return [`- 文件「${docName(v, it.docId)}」（id: ${it.docId}）`];
      case "database": {
        const ref = homeOf(id, it);
        const n = rowsOf(v.snap.items[ref.boardId] ?? {}, ref.dbId).length;
        return [`- 資料庫「${dbName(it)}」（id: ${it.id}，${n} 列${it.source ? "，連結到別處的資料庫" : ""}）`];
      }
      case "board":
        return [`- 子白板「${boardName(v, it.boardId)}」（id: ${it.boardId}）`];
      case "image": {
        const m = v.snap.media[it.media];
        return [`- 媒體（${m?.kind ?? "image"}）「${m?.name || "未命名"}」（id: ${it.media}）`];
      }
      case "table": {
        const lines = it.rows.map((r) => `| ${it.cols.map((c) => cell(it.cells[`${r.id}:${c.id}`] ?? "")).join(" | ")} |`);
        if (lines.length) lines.splice(1, 0, `| ${it.cols.map(() => "---").join(" | ")} |`);
        return ["- 表格：", ...lines.map((l) => `  ${l}`)];
      }
      case "node":
        return [`- ${oneLine(it.text) || "（空白）"}`];
      default:
        return [];
    }
  };

  // 資料庫的列不在畫布上，不另外列（讀資料庫才看得到）
  const onCanvas = boxes.filter((it) => !(it.type === "card" && it.dbId));
  // 心智圖：有上層的物件掛在上層底下
  const kids = new Map<string, BoxItem[]>();
  for (const it of onCanvas) if (it.mindParent && items[it.mindParent]) kids.set(it.mindParent, [...(kids.get(it.mindParent) ?? []), it]);
  for (const list of kids.values()) list.sort((a, b) => (a.mindOrder ?? 0) - (b.mindOrder ?? 0));
  const tree = (it: BoxItem, depth: number): string[] => {
    if (!visible(it)) {
      hidden++;
      return [];
    }
    const pad = "  ".repeat(depth);
    return [...describe(it).map((l) => pad + l), ...(kids.get(it.id) ?? []).flatMap((k) => tree(k, depth + 1))];
  };

  // 區塊：物件中心在區塊裡就算在裡面；好幾層時算最小的那個
  const sections = onCanvas.filter((i) => i.type === "section").sort((a, c) => a.w * (a.h ?? DEFAULT_H) - c.w * (c.h ?? DEFAULT_H));
  const sectionOf = (it: BoxItem): string | null => sections.find((s) => s.id !== it.id && centerIn(rectOf(s), rectOf(it)))?.id ?? null;
  const groups = new Map<string | null, BoxItem[]>();
  for (const it of onCanvas) {
    if (it.type === "section" || (it.mindParent && items[it.mindParent])) continue;
    const k = sectionOf(it);
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  const order = (a: BoxItem, c: BoxItem) => a.y - c.y || a.x - c.x;
  const block = (list: BoxItem[]) => [...list].sort(order).flatMap((it) => tree(it, 0));

  const out: string[] = [...block(groups.get(null) ?? [])];
  for (const sec of [...sections].sort(order)) {
    const parent = sectionOf(sec);
    out.push("", `## 區塊「${sec.type === "section" ? sec.title || "未命名區塊" : ""}」${parent ? `（在${label(items[parent])}裡）` : ""}${where(sec)}`, ...block(groups.get(sec.id) ?? []));
  }
  const lines = all.flatMap((e) => {
    if (e.type !== "edge") return [];
    const [a, z] = [items[e.from], items[e.to]];
    if ((a && !visible(a)) || (z && !visible(z))) {
      hidden++;
      return [];
    }
    const arrow = e.arrow === "both" ? "↔" : e.arrow === "none" ? "—" : e.arrow === "start" ? "←" : "→";
    return [`- ${label(a)} ${arrow} ${label(z)}${e.label ? `：${oneLine(e.label)}` : ""} {item: ${e.id}}`];
  });
  if (lines.length) out.push("", "## 連線", ...lines);

  const subs = Object.values(v.snap.boards).filter((x) => x.parentId === id);
  const shown = subs.filter((x) => !v.h.boards.has(x.id));
  const head = [
    `id: ${id}`,
    "kind: board",
    `name: ${boardName(v, id)}`,
    `updated: ${iso(b.updatedAt)}`,
    ...(b.parentId ? [`parent: ${boardName(v, b.parentId)}（id: ${b.parentId}）`] : []),
    ...(shown.length ? [`sub-boards: ${shown.map((x) => `${boardName(v, x.id)}（id: ${x.id}）`).join("、")}`] : []),
  ];
  // 畫布上有入口的子白板已經算過，不重複算
  const entries = new Set(boxes.flatMap((it) => (it.type === "board" ? [it.boardId] : [])));
  hidden += subs.filter((x) => v.h.boards.has(x.id) && !entries.has(x.id)).length;
  if (hidden) head.push(hiddenNote(hidden));
  return paged(head, out.join("\n").trim(), offset, "（這個白板是空的）");
}

// ---------- links ----------

export function links(s: Store, id: string) {
  const v = viewOf(s);
  if (!v.snap.cards[id] || v.h.cards.has(id)) throw notFound(id);
  let hidden = 0;
  type Mention = { kind: string; id: string; name?: string; board?: { id: string; name: string }; text: string };
  const mentionedBy = backlinksOf(s, id).flatMap((b): Mention[] => {
    if (b.boardId === null) {
      if (v.h.cards.has(b.id)) return (hidden++, []);
      const c = v.snap.cards[b.id];
      return [{ kind: c ? cardKind(c) : "card", id: b.id, name: cardName(v, b.id), text: oneLine(b.text) }];
    }
    if (v.h.boards.has(b.boardId)) return (hidden++, []);
    const it = v.snap.items[b.boardId]?.[b.id];
    return [{ kind: it?.type ?? "text", id: b.id, board: { id: b.boardId, name: boardName(v, b.boardId) }, text: oneLine(b.text) }];
  });
  const boardLinks = edgeLinksOf(s, id).flatMap((e) => {
    const boards = e.boards.filter((b) => !v.h.boards.has(b));
    const other = e.itemBoard === null ? !v.h.cards.has(e.id) : !v.h.boards.has(e.itemBoard);
    if (!boards.length || !other) return (hidden++, []);
    const it = e.itemBoard ? v.snap.items[e.itemBoard]?.[e.id] : undefined;
    const name =
      e.itemBoard === null ? cardName(v, e.id) : it?.type === "text" || it?.type === "node" ? oneLine(it.text).slice(0, 40) : it?.type === "section" ? it.title : e.kind;
    return [{ kind: e.kind, id: e.id, name, direction: e.dir, label: e.label, boards: boards.map((b) => ({ id: b, name: boardName(v, b) })) }];
  });
  return { card: { id, name: cardName(v, id) }, mentionedBy, boardLinks, ...(hidden ? { note: hiddenNote(hidden) } : {}) };
}

// ---------- 給伺服器用的 ----------

/** 這個工作區有沒有這個項目（不給讀的也算有，讀的時候再說找不到） */
export function owns(s: Store, id: string): boolean {
  const v = viewOf(s);
  return !!(v.snap.cards[id] || v.snap.docs[id] || v.snap.boards[id] || v.snap.media[id] || v.snap.mediaFolders[id] || findDb(v, id));
}

/** 工作區的概況：AI 讀得到幾張卡片、幾個白板設了不給 AI 讀（同意畫面、list_workspaces） */
export function summary(s: Store) {
  const v = viewOf(s);
  return {
    cards: Object.keys(v.snap.cards).filter((id) => !v.h.cards.has(id)).length,
    hiddenBoards: Object.values(v.snap.boards).filter((b) => b.aiHidden).length,
  };
}
