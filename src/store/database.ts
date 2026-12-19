// 資料庫（spec「資料庫（看板與表格）」）的純計算：篩選、排序、分組、計算、屬性值的轉換。
import { altNames, authorsText, fieldText, identifierOf, kindOf, leadOf, sourceOf, yearOf } from "../refs/csl";
import { general } from "./formula";
import type { CalcKind, CalcOpt, Card, CardItem, DatabaseItem, DateFormat, DbRef, DbFilter, DbSort, DbView, FilterOp, Item, NumFormat, PropDef, PropOption, PropType, PropValue } from "./model";

export const TYPE_NAMES: Record<PropType, string> = {
  text: "文字",
  number: "數字",
  select: "單選",
  multi: "多選",
  date: "日期",
  check: "核取方塊",
  url: "網址",
  created: "建立時間",
  updated: "最後修改",
  relation: "關係",
  rollup: "彙總",
  formula: "公式",
};

/** 卡片名稱（關係的搜尋用） */
let cardName: (id: string) => string = () => "";
export const setCardNames = (f: (id: string) => string) => (cardName = f);

export const isAuto = (t: PropType) => t === "created" || t === "updated";
export const canGroup = (p: PropDef) => p.type === "select" || p.type === "check";

/** 沒有填的那一欄 */
export const NONE = "none";

export const OP_NAMES: Record<FilterOp, string> = {
  contains: "包含",
  notContains: "不包含",
  eq: "等於",
  gt: "大於",
  lt: "小於",
  any: "包含任一",
  yes: "是",
  no: "否",
  empty: "沒有填",
  filled: "有填",
  today: "今天",
  "7d": "過去 7 天",
  "30d": "過去 30 天",
  year: "今年",
  after: "某天之後",
  before: "某天之前",
};

/** 每種屬性可以用的篩選條件；name 是卡片的名稱 */
export function opsOf(type: PropType | "name"): FilterOp[] {
  switch (type) {
    case "relation":
      return ["any", "empty", "filled"];
    case "name":
      return ["contains", "notContains"];
    case "text":
    case "url":
      return ["contains", "notContains", "empty"];
    case "number":
      return ["eq", "gt", "lt", "empty"];
    case "select":
    case "multi":
      return ["any", "empty"];
    case "check":
      return ["yes", "no"];
    case "date":
      return ["today", "7d", "30d", "year", "after", "before", "empty"];
    default:
      return ["today", "7d", "30d", "year", "after", "before"];
  }
}

/** 每種屬性都有的計算（選單的上半段） */
export const CALC_GENERAL: CalcKind[] = ["count", "filled", "empty", "filledPct", "emptyPct", "unique"];

/** 每種屬性可以用的計算；name 是名稱那一欄（spec「計算列與資訊列」） */
export function calcsOf(type: PropType | "name"): CalcKind[] {
  if (type === "name") return ["count", "unique"];
  if (type === "check") return ["count", "checkedCount", "uncheckedCount", "checked", "uncheckedPct"];
  if (isAuto(type)) return ["count", "unique", "earliest", "latest", "dateRange", "span"];
  const base = CALC_GENERAL;
  if (type === "relation") return [...base, "links"];
  if (type === "number") return [...base, "sum", "avg", "median", "min", "max", "range"];
  if (type === "select" || type === "multi") return [...base, "optCount", "optPct"];
  if (type === "date") return [...base, "earliest", "latest", "dateRange", "span"];
  return base;
}

export const CALC_NAMES: Record<CalcKind, string> = {
  count: "張數",
  filled: "已填",
  empty: "未填",
  filledPct: "已填比例",
  emptyPct: "未填比例",
  unique: "不重複的值",
  sum: "加總",
  avg: "平均",
  median: "中位數",
  min: "最小",
  max: "最大",
  range: "範圍",
  checkedCount: "勾了幾張",
  uncheckedCount: "沒勾幾張",
  checked: "勾選比例",
  uncheckedPct: "沒勾比例",
  optCount: "某個選項有幾張",
  optPct: "某個選項的比例",
  earliest: "最早",
  latest: "最晚",
  dateRange: "日期範圍",
  span: "跨幾天",
  links: "總共連了幾張",
};

/** 算出比例的計算（可以畫成進度條） */
export const PCT_CALCS = new Set<CalcKind>(["filledPct", "emptyPct", "checked", "uncheckedPct", "optPct"]);

/** 這個檢視、這一欄的計算；不能用（屬性換了類型、選項都被刪了）就是 null */
export function calcOf(view: DbView, id: string, p: PropDef | undefined, type: PropType | "name"): { kind: CalcKind; opt: CalcOpt } | null {
  const kind = view.calcs[id];
  if (!kind || !calcsOf(type).includes(kind)) return null;
  const opt = view.calcOpts?.[id] ?? {};
  if (kind === "optCount" || kind === "optPct") {
    const opts = (opt.opts ?? []).filter((o) => p?.options.some((x) => x.id === o));
    if (!opts.length) return null;
    return { kind, opt: { ...opt, opts } };
  }
  return { kind, opt };
}

