// 關係、彙總、公式要從別的卡片、別的資料庫算出來的值（spec「關係屬性」「彙總屬性」「公式屬性」）。
// 每份快照算一次，結果放進卡片的副本（props 放可以篩選、排序的值，calc 放顯示用的結果）。
import { dayOf, rowsOf, setCardNames, startOf, timeOf, valueOf } from "./database";
import type { Snapshot } from "./doc";
import { dayOfSerial, evaluate, general, isDate as isFDate, isErr, serialOf, type FV } from "./formula";
import type { Calc, Card, DatabaseItem, DbRef, PropDef, PropType, PropValue, RollupFn } from "./model";

export const ROLLUP_NAMES: Record<RollupFn, string> = {
  show: "列出原本的值",
  count: "張數",
  filled: "已填",
  empty: "未填",
  unique: "不重複的值有幾個",
  sum: "加總",
  avg: "平均",
  min: "最小",
  max: "最大",
  range: "範圍（最大－最小）",
  checked: "勾了幾張",
  checkedPct: "勾選比例",
  optPct: "選項的比例",
  optCount: "選項有幾張",
  earliest: "最早",
  latest: "最晚",
  dateRange: "範圍（最早～最晚）",
};

/** 對面屬性是這種類型時能用的計算 */
export function rollupFns(t: PropType | "name"): RollupFn[] {
  const base: RollupFn[] = ["show", "count", "filled", "empty", "unique"];
  if (t === "number") return [...base, "sum", "avg", "min", "max", "range"];
  if (t === "check") return ["show", "count", "checked", "checkedPct"];
  if (t === "select" || t === "multi") return [...base, "optPct", "optCount"];
  if (t === "date" || t === "created" || t === "updated") return [...base, "earliest", "latest", "dateRange"];
  return base;
}

/** 算出來的值當成哪一種屬性來篩選、排序、計算 */
const formulaKinds = new Map<string, PropType>();
export function effType(p: PropDef): PropType {
  if (p.type === "formula") return formulaKinds.get(p.id) ?? "text";
  if (p.type !== "rollup") return p.type;
  const fn = p.rollup?.fn ?? "show";
  if (fn === "show") return "text";
  if (fn === "earliest" || fn === "latest" || fn === "dateRange") return "date";
  return "number";
}

export const isComputed = (p: PropDef) => p.type === "rollup" || p.type === "formula";

/** 資料庫在快照裡（來源）；不見了是 null */
export function dbAt(snap: Snapshot, ref: DbRef | undefined): DatabaseItem | null {
  const it = ref ? snap.items[ref.boardId]?.[ref.dbId] : undefined;
  return it?.type === "database" && !it.source ? it : null;
}

/** 找某個屬性在哪個資料庫（來源） */
export function findProp(snap: Snapshot, propId: string): { ref: DbRef; db: DatabaseItem; prop: PropDef } | null {
  for (const [boardId, items] of Object.entries(snap.items))
    for (const it of Object.values(items))
      if (it.type === "database" && !it.source) {
        const prop = it.props.find((p) => p.id === propId);
        if (prop) return { ref: { boardId, dbId: it.id }, db: it, prop };
      }
  return null;
}

interface DbCache {
  rows: Set<string>;
  cells: Map<string, Record<string, Calc>>;
}

class Ctx {
  dbs = new Map<string, DbCache>();
  visiting = new Set<string>();
  constructor(
    readonly snap: Snapshot,
    readonly today: string,
  ) {}

  rowsOf(ref: DbRef): Set<string> {
    const key = `${ref.boardId}/${ref.dbId}`;
    let c = this.dbs.get(key);
    if (!c) {
      c = { rows: new Set(rowsOf(this.snap.items[ref.boardId] ?? {}, ref.dbId).map((r) => r.cardId)), cells: new Map() };
      this.dbs.set(key, c);
    }
    return c.rows;
  }

