// 修改資料庫的操作（spec「資料庫（看板與表格）」）。
import * as Y from "yjs";
import { addItem, cardBody, createCard, deleteBoard, findInDb, itemsOf, maxZ, purgeValues, redirectEdges, releaseItems, removeItems, touchBoard, toYMap, uid, updateItem, type Clip } from "./actions";
import { autofill, canGroup, convertValue, dateProp, dateValue, dayValue, diffDays, endProp, groupProp, laneValue, manualOrder, matchAll, needs, propOf, rowsOf, SAME_END, shiftDate, splitDate, withDays } from "./database";
import { computedCards, findProp, isComputed } from "./compute";
import { isLoose, LOOSE, PROP_KEY, type Store } from "./doc";
import { isRefsDb } from "../refs/ids";
import { asRefs } from "./refs";
import type { Card, CardItem, Color, DatabaseItem, DbRef, DbView, PropDef, PropOption, PropType, PropValue, ViewKind } from "./model";

type YMap = Y.Map<unknown>;

const dbMap = (s: Store, boardId: string, dbId: string) => itemsOf(s, boardId)?.get(dbId);
/** 卡片和屬性放在哪裡：自己，連結的話是來源 */
const home = (s: Store, boardId: string, dbId: string): DbRef => (dbMap(s, boardId, dbId)?.get("source") as DbRef | undefined) ?? { boardId, dbId };
const propsMap = (s: Store, b: string, d: string) => dbMap(s, home(s, b, d).boardId, home(s, b, d).dbId)?.get("props") as Y.Map<Omit<PropDef, "id">> | undefined;
const viewsMap = (s: Store, b: string, d: string) => dbMap(s, b, d)?.get("views") as Y.Map<YMap> | undefined;

export function getDb(s: Store, boardId: string, dbId: string): DatabaseItem | null {
  const it = s.getSnapshot().items[boardId]?.[dbId];
  return it?.type === "database" ? it : null;
}

/** 連到這個資料庫的連結 */
export function linksTo(s: Store, dbId: string): DbRef[] {
  const out: DbRef[] = [];
  s.boards.forEach((_, boardId) =>
    itemsOf(s, boardId)?.forEach((m, id) => (m.get("source") as DbRef | undefined)?.dbId === dbId && out.push({ boardId, dbId: id })),
  );
  return out;
}

/** 同一個資料庫的來源和所有連結 */
function boxesOf(s: Store, boardId: string, dbId: string): DbRef[] {
  const h = home(s, boardId, dbId);
  return [h, ...linksTo(s, h.dbId)];
}

const statusOptions = (): PropOption[] => [
  { id: uid(), name: "未開始", color: "gray" },
  { id: uid(), name: "進行中", color: "blue" },
  { id: uid(), name: "完成", color: "green" },
];

const newView = (v: Partial<DbView> & Pick<DbView, "name" | "kind" | "pos">) => toYMap({ group: null, ...v, id: undefined, order: undefined });

/** 放一個新的資料庫：第一個檢視是 kind，第二個是表格（選表格的話是看板）；有「狀態」，日曆加「日期」，時間軸加「開始」「結束」 */
export function createDatabase(s: Store, boardId: string, at: { x: number; y: number }, kind: ViewKind = "board"): string {
  const id = uid();
  s.transact(() => {
    const items = itemsOf(s, boardId);
    if (!items) return;
    const status = uid();
    const props = new Y.Map<unknown>();
    props.set(status, { name: "狀態", type: "select", options: statusOptions(), order: 0 });
    const dates = (kind === "calendar" ? ["日期"] : kind === "timeline" ? ["開始", "結束"] : []).map((name, i) => {
      const p = uid();
      props.set(p, { name, type: "date", options: [], order: i + 1 });
      return p;
    });
    const second: ViewKind = kind === "table" ? "board" : "table";
    const views = new Y.Map<unknown>();
    const shape = (k: ViewKind) => ({ group: k === "board" ? status : null, ...(dates[0] && (k === "calendar" || k === "timeline") ? { date: dates[0] } : {}), ...(k === "timeline" ? { end: dates[1] } : {}), ...(k === "chart" ? { by: status } : {}) });
    views.set(uid(), newView({ name: VIEW_NAMES[kind], kind, pos: 0, ...shape(kind) }));
    views.set(uid(), newView({ name: VIEW_NAMES[second], kind: second, pos: 1, ...shape(second) }));
    items.set(id, toYMap({ type: "database", title: "", ...at, w: 848, h: null, color: "default", z: maxZ(s, boardId) + 1, props, views }));
    touchBoard(s, boardId);
  });
  return id;
}

/** 新的資料庫，不屬於任何白板 */
export function createLooseDatabase(s: Store, kind: ViewKind = "board"): string {
  let id = "";
  s.undo.stopCapturing();
  s.transact(() => {
    const box = LOOSE + uid();
    s.boards.set(box, toYMap({ parent: LOOSE, items: new Y.Map() }));
    id = createDatabase(s, box, { x: 0, y: 0 }, kind);
  });
  s.undo.stopCapturing();
  return id;
}