/** 計算列上的名稱：「完成、取消」比例 */
export function calcLabel(kind: CalcKind, p: PropDef | undefined, opt?: CalcOpt): string {
  if ((kind === "optCount" || kind === "optPct") && p) {
    const names = (opt?.opts ?? []).map((id) => p.options.find((o) => o.id === id)?.name).filter(Boolean);
    return `「${names.join("、")}」${kind === "optPct" ? "比例" : "張數"}`;
  }
  if (kind === "range" || kind === "dateRange") return "範圍";
  return CALC_NAMES[kind];
}

export const propOf = (db: DatabaseItem, id: string | null) => db.props.find((p) => p.id === id);

const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** 卡片的這個屬性的值；沒有填是 undefined（核取方塊沒填就是 false） */
export function valueOf(card: Card | undefined, p: PropDef): PropValue | undefined {
  if (!card) return undefined;
  if (p.ref) return refValue(card, p.ref);
  if (p.type === "created") return p.showTime ? minuteOf(card.createdAt) : dayOf(card.createdAt);
  if (p.type === "updated") return p.showTime ? minuteOf(card.updatedAt) : dayOf(card.updatedAt);
  const v = card.props?.[p.id];
  if (p.type === "check") return v === true;
  if (p.type === "select") return p.options.some((o) => o.id === v) ? v : undefined;
  if (p.type === "multi") {
    const ids = Array.isArray(v) ? v.filter((x) => p.options.some((o) => o.id === x)) : [];
    return ids.length ? ids : undefined;
  }
  if (p.type === "relation") return Array.isArray(v) && v.length ? v : undefined;
  return v === "" ? undefined : v;
}

/** 卡片的名字，文獻加上其他名字 */
export const namesOf = (card: Card): string[] => [card.name, ...altNames(card.ref)];
/** 名字（或文獻的其他名字）有沒有這幾個字；q 是小寫 */
export const nameHas = (card: Card, q: string): boolean => namesOf(card).some((n) => n.toLowerCase().includes(q));

/** 文獻庫讀書目資料的內建欄（spec「文獻庫與想法」的「書目資料」） */
function refValue(card: Card, field: NonNullable<PropDef["ref"]>): PropValue | undefined {
  const c = card.ref;
  if (!c) return undefined;
  // 附件：有 PDF 是「pdf」，其他附件是「some」（篩選「附件：有／沒有／有 PDF」）
  if (field === "attach") return card.attach?.length ? (card.attachPdf ? "pdf" : "some") : undefined;
  const v = field === "names" ? fieldText(c, "titles") : field === "type" ? kindOf(c) : field === "author" ? authorsText(leadOf(c)) : field === "year" ? yearOf(c) : field === "source" ? sourceOf(c) : identifierOf(c);
  return v === "" ? undefined : v;
}

/** 不能直接改的屬性：建立時間、最後修改、彙總、公式、文獻的書目資料、收藏集 */
export const readOnlyProp = (p: PropDef) => isAuto(p.type) || p.type === "rollup" || p.type === "formula" || !!p.ref || p.id === "ref-coll";

/** 值的文字（搜尋、轉成文字用） */
export function textOf(v: PropValue | undefined, p: PropDef): string {
  if (v === undefined) return "";
  const name = (id: unknown) => p.options.find((o) => o.id === id)?.name ?? "";
  if (p.type === "select") return name(v);
  if (p.type === "multi") return (v as string[]).map(name).join("、");
  if (p.type === "check") return v ? "是" : "";
  if (p.type === "relation") return (v as string[]).map(cardName).join("、");
  if (isDate(p)) return dateText(String(v));
  if (Array.isArray(v)) return v.join("、");
  return String(v);
}

// ---------- 篩選、排序、分組 ----------

/** 條件還沒填完整時不算數 */
export function filterActive(f: DbFilter): boolean {
  if (f.op === "any") return Array.isArray(f.value) && f.value.length > 0;
  if (f.op === "filled") return true;
  if (["contains", "notContains", "eq", "gt", "lt", "after", "before"].includes(f.op)) return typeof f.value === "string" && f.value.trim() !== "";
  return true;
}

function matches(db: DatabaseItem, f: DbFilter, card: Card, now: number): boolean {
  if (!filterActive(f)) return true;
  const p = propOf(db, f.prop);
  if (f.prop !== "name" && !p) return true;
  // 「標題 包含」也比對文獻的其他名字（spec「文獻的多個名字」）
  const v = p ? valueOf(card, p) : namesOf(card).join("\n");
  const q = typeof f.value === "string" ? f.value.trim() : "";
  const day = 86400000;
  switch (f.op) {
    case "empty":
      return v === undefined;
    case "filled":
      return v !== undefined;
    case "contains":
      return String(v ?? "").toLowerCase().includes(q.toLowerCase());
    case "notContains":
      return !String(v ?? "").toLowerCase().includes(q.toLowerCase());
    case "eq":
      return v === Number(q);
    case "gt":
      return typeof v === "number" && v > Number(q);
    case "lt":
      return typeof v === "number" && v < Number(q);
    case "any":
      return (f.value as string[]).some((x) => (Array.isArray(v) ? v.includes(x) : v === x));
    case "yes":
      return v === true;
    case "no":
      return v !== true;
  }
  // 日期
  // 日期看開始
  const start = startOf(v);
  if (!start) return false;
  const d = start.slice(0, 10);
  const today = dayOf(now);
  switch (f.op) {
    case "today":
      return d === today;
    case "7d":
      return d <= today && d >= dayOf(now - 6 * day);
    case "30d":
      return d <= today && d >= dayOf(now - 29 * day);
    case "year":
      return d.slice(0, 4) === today.slice(0, 4);
    // 篩選的值沒有時間時算整天；有時間時，沒有時間的開始算 0 點
    case "after":
      return q.length > 10 ? withMidnight(start) > q : d > q.slice(0, 10);
    case "before":
      return q.length > 10 ? withMidnight(start) < q : d < q.slice(0, 10);
  }
  return true;
}

