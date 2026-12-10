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

const parentOf = (s: Store, id: string) => (s.boards.get(id)?.get("parent") as string | null | undefined) ?? null;

/** 同一層的白板，依順序排好 */
export function childrenOf(s: Store, parent: string | null): string[] {
  const out: { id: string; order: number; created: number }[] = [];
  s.boards.forEach((m, id) => {
    if (((m.get("parent") as string | null | undefined) ?? null) === parent)
      out.push({ id, order: (m.get("order") as number) ?? 0, created: (m.get("createdAt") as number) ?? 0 });
  });
  return out.sort((a, b) => a.order - b.order || a.created - b.created).map((x) => x.id);
}

/** 這個白板底下所有的下層白板（不含自己） */
export function descendantsOf(s: Store, id: string): string[] {
  const out: string[] = [];
  const walk = (p: string) =>
    childrenOf(s, p).forEach((c) => {
      out.push(c);
      walk(c);
    });
  walk(id);
  return out;
}

/** 從最上層到這個白板的上層（不含自己） */
export function ancestorsOf(s: Store, id: string): string[] {
  const out: string[] = [];
  const seen = new Set([id]);
  let p = parentOf(s, id);
  while (p && !seen.has(p) && s.boards.has(p)) {
    out.unshift(p);
    seen.add(p);
    p = parentOf(s, p);
  }
  return out;
}

/** target 是不是 id 自己或它的下層 */
export function isSelfOrDescendant(s: Store, id: string, target: string | null): boolean {
  return target !== null && (target === id || ancestorsOf(s, target).includes(id));
}

/** 放在 parent 這一層第 index 個位置（不算自己）的 order 值 */
function orderAt(s: Store, parent: string | null, index: number | undefined, self?: string): number {
  const sibs = childrenOf(s, parent).filter((x) => x !== self);
  const ord = (id: string) => (s.boards.get(id)?.get("order") as number) ?? 0;
  if (!sibs.length) return 0;
  const i = index === undefined ? sibs.length : Math.max(0, Math.min(index, sibs.length));
  if (i === 0) return ord(sibs[0]) - 1;
  if (i === sibs.length) return ord(sibs[sibs.length - 1]) + 1;
  return (ord(sibs[i - 1]) + ord(sibs[i])) / 2;
}

const ENTRY = { w: 220, h: 120 };

/** 上層畫布上找一個不跟其他物件重疊的位置放入口：放在現有物件的右邊 */
function emptySpot(s: Store, boardId: string): { x: number; y: number } {
  let right = -Infinity;
  let top = Infinity;
  itemsOf(s, boardId)?.forEach((m) => {
    if (m.get("type") === "edge") return;
    right = Math.max(right, (m.get("x") as number) + (m.get("w") as number));
    top = Math.min(top, m.get("y") as number);
  });
  return right === -Infinity ? { x: 0, y: 0 } : { x: right + 40, y: top };
}

/** 上層畫布上指向這個白板的入口 */
function entriesOf(s: Store, onBoard: string, target: string): string[] {
  return itemIdsWhere(s, onBoard, (m) => m.get("type") === "board" && m.get("boardId") === target);
}

function placeEntry(s: Store, parent: string, child: string, at?: { x: number; y: number }): string {
  const existing = entriesOf(s, parent, child)[0];
  if (existing) return existing;
  const pos = at ? { x: at.x - ENTRY.w / 2, y: at.y - ENTRY.h / 2 } : emptySpot(s, parent);
  const id = uid();
  itemsOf(s, parent)?.set(
    id,
    toYMap({ type: "board", boardId: child, ...pos, ...ENTRY, color: "default", z: maxZ(s, parent) + 1 }),
  );
  touchBoard(s, parent);
  return id;
}

export interface NewBoardOpts {
  parent?: string | null;
  /** 入口放在上層畫布的這個位置；沒給就找空位 */
  at?: { x: number; y: number };
}

/** 建立白板。有上層時在上層畫布放入口。回傳新白板與入口的 id。 */
export function createBoardIn(s: Store, title = "", opts: NewBoardOpts = {}): { id: string; entryId: string | null } {
  const id = uid();
  const parent = opts.parent ?? null;
  let entryId: string | null = null;
  s.transact(() => {
    const m = new Y.Map<unknown>();
    m.set("title", title);
    m.set("parent", parent);
    m.set("order", orderAt(s, parent, undefined));
    m.set("createdAt", now());
    m.set("updatedAt", now());
    m.set("items", new Y.Map());
    s.boards.set(id, m);
    if (parent && s.boards.has(parent)) entryId = placeEntry(s, parent, id, opts.at);
  });
  return { id, entryId };
}

export function createBoard(s: Store, title = "未命名白板", parent: string | null = null): string {
  return createBoardIn(s, title, { parent }).id;
}

