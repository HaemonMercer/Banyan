// 所有修改資料的操作。每個操作都是一個 Yjs transaction，可以整筆復原。
import * as Y from "yjs";
import type { Store } from "./doc";
import type { BoxItem, Color, EdgeItem, Item } from "./model";

const uid = () => crypto.randomUUID();
const now = () => Date.now();

type NewBox<T extends BoxItem> = T extends BoxItem ? Omit<T, "id" | "z" | "color"> & Partial<Pick<T, "z" | "color">> : never;
export type NewItem = NewBox<BoxItem> | Omit<EdgeItem, "id">;

function itemsOf(s: Store, boardId: string): Y.Map<Y.Map<unknown>> | undefined {
  return s.boards.get(boardId)?.get("items") as Y.Map<Y.Map<unknown>> | undefined;
}

function touchBoard(s: Store, boardId: string) {
  s.boards.get(boardId)?.set("updatedAt", now());
}

function toYMap(obj: Record<string, unknown>) {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(obj)) if (k !== "id" && v !== undefined) m.set(k, v);
  return m;
}

/** 把 Y.Text 改成新的字串，只動前後不同的那一段，讓同時編輯可以合併。 */
export function setText(t: Y.Text, next: string) {
  const prev = t.toString();
  if (prev === next) return;
  let start = 0;
  while (start < prev.length && start < next.length && prev[start] === next[start]) start++;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) {
    endPrev--;
    endNext--;
  }
  if (endPrev > start) t.delete(start, endPrev - start);
  if (endNext > start) t.insert(start, next.slice(start, endNext));
}

// ---------- 白板 ----------

export function createBoard(s: Store, title = "未命名白板"): string {
  const id = uid();
  s.transact(() => {
    const m = new Y.Map<unknown>();
    m.set("title", title);
    m.set("createdAt", now());
    m.set("updatedAt", now());
    m.set("items", new Y.Map());
    s.boards.set(id, m);
  });
  return id;
}

export function renameBoard(s: Store, id: string, title: string) {
  s.transact(() => {
    s.boards.get(id)?.set("title", title);
    touchBoard(s, id);
  });
}

/** 刪除白板：卡片留在卡片庫；其他白板裡指向它的子白板入口（和相連的線）一起移除。 */
export function deleteBoard(s: Store, id: string) {
  s.transact(() => {
    s.boards.delete(id);
    s.boards.forEach((_, bid) => {
      const ids = itemIdsWhere(s, bid, (m) => m.get("type") === "board" && m.get("boardId") === id);
      if (ids.length) removeItemsRaw(s, bid, ids);
    });
  });
}

/** 有幾個白板放了指向這個白板的入口 */
export function boardEntryCount(s: Store, id: string): number {
  let n = 0;
  s.boards.forEach((_, bid) => {
    if (itemIdsWhere(s, bid, (m) => m.get("type") === "board" && m.get("boardId") === id).length) n++;
  });
  return n;
}

// ---------- 卡片 ----------

export function createCard(s: Store, title = "", body = ""): string {
  const id = uid();
  s.transact(() => {
    const m = new Y.Map<unknown>();
    m.set("title", title);
    const t = new Y.Text();
    t.insert(0, body);
    m.set("body", t);
    m.set("createdAt", now());
    m.set("updatedAt", now());
    s.cards.set(id, m);
  });
  return id;
}

export function setCardTitle(s: Store, id: string, title: string) {
  s.transact(() => {
    const m = s.cards.get(id);
    if (!m || m.get("title") === title) return;
    m.set("title", title);
    m.set("updatedAt", now());
  });
}

export function setCardBody(s: Store, id: string, body: string) {
  s.transact(() => {
    const m = s.cards.get(id);
    const t = m?.get("body") as Y.Text | undefined;
    if (!m || !t || t.toString() === body) return;
    setText(t, body);
    m.set("updatedAt", now());
  });
}

/** 放了這張卡片的白板 */
export function boardsWithCard(s: Store, cardId: string): string[] {
  const out: string[] = [];
  s.boards.forEach((_, bid) => {
    if (itemIdsWhere(s, bid, (m) => m.get("type") === "card" && m.get("cardId") === cardId).length) out.push(bid);
  });
  return out;
}

/** 刪除卡片：所有白板上的引用和相連的線一起刪除。 */
export function deleteCard(s: Store, id: string) {
  s.transact(() => {
    s.cards.delete(id);
    s.boards.forEach((_, bid) => {
      const ids = itemIdsWhere(s, bid, (m) => m.get("type") === "card" && m.get("cardId") === id);
      if (ids.length) removeItemsRaw(s, bid, ids);
    });
  });
}

// ---------- 白板上的物件 ----------

function itemIdsWhere(s: Store, boardId: string, pred: (m: Y.Map<unknown>) => boolean): string[] {
  const out: string[] = [];
  itemsOf(s, boardId)?.forEach((m, id) => pred(m) && out.push(id));
  return out;
}