export const matchAll = (db: DatabaseItem, filters: DbFilter[], card: Card, now = Date.now()) => filters.every((f) => matches(db, f, card, now));

function compare(db: DatabaseItem, sort: DbSort, a: Card, b: Card): number {
  const p = propOf(db, sort.prop);
  const sign = sort.dir === "asc" ? 1 : -1;
  if (!p) return sort.prop === "name" ? sign * (a.name || "未命名卡片").localeCompare(b.name || "未命名卡片", "zh-Hant") : 0;
  if (p.type === "created") return sign * (a.createdAt - b.createdAt);
  if (p.type === "updated") return sign * (a.updatedAt - b.updatedAt);
  const va = valueOf(a, p);
  const vb = valueOf(b, p);
  // 沒有填的永遠在最後
  if (va === undefined || vb === undefined) return va === vb ? 0 : va === undefined ? 1 : -1;
  if (p.type === "relation") return sign * ((va as string[]).length - (vb as string[]).length);
  // 日期看開始；同一天沒有時間的排在有時間的前面
  if (p.type === "date") return sign * (startOf(va) ?? "").localeCompare(startOf(vb) ?? "");
  if (typeof va === "boolean" || typeof vb === "boolean") return sign * (Number(va) - Number(vb));
  if (Array.isArray(va)) return sign * va.join("、").localeCompare(String(vb), "zh-Hant");
  if (p.type === "select") {
    const at = (v: PropValue) => p.options.findIndex((o) => o.id === v);
    return sign * (at(va) - at(vb));
  }
  if (typeof va === "string") return sign * va.localeCompare(String(vb), "zh-Hant");
  return sign * (Number(va) - Number(vb));
}

/** 資料庫裡的卡片（白板上的物件），照放進來的先後 */
export function rowsOf(items: Record<string, Item>, dbId: string): CardItem[] {
  return Object.values(items)
    .filter((i): i is CardItem => i.type === "card" && i.dbId === dbId)
    .sort((a, b) => (a.dbOrder ?? 0) - (b.dbOrder ?? 0) || (a.id < b.id ? -1 : 1));
}

/** 資料庫的卡片放在哪裡：自己，連結的話是來源 */
export const homeOf = (boardId: string, db: DatabaseItem): DbRef => db.source ?? { boardId, dbId: db.id };

/** 在哪個資料庫裡；資料庫已經不在了就不算 */
export function dbOf(items: Record<string, Item>, it: Item | undefined): DatabaseItem | null {
  const db = it?.type === "card" && it.dbId ? items[it.dbId] : undefined;
  return db?.type === "database" ? db : null;
}

/** 照這個檢視手動排的順序；沒排過的接在後面 */
export function manualOrder(view: DbView, rows: CardItem[]): CardItem[] {
  const at = (r: CardItem) => view.order[r.cardId] ?? Infinity;
  return rows.map((r, i) => ({ r, i })).sort((a, b) => (at(a.r) === at(b.r) ? a.i - b.i : at(a.r) - at(b.r))).map((x) => x.r);
}

export interface Lane {
  /** 選項 id、true／false、none（沒有填），不分組時是空字串 */
  key: string;
  label: string;
  option?: PropOption;
  rows: CardItem[];
}

/** 這個檢視實際照哪個屬性分組 */
export function groupProp(db: DatabaseItem, view: DbView): PropDef | undefined {
  if (view.kind === "calendar" || view.kind === "chart") return undefined;
  const p = propOf(db, view.group);
  if (p && canGroup(p)) return p;
  return view.kind === "board" ? db.props.find(canGroup) : undefined;
}

export const laneOf = (p: PropDef, card: Card | undefined): string => {
  const v = valueOf(card, p);
  return v === undefined ? NONE : String(v);
};

/** 放進這一欄，屬性要變成什麼值；undefined 是清掉 */
export const laneValue = (p: PropDef, key: string): PropValue | undefined => (key === NONE ? undefined : p.type === "check" ? key === "true" : key);