export function renameBoard(s: Store, id: string, title: string) {
  s.transact(() => {
    s.boards.get(id)?.set("title", title);
    touchBoard(s, id);
  });
}

export type MoveResult = { ok: true; entryId: string | null } | { ok: false; reason: "cycle" };

/**
 * 搬家：把白板移到 parent 底下第 index 個位置（index 不給就放最後）。
 * 換了上層時，舊上層的入口拿掉，新上層放一個入口（at 給了就放在那裡）。
 * 搬到自己或自己的下層底下會被擋下。
 */
export function moveBoard(s: Store, id: string, parent: string | null, opts: { index?: number; at?: { x: number; y: number } } = {}): MoveResult {
  if (isSelfOrDescendant(s, id, parent)) return { ok: false, reason: "cycle" };
  let entryId: string | null = null;
  s.transact(() => {
    const m = s.boards.get(id);
    if (!m) return;
    const old = parentOf(s, id);
    if (old !== parent || opts.index !== undefined) m.set("order", orderAt(s, parent, opts.index, id));
    if (old !== parent) {
      m.set("parent", parent);
      s.boards.forEach((_, bid) => {
        if (bid === parent) return;
        const ids = entriesOf(s, bid, id);
        if (ids.length) removeItemsRaw(s, bid, ids);
      });
    }
    if (parent && (old !== parent || opts.at)) {
      const existing = entriesOf(s, parent, id)[0];
      if (existing && opts.at) {
        const e = itemsOf(s, parent)!.get(existing)!;
        e.set("x", opts.at.x - ENTRY.w / 2);
        e.set("y", opts.at.y - ENTRY.h / 2);
        entryId = existing;
      } else entryId = placeEntry(s, parent, id, opts.at);
    }
  });
  return { ok: true, entryId };
}

/** 刪除白板：它的下層白板一起刪除；卡片留在卡片庫；指向它們的入口（和相連的線）一起移除。 */
export function deleteBoard(s: Store, id: string) {
  s.transact(() => {
    const gone = new Set([id, ...descendantsOf(s, id)]);
    gone.forEach((b) => s.boards.delete(b));
    s.boards.forEach((_, bid) => {
      const ids = itemIdsWhere(s, bid, (m) => m.get("type") === "board" && gone.has(m.get("boardId") as string));
      if (ids.length) removeItemsRaw(s, bid, ids);
    });
  });
}

/**
 * 舊資料轉換（沒有 parent 欄位的白板）：以最早建立、放了它入口的白板當上層；
 * 會形成循環就放最上層；其他白板上多出來的入口拿掉。這一步不進復原紀錄。
 */
export function migrateBoardTree(s: Store) {
  const todo: string[] = [];
  s.boards.forEach((m, id) => !m.has("parent") && todo.push(id));
  if (!todo.length) return;
  const created = (id: string) => (s.boards.get(id)?.get("createdAt") as number) ?? 0;
  todo.sort((a, b) => created(a) - created(b));
  s.doc.transact(() => {
    for (const id of todo) {
      const holders: string[] = [];
      s.boards.forEach((_, bid) => bid !== id && entriesOf(s, bid, id).length && holders.push(bid));
      holders.sort((a, b) => created(a) - created(b));
      const m = s.boards.get(id)!;
      m.set("parent", null);
      const parent = holders.find((h) => !isSelfOrDescendant(s, id, h)) ?? null;
      m.set("parent", parent);
      for (const h of holders) {
        const ids = entriesOf(s, h, id);
        removeItemsRaw(s, h, h === parent ? ids.slice(1) : ids);
      }
      const ids = entriesOf(s, id, id);
      if (ids.length) removeItemsRaw(s, id, ids);
    }
    const parents = new Set<string | null>();
    s.boards.forEach((m) => parents.add((m.get("parent") as string | null) ?? null));
    parents.forEach((p) => childrenOf(s, p).forEach((c, i) => s.boards.get(c)!.set("order", i)));
  }, "migrate");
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

/** 白板上有幾張卡片 */
export function cardCount(s: Store, boardId: string): number {
  return itemIdsWhere(s, boardId, (m) => m.get("type") === "card").length;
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
  if (item.type === "board") {
    const existing = entriesOf(s, boardId, item.boardId)[0];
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

/** 摺疊或展開白板上的卡片；不是卡片的物件略過 */
export function setCollapsed(s: Store, boardId: string, ids: string[], collapsed: boolean) {
  const items = itemsOf(s, boardId);
  if (!items) return;
  const patches: Record<string, Partial<Item>> = {};
  for (const id of ids) if (items.get(id)?.get("type") === "card") patches[id] = { collapsed };
  s.undo.stopCapturing();
  updateItems(s, boardId, patches);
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
 * 子白板入口不貼。線只有兩端都有貼上時才一起貼。回傳新物件的 id。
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
      // 子白板只有一個上層，入口不能複製；要搬家請把白板拖進畫布
      if (it.type === "board") continue;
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