/** 刪除資料庫；卡片都還在卡片庫，白板上原本那張不動 */
export function deleteDatabase(s: Store, { boardId, dbId }: DbRef) {
  s.undo.stopCapturing();
  if (isLoose(boardId)) deleteBoard(s, boardId);
  else removeDatabase(s, boardId, dbId, rowsOf(s.getSnapshot().items[boardId] ?? {}, dbId).map((r) => r.id), true);
  s.undo.stopCapturing();
}

/** 全部的資料庫（不含連結） */
export function allDatabases(s: Store): { boardId: string; db: DatabaseItem }[] {
  return Object.entries(s.getSnapshot().items).flatMap(([boardId, items]) =>
    Object.values(items).flatMap((db) => (db.type === "database" && !db.source ? [{ boardId, db }] : [])),
  );
}

/** 放一個連結：檢視先照來源複製一份 */
export function createLink(s: Store, boardId: string, at: { x: number; y: number }, source: DbRef): string {
  const id = uid();
  const db = getDb(s, source.boardId, source.dbId);
  if (!db) return id;
  s.transact(() => {
    const items = itemsOf(s, boardId);
    if (!items) return;
    const views = new Y.Map<unknown>();
    db.views.forEach((v) => views.set(uid(), copyView(v)));
    items.set(id, toYMap({ type: "database", title: db.title, source, ...at, w: 848, h: null, color: "default", z: maxZ(s, boardId) + 1, views }));
    touchBoard(s, boardId);
  });
  return id;
}

/** 檢視的副本，連手動排的順序一起 */
function copyView(v: DbView, patch: Partial<DbView> = {}) {
  const m = newView({ ...v, ...patch });
  const order = new Y.Map<number>();
  Object.entries(v.order).forEach(([k, n]) => order.set(k, n));
  m.set("order", order);
  return m;
}

/** 物件在哪個白板 */
function boardOf(s: Store, id: string): string | null {
  for (const b of s.boards.keys()) if (itemsOf(s, b)?.has(id)) return b;
  return null;
}

/** 移除裡面的卡片，不管存在哪個白板 */
export function removeRows(s: Store, ids: string[]) {
  s.transact(() =>
    ids.forEach((id) => {
      const b = boardOf(s, id);
      if (b) removeItems(s, b, [id]);
    }),
  );
}

// ---------- 卡片放進去、拿出來 ----------

export interface DropAt {
  dbId: string;
  viewId: string;
  /** 放在哪一欄、哪一段；不分組就沒有 */
  lane?: string;
  /** 排在這張卡片的前面或後面（卡片 id） */
  before?: string;
  after?: string;
  /** 日曆、時間軸的哪一天；空字串是清掉日期 */
  day?: string;
}

/**
 * 把卡片放進資料庫，畫布上原本那張不動。from 是從別的資料庫拖過來的物件，那邊就不留。
 * 回傳資料庫裡的物件 id，和被篩選藏起來的張數
 */