/** 照檢視的篩選、排序、分組排好 */
export function arrange(db: DatabaseItem, view: DbView, rows: CardItem[], cards: Record<string, Card>, query = "", now = Date.now()): Lane[] {
  const q = query.trim().toLowerCase();
  const list = manualOrder(view, rows.filter((r) => cards[r.cardId])).filter((r) => {
    const c = cards[r.cardId];
    if (!matchAll(db, view.filters, c, now)) return false;
    if (!q || nameHas(c, q) || db.props.some((p) => textOf(valueOf(c, p), p).toLowerCase().includes(q))) return true;
    // 文獻也找摘要和筆記（spec「文獻庫頁的版面」）
    return !!c.ref && `${c.ref.abstract ?? ""}\n${c.body}`.toLowerCase().includes(q);
  });
  if (view.sorts.length)
    list.sort((a, b) => {
      for (const s of view.sorts) {
        const d = compare(db, s, cards[a.cardId], cards[b.cardId]);
        if (d) return d;
      }
      return 0;
    });
  const g = groupProp(db, view);
  if (!g) return [{ key: "", label: "", rows: list }];
  const of = (key: string) => list.filter((r) => laneOf(g, cards[r.cardId]) === key);
  const lanes: Lane[] =
    g.type === "check"
      ? [
          { key: "false", label: "否", rows: of("false") },
          { key: "true", label: "是", rows: of("true") },
        ]
      : [{ key: NONE, label: `沒有${g.name}`, rows: of(NONE) }, ...g.options.map((o) => ({ key: o.id, label: o.name, option: o, rows: of(o.id) }))];
  // 篩選到分組的屬性時，只留符合的欄；「沒有填」的欄有卡片才出現
  const own = view.filters.filter((f) => f.prop === g.id && filterActive(f));
  return lanes.filter((l) => {
    if (own.some((f) => (f.op === "any" ? !(f.value as string[]).includes(l.key) : f.op === "empty" ? l.key !== NONE : f.op === "yes" ? l.key !== "true" : l.key !== "false"))) return false;
    return l.key !== NONE || l.rows.length > 0;
  });
}

// ---------- 日曆、時間軸 ----------

const DAY = 86400000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const addDays = (day: string, n: number) => new Date(utc(day) + n * DAY).toISOString().slice(0, 10);
/** b 比 a 晚幾天 */
export const diffDays = (a: string, b: string) => Math.round((utc(b) - utc(a)) / DAY);
/** 那一週的星期日 */
export const sundayOf = (day: string) => addDays(day, -new Date(utc(day)).getUTCDay());
/** 前後幾個月的第一天 */
export function addMonths(day: string, n: number): string {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
/** 月曆上的每一天，從星期日開始的整週 */
export function monthDays(day: string): string[] {
  const start = sundayOf(addMonths(day, 0));
  const weeks = Math.ceil(diffDays(start, addMonths(day, 1)) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
}
export const monthTitle = (day: string) => `${Number(day.slice(0, 4))} 年 ${Number(day.slice(5, 7))} 月`;

export const isDate = (p: PropDef) => p.type === "date" || isAuto(p.type);

/** 日曆用的日期、時間軸的開始 */
export function dateProp(db: DatabaseItem, view: DbView): PropDef | undefined {
  const p = propOf(db, view.date ?? null);
  if (p && (p.type === "date" || (view.kind === "calendar" && isAuto(p.type)))) return p;
  return db.props.find((x) => x.type === "date");
}

/** 時間軸的「結束」選了「同一個屬性的結束」 */
export const SAME_END = "same";
export const sameEnd = (db: DatabaseItem, view: DbView) => view.kind === "timeline" && view.end === SAME_END && dateProp(db, view)?.type === "date";

/** 時間軸的結束 */
export function endProp(db: DatabaseItem, view: DbView): PropDef | undefined {
  const p = propOf(db, view.end ?? null);
  return p?.type === "date" && p.id !== dateProp(db, view)?.id ? p : undefined;
}

/** 開始那一天（YYYY-MM-DD） */
export function dayValue(card: Card | undefined, p: PropDef | undefined): string | undefined {
  return startOf(p && valueOf(card, p))?.slice(0, 10);
}

/** 完整的日期值（可能有時間、結束）；不是日期是 undefined */
export function dateValue(card: Card | undefined, p: PropDef | undefined): string | undefined {
  const v = p && valueOf(card, p);
  return splitDate(v) ? (v as string) : undefined;
}

/** 這個檢視一定要有的屬性（不能刪、不能換類型） */
export function needs(db: DatabaseItem, view: DbView, prop: string): boolean {
  if (view.kind === "board") return groupProp(db, view)?.id === prop;
  if (view.kind === "calendar") return dateProp(db, view)?.id === prop;
  return view.kind === "timeline" && (dateProp(db, view)?.id === prop || endProp(db, view)?.id === prop);
}

// ---------- 圖表 ----------

export interface Segment {
  key: string;
  label: string;
  color: PropOption["color"];
  value: number;
  cards: Card[];
}

export const canChart = (p: PropDef) => canGroup(p) || p.type === "multi" || isDate(p);
export const chartBy = (db: DatabaseItem, view: DbView): PropDef | undefined => {
  const p = propOf(db, view.by ?? null);
  return p && canChart(p) ? p : db.props.find(canChart);
};
/** 圖表算什麼；圓環不能算平均 */
export function chartMeasure(db: DatabaseItem, view: DbView): { prop: PropDef; agg: "sum" | "avg" } | null {
  const prop = propOf(db, view.measure ?? null);
  return prop?.type === "number" ? { prop, agg: view.chart === "donut" ? "sum" : (view.agg ?? "sum") } : null;
}

export function chartData(db: DatabaseItem, view: DbView, cards: Card[]): Segment[] {
  const by = chartBy(db, view);
  const m = chartMeasure(db, view);
  const seg = (key: string, label: string, color: PropOption["color"], list: Card[]): Segment => {
    const ns = m ? list.map((c) => valueOf(c, m.prop)).filter((v): v is number => typeof v === "number") : [];
    const sum = ns.reduce((a, b) => a + b, 0);
    const value = !m ? list.length : m.agg === "avg" ? (ns.length ? sum / ns.length : 0) : sum;
    return { key, label, color: color === "default" ? "gray" : color, value: Math.round(value * 100) / 100, cards: list };
  };
  if (!cards.length) return [];
  if (!by) return [seg("", "全部", "blue", cards)];
  const of = (key: string) => cards.filter((c) => {
    const v = valueOf(c, by);
    return Array.isArray(v) ? v.includes(key) : String(v) === key;
  });
  let out: Segment[];
  if (by.type === "check") out = [seg("false", "否", "gray", of("false")), seg("true", "是", "blue", of("true"))];
  else if (isDate(by)) {
    const months = [...new Set(cards.map((c) => dayValue(c, by)?.slice(0, 7)).filter((v) => v !== undefined))].sort();
    let keys = months;
    if (months.length) {
      // 中間沒有卡片的月份也要有；差太多年就不補
      const full: string[] = [];
      for (let d = `${months[0]}-01`; d.slice(0, 7) <= months[months.length - 1] && full.length <= 36; d = addMonths(d, 1)) full.push(d.slice(0, 7));
      if (full.length <= 36) keys = full;
    }
    const year = dayOf(Date.now()).slice(0, 4);
    out = keys.map((k) => seg(k, k.startsWith(year) ? `${Number(k.slice(5))} 月` : `${k.slice(0, 4)}/${Number(k.slice(5))}`, "blue", cards.filter((c) => dayValue(c, by)?.startsWith(k))));
  } else {
    const filtered = view.filters.some((f) => f.prop === by.id && filterActive(f));
    out = by.options.map((o) => seg(o.id, o.name || "未命名", o.color, of(o.id))).filter((s) => !filtered || s.cards.length);
  }
  const none = by.type === "check" ? [] : cards.filter((c) => valueOf(c, by) === undefined);
  return none.length ? [...out, seg(NONE, `沒有${by.name}`, "gray", none)] : out;
}

/** 座標軸的刻度：整齊的數字，包含 0 */
export function ticks(values: number[]): number[] {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const raw = (hi - lo) / 3 || 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * pow).find((s) => s >= raw)!;
  const from = Math.floor(lo / step);
  const to = Math.max(Math.ceil(hi / step), from + 1);
  return Array.from({ length: to - from + 1 }, (_, i) => Math.round((from + i) * step * 1e6) / 1e6);
}

/** 有篩選時，新放進來的卡片可以自動填的值（只填還空著的） */
export function autofill(db: DatabaseItem, filters: DbFilter[], card: Card): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  for (const f of filters) {
    const p = propOf(db, f.prop);
    if (!p || !filterActive(f) || p.id in out) continue;
    if (f.op === "any" && valueOf(card, p) === undefined) {
      const first = (f.value as string[]).find((v) => p.options.some((o) => o.id === v));
      if (first) out[p.id] = p.type === "multi" ? [first] : first;
    } else if (f.op === "yes" && card.props?.[p.id] === undefined) out[p.id] = true;
  }
  return out;
}