/** 這個白板上引用這張卡片的物件 id，沒有就是 null */
export function findCardItem(s: Store, boardId: string, cardId: string): string | null {
  return itemIdsWhere(s, boardId, (m) => m.get("type") === "card" && m.get("cardId") === cardId)[0] ?? null;
}

function maxZ(s: Store, boardId: string) {
  let z = 0;
  itemsOf(s, boardId)?.forEach((m) => {
    const v = m.get("z");
    if (typeof v === "number" && v > z) z = v;
  });
  return z;
}

export type AddResult = { id: string; existed: boolean };

/** 新增物件。卡片已經在這個白板上時不新增，回傳原本那個物件。 */
export function addItem(s: Store, boardId: string, item: NewItem): AddResult {
  if (item.type === "card") {
    const existing = findCardItem(s, boardId, item.cardId);
    if (existing) return { id: existing, existed: true };
  }
  const id = uid();
  s.transact(() => {
    const items = itemsOf(s, boardId);
    if (!items) return;
    const full: Record<string, unknown> =
      item.type === "edge"
        ? { ...item }
        : { color: "default" as Color, ...item, z: item.z ?? (item.type === "section" ? -maxZ(s, boardId) - 1 : maxZ(s, boardId) + 1) };
    items.set(id, toYMap(full));
    touchBoard(s, boardId);
  });
  return { id, existed: false };
}

export function updateItems(s: Store, boardId: string, patches: Record<string, Partial<Item>>) {
  s.transact(() => {
    const items = itemsOf(s, boardId);
    if (!items) return;
    for (const [id, patch] of Object.entries(patches)) {
      const m = items.get(id);
      if (!m) continue;
      for (const [k, v] of Object.entries(patch)) {
        if (k === "id" || k === "type") continue;
        if (m.get(k) !== v) m.set(k, v);
      }
    }
    touchBoard(s, boardId);
  });
}

export function updateItem(s: Store, boardId: string, id: string, patch: Partial<Item>) {
  updateItems(s, boardId, { [id]: patch });
}

function removeItemsRaw(s: Store, boardId: string, ids: string[]) {
  const items = itemsOf(s, boardId);
  if (!items) return;
  const gone = new Set(ids);
  items.forEach((m, id) => {
    if (m.get("type") === "edge" && (gone.has(m.get("from") as string) || gone.has(m.get("to") as string))) gone.add(id);
  });
  gone.forEach((id) => items.delete(id));
  touchBoard(s, boardId);
}

/** 從白板移除物件（卡片本身不刪），連到它們的線一起移除。 */
export function removeItems(s: Store, boardId: string, ids: string[]) {
  s.transact(() => removeItemsRaw(s, boardId, ids));
}

/** 把物件移到最上層 */
export function bringToFront(s: Store, boardId: string, ids: string[]) {
  s.transact(() => {
    const items = itemsOf(s, boardId);
    let z = maxZ(s, boardId);
    for (const id of ids) {
      const m = items?.get(id);
      if (m && m.get("type") !== "section" && m.get("type") !== "edge" && m.get("z") !== z) m.set("z", ++z);
    }
  });
}

// ---------- 複製貼上 ----------

export interface Clip {
  sourceBoard: string;
  items: Item[];
}

/**
 * 貼上：卡片貼到別的白板放引用（那個白板已經有就略過），貼回同一個白板就建內容相同的新卡片。
 * 線只有兩端都有貼上時才一起貼。回傳新物件的 id。
 */
export function paste(s: Store, boardId: string, clip: Clip, dx: number, dy: number): string[] {
  const idMap = new Map<string, string>();
  const created: string[] = [];
  s.transact(() => {
    const items = itemsOf(s, boardId);
    if (!items) return;
    let z = maxZ(s, boardId);
    for (const it of clip.items) {
      if (it.type === "edge") continue;
      let extra: Record<string, unknown> = {};
      if (it.type === "card") {
        const src = s.cards.get(it.cardId);
        if (!src) continue;
        if (boardId === clip.sourceBoard) {
          const title = src.get("title") as string;
          extra = { cardId: createCard(s, title, (src.get("body") as Y.Text).toString()) };
        } else if (findCardItem(s, boardId, it.cardId)) {
          continue;
        }
      }
      if (it.type === "board" && !s.boards.has(it.boardId)) continue;
      const id = uid();
      idMap.set(it.id, id);
      const zz = it.type === "section" ? it.z : ++z;
      items.set(id, toYMap({ ...it, ...extra, x: it.x + dx, y: it.y + dy, z: zz }));
      created.push(id);
    }
    for (const it of clip.items) {
      if (it.type !== "edge") continue;
      const from = idMap.get(it.from);
      const to = idMap.get(it.to);
      if (!from || !to) continue;
      const id = uid();
      items.set(id, toYMap({ ...it, from, to }));
      created.push(id);
    }
    touchBoard(s, boardId);
  });
  return created;
}