export function putInDb(s: Store, boardId: string, cardIds: string[], at: DropAt, from: string[] = []): { ids: string[]; hidden: number } {
  const ids: string[] = [];
  s.transact(() => {
    const h = home(s, boardId, at.dbId);
    const items = itemsOf(s, h.boardId);
    const dm = items?.get(h.dbId);
    const db = getDb(s, boardId, at.dbId);
    const view = db?.views.find((v) => v.id === at.viewId);
    if (!items || !dm || !db || !view) return;
    const g = groupProp(db, view);
    let order = Math.max(0, ...rowsOf(s.getSnapshot().items[h.boardId], h.dbId).map((r) => r.dbOrder ?? 0));
    for (const cardId of cardIds) {
      const card = s.cards.get(cardId);
      if (!card) continue;
      const src = from.find((k) => items.get(k)?.get("cardId") === cardId && items.get(k)!.get("dbId") !== h.dbId);
      let id = findInDb(s, h.boardId, h.dbId, cardId);
      const fresh = !id;
      if (id && src) {
        redirectEdges(s, h.boardId, src, id);
        items.delete(src);
      }
      // 從放在別的白板的資料庫拖過來：那邊就不留
      const away = from.find((k) => !items.has(k) && boardOf(s, k) && itemsOf(s, boardOf(s, k)!)!.get(k)!.get("cardId") === cardId);
      if (away) removeRows(s, [away]);
      if (!id) {
        id = src ?? uid();
        if (!src) items.set(id, toYMap({ type: "card", cardId, x: dm.get("x"), y: dm.get("y"), w: 280, h: null, color: "default", z: 0 }));
        const m = items.get(id)!;
        m.set("dbId", h.dbId);
        m.set("dbOrder", ++order);
        boxesOf(s, boardId, at.dbId).forEach((x) =>
          viewsMap(s, x.boardId, x.dbId)?.forEach((v) => {
            (v.get("order") as YMap | undefined)?.delete(cardId);
          }),
        );
      }
      ids.push(id);
      if (g && at.lane !== undefined && at.lane !== "") setValueRaw(card, g.id, laneValue(g, at.lane));
      const d = at.day !== undefined ? dateProp(db, view) : undefined;
      if (d?.type === "date") {
        const props = cardProps(card);
        const end = view.kind === "timeline" ? endProp(db, view) : undefined;
        // 換到另一天：整個一起移（時間、長度不變）
        const [a, cur, b] = [dayValue({ props } as Card, d), dateValue({ props } as Card, d), dateValue({ props } as Card, end)];
        const by = at.day && a ? diffDays(a, at.day) : 0;
        if (b && end && by) setValueRaw(card, end.id, shiftDate(b, by));
        setValueRaw(card, d.id, at.day ? (cur ? shiftDate(cur, by) : at.day) : undefined);
      }
      if (fresh) {
        const snapCard = { props: cardProps(card) } as Card;
        for (const [p, v] of Object.entries(autofill(db, view.filters, snapCard))) setValueRaw(card, p, v);
      }
    }
    // 放進文獻庫（包含嵌入白板的文獻庫）：補上書目資料，才算文獻
    if (isRefsDb(h.boardId, h.dbId)) asRefs(s, cardIds);
    touchBoard(s, h.boardId);
  });
  if (at.before || at.after) reorder(s, boardId, at, cardIds);
  const db = getDb(s, boardId, at.dbId);
  const view = db?.views.find((v) => v.id === at.viewId);
  const cards = s.getSnapshot().cards;
  const hidden = db && view ? cardIds.filter((c) => cards[c] && !matchAll(db, view.filters, cards[c])).length : 0;
  return { ids, hidden };
}

/** 手動排順序（只影響這個檢視） */
function reorder(s: Store, boardId: string, at: DropAt, cardIds: string[]) {
  const db = getDb(s, boardId, at.dbId);
  const view = db?.views.find((v) => v.id === at.viewId);
  const ym = viewsMap(s, boardId, at.dbId)?.get(at.viewId);
  if (!db || !view || !ym || view.sorts.length) return;
  const h = home(s, boardId, at.dbId);
  const all = manualOrder(view, rowsOf(s.getSnapshot().items[h.boardId], h.dbId)).map((r) => r.cardId);
  const list = all.filter((c) => !cardIds.includes(c));
  const ref = at.before && list.includes(at.before) ? list.indexOf(at.before) : at.after && list.includes(at.after) ? list.indexOf(at.after) + 1 : list.length;
  const moved = cardIds.filter((c) => all.includes(c));
  list.splice(ref, 0, ...moved);
  s.transact(() => {
    let order = ym.get("order") as Y.Map<number> | undefined;
    if (!order) ym.set("order", (order = new Y.Map<number>()));
    // 前後兩張都排過順序時，只改搬動的這幾張
    const prev = ref > 0 ? view.order[list[ref - 1]] : undefined;
    const nextId = list[ref + moved.length];
    const next = nextId === undefined ? undefined : view.order[nextId];
    if (next !== undefined && (ref === 0 || (prev !== undefined && next - prev > 1e-6))) {
      const from = prev ?? next - moved.length - 1;
      moved.forEach((c, i) => order.set(c, from + ((next - from) * (i + 1)) / (moved.length + 1)));
    } else list.forEach((c, i) => order.get(c) !== i && order.set(c, i));
  });
}

/** 在資料庫裡新增一張卡片 */
export function addCardInDb(s: Store, boardId: string, at: DropAt): { id: string; cardId: string; hidden: boolean } {
  let out = { id: "", cardId: "", hidden: false };
  s.transact(() => {
    const cardId = createCard(s);
    out = { id: "", cardId, hidden: false };
  });
  const r = putInDb(s, boardId, [out.cardId], at);
  return { id: r.ids[0], cardId: out.cardId, hidden: r.hidden > 0 };
}

/** 從資料庫拿出來，變回一般卡片；at 是第一張的左上角。move 是畫布上本來就有的也搬過來。回傳畫布上的物件 id */
export function takeOut(s: Store, boardId: string, ids: string[], at: { x: number; y: number }, move = false): string[] {
  let out: string[] = [];
  s.transact(() => {
    // 從連結拿出來，卡片存在別的白板：那邊拿掉，放到這個白板
    const fresh = new Set<string>();
    const here = ids.map((id) => {
      const b = boardOf(s, id);
      if (!b || b === boardId) return id;
      const cardId = itemsOf(s, b)!.get(id)!.get("cardId") as string;
      removeRows(s, [id]);
      const r = addItem(s, boardId, { type: "card", cardId, ...at, w: 280, h: null });
      if (!r.existed) fresh.add(r.id);
      return r.id;
    });
    out = releaseItems(s, boardId, here, at, move, fresh);
    touchBoard(s, boardId);
  });
  return out;
}