/** 表格要顯示哪些屬性，照欄的順序；看板是打開的那些 */
export function visibleProps(db: DatabaseItem, view: DbView): PropDef[] {
  const at = (p: PropDef) => {
    const i = view.cols.indexOf(p.id);
    return i < 0 ? Infinity : i;
  };
  const all = db.props.map((p, i) => ({ p, i })).sort((a, b) => (at(a.p) === at(b.p) ? a.i - b.i : at(a.p) - at(b.p))).map((x) => x.p);
  return all.filter((p) => (view.kind === "table" ? !view.hidden.includes(p.id) : view.shown.includes(p.id)));
}

// ---------- 計算 ----------

const num = (n: number) => String(Math.round(n * 100) / 100);

/** 數字照顯示格式 */
export function formatNum(v: number, f: NumFormat | undefined, fallbackDecimals?: number): string {
  const x = f?.percent ? v * 100 : v;
  const d = f?.decimals ?? fallbackDecimals;
  let s: string;
  if (d === undefined && !f?.thousands) s = general(x);
  else {
    const min = d ?? 0;
    const max = d ?? 10;
    s = x.toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: !!f?.thousands });
  }
  return `${f?.currency ?? ""}${s}${f?.percent ? "%" : ""}`;
}

/** 計算的結果；pct 是比例（0～1），可以畫成進度條 */
export interface CalcOut {
  text: string;
  pct?: number;
}

const ratio = (n: number, of: number): CalcOut => (of ? { text: `${Math.round((n / of) * 1000) / 10}%`, pct: n / of } : { text: "—" });

/** 數字照屬性的格式；沒有指定小數位數時最多兩位 */
const numText = (n: number, p: PropDef) => {
  const f = p.numFormat;
  if (!f) return num(n);
  return formatNum(f.decimals !== undefined ? n : Number(n.toFixed(f.percent ? 4 : 2)), f);
};

/** 不重複的值：多選、關係拆開來算 */
const uniqueKey = (v: PropValue): string[] => (Array.isArray(v) ? v.map(String) : [typeof v === "string" ? v : JSON.stringify(v)]);

