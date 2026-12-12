// 行事曆頁（spec「行事曆」）：把有日期屬性的資料庫當成行事曆，卡片就是事件。不另外存事件，日期就是那個屬性的值。
import { createNamedCard } from "./actions";
import { computedCards } from "./compute";
import { addDays, diffDays, joinDate, rowsOf, splitDate, valueOf } from "./database";
import * as D from "./dbActions";
import type { Snapshot, Store } from "./doc";
import type { Color, DatabaseItem, PropDef } from "./model";

// ---------- 行事曆 ----------

/** 這台裝置記住的設定（不同步，spec 已決定 3） */
export interface CalSettings {
  /** 順序：第一個是新增時的預設 */
  order: string[];
  /** 取消勾選的 */
  off: string[];
  color: Record<string, Color>;
  /** 用哪個日期屬性 */
  prop: Record<string, string>;
  /** 使用者加入的行事曆（資料庫 id），照加入的順序；undefined 是改版前存的，要先搬（見 migrateAdded） */
  added?: string[];
}

export const EMPTY_SETTINGS: CalSettings = { order: [], off: [], color: {}, prop: {}, added: [] };

/** 預設依序配色 */
export const CAL_COLORS: Color[] = ["blue", "purple", "orange", "green", "pink", "red", "yellow", "gray"];

export interface Cal {
  id: string;
  boardId: string;
  db: DatabaseItem;
  name: string;
  /** 用哪個日期 */
  prop: PropDef;
  color: Color;
  on: boolean;
}

/** 可以當「用哪個日期」的屬性：日期、建立時間、最後修改、公式（公式要算出日期才顯示） */
export const dateChoices = (db: DatabaseItem): PropDef[] =>
  db.props.filter((p) => p.type === "date" || p.type === "created" || p.type === "updated" || p.type === "formula");

/** 算出來的日期只能看，不能拖 */
export const fixedProp = (p: PropDef) => p.type !== "date";

const nameOf = (db: DatabaseItem) => db.title || "未命名資料庫";
const hasDate = (db: DatabaseItem) => db.props.some((p) => p.type === "date");

/** 可以加入行事曆的資料庫：有日期屬性的（不含連結），照名稱排序（spec「由使用者加入行事曆」） */
export function addable(s: Store): { boardId: string; db: DatabaseItem }[] {
  return D.allDatabases(s)
    .filter(({ db }) => hasDate(db))
    .sort((a, b) => nameOf(a.db).localeCompare(nameOf(b.db), "zh-Hant"));
}

/** 下一個顏色：沒被用過的第一個，都用過了就照個數輪 */
export function nextColor(set: CalSettings): Color {
  const used = (set.added ?? []).map((id) => set.color[id]);
  return CAL_COLORS.find((c) => !used.includes(c)) ?? CAL_COLORS[(set.added?.length ?? 0) % CAL_COLORS.length];
}

/** 加入：放到清單最下面、打勾、配好顏色（之後移除再加回來，顏色和用哪個日期都還在） */
export function addCalendar(set: CalSettings, id: string): Partial<CalSettings> {
  const added = set.added ?? [];
  if (added.includes(id)) return {};
  return { added: [...added, id], off: set.off.filter((x) => x !== id), color: set.color[id] ? set.color : { ...set.color, [id]: nextColor(set) } };
}

/** 從清單移除：資料庫不動 */
export const removeCalendar = (set: CalSettings, id: string): Partial<CalSettings> => ({ added: (set.added ?? []).filter((x) => x !== id), order: set.order.filter((x) => x !== id) });

/**
 * 改版前存的設定（左欄自動列出全部）：打勾，或改過顏色、順序的，保留成已加入；顏色照當時看到的固定下來。
 * 已決定 1（2026-12-13）。
 */
export function migrateAdded(s: Store, set: CalSettings): Partial<CalSettings> {
  const old = calendarsOf(s, { ...set, added: undefined });
  const keep = old.filter((c) => c.on || set.color[c.id] || set.order.includes(c.id));
  return { added: keep.map((c) => c.id), color: { ...set.color, ...Object.fromEntries(keep.map((c) => [c.id, c.color])) } };
}