/** 移除資料庫；cardIds 是裡面的卡片物件，照要排的順序。withCards 是卡片也從白板移除 */
export function removeDatabase(s: Store, boardId: string, dbId: string, ids: string[], withCards: boolean) {
  s.transact(() => {
    const m = dbMap(s, boardId, dbId);
    if (!m) return;
    if (m.get("source")) return removeItems(s, boardId, [dbId]);
    if (!withCards) releaseItems(s, boardId, ids, { x: m.get("x") as number, y: m.get("y") as number });
    removeItems(s, boardId, withCards ? [dbId, ...ids] : [dbId]);
  });
}

/** 有幾張卡片在這些資料庫裡填過值（包含收起來的） */
export function filledCount(s: Store, dbs: DatabaseItem[]): number {
  const ids = dbs.filter((d) => !d.source).flatMap((d) => d.props.map((p) => p.id));
  return Object.values(s.getSnapshot().cards).filter((c) => ids.some((p) => c.props?.[p] !== undefined)).length;
}

// ---------- 值 ----------

function cardProps(m: YMap): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  m.forEach((v, k) => k.startsWith(PROP_KEY) && (out[k.slice(PROP_KEY.length)] = v as PropValue));
  return out;
}

function setValueRaw(card: YMap, prop: string, v: PropValue | undefined) {
  const key = PROP_KEY + prop;
  const blank = v === undefined || v === "" || (Array.isArray(v) && !v.length);
  if (blank ? !card.has(key) : JSON.stringify(card.get(key)) === JSON.stringify(v)) return;
  if (blank) card.delete(key);
  else card.set(key, v);
  card.set("updatedAt", Date.now());
}

/** 關係屬性的定義（找所有資料庫）；不是關係就是 null */
function relationDef(s: Store, prop: string): PropDef | null {
  const found = findProp(s.getSnapshot(), prop);
  return found?.prop.type === "relation" ? found.prop : null;
}

/** 填一格；雙向的關係順便改對面那一格（spec「關係屬性」） */
function writeValue(s: Store, cardId: string, prop: string, v: PropValue | undefined, rel = relationDef(s, prop)) {
  const card = s.cards.get(cardId);
  if (!card) return;
  if (rel?.twin) {
    const before = (card.get(PROP_KEY + prop) as string[] | undefined) ?? [];
    const after = Array.isArray(v) ? v : [];
    for (const other of after.filter((x) => !before.includes(x))) editLinks(s, other, rel.twin, (ids) => (ids.includes(cardId) ? ids : [...ids, cardId]));
    for (const other of before.filter((x) => !after.includes(x))) editLinks(s, other, rel.twin, (ids) => ids.filter((x) => x !== cardId));
  }
  setValueRaw(card, prop, v);
}

function editLinks(s: Store, cardId: string, prop: string, f: (ids: string[]) => string[]) {
  const c = s.cards.get(cardId);
  if (!c) return;
  const cur = c.get(PROP_KEY + prop);
  setValueRaw(c, prop, f(Array.isArray(cur) ? (cur as string[]) : []));
}

export function setValue(s: Store, cardIds: string[], prop: string, v: PropValue | undefined) {
  s.undo.stopCapturing();
  const rel = relationDef(s, prop);
  s.transact(() => cardIds.forEach((id) => writeValue(s, id, prop, v, rel)));
}

/** 每張卡片各自從原本的值算出新的值 */
export function setEach(s: Store, cardIds: string[], prop: string, f: (v: PropValue | undefined) => PropValue | undefined) {
  s.undo.stopCapturing();
  const rel = relationDef(s, prop);
  s.transact(() =>
    cardIds.forEach((id) => {
      const c = s.cards.get(id);
      if (c) writeValue(s, id, prop, f(c.get(PROP_KEY + prop) as PropValue | undefined), rel);
    }),
  );
}