export function calcOut(kind: CalcKind, p: PropDef | undefined, cards: Card[], opt?: CalcOpt): CalcOut {
  if (kind === "count") return { text: String(cards.length) };
  if (!p) return kind === "unique" ? { text: String(new Set(cards.map((c) => c.name.trim()).filter(Boolean)).size) } : { text: String(cards.length) };
  const vals = cards.map((c) => valueOf(c, p)).filter((v) => v !== undefined);
  switch (kind) {
    case "links":
      return { text: String(vals.reduce((n: number, v) => n + (Array.isArray(v) ? v.length : 0), 0)) };
    case "filled":
      return { text: String(vals.length) };
    case "empty":
      return { text: String(cards.length - vals.length) };
    case "filledPct":
      return ratio(vals.length, cards.length);
    case "emptyPct":
      return ratio(cards.length - vals.length, cards.length);
    case "unique":
      return { text: String(new Set(vals.flatMap(uniqueKey)).size) };
    case "checkedCount":
      return { text: String(vals.filter((v) => v === true).length) };
    case "uncheckedCount":
      return { text: String(cards.length - vals.filter((v) => v === true).length) };
    case "checked":
      return ratio(vals.filter((v) => v === true).length, cards.length);
    case "uncheckedPct":
      return ratio(cards.length - vals.filter((v) => v === true).length, cards.length);
    case "optCount":
    case "optPct": {
      const want = new Set(opt?.opts ?? []);
      const n = vals.filter((v) => (Array.isArray(v) ? v.some((x) => want.has(String(x))) : want.has(String(v)))).length;
      return kind === "optCount" ? { text: String(n) } : ratio(n, cards.length);
    }
    case "earliest":
    case "latest":
    case "dateRange":
    case "span": {
      const days = vals.map(startOf).filter((x): x is string => !!x).sort();
      if (!days.length) return { text: "—" };
      const [a, b] = [days[0], days[days.length - 1]];
      if (kind === "earliest") return { text: formatDay(a, p) };
      if (kind === "latest") return { text: formatDay(b, p) };
      if (kind === "span") return { text: `${diffDays(a.slice(0, 10), b.slice(0, 10)) + 1} 天` };
      return { text: a === b ? formatDay(a, p) : `${formatDay(a, p)}～${formatDay(b, p)}` };
    }
  }
  const ns = vals.filter((v): v is number => typeof v === "number").sort((x, y) => x - y);
  if (!ns.length) return { text: "—" };
  const sum = ns.reduce((a, b) => a + b, 0);
  const mid = ns.length >> 1;
  const v =
    kind === "sum" ? sum
    : kind === "avg" ? sum / ns.length
    : kind === "median" ? (ns.length % 2 ? ns[mid] : (ns[mid - 1] + ns[mid]) / 2)
    : kind === "min" ? ns[0]
    : kind === "max" ? ns[ns.length - 1]
    : ns[ns.length - 1] - ns[0];
  return { text: numText(v, p) };
}

export function calc(kind: CalcKind, p: PropDef | undefined, cards: Card[], opt?: CalcOpt): string {
  return calcOut(kind, p, cards, opt).text;
}

/** 日期的短寫法：今年不寫年份 */
export function shortDay(v: string, today = dayOf(Date.now())): string {
  const [y, m, d] = v.split("-");
  return y === today.slice(0, 4) ? `${m}/${d}` : `${y}/${m}/${d}`;
}

// ---------- 日期格式 ----------

export const DATE_FORMATS: DateFormat[] = ["short", "ymd", "full", "mdy", "dmy", "relative"];
export const FORMAT_NAMES: Record<DateFormat, string> = { short: "簡短", ymd: "年/月/日", full: "完整", mdy: "月/日/年", dmy: "日/月/年", relative: "相對" };
const WEEK = "日一二三四五六";
export const weekdayOf = (day: string) => WEEK[new Date(utc(day)).getUTCDay()];

type DateFmt = Pick<PropDef, "dateFormat" | "weekday" | "hour12">;

/** 照屬性的格式顯示日期的值：可能有時間（12/20 14:00）、結束（12/20 → 12/23）；和開始相同的部分不重複寫 */
export function formatDay(v: string, p?: DateFmt, today = dayOf(Date.now())): string {
  const parts = splitDate(v);
  if (!parts) return v;
  const one = (x: string) => {
    const t = timeOf(x);
    return t ? `${formatOnlyDay(x.slice(0, 10), p, today)} ${formatTime(t, p?.hour12)}` : formatOnlyDay(x, p, today);
  };
  const a = one(parts.start);
  const end = parts.end;
  if (!end) return a;
  const [sd, ed, et] = [parts.start.slice(0, 10), end.slice(0, 10), timeOf(end)];
  if (sd === ed && et) {
    const st = timeOf(parts.start);
    const tt = formatTime(et, p?.hour12);
    // 12 小時制同樣是上午或下午時，結束不再寫一次
    return st && p?.hour12 && formatTime(st, true).slice(0, 2) === tt.slice(0, 2) ? `${a} → ${tt.slice(3)}` : `${a} → ${tt}`;
  }
  // 完整格式、同一年：結束不寫年
  if ((p?.dateFormat ?? "short") === "full" && sd.slice(0, 4) === ed.slice(0, 4)) {
    const md = `${Number(ed.slice(5, 7))}月${Number(ed.slice(8))}日${p?.weekday ? `（${weekdayOf(ed)}）` : ""}`;
    return `${a} → ${et ? `${md} ${formatTime(et, p?.hour12)}` : md}`;
  }
  return `${a} → ${one(end)}`;
}