  cell(ref: DbRef, db: DatabaseItem, cardId: string, p: PropDef): Calc {
    const key = `${ref.boardId}/${ref.dbId}`;
    this.rowsOf(ref);
    const cache = this.dbs.get(key)!;
    let row = cache.cells.get(cardId);
    if (!row) cache.cells.set(cardId, (row = {}));
    if (row[p.id]) return row[p.id];
    const vkey = `${key}/${cardId}/${p.id}`;
    if (this.visiting.has(vkey)) return { t: "err", v: "#REF!", msg: "循環參照" };
    this.visiting.add(vkey);
    try {
      const card = this.snap.cards[cardId];
      return (row[p.id] = !card ? { t: "empty" } : p.type === "rollup" ? this.rollup(ref, db, card, p) : this.formula(ref, db, card, p));
    } finally {
      this.visiting.delete(vkey);
    }
  }

  /** 屬性的值，彙總、公式的話先算 */
  plain(ref: DbRef, db: DatabaseItem, card: Card, p: PropDef): { v: PropValue | undefined; calc?: Calc } {
    if (isComputed(p)) {
      const c = this.cell(ref, db, card.id, p);
      return { v: project(c), calc: c };
    }
    return { v: valueOf(card, p) };
  }

  rollup(_ref: DbRef, db: DatabaseItem, card: Card, p: PropDef): Calc {
    const r = p.rollup;
    const bad: Calc = { t: "err", v: "設定已失效", msg: "用到的關係或屬性被刪掉了，請重新設定" };
    const rel = r && db.props.find((x) => x.id === r.rel && x.type === "relation");
    if (!r || !rel) return bad;
    const tdb = dbAt(this.snap, rel.target);
    if (!tdb || !rel.target) return { ...bad, msg: "對面的資料庫被刪掉了" };
    const tprop = r.prop === "name" ? null : tdb.props.find((x) => x.id === r.prop);
    if (r.prop !== "name" && !tprop) return bad;
    const rows = this.rowsOf(rel.target);
    const ids = (Array.isArray(card.props?.[rel.id]) ? (card.props![rel.id] as string[]) : []).filter((id) => rows.has(id) && this.snap.cards[id]);
    const cards = ids.map((id) => this.snap.cards[id]);
    const got = cards.map((c) => (tprop ? this.plain(rel.target!, tdb, c, tprop) : { v: c.name || undefined }));
    if (got.some((g) => g.calc?.t === "err")) return { t: "err", v: "#REF!", msg: "對面算出來的值有錯誤" };
    const vals = got.map((g) => g.v);
    const filled = vals.filter((v) => v !== undefined && !(Array.isArray(v) && !v.length));
    const num = (v: number): Calc => ({ t: "num", v: Math.round(v * 100) / 100 });
    const pct = (n: number, of: number): Calc => (of ? { t: "num", v: n / of, pct: true } : { t: "empty" });
    const ns = filled.filter((v): v is number => typeof v === "number");
    // 日期看開始那一天
    const days = filled.map((v) => startOf(v)?.slice(0, 10)).filter((v): v is string => !!v).sort();
    switch (r.fn) {
      case "show": {
        // 原本的值照樣列出；多選、關係攤平
        const list = got.flatMap((g) => (g.calc ? (g.v === undefined ? [] : [g.v]) : g.v === undefined ? [] : Array.isArray(g.v) && tprop?.type !== "relation" ? g.v : [g.v]));
        if (!tprop) return ids.length ? { t: "list", prop: null, values: ids } : { t: "empty" };
        return list.length ? { t: "list", prop: tprop, values: list.flatMap((v) => (Array.isArray(v) ? v : [v])) as PropValue[] } : { t: "empty" };
      }
      case "count":
        return { t: "num", v: cards.length };
      case "filled":
        return { t: "num", v: filled.length };
      case "empty":
        return { t: "num", v: cards.length - filled.length };
      case "unique":
        return { t: "num", v: new Set(filled.flatMap((v) => (Array.isArray(v) ? v : [v])).map((v) => JSON.stringify(v))).size };
      case "sum":
        return ns.length ? num(ns.reduce((a, b) => a + b, 0)) : { t: "empty" };
      case "avg":
        return ns.length ? num(ns.reduce((a, b) => a + b, 0) / ns.length) : { t: "empty" };
      case "min":
        return ns.length ? num(Math.min(...ns)) : { t: "empty" };
      case "max":
        return ns.length ? num(Math.max(...ns)) : { t: "empty" };
      case "range":
        return ns.length ? num(Math.max(...ns) - Math.min(...ns)) : { t: "empty" };
      case "checked":
        return { t: "num", v: vals.filter((v) => v === true).length };
      case "checkedPct":
        return pct(vals.filter((v) => v === true).length, cards.length);
      case "optPct":
      case "optCount": {
        const want = r.options ?? [];
        const n = vals.filter((v) => (Array.isArray(v) ? v.some((x) => want.includes(x)) : want.includes(v as string))).length;
        return r.fn === "optCount" ? { t: "num", v: n } : pct(n, cards.length);
      }
      case "earliest":
        return days.length ? { t: "date", v: days[0] } : { t: "empty" };
      case "latest":
        return days.length ? { t: "date", v: days[days.length - 1] } : { t: "empty" };
      case "dateRange":
        return days.length ? { t: "range", a: days[0], b: days[days.length - 1] } : { t: "empty" };
    }
    return bad;
  }