/** 改卡片的名字：內容裡當名字的那一段換成這個文字，沒有就在最前面加標題 */
export function renameCard(s: Store, cardId: string, name: string) {
  const body = s.cards.get(cardId)?.get("body");
  if (!(body instanceof Y.XmlFragment)) return;
  const text = name.trim().replace(/\s*\n\s*/g, " ");
  if (text === (s.getSnapshot().cards[cardId]?.name ?? "")) return;
  const plain = (el: Y.XmlElement) =>
    el.toArray().map((c) => (c instanceof Y.XmlText ? (c.toDelta() as { insert: unknown }[]).map((o) => o.insert).join("") : c instanceof Y.XmlElement && c.nodeName !== "hardBreak" ? "x" : "")).join("");
  const isInline = (el: Y.XmlElement) => ["paragraph", "heading"].includes(el.nodeName);
  const blocks: { el: Y.XmlElement; top: boolean }[] = [];
  const walk = (p: Y.XmlFragment | Y.XmlElement, top: boolean) =>
    p.toArray().forEach((c) => {
      if (!(c instanceof Y.XmlElement)) return;
      if (isInline(c)) blocks.push({ el: c, top });
      else walk(c, false);
    });
  walk(body, true);
  const full = blocks.filter((b) => plain(b.el).trim());
  const hit = full.find((b) => b.top && b.el.nodeName === "heading") ?? full[0] ?? blocks.find((b) => b.top && b.el.nodeName === "heading");
  s.undo.stopCapturing();
  s.transact(() => {
    const t = new Y.XmlText();
    t.insert(0, text);
    if (hit) {
      hit.el.delete(0, hit.el.length);
      if (text) hit.el.insert(0, [t]);
    } else if (text) {
      const h = new Y.XmlElement("heading");
      h.setAttribute("level", 1 as unknown as string);
      h.insert(0, [t]);
      body.insert(0, [h]);
    }
    s.cards.get(cardId)!.set("updatedAt", Date.now());
  });
}

// ---------- 屬性 ----------

export function addProp(s: Store, boardId: string, dbId: string, name: string, type: PropType, extra: Partial<PropDef> = {}): string {
  const id = uid();
  s.undo.stopCapturing();
  s.transact(() => {
    const m = propsMap(s, boardId, dbId);
    if (!m) return;
    let order = 0;
    m.forEach((p) => (order = Math.max(order, p.order + 1)));
    m.set(id, { name, type, options: [], order, ...extra });
  });
  return id;
}

/** 新增關係屬性；雙向時對面也加一個（名稱是這邊資料庫的名稱）。連到自己沒有雙向 */
export function addRelation(s: Store, boardId: string, dbId: string, name: string, target: DbRef, twoWay: boolean): string {
  const h = home(s, boardId, dbId);
  const self = target.boardId === h.boardId && target.dbId === h.dbId;
  let id = "";
  s.undo.stopCapturing();
  s.transact(() => {
    id = addProp(s, boardId, dbId, name, "relation", { target });
    if (twoWay && !self) linkTwin(s, h, id, target);
  });
  s.undo.stopCapturing();
  return id;
}

/** 在對面加一個關係屬性和這邊配成一對，現有的值補到對面 */
function linkTwin(s: Store, h: DbRef, id: string, target: DbRef) {
  const tm = propsMap(s, target.boardId, target.dbId);
  const mine = propsMap(s, h.boardId, h.dbId);
  const me = mine?.get(id);
  if (!tm || !mine || !me) return;
  const twin = uid();
  let order = 0;
  tm.forEach((p) => (order = Math.max(order, p.order + 1)));
  const title = (dbMap(s, h.boardId, h.dbId)?.get("title") as string) || "未命名資料庫";
  tm.set(twin, { name: title, type: "relation", options: [], order, target: h, twin: id });
  mine.set(id, { ...me, twin });
  s.cards.forEach((c, cardId) => {
    const ids = c.get(PROP_KEY + id);
    if (Array.isArray(ids)) for (const other of ids as string[]) editLinks(s, other, twin, (list) => (list.includes(cardId) ? list : [...list, cardId]));
  });
}

/** 打開、關掉雙向；關掉時對面的關係屬性一起刪掉 */
export function setTwoWay(s: Store, boardId: string, dbId: string, id: string, on: boolean) {
  const h = home(s, boardId, dbId);
  const p = propsMap(s, boardId, dbId)?.get(id) as Omit<PropDef, "id"> | undefined;
  if (!p?.target || !!p.twin === on) return;
  s.undo.stopCapturing();
  s.transact(() => {
    if (on) linkTwin(s, h, id, p.target!);
    else {
      propsMap(s, boardId, dbId)!.set(id, { ...p, twin: undefined });
      dropProp(s, p.target!, p.twin!);
    }
  });
  s.undo.stopCapturing();
}

/** 刪掉某個資料庫（來源）的一個屬性和它的值 */
function dropProp(s: Store, ref: DbRef, id: string) {
  if (!propsMap(s, ref.boardId, ref.dbId)?.has(id)) return;
  propsMap(s, ref.boardId, ref.dbId)!.delete(id);
  forgetInViews(s, ref.boardId, ref.dbId, id, true);
  purgeValues(s, [id]);
}

export function updateProp(s: Store, boardId: string, dbId: string, id: string, patch: Partial<Pick<PropDef, "name" | "options" | "dateFormat" | "weekday" | "hour12" | "showTime" | "rollup" | "formula" | "numFormat">>) {
  s.undo.stopCapturing();
  s.transact(() => {
    const m = propsMap(s, boardId, dbId);
    const old = m?.get(id);
    if (old) m!.set(id, { ...old, ...patch });
  });
}

