// 卡片庫的篩選、排序、搜尋（設計圖 11、11d）。純函式，畫面只負責顯示。
import { formatDay, nameHas } from "../store/database";
import type { Card } from "../store/model";

export type DateOp = "today" | "7d" | "30d" | "after" | "before";
export type TextOp = "contains" | "notContains";

export type Filter =
  | { id: string; field: "board"; mode: "any" | "none"; boards: string[] }
  | { id: string; field: "updatedAt" | "createdAt"; op: DateOp; date: string }
  | { id: string; field: "title" | "body"; op: TextOp; text: string }
  /** 種類：一般卡片、文獻、想法或標註 */
  | { id: string; field: "kind"; is: Kind }
  /** 標註卡片來自哪些檔案（spec「標註就是卡片」） */
  | { id: string; field: "source"; media: string[] };

/** attach（附件）只在關係圖頁：有附件的文獻（spec「關係圖頁」） */
export type Kind = "card" | "ref" | "idea" | "anno" | "attach";
export const KIND_NAMES: Record<Kind, string> = { card: "一般卡片", ref: "文獻", idea: "想法", anno: "標註", attach: "附件" };

export type FilterField = Filter["field"];
export type DateFilter = Extract<Filter, { field: "updatedAt" | "createdAt" }>;

export interface Sort {
  field: "title" | "updatedAt" | "createdAt";
  dir: "asc" | "desc";
}

export const FIELD_NAMES: Record<FilterField, string> = {
  board: "所在白板",
  updatedAt: "最後修改",
  createdAt: "建立時間",
  title: "名字",
  body: "內容",
  kind: "種類",
  source: "來自檔案",
};

export const SORT_NAMES: Record<Sort["field"], string> = { title: "名字", updatedAt: "最後修改", createdAt: "建立時間" };

export const DATE_OPS: Record<DateOp, string> = {
  today: "今天",
  "7d": "過去 7 天",
  "30d": "過去 30 天",
  after: "指定日期之後",
  before: "指定日期之前",
};

export const TEXT_OPS: Record<TextOp, string> = { contains: "包含", notContains: "不包含" };

export function newFilter(field: FilterField, id: string): Filter {
  if (field === "board") return { id, field, mode: "any", boards: [] };
  if (field === "updatedAt" || field === "createdAt") return { id, field, op: "7d", date: "" };
  if (field === "kind") return { id, field, is: "idea" };
  if (field === "source") return { id, field, media: [] };
  return { id, field, op: "contains", text: "" };
}

/** 條件還沒填完整（沒勾白板、沒打字、沒選日期）時不算數 */
export function isActive(f: Filter): boolean {
  if (f.field === "board") return f.mode === "none" || f.boards.length > 0;
  if (f.field === "kind") return true;
  if (f.field === "source") return f.media.length > 0;
  if (f.field === "title" || f.field === "body") return f.text.trim() !== "";
  return f.op === "after" || f.op === "before" ? f.date !== "" : true;
}

function startOfDay(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function match(f: Filter, card: Card, boards: string[], now: number): boolean {
  if (!isActive(f)) return true;
  if (f.field === "board") return f.mode === "none" ? boards.length === 0 : f.boards.some((b) => boards.includes(b));
  if (f.field === "source") return !!card.anno && f.media.includes(card.anno.media);
  if (f.field === "kind") return f.is === "idea" ? !!card.idea : f.is === "ref" ? !!card.ref : f.is === "anno" ? !!card.anno : f.is === "attach" ? !!card.ref && !!card.attach?.length : !card.idea && !card.ref && !card.anno;
  if (f.field === "title" || f.field === "body") {
    const q = f.text.trim().toLowerCase();
    const has = f.field === "title" ? nameHas(card, q) : card.body.toLowerCase().includes(q);
    return f.op === "contains" ? has : !has;
  }
  const d = f as DateFilter;
  const t = card[d.field];
  const today = startOfDay(now);
  const day = 86400000;
  switch (d.op) {
    case "today":
      return t >= today;
    case "7d":
      return t >= today - 6 * day;
    case "30d":
      return t >= today - 29 * day;
    case "after":
      return t >= startOfDay(new Date(d.date).getTime()) + day;
    case "before":
      return t < startOfDay(new Date(d.date).getTime());
  }
  return true;
}

/** 搜尋：內容（名字就在裡面）；文獻的名字是書目的標題，不在內容裡，另外比對標題和其他名字 */
export const cardHas = (c: Card, q: string) => c.body.toLowerCase().includes(q) || (!!c.ref && nameHas(c, q));

/** 套用搜尋、篩選（全部要符合）、排序 */
export function applyCards(
  cards: Card[],
  boardsOf: (cardId: string) => string[],
  opts: { query: string; filters: Filter[]; sort: Sort; now?: number; onlyIdeas?: boolean },
): Card[] {
  const now = opts.now ?? Date.now();
  const q = opts.query.trim().toLowerCase();
  const out = cards.filter(
    (c) =>
      (!opts.onlyIdeas || c.idea) &&
      (!q || cardHas(c, q)) &&
      opts.filters.every((f) => match(f, c, boardsOf(c.id), now)),
  );
  const { field, dir } = opts.sort;
  const sign = dir === "asc" ? 1 : -1;
  return out.sort((a, b) =>
    field === "title"
      ? sign * (a.name || "未命名卡片").localeCompare(b.name || "未命名卡片", "zh-Hant")
      : sign * (a[field] - b[field]),
  );
}

/** 膠囊上的文字，例如「所在白板：第二章 文獻回顧」 */
export function filterLabel(f: Filter, boardName: (id: string) => string, mediaName: (id: string) => string = (id) => id): string {
  const name = FIELD_NAMES[f.field];
  if (f.field === "board") {
    if (f.mode === "none") return `${name}：不在任何白板上`;
    if (!f.boards.length) return name;
    const first = boardName(f.boards[0]);
    return `${name}：${first}${f.boards.length > 1 ? ` 等 ${f.boards.length} 個` : ""}`;
  }
  if (f.field === "title" || f.field === "body") return f.text.trim() ? `${name}：${TEXT_OPS[f.op]}「${f.text.trim()}」` : name;
  if (f.field === "kind") return `${name}：${KIND_NAMES[f.is]}`;
  if (f.field === "source") return f.media.length ? `${name}：${mediaName(f.media[0])}${f.media.length > 1 ? ` 等 ${f.media.length} 個` : ""}` : name;
  const d = f as DateFilter;
  if ((d.op === "after" || d.op === "before") && !d.date) return name;
  return `${name}：${d.op === "after" ? `${formatDay(d.date)} 之後` : d.op === "before" ? `${formatDay(d.date)} 之前` : DATE_OPS[d.op]}`;
}