  formula(ref: DbRef, db: DatabaseItem, card: Card, p: PropDef): Calc {
    if (!p.formula?.trim()) return { t: "empty" };
    const v = evaluate(p.formula, {
      today: this.today,
      time: (Date.now() - new Date(new Date().toDateString()).getTime()) / 86400000,
      get: (id) => {
        if (id === "name") return card.name;
        const x = db.props.find((q) => q.id === id);
        if (!x) return { e: "#REF!", msg: "用到的屬性被刪掉了" };
        return this.toFV(ref, db, card, x);
      },
    });
    return fromFV(v);
  }

  toFV(ref: DbRef, db: DatabaseItem, card: Card, p: PropDef): FV {
    if (isComputed(p)) {
      const c = this.cell(ref, db, card.id, p);
      switch (c.t) {
        case "num":
          return c.v;
        case "text":
          return c.v;
        case "bool":
          return c.v;
        case "date":
          return { d: serialOf(c.v) };
        case "range":
          return [{ d: serialOf(c.a) }, { d: serialOf(c.b) }];
        case "list":
          return c.values.map((v) => listText(this.snap, c.prop, v));
        case "err":
          return { e: c.v.startsWith("#") ? (c.v as "#REF!") : "#REF!", msg: c.msg };
        default:
          return null;
      }
    }
    const v = valueOf(card, p);
    if (v === undefined) return p.type === "multi" || p.type === "relation" ? [] : null;
    switch (p.type) {
      case "select":
        return p.options.find((o) => o.id === v)?.name ?? null;
      case "multi":
        return (v as string[]).map((id) => p.options.find((o) => o.id === id)?.name ?? "");
      case "date":
      case "created":
      case "updated":
      {
        // 拿到開始的日期與時間（時間是一天的幾分之幾）
        const start = startOf(v);
        const t = start && timeOf(start);
        return start ? { d: serialOf(start.slice(0, 10)) + (t ? (Number(t.slice(0, 2)) * 60 + Number(t.slice(3))) / 1440 : 0) } : null;
      }
      case "relation":
        return (v as string[]).filter((id) => this.snap.cards[id]).map((id) => this.snap.cards[id].name || "未命名卡片");
      case "number":
        return typeof v === "number" ? v : null;
      case "check":
        return v === true;
      default:
        return String(v);
    }
  }
}

/** 「列出原本的值」裡一個值的文字 */
export function listText(snap: Snapshot, prop: PropDef | null, v: PropValue): string {
  if (!prop) return snap.cards[String(v)]?.name || "未命名卡片";
  if (prop.type === "select" || prop.type === "multi") return prop.options.find((o) => o.id === v)?.name ?? "";
  if (prop.type === "relation") return snap.cards[String(v)]?.name || "未命名卡片";
  if (prop.type === "check") return v ? "TRUE" : "FALSE";
  return String(v);
}

function fromFV(v: FV): Calc {
  if (isErr(v)) return { t: "err", v: v.e, msg: v.msg };
  if (v === null) return { t: "empty" };
  if (typeof v === "number") return { t: "num", v };
  if (typeof v === "boolean") return { t: "bool", v };
  if (typeof v === "string") return v === "" ? { t: "empty" } : { t: "text", v };
  if (isFDate(v)) return { t: "date", v: dayOfSerial(v.d) };
  const parts = v.map((x) => (isErr(x) ? x.e : x === null ? "" : typeof x === "number" ? general(x) : isFDate(x) ? dayOfSerial(x.d) : typeof x === "boolean" ? (x ? "TRUE" : "FALSE") : Array.isArray(x) ? "" : x));
  return parts.length ? { t: "text", v: parts.join(", ") } : { t: "empty" };
}