/** 加入以後沒有日期屬性了的（還在、但屬性刪了或換了類型）：從清單拿掉。找不到的資料庫不算（可能還沒同步到） */
export function lostDate(s: Store, set: CalSettings): string[] {
  const all = new Map(D.allDatabases(s).map(({ db }) => [db.id, db]));
  return (set.added ?? []).filter((id) => all.has(id) && !hasDate(all.get(id)!));
}

/** 左欄的行事曆：加入的、有日期屬性的資料庫，照設定的順序，沒排過的照加入的順序接在後面 */
export function calendarsOf(s: Store, set: CalSettings): Cal[] {
  const added = set.added;
  const list = D.allDatabases(s).filter(({ db }) => hasDate(db) && (!added || added.includes(db.id)));
  const rank = (id: string) => {
    const i = set.order.indexOf(id);
    return i >= 0 ? i : 1e6 + (added ? added.indexOf(id) : 0);
  };
  const name = nameOf;
  list.sort((a, b) => rank(a.db.id) - rank(b.db.id) || name(a.db).localeCompare(name(b.db), "zh-Hant"));
  return list.map(({ boardId, db }, i) => {
    const choices = dateChoices(db);
    const prop = choices.find((p) => p.id === set.prop[db.id]) ?? db.props.find((p) => p.type === "date")!;
    return { id: db.id, boardId, db, name: name(db), prop, color: set.color[db.id] ?? CAL_COLORS[i % CAL_COLORS.length], on: !set.off.includes(db.id) };
  });
}

// ---------- 事件 ----------

export interface CalEvent {
  /** 同一張卡片在兩個資料庫裡會出現兩次，所以用資料庫加卡片 */
  key: string;
  cal: Cal;
  cardId: string;
  /** 資料庫裡的物件 id */
  itemId: string;
  name: string;
  /** 日期的值：YYYY-MM-DD 或 YYYY-MM-DDTHH:MM，可能有結束 */
  value: string;
  start: string;
  end?: string;
  /** 算出來的日期，不能改 */
  fixed: boolean;
}

export function eventsOf(snap: Snapshot, cal: Cal): CalEvent[] {
  const cards = computedCards(snap, { boardId: cal.boardId, dbId: cal.db.id });
  const out: CalEvent[] = [];
  for (const r of rowsOf(snap.items[cal.boardId] ?? {}, cal.db.id)) {
    const card = cards[r.cardId];
    if (!card) continue;
    const c = card.calc?.[cal.prop.id];
    const v = cal.prop.type === "formula" ? (c?.t === "date" ? c.v : undefined) : valueOf(card, cal.prop);
    const parts = splitDate(v);
    if (!parts) continue;
    out.push({ key: `${cal.id}:${r.cardId}`, cal, cardId: r.cardId, itemId: r.id, name: card.name || "未命名卡片", value: v as string, ...parts, fixed: fixedProp(cal.prop) });
  }
  return out;
}

// ---------- 時間 ----------

const pad = (n: number) => String(n).padStart(2, "0");
export const HOUR = 60;
export const DAY_MIN = 24 * HOUR;
/** 沒有結束的有時間事件當作 1 小時 */
export const DEFAULT_LEN = HOUR;