/** 加一個選項，回傳它的 id；顏色輪流用 */
export function addOption(s: Store, boardId: string, dbId: string, prop: string, name: string): string {
  const colors: Color[] = ["gray", "orange", "purple", "green", "blue", "pink", "yellow", "brown", "red"];
  const id = uid();
  const p = propsMap(s, boardId, dbId)?.get(prop);
  if (p) updateProp(s, boardId, dbId, prop, { options: [...p.options, { id, name, color: colors[p.options.length % colors.length] }] });
  return id;
}

/** 拿掉一個屬性，用到它的篩選、排序、分組一起拿掉。雙向的關係：both 是對面的也刪，不然對面變成單向 */
export function removeProp(s: Store, boardId: string, dbId: string, id: string, both = false) {
  const p = propsMap(s, boardId, dbId)?.get(id) as Omit<PropDef, "id"> | undefined;
  s.undo.stopCapturing();
  s.transact(() => {
    if (p?.type === "relation" && p.twin && p.target) unpair(s, p.target, p.twin, both);
    propsMap(s, boardId, dbId)?.delete(id);
    forgetInViews(s, boardId, dbId, id, true);
    purgeValues(s, [id]);
  });
}

/** 對面那個關係屬性：刪掉，或拿掉配對變成單向 */
function unpair(s: Store, target: DbRef, twin: string, drop: boolean) {
  const tm = propsMap(s, target.boardId, target.dbId);
  const tp = tm?.get(twin);
  if (!tm || !tp) return;
  if (drop) dropProp(s, target, twin);
  else tm.set(twin, { ...tp, twin: undefined });
}

/** 雙向關係的對面：資料庫的名稱和屬性名稱；不是雙向是 null */
export function twinOf(s: Store, p: PropDef): { db: string; prop: string } | null {
  if (p.type !== "relation" || !p.twin || !p.target) return null;
  const db = getDb(s, p.target.boardId, p.target.dbId);
  const tp = db?.props.find((x) => x.id === p.twin);
  return db && tp ? { db: db.title || "未命名資料庫", prop: tp.name } : null;
}

/** 來源和連結的每一個檢視 */
const eachView = (s: Store, boardId: string, dbId: string, f: (v: YMap) => void) =>
  boxesOf(s, boardId, dbId).forEach((x) => viewsMap(s, x.boardId, x.dbId)?.forEach((v) => f(v)));

function forgetInViews(s: Store, boardId: string, dbId: string, prop: string, group: boolean) {
  eachView(s, boardId, dbId, (v) => {
    for (const k of ["filters", "sorts"]) {
      const list = (v.get(k) as { prop: string }[] | undefined) ?? [];
      if (list.some((f) => f.prop === prop)) v.set(k, list.filter((f) => f.prop !== prop));
    }
    const calcs = v.get("calcs") as Record<string, unknown> | undefined;
    if (calcs?.[prop]) v.set("calcs", Object.fromEntries(Object.entries(calcs).filter(([k]) => k !== prop)));
    const opts = v.get("calcOpts") as Record<string, unknown> | undefined;
    if (opts?.[prop]) v.set("calcOpts", Object.fromEntries(Object.entries(opts).filter(([k]) => k !== prop)));
    if (group && v.get("group") === prop) v.set("group", null);
  });
}

/** 有沒有看板、日曆、時間軸（來源或連結的）正用著這個屬性（這時不能刪、不能換類型） */
export const usedByView = (s: Store, boardId: string, dbId: string, prop: string) =>
  boxesOf(s, boardId, dbId).some((x) => {
    const db = getDb(s, x.boardId, x.dbId);
    return !!db?.views.some((v) => needs(db, v, prop));
  });

/** 改資料庫的名字；連結改的是來源 */
export function renameDatabase(s: Store, boardId: string, dbId: string, title: string) {
  const h = home(s, boardId, dbId);
  s.undo.stopCapturing();
  updateItem(s, h.boardId, h.dbId, { title });
}

/** 把複製的卡片貼進連結：同一個白板是副本，別的白板是同一張 */
export function pasteIntoLink(s: Store, boardId: string, dbId: string, viewId: string, clip: Clip): string[] {
  let out: string[] = [];
  s.transact(() => {
    const h = home(s, boardId, dbId);
    const cards = clip.items.flatMap((it) => {
      if (it.type !== "card" || !s.cards.has(it.cardId)) return [];
      if (clip.sourceBoard !== boardId) return [it.cardId];
      const copy = createCard(s, cardBody(s, it.cardId) ?? "");
      if (it.dbId === h.dbId)
        Object.entries(cardProps(s.cards.get(it.cardId)!)).forEach(([p, v]) => propsMap(s, boardId, dbId)?.has(p) && writeValue(s, copy, p, v));
      return [copy];
    });
    out = putInDb(s, boardId, cards, { dbId, viewId }).ids;
  });
  return out;
}