/** 算出來的值變成可以篩選、排序的值（比例是百分比的數字） */
export function project(c: Calc): PropValue | undefined {
  switch (c.t) {
    case "num":
      return c.pct ? Math.round(c.v * 1000) / 10 : c.v;
    case "text":
    case "date":
      return c.v;
    case "range":
      return c.a;
    case "bool":
      return c.v;
    case "list":
      return c.values.length ? c.values.map(String) : undefined;
    default:
      return undefined;
  }
}

const caches = new WeakMap<Snapshot, Map<string, Record<string, Card>>>();

/**
 * 這個資料庫（ref 是來源）的卡片，彙總、公式算好放進去；沒有這兩種屬性時就是快照裡的卡片。
 * 回傳的是整份卡片表（其他卡片照舊），可以直接取代 snap.cards
 */
export function computedCards(snap: Snapshot, ref: DbRef, today = dayOf(Date.now())): Record<string, Card> {
  setCardNames((id) => snap.cards[id]?.name || "未命名卡片");
  const db = dbAt(snap, ref);
  if (!db || !db.props.some(isComputed)) return snap.cards;
  let bySnap = caches.get(snap);
  if (!bySnap) caches.set(snap, (bySnap = new Map()));
  const key = `${ref.boardId}/${ref.dbId}/${today}`;
  const hit = bySnap.get(key);
  if (hit) return hit;
  const ctx = new Ctx(snap, today);
  const out = { ...snap.cards };
  const kinds = new Map<string, Map<PropType, number>>();
  for (const cardId of ctx.rowsOf(ref)) {
    const card = snap.cards[cardId];
    if (!card) continue;
    const props = { ...card.props };
    const calc: Record<string, Calc> = {};
    for (const p of db.props) {
      if (!isComputed(p)) continue;
      const c = ctx.cell(ref, db, cardId, p);
      calc[p.id] = c;
      // 列出原本的值：篩選、搜尋用文字
      const v = c.t === "list" ? (c.values.length ? c.values.map((x) => listText(snap, c.prop, x)) : undefined) : project(c);
      if (v === undefined) delete props[p.id];
      else props[p.id] = v;
      if (p.type === "formula") {
        const k: PropType | null = c.t === "num" ? "number" : c.t === "date" ? "date" : c.t === "bool" ? "check" : c.t === "text" ? "text" : null;
        if (k) {
          const m = kinds.get(p.id) ?? new Map<PropType, number>();
          m.set(k, (m.get(k) ?? 0) + 1);
          kinds.set(p.id, m);
        }
      }
    }
    out[cardId] = { ...card, props, calc };
  }
  for (const p of db.props) if (p.type === "formula") formulaKinds.set(p.id, [...(kinds.get(p.id) ?? new Map()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "text");
  bySnap.set(key, out);
  return out;
}

/** 一張卡片在某個資料庫裡算好的樣子 */
export const computedCard = (snap: Snapshot, ref: DbRef, cardId: string) => computedCards(snap, ref)[cardId];

/** 公式編輯器的預覽：用還沒存的公式算一張卡片 */
export function previewFormula(snap: Snapshot, ref: DbRef, propId: string, stored: string, cardId: string): Calc {
  const db = dbAt(snap, ref);
  const card = snap.cards[cardId];
  if (!db || !card) return { t: "empty" };
  const draft: DatabaseItem = { ...db, props: db.props.some((p) => p.id === propId) ? db.props.map((p) => (p.id === propId ? { ...p, formula: stored } : p)) : [...db.props, { id: propId, name: "", type: "formula", options: [], order: 1e9, formula: stored }] };
  const ctx = new Ctx(snap, dayOf(Date.now()));
  return ctx.cell(ref, draft, cardId, draft.props.find((p) => p.id === propId)!);
}

export const kindOfCalc = (c: Calc | undefined) => c?.t;