/** 一天裡的第幾分鐘 */
export const minOf = (x: string) => (x.length > 10 ? Number(x.slice(11, 13)) * 60 + Number(x.slice(14, 16)) : 0);
/** 從 base 那天 0:00 算起的分鐘 */
export const absMin = (x: string, base: string) => diffDays(base, x.slice(0, 10)) * DAY_MIN + minOf(x);
/** 分鐘換回日期時間（超過一天就換到下一天） */
export function atMin(base: string, min: number): string {
  const days = Math.floor(min / DAY_MIN);
  const m = min - days * DAY_MIN;
  return `${addDays(base, days)}T${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}
export const hm = (min: number) => `${Math.floor(min / 60)}:${pad(min % 60)}`;

export const isTimed = (e: Pick<CalEvent, "start">) => e.start.length > 10;

/** 有時間的事件的開始與結束（從 start 那天 0:00 起算的分鐘） */
export function timedRange(e: Pick<CalEvent, "start" | "end">): { a: number; b: number } {
  const base = e.start.slice(0, 10);
  const a = minOf(e.start);
  const b = e.end && e.end.length > 10 ? absMin(e.end, base) : a + DEFAULT_LEN;
  return { a, b: Math.max(b, a + 15) };
}

/** 第一天和最後一天；有時間、剛好結束在半夜 0:00 的不算到下一天 */
export function daysOf(e: Pick<CalEvent, "start" | "end">): { first: string; last: string } {
  const first = e.start.slice(0, 10);
  if (isTimed(e)) {
    const { b } = timedRange(e);
    return { first, last: addDays(first, Math.max(0, Math.ceil(b / DAY_MIN) - 1)) };
  }
  const last = e.end ? e.end.slice(0, 10) : first;
  return { first, last: last < first ? first : last };
}

/** 放在全天列：沒有時間的，或有時間但跨三天以上的 */
export const inAllDay = (e: Pick<CalEvent, "start" | "end">) => {
  if (!isTimed(e)) return true;
  const { first, last } = daysOf(e);
  return diffDays(first, last) >= 2;
};

// ---------- 排版 ----------

export interface Piece {
  ev: CalEvent;
  /** 第幾欄（哪一天） */
  day: number;
  /** 這一天裡的分鐘 */
  top: number;
  bottom: number;
  col: number;
  cols: number;
}

/** 時間格上的方塊：跨到隔天的分兩段；時間重疊的並排分欄 */
export function layoutTimed(events: CalEvent[], days: string[]): Piece[] {
  const out: Piece[] = [];
  days.forEach((day, i) => {
    const list: Piece[] = [];
    for (const ev of events) {
      if (!isTimed(ev) || inAllDay(ev)) continue;
      const { a, b } = timedRange(ev);
      const off = diffDays(ev.start.slice(0, 10), day) * DAY_MIN;
      const top = Math.max(0, a - off);
      const bottom = Math.min(DAY_MIN, b - off);
      if (bottom <= top || b - off <= 0 || a - off >= DAY_MIN) continue;
      list.push({ ev, day: i, top, bottom, col: 0, cols: 1 });
    }
    list.sort((x, y) => x.top - y.top || y.bottom - x.bottom || x.ev.key.localeCompare(y.ev.key));
    // 一群互相重疊的一起分欄
    let group: Piece[] = [];
    let end = -1;
    const flush = () => {
      const cols: number[] = [];
      for (const p of group) {
        let c = cols.findIndex((b) => b <= p.top);
        if (c < 0) c = cols.length;
        cols[c] = p.bottom;
        p.col = c;
      }
      group.forEach((p) => (p.cols = cols.length));
      out.push(...group);
      group = [];
    };
    for (const p of list) {
      if (p.top >= end) flush();
      group.push(p);
      end = Math.max(end, p.bottom);
    }
    flush();
  });
  return out;
}

export interface Bar {
  ev: CalEvent;
  /** 從第幾欄到第幾欄 */
  c0: number;
  c1: number;
  row: number;
  /** 超出畫面的那一邊畫成平的 */
  cutL: boolean;
  cutR: boolean;
}

/** 全天列（月檢視的每一週也用這個）：跨天的畫成長條，一列一列往下排 */
export function layoutBars(events: CalEvent[], days: string[], all = false): Bar[] {
  const n = days.length;
  const bars: Bar[] = [];
  for (const ev of events) {
    if (!all && !inAllDay(ev)) continue;
    const { first, last } = daysOf(ev);
    const c0 = diffDays(days[0], first);
    const c1 = diffDays(days[0], last);
    if (c1 < 0 || c0 >= n) continue;
    bars.push({ ev, c0: Math.max(0, c0), c1: Math.min(n - 1, c1), row: 0, cutL: c0 < 0, cutR: c1 >= n });
  }
  // 長的先、早的先；有時間的照時間
  bars.sort((a, b) => a.c0 - b.c0 || b.c1 - b.c0 - (a.c1 - a.c0) || Number(isTimed(a.ev)) - Number(isTimed(b.ev)) || a.ev.start.localeCompare(b.ev.start) || a.ev.key.localeCompare(b.ev.key));
  const rows: number[] = [];
  for (const b of bars) {
    let r = rows.findIndex((end) => end < b.c0);
    if (r < 0) r = rows.length;
    rows[r] = b.c1;
    b.row = r;
  }
  return bars;
}

// ---------- 改日期（回傳新的值） ----------

/** 有時間的整件移到 day 的 min 分，長度不變 */
export function moveTimed(e: Pick<CalEvent, "start" | "end">, day: string, min: number): string {
  const { a, b } = timedRange(e);
  const hasEnd = !!e.end;
  return joinDate(atMin(day, min), hasEnd ? atMin(day, min + b - a) : undefined);
}

/** 拖下緣：改結束（沒有結束的加上結束） */
export function resizeEnd(e: Pick<CalEvent, "start" | "end">, day: string, min: number): string {
  const base = e.start.slice(0, 10);
  const a = minOf(e.start);
  const b = Math.max(absMin(atMin(day, min), base), a + 15);
  return joinDate(e.start, atMin(base, b));
}

/** 拖上緣：改開始，結束不變 */
export function resizeStart(e: Pick<CalEvent, "start" | "end">, day: string, min: number): string {
  const base = e.start.slice(0, 10);
  const { b } = timedRange(e);
  const a = Math.min(absMin(atMin(day, min), base), b - 15);
  return joinDate(atMin(base, a), atMin(base, b));
}

/** 拖到全天列：拿掉時間，跨幾天不變 */
export function toAllDay(e: Pick<CalEvent, "start" | "end">, day: string): string {
  const { first, last } = daysOf(e);
  const n = diffDays(first, last);
  return joinDate(day, n ? addDays(day, n) : undefined);
}

/** 整天的整件換到 day，跨幾天不變 */
export const moveAllDay = toAllDay;

/** 從全天列拖到時間格：加上時間，長 1 小時 */
export const toTimed = (day: string, min: number) => joinDate(atMin(day, min), atMin(day, min + DEFAULT_LEN));

// ---------- 存進去 ----------

/** 新增一件：一張新卡片放進這個行事曆的資料庫，填上日期。一次 ⌘Z 復原 */
export function createEvent(s: Store, cal: Cal, name: string, value: string): string {
  let cardId = "";
  s.undo.stopCapturing();
  s.transact(() => {
    cardId = createNamedCard(s, name.trim());
    D.putInDb(s, cal.boardId, [cardId], { dbId: cal.db.id, viewId: cal.db.views[0]?.id ?? "" });
    D.setValues(s, cardId, { [cal.prop.id]: value });
  });
  s.undo.stopCapturing();
  return cardId;
}

export function setEventValue(s: Store, ev: CalEvent, value: string) {
  if (ev.fixed || value === ev.value) return;
  D.setValue(s, [ev.cardId], ev.cal.prop.id, value);
}

/** 換到別的行事曆：從原本的資料庫拿出來，放進另一個，日期搬到那個資料庫用的日期屬性 */
export function switchCalendar(s: Store, ev: CalEvent, to: Cal) {
  if (to.id === ev.cal.id || fixedProp(to.prop)) return;
  s.undo.stopCapturing();
  s.transact(() => {
    D.removeRows(s, [ev.itemId]);
    D.putInDb(s, to.boardId, [ev.cardId], { dbId: to.db.id, viewId: to.db.views[0]?.id ?? "" });
    D.setValues(s, ev.cardId, { [to.prop.id]: ev.value });
  });
  s.undo.stopCapturing();
}

/** 從資料庫移除（卡片還在卡片庫） */
export function removeEvents(s: Store, evs: CalEvent[]) {
  s.undo.stopCapturing();
  D.removeRows(s, evs.map((e) => e.itemId));
  s.undo.stopCapturing();
}

/** 一個行事曆都沒有時：新增一個不屬於白板的「行事曆」資料庫 */
export function createCalendarDb(s: Store): string {
  const id = D.createLooseDatabase(s, "calendar");
  const made = D.allDatabases(s).find((x) => x.db.id === id);
  if (made) D.renameDatabase(s, made.boardId, id, "行事曆");
  return id;
}