/** 有幾張卡片填了這個屬性（或這個選項），包含收起來的 */
export function usageOf(s: Store, prop: string, option?: string): number {
  return Object.values(s.getSnapshot().cards).filter((c) => {
    const v = c.props?.[prop];
    return option ? v === option || (Array.isArray(v) && v.includes(option)) : v !== undefined;
  }).length;
}

export function removeOption(s: Store, boardId: string, dbId: string, prop: string, option: string) {
  s.undo.stopCapturing();
  s.transact(() => {
    const m = propsMap(s, boardId, dbId);
    const p = m?.get(prop);
    if (!m || !p) return;
    m.set(prop, { ...p, options: p.options.filter((o) => o.id !== option) });
    s.cards.forEach((c) => {
      const v = c.get(PROP_KEY + prop);
      if (v === option) setValueRaw(c, prop, undefined);
      else if (Array.isArray(v) && v.includes(option)) setValueRaw(c, prop, v.filter((x) => x !== option));
    });
    eachView(s, boardId, dbId, (v) => {
      const fs = (v.get("filters") as DbView["filters"] | undefined) ?? [];
      if (fs.some((f) => Array.isArray(f.value) && f.value.includes(option)))
        v.set("filters", fs.map((f) => (Array.isArray(f.value) ? { ...f, value: f.value.filter((x) => x !== option) } : f)));
    });
  });
}

const option = (name: string): PropOption => ({ id: uid(), name, color: "gray" });

/** 換類型會清掉幾張卡片的值 */
export function lossOf(s: Store, p: PropDef, to: PropType): number {
  if (isComputed(p)) return 0;
  return Object.values(s.getSnapshot().cards).filter((c) => {
    const v = c.props?.[p.id];
    if (v === undefined) return false;
    if (p.type === "multi" && to === "select") return (v as string[]).length > 1;
    return convertValue(p, to, v, [...p.options], option) === undefined;
  }).length;
}

export function setPropType(s: Store, boardId: string, dbId: string, id: string, to: PropType) {
  const db = getDb(s, boardId, dbId);
  const p = db && propOf(db, id);
  if (!p || p.type === to) return;
  // 公式、彙總：先把算出來的值當成原本的值（spec「公式屬性」換類型）
  const computed = isComputed(p) ? computedCards(s.getSnapshot(), home(s, boardId, dbId)) : null;
  s.undo.stopCapturing();
  s.transact(() => {
    const keep = (t: PropType) => t === "select" || t === "multi";
    const options = keep(p.type) ? [...p.options] : [];
    if (p.type === "relation" && p.twin && p.target) unpair(s, p.target, p.twin, false);
    if (computed) {
      for (const card of Object.values(computed)) {
        const c = card.calc?.[id];
        const text = c && calcText(c);
        const m = s.cards.get(card.id);
        if (m && text) setValueRaw(m, id, convertValue({ ...p, type: "text" }, to, text, options, option));
      }
    } else
      s.cards.forEach((c) => {
        const v = c.get(PROP_KEY + id) as PropValue | undefined;
        if (v !== undefined) setValueRaw(c, id, convertValue(p, to, v, options, option));
      });
    propsMap(s, boardId, dbId)!.set(id, { name: p.name, type: to, options: keep(to) ? options : [], order: p.order });
    forgetInViews(s, boardId, dbId, id, !canGroup({ ...p, type: to }));
  });
}

// ---------- 檢視 ----------

export function addView(s: Store, boardId: string, dbId: string, kind: ViewKind): string {
  const id = uid();
  s.undo.stopCapturing();
  s.transact(() => {
    const db = getDb(s, boardId, dbId);
    if (!db) return;
    const need = ensureProp(s, boardId, dbId, db, kind);
    viewsMap(s, boardId, dbId)!.set(
      id,
      newView({
        name: VIEW_NAMES[kind],
        kind,
        pos: Math.max(-1, ...db.views.map((v) => v.pos)) + 1,
        group: kind === "board" ? need : null,
        ...(kind === "calendar" || kind === "timeline" ? { date: need } : {}),
        // 時間軸：日期屬性已經有人填了結束，就用它當結束
        ...(kind === "timeline" && need && Object.values(s.getSnapshot().cards).some((c) => splitDate(c.props?.[need])?.end) ? { end: SAME_END } : {}),
      }),
    );
  });
  return id;
}

export const VIEW_NAMES: Record<ViewKind, string> = { board: "看板", table: "表格", list: "清單", gallery: "圖庫", calendar: "日曆", timeline: "時間軸", chart: "圖表" };