/** 只有一天的日期（YYYY-MM-DD） */
function formatOnlyDay(v: string, p?: DateFmt, today = dayOf(Date.now())): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const [y, m, d] = v.split("-");
  const text = (() => {
    switch (p?.dateFormat ?? "short") {
      case "ymd":
        return `${y}/${m}/${d}`;
      case "full":
        return `${Number(y)}年${Number(m)}月${Number(d)}日`;
      case "mdy":
        return `${m}/${d}/${y}`;
      case "dmy":
        return `${d}/${m}/${y}`;
      case "relative": {
        const n = diffDays(today, v);
        if (n === 0) return "今天";
        if (n === 1) return "明天";
        if (n === -1) return "昨天";
        if (Math.abs(n) <= 7) return n > 0 ? `${n} 天後` : `${-n} 天前`;
        return shortDay(v, today);
      }
      default:
        return shortDay(v, today);
    }
  })();
  return p?.weekday ? `${text}（${weekdayOf(v)}）` : text;
}

/** 日期選單輸入框裡的寫法：相對格式用年/月/日，不加星期 */
export function inputDay(v: string, p?: Pick<PropDef, "dateFormat">): string {
  const f = p?.dateFormat ?? "short";
  return formatDay(v, { dateFormat: f === "short" || f === "relative" ? "ymd" : f });
}