/** 這種檢視一定要有的屬性；沒有就加一個 */
function ensureProp(s: Store, boardId: string, dbId: string, db: DatabaseItem, kind: ViewKind): string | null {
  const dated = kind === "calendar" || kind === "timeline";
  if (kind !== "board" && !dated) return null;
  const found = db.props.find(dated ? (p) => p.type === "date" : canGroup);
  if (found) return found.id;
  const id = uid();
  const order = Math.max(-1, ...db.props.map((p) => p.order)) + 1;
  propsMap(s, boardId, dbId)?.set(id, dated ? { name: "日期", type: "date", options: [], order } : { name: "狀態", type: "select", options: statusOptions(), order });
  return id;
}

/** 換檢視的類型；其他設定都留著 */
export function setViewKind(s: Store, boardId: string, dbId: string, viewId: string, kind: ViewKind) {
  const db = getDb(s, boardId, dbId);
  const m = viewsMap(s, boardId, dbId)?.get(viewId);
  if (!db || !m) return;
  s.undo.stopCapturing();
  s.transact(() => {
    ensureProp(s, boardId, dbId, db, kind);
    m.set("kind", kind);
  });
}

/** 一次改一張卡片的好幾個值（時間軸的開始與結束） */
export function setValues(s: Store, cardId: string, values: Record<string, PropValue | undefined>) {
  const c = s.cards.get(cardId);
  if (!c) return;
  s.undo.stopCapturing();
  s.transact(() => Object.entries(values).forEach(([p, v]) => writeValue(s, cardId, p, v)));
}

/** 時間軸拖右邊：改結束；還沒有結束的屬性就加一個 */
export function setEnd(s: Store, boardId: string, dbId: string, viewId: string, cardId: string, day: string) {
  const db = getDb(s, boardId, dbId);
  const view = db?.views.find((v) => v.id === viewId);
  const c = s.cards.get(cardId);
  if (!db || !view || !c) return;
  s.undo.stopCapturing();
  s.transact(() => {
    let end = endProp(db, view)?.id;
    if (!end) {
      end = addProp(s, boardId, dbId, "結束", "date");
      viewsMap(s, boardId, dbId)!.get(viewId)!.set("end", end);
    }
    // 原本有時間的話時間不變
    const cur = cardProps(c)[end];
    setValueRaw(c, end, splitDate(cur) ? withDays(cur as string, day) : day);
  });
}

export function updateView(s: Store, boardId: string, dbId: string, viewId: string, patch: Partial<Omit<DbView, "id" | "order">>) {
  s.undo.stopCapturing();
  s.transact(() => {
    const m = viewsMap(s, boardId, dbId)?.get(viewId);
    if (m) for (const [k, v] of Object.entries(patch)) m.set(k, v);
  });
}

export function duplicateView(s: Store, boardId: string, dbId: string, viewId: string): string {
  const id = uid();
  const db = getDb(s, boardId, dbId);
  const v = db?.views.find((x) => x.id === viewId);
  if (!db || !v) return viewId;
  s.undo.stopCapturing();
  s.transact(() => {
    viewsMap(s, boardId, dbId)!.set(id, copyView(v, { name: `${v.name} 2`, pos: v.pos + 0.5 }));
    const list = [...db.views];
    list.splice(list.indexOf(v) + 1, 0, { ...v, id });
    list.forEach((x, i) => viewsMap(s, boardId, dbId)!.get(x.id)!.set("pos", i));
  });
  return id;
}

export function removeView(s: Store, boardId: string, dbId: string, viewId: string) {
  s.undo.stopCapturing();
  s.transact(() => {
    const m = viewsMap(s, boardId, dbId);
    if (m && m.size > 1) m.delete(viewId);
  });
}

/** 分頁換順序 */
export function moveView(s: Store, boardId: string, dbId: string, from: number, to: number) {
  const list = getDb(s, boardId, dbId)?.views.map((v) => v.id) ?? [];
  list.splice(to, 0, ...list.splice(from, 1));
  s.undo.stopCapturing();
  s.transact(() => list.forEach((id, i) => viewsMap(s, boardId, dbId)!.get(id)!.set("pos", i)));
}

/** 卡片在哪些資料庫裡 */
export function databasesOf(s: Store, cardId: string): { boardId: string; db: DatabaseItem; itemId: string }[] {
  const out: { boardId: string; db: DatabaseItem; itemId: string }[] = [];
  for (const [boardId, items] of Object.entries(s.getSnapshot().items))
    for (const it of Object.values(items)) {
      if (it.type !== "card" || it.cardId !== cardId || !it.dbId) continue;
      const db = items[(it as CardItem).dbId!];
      if (db?.type === "database") out.push({ boardId, db, itemId: it.id });
    }
  return out;
}

/** 算出來的值的文字（換類型時用） */
function calcText(c: NonNullable<Card["calc"]>[string]): string {
  switch (c.t) {
    case "num":
      return String(c.pct ? Math.round(c.v * 1000) / 10 : c.v);
    case "text":
    case "date":
      return c.v;
    case "bool":
      return c.v ? "是" : "";
    case "range":
      return `${c.a}～${c.b}`;
    default:
      return "";
  }
}