const valid = (y: number, m: number, d: number): string | null => {
  if (!(y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const s = `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
  return addDays(s, 0) === s ? s : null;
};

/** 把打的字變成日期；看不懂是 null。前兩段都可能是月的，照屬性的格式判斷（只有日/月/年把第一段當日） */
export function parseDay(text: string, p?: Pick<PropDef, "dateFormat">, today = dayOf(Date.now())): string | null {
  const t = text
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[／－．]/g, "/")
    .replace(/[（(][日一二三四五六][)）]$/, "")
    .replace(/^(週|星期)/, "")
    .trim();
  if (!t) return null;
  const words: Record<string, number> = { 今天: 0, 今日: 0, 明天: 1, 明日: 1, 後天: 2, 昨天: -1, 昨日: -1, 前天: -2 };
  if (t in words) return addDays(today, words[t]);
  const rel = /^([+-])\s*(\d{1,4})$/.exec(t);
  if (rel) return addDays(today, (rel[1] === "-" ? -1 : 1) * Number(rel[2]));
  const next = /^(下|這|上)(週|星期|禮拜)([日天一二三四五六])$/.exec(t);
  if (next) {
    // 一週算到星期日為止：「下週日」是下週一之後那個星期日
    const wd = next[3] === "天" || next[3] === "日" ? 7 : WEEK.indexOf(next[3]);
    return addDays(sundayOf(today), wd + (next[1] === "下" ? 7 : next[1] === "上" ? -7 : 0));
  }
  const [ty, tm] = today.split("-").map(Number);
  const cjk = /^(?:(\d{1,4})\s*年)?\s*(?:(\d{1,2})\s*月)?\s*(\d{1,2})\s*[日號号]?$/.exec(t);
  if (cjk && /[年月日號号]/.test(t)) return valid(cjk[1] ? Number(cjk[1]) : ty, cjk[2] ? Number(cjk[2]) : tm, Number(cjk[3]));
  if (/^\d{8}$/.test(t)) return valid(Number(t.slice(0, 4)), Number(t.slice(4, 6)), Number(t.slice(6)));
  const parts = t.split(/[/.\-\s]+/);
  if (!parts.every((x) => /^\d+$/.test(x))) return null;
  const n = parts.map(Number);
  const dmy = p?.dateFormat === "dmy";
  if (n.length === 3) {
    if (parts[0].length >= 3) return valid(n[0], n[1], n[2]);
    return dmy ? valid(n[2], n[1], n[0]) : valid(n[2], n[0], n[1]);
  }
  if (n.length === 2) return dmy ? valid(ty, n[1], n[0]) : valid(ty, n[0], n[1]);
  if (n.length === 1 && parts[0].length <= 2) return valid(ty, tm, n[0]);
  return null;
}

// ---------- 日期的值：YYYY-MM-DD，有時間加 THH:MM，有結束用「/」接 ----------

const PART = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/** 拆成開始與結束；不是日期的值是 null */
export function splitDate(v: unknown): { start: string; end?: string } | null {
  if (typeof v !== "string") return null;
  const [start, end, ...more] = v.split("/");
  if (more.length || !PART.test(start) || (end !== undefined && !PART.test(end))) return null;
  return end === undefined ? { start } : { start, end };
}

/** 開始（可能有時間） */
export const startOf = (v: unknown): string | undefined => splitDate(v)?.start;
/** 時間（HH:MM）；沒有是 undefined */
export const timeOf = (x: string): string | undefined => (x.length > 10 ? x.slice(11, 16) : undefined);
const withMidnight = (x: string) => (x.length > 10 ? x : `${x}T00:00`);
const minuteOf = (t: number) => {
  const d = new Date(t);
  return `${dayOf(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 接起來：結束早於開始就對調，和開始一樣就不要結束 */
export function joinDate(start: string, end?: string): string {
  if (!end || end === start) return start;
  return end < start ? `${end}/${start}` : `${start}/${end}`;
}

/** 開始、結束各自換成別的一天，時間不變；b 沒給就只有開始 */
export function withDays(v: string | undefined, a: string, b?: string): string {
  const parts = splitDate(v);
  const t0 = parts ? timeOf(parts.start) : undefined;
  const t1 = parts?.end ? timeOf(parts.end) : t0;
  const at = (day: string, t?: string) => (t ? `${day}T${t}` : day);
  return joinDate(at(a, t0), b === undefined ? undefined : at(b, t1));
}

/** 整個往後移 n 天 */
export function shiftDate(v: string, n: number): string {
  const parts = splitDate(v);
  if (!parts) return v;
  return withDays(v, addDays(parts.start.slice(0, 10), n), parts.end && addDays(parts.end.slice(0, 10), n));
}

/** 時間的寫法：24 小時 14:00；12 小時 下午 2:00 */
export function formatTime(t: string, hour12?: boolean): string {
  if (!hour12) return t;
  const h = Number(t.slice(0, 2));
  return `${h < 12 ? "上午" : "下午"} ${h % 12 || 12}:${t.slice(3, 5)}`;
}

/** 把打的字變成時間（HH:MM）：14:00、1400、14、2pm、下午2點、下午2點半；看不懂是 null */
export function parseTime(text: string): string | null {
  let t = text
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[：．]/g, ":")
    .replace(/\s+/g, "")
    .toLowerCase();
  if (!t) return null;
  let pm: boolean | null = null;
  const pre = /^(上午|早上|凌晨|中午|下午|晚上)/.exec(t);
  if (pre) {
    pm = !["上午", "早上", "凌晨"].includes(pre[1]);
    t = t.slice(pre[1].length);
  }
  const suf = /(am|pm|a|p)$/.exec(t);
  if (suf) {
    pm = suf[1][0] === "p";
    t = t.slice(0, -suf[1].length);
  }
  let h: number;
  let m: number;
  let r: RegExpExecArray | null;
  if ((r = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(t))) [h, m] = [Number(r[1]), r[2] ? Number(r[2]) : 0];
  else if (/^\d{3,4}$/.test(t)) [h, m] = [Number(t.slice(0, -2)), Number(t.slice(-2))];
  else if ((r = /^(\d{1,2})[點点時时](?:(半)|(\d{1,2})分?)?$/.exec(t))) [h, m] = [Number(r[1]), r[2] ? 30 : r[3] ? Number(r[3]) : 0];
  else return null;
  if (pm !== null) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (pm ? 12 : 0);
  }
  if (h > 23 || m > 59) return null;
  return `${pad(h)}:${pad(m)}`;
}

/** 轉成文字、複製時的寫法：2026/12/20 14:00 → 2026/12/20 16:00 */
export function dateText(v: string): string {
  const parts = splitDate(v);
  if (!parts) return v;
  const one = (x: string) => x.replace(/-/g, "/").replace("T", " ");
  return parts.end ? `${one(parts.start)} → ${one(parts.end)}` : one(parts.start);
}

/** 看得懂上面那種文字（也接受 ~、～、-> 隔開）；看不懂是 null */
export function parseDateText(text: string, p?: Pick<PropDef, "dateFormat">, today = dayOf(Date.now())): string | null {
  const one = (x: string): string | null => {
    const s = x.trim();
    const day = parseDay(s, p, today);
    if (day) return day;
    const m = /^(.*\S)\s+(\S+)$/.exec(s);
    const d = m && parseDay(m[1], p, today);
    const t = m && parseTime(m[2]);
    return d && t ? `${d}T${t}` : null;
  };
  const parts = text.split(/\s*(?:→|->|~|～)\s*/);
  if (parts.length > 2) return null;
  const a = one(parts[0]);
  if (!a) return null;
  if (parts.length === 1) return a;
  const b = one(parts[1]);
  if (!b) return null;
  // 只有一邊有時間：另一邊用同樣的時間
  const fix = (x: string, y: string) => (timeOf(y) && !timeOf(x) ? `${x}T${timeOf(y)}` : x);
  return joinDate(fix(a, b), fix(b, a));
}

// ---------- 換類型 ----------

/** 把值轉成另一種類型；轉不了是 undefined。轉成單選、多選時可能會加新的選項（直接加進 options） */
export function convertValue(from: PropDef, to: PropType, v: PropValue, options: PropOption[], newOption: (name: string) => PropOption): PropValue | undefined {
  if (from.type === to) return v;
  if (from.type === "relation" || to === "relation" || to === "rollup" || to === "formula") return undefined;
  if (from.type === "select" && to === "multi") return [v as string];
  if (from.type === "multi" && to === "select") return (v as string[])[0];
  if (isAuto(to)) return undefined;
  const text = textOf(v, from).trim();
  if (!text) return undefined;
  if (to === "text") return text;
  if (to === "url") return from.type === "text" ? text : undefined;
  if (to === "number") return text !== "" && Number.isFinite(Number(text)) ? Number(text) : undefined;
  if (to === "date") return splitDate(text) ? text : (parseDateText(text) ?? undefined);
  if (to === "check") return undefined;
  const name = (n: string) => {
    let o = options.find((x) => x.name === n);
    if (!o) options.push((o = newOption(n)));
    return o.id;
  };
  if (to === "select") return name(text);
  return text.split(/[、,，]/).map((t) => t.trim()).filter(Boolean).map(name);
}
