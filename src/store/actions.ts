// 所有修改資料的操作。每個操作都是一個 Yjs transaction，可以整筆復原。
import * as Y from "yjs";
import { fragmentFromJSON, fragmentFromMarkdown, fragmentToJSON, markdownToJSON, mentionOf, NEW_CARD, writeFragment } from "../editor/markdown";
import { isLoose, PROP_KEY, UNTRACKED, type Store } from "./doc";
import { buildMind, kidsOf, HUES, mindRoot, mindTree, type MindPlace } from "./mind";
import { copyOf } from "./table";
import { isBox } from "./model";
import type { BoxItem, CardItem, Color, EdgeItem, Item, MindLayout, MindPalette } from "./model";

export const uid = () => crypto.randomUUID();
const now = () => Date.now();

type NewBox<T extends BoxItem> = T extends BoxItem ? Omit<T, "id" | "z" | "color"> & Partial<Pick<T, "z" | "color">> : never;
export type NewItem = NewBox<BoxItem> | Omit<EdgeItem, "id">;

export function itemsOf(s: Store, boardId: string): Y.Map<Y.Map<unknown>> | undefined {
  return s.boards.get(boardId)?.get("items") as Y.Map<Y.Map<unknown>> | undefined;
}

export function touchBoard(s: Store, boardId: string) {
  s.boards.get(boardId)?.set("updatedAt", now());
}

export function toYMap(obj: Record<string, unknown>) {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(obj)) if (k !== "id" && v !== undefined) m.set(k, v);
  return m;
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

/** 子白板入口的大小；高度固定 */
export const ENTRY = { w: 220, h: 44 };

/** 上層畫布上找一個不跟其他物件重疊的位置放入口：放在現有物件的右邊 */
function emptySpot(s: Store, boardId: string): { x: number; y: number } {
  let right = -Infinity;
  let top = Infinity;
  itemsOf(s, boardId)?.forEach((m) => {
    if (m.get("type") === "edge" || m.get("dbId")) return;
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

/** 白板設成不給 AI 讀；存在工作區，會同步 */
export function setAiHidden(s: Store, id: string, hidden: boolean) {
  const m = s.boards.get(id);
  if (!m || !!m.get("aiHidden") === hidden) return;
  s.transact(() => {
    if (hidden) m.set("aiHidden", true);
    else m.delete("aiHidden");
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
    const sources = new Set<string>();
    const docs: string[] = [];
    // 刪掉之前先記進本地歷史
    gone.forEach((b) => {
      docIdsOf(s, b, [...(itemsOf(s, b)?.keys() ?? [])]).forEach((d) => s.history?.noteDelete("doc", d));
      s.history?.noteDelete("board", b);
    });
    gone.forEach((b) => {
      const dbs = itemIdsWhere(s, b, (m) => m.get("type") === "database");
      purgeValues(s, dbs.flatMap((d) => propIdsOf(s, b, d)));
      dbs.forEach((d) => sources.add(d));
      docs.push(...docIdsOf(s, b, [...(itemsOf(s, b)?.keys() ?? [])]));
      s.boards.delete(b);
    });
    purgeDocs(s, docs);
    s.boards.forEach((_, bid) => {
      const ids = itemIdsWhere(s, bid, (m) => m.get("type") === "board" && gone.has(m.get("boardId") as string));
      if (ids.length) removeItemsRaw(s, bid, ids);
    });
    removeLinks(s, sources);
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
  s.run(() => {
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

/** body 是 Markdown 文字，或要複製的內文；不給就是空的標題 1（打字就是名字）。idea：一開始就有想法標籤 */
/** 複製成自己的卡片（別人的卡片，spec「權限」）：內容、屬性一樣，放進自己的卡片庫 */
export function copyCards(s: Store, ids: string[]): string[] {
  const out: string[] = [];
  s.transact(() => {
    for (const id of ids) {
      const src = s.cards.get(id);
      if (!src) continue;
      const m = new Y.Map<unknown>();
      src.forEach((v, k) => m.set(k, v instanceof Y.AbstractType ? v.clone() : v));
      m.set("createdAt", now());
      m.set("updatedAt", now());
      const nid = uid();
      s.cards.set(nid, m);
      out.push(nid);
    }
  });
  return out;
}

export function createCard(s: Store, body?: string | Y.XmlFragment, opts: { idea?: boolean } = {}): string {
  const id = uid();
  s.transact(() => {
    const m = new Y.Map<unknown>();
    m.set("body", body === undefined ? fragmentFromJSON(NEW_CARD) : typeof body === "string" ? fragmentFromMarkdown(body) : body.clone());
    m.set("createdAt", now());
    m.set("updatedAt", now());
    if (opts.idea) m.set("idea", true);
    s.cards.set(id, m);
  });
  return id;
}

/** 標成想法或拿掉想法標籤（spec「文獻庫與想法」）。只是一個記號：不改最後修改時間，可以 ⌘Z 復原 */
export function setIdea(s: Store, ids: string[], on: boolean) {
  s.transact(() =>
    ids.forEach((id) => {
      const m = s.cards.get(id);
      if (!m) return;
      // 文獻不能同時是想法（spec「文獻庫與想法」待確認 9）
      if (on && m.get("ref") instanceof Y.Map) return;
      if (on) m.set("idea", true);
      else m.delete("idea");
    }),
  );
}

/** 新增一張以這段文字為名字的卡片（打 @ 時用）；文字原樣當名字，不當 Markdown 解讀 */
export function createNamedCard(s: Store, name: string): string {
  const id = uid();
  s.undo.stopCapturing();
  s.transact(() => {
    const m = new Y.Map<unknown>();
    const head = { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: name }] };
    m.set("body", fragmentFromJSON({ type: "doc", content: [head] }));
    m.set("createdAt", now());
    m.set("updatedAt", now());
    s.cards.set(id, m);
  });
  return id;
}

/** 連到某張卡片的地方：別張卡片的內文，或白板上的文字物件、表格 */
export interface Backlink {
  /** 卡片 id，或文字物件的 id */
  id: string;
  /** 文字物件在哪個白板；卡片是 null */
  boardId: string | null;
  /** 提到它的那一段 */
  text: string;
  updatedAt: number;
}

/** 反向連結：從所有內文算出來，最近改過的在前面 */
export function backlinksOf(s: Store, cardId: string): Backlink[] {
  const out: Backlink[] = [];
  const add = (frag: unknown, id: string, boardId: string | null, updatedAt: unknown) => {
    const text = frag instanceof Y.XmlFragment ? mentionOf(frag, cardId) : null;
    if (text !== null) out.push({ id, boardId, text, updatedAt: (updatedAt as number) ?? 0 });
  };
  s.cards.forEach((m, id) => id !== cardId && add(m.get("body"), id, null, m.get("updatedAt")));
  s.boards.forEach((b, bid) =>
    itemsOf(s, bid)?.forEach((m, id) => {
      if (m.get("type") === "text") add(m.get("doc"), id, bid, b.get("updatedAt"));
      // 表格：好幾格都連到，只算一個
      const cells = m.get("type") === "table" ? [...((m.get("cells") as Y.Map<Y.XmlFragment> | undefined)?.values() ?? [])] : [];
      const cell = cells.find((f) => mentionOf(f, cardId) !== null);
      if (cell) add(cell, id, bid, b.get("updatedAt"));
    }),
  );
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 白板上用連線和某張卡片連在一起的東西（spec「卡片面板列出白板連線」） */
export interface EdgeLink {
  /** 合併用：卡片是 `card:卡片 id`；其他物件是 `白板 id:物件 id` */
  key: string;
  /** 對方的物件種類 */
  kind: BoxItem["type"];
  /** 對方是卡片時是卡片 id，否則是物件 id */
  id: string;
  /** 對方是卡片時是 null；否則是那個物件所在的白板 */
  itemBoard: string | null;
  /** 有這種連線的白板，最近改的在前 */
  boards: string[];
  /** 和 boards 對應：那個白板上的一條連線 */
  edgeIds: string[];
  /** out：這張連出去；in：連進來；none：兩邊都有箭頭、都沒有，或各條方向不同 */
  dir: "out" | "in" | "none";
  /** 最近改的白板上，有字的那條連線的字 */
  label: string;
  updatedAt: number;
}

/** 白板連線：走過所有白板的連線，兩個方向都算，同一個對象合併成一個 */
export function edgeLinksOf(s: Store, cardId: string): EdgeLink[] {
  const snap = s.getSnapshot();
  const map = new Map<string, EdgeLink>();
  const boards = Object.values(snap.boards).sort((a, b) => b.updatedAt - a.updatedAt);
  for (const board of boards) {
    const items = snap.items[board.id];
    if (!items) continue;
    for (const e of Object.values(items)) {
      if (e.type !== "edge") continue;
      const a = items[e.from];
      const b = items[e.to];
      if (!a || !b || a.type === "edge" || b.type === "edge") continue;
      const fromMe = a.type === "card" && a.cardId === cardId;
      const toMe = b.type === "card" && b.cardId === cardId;
      // 自己連到自己（不該發生，以防萬一）
      if (fromMe === toMe) continue;
      const other = fromMe ? b : a;
      const dir: EdgeLink["dir"] =
        e.arrow === "end" ? (fromMe ? "out" : "in") : e.arrow === "start" ? (fromMe ? "in" : "out") : "none";
      const isCard = other.type === "card";
      const key = isCard ? `card:${other.cardId}` : `${board.id}:${other.id}`;
      const label = (e.label ?? "").trim();
      const got = map.get(key);
      if (!got) {
        map.set(key, {
          key,
          kind: other.type,
          id: isCard ? other.cardId : other.id,
          itemBoard: isCard ? null : board.id,
          boards: [board.id],
          edgeIds: [e.id],
          dir,
          label,
          updatedAt: board.updatedAt,
        });
        continue;
      }
      if (!got.boards.includes(board.id)) {
        got.boards.push(board.id);
        got.edgeIds.push(e.id);
      }
      if (got.dir !== dir) got.dir = "none";
      if (!got.label && label) got.label = label;
    }
  }
  return [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 卡片的內文（給編輯器綁定）。舊資料還沒搬移時是 undefined。 */
export function cardBody(s: Store, id: string): Y.XmlFragment | undefined {
  const b = s.cards.get(id)?.get("body");
  return b instanceof Y.XmlFragment ? b : undefined;
}

/** 白板上文字物件的內容 */
export function textDoc(s: Store, boardId: string, itemId: string): Y.XmlFragment | undefined {
  const d = itemsOf(s, boardId)?.get(itemId)?.get("doc");
  return d instanceof Y.XmlFragment ? d : undefined;
}

/** 把片段的內容整個換成這段 Markdown */
function replaceFragment(frag: Y.XmlFragment, markdown: string) {
  writeFragment(frag, markdownToJSON(markdown));
}

/** 編輯器改了內文：只更新最後修改時間，不進復原紀錄（內文的復原由編輯器自己處理） */
export function touchCard(s: Store, id: string) {
  if (s.readOnly) return;
  s.run(() => s.cards.get(id)?.set("updatedAt", now()), UNTRACKED);
}

/**
 * 舊資料搬移：卡片不再有標題欄位，名字是內容的第一個標題。
 * 有標題的卡片，內容最前面加一個標題 1；然後拿掉 title。要在 migrateRichText 之後跑。不進復原紀錄。
 */
export function migrateCardTitles(s: Store) {
  s.run(() => {
    s.cards.forEach((m) => {
      if (!m.has("title")) return;
      const title = String(m.get("title") ?? "").trim();
      const body = m.get("body");
      if (title && body instanceof Y.XmlFragment) {
        const head = { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: title }] };
        // 原本的內容是空的（只有一個空段落）就只留標題
        const old = (fragmentToJSON(body).content ?? []).filter((n) => !(n.type === "paragraph" && !n.content?.length));
        writeFragment(body, { type: "doc", content: [head, ...old] });
      }
      m.delete("title");
    });
  }, UNTRACKED);
}

/** 用 Markdown 整個取代內文（編輯器以外的地方用，例如測試、匯入） */
export function setCardBody(s: Store, id: string, markdown: string) {
  s.transact(() => {
    const frag = cardBody(s, id);
    if (!frag) return;
    replaceFragment(frag, markdown);
    s.cards.get(id)!.set("updatedAt", now());
  });
}

/**
 * 舊資料搬移：卡片內文從純文字（Y.Text）、文字物件從 text 字串，改成編輯器用的 Y.XmlFragment。
 * 舊內容當成 Markdown 轉換。不進復原紀錄。
 */
export function migrateRichText(s: Store) {
  s.run(() => {
    s.cards.forEach((m) => {
      const b = m.get("body");
      if (!(b instanceof Y.XmlFragment)) m.set("body", fragmentFromMarkdown(b instanceof Y.Text ? b.toString() : ""));
    });
    s.boards.forEach((bm) => {
      (bm.get("items") as Y.Map<Y.Map<unknown>> | undefined)?.forEach((im) => {
        if (im.get("type") !== "text" || im.get("doc") instanceof Y.XmlFragment) return;
        im.set("doc", fragmentFromMarkdown((im.get("text") as string | undefined) ?? ""));
        im.delete("text");
      });
    });
  }, UNTRACKED);
}

/** 放了這張卡片的白板 */
export function boardsWithCard(s: Store, cardId: string): string[] {
  const out: string[] = [];
  s.boards.forEach((_, bid) => {
    if (!isLoose(bid) && itemIdsWhere(s, bid, (m) => m.get("type") === "card" && m.get("cardId") === cardId).length) out.push(bid);
  });
  return out;
}

/** 白板上有幾張卡片；同一張在畫布上又在資料庫裡，只算一張 */
export function cardCount(s: Store, boardId: string): number {
  const ids = new Set<unknown>();
  itemsOf(s, boardId)?.forEach((m) => m.get("type") === "card" && ids.add(m.get("cardId")));
  return ids.size;
}

/** 刪除卡片：所有白板上的引用和相連的線一起刪除。 */
export function deleteCard(s: Store, id: string) {
  s.transact(() => {
    s.history?.noteDelete("card", id);
    s.cards.delete(id);
    s.boards.forEach((_, bid) => {
      const ids = itemIdsWhere(s, bid, (m) => m.get("type") === "card" && m.get("cardId") === id);
      if (!ids.length) return;
      orphanMind(s, bid, ids);
      removeItemsRaw(s, bid, ids);
    });
  });
}

/** 一次刪除好幾張卡片 */
export function deleteCards(s: Store, ids: string[]) {
  s.transact(() => ids.forEach((id) => deleteCard(s, id)));
}

// ---------- 白板上的物件 ----------

function itemIdsWhere(s: Store, boardId: string, pred: (m: Y.Map<unknown>) => boolean): string[] {
  const out: string[] = [];
  itemsOf(s, boardId)?.forEach((m, id) => pred(m) && out.push(id));
  return out;
}

const isCard = (m: Y.Map<unknown>, cardId: string) => m.get("type") === "card" && m.get("cardId") === cardId;

/** 直接放在畫布上（不在資料庫裡）的這張卡片；一張卡片最多一個 */
export function findOnCanvas(s: Store, boardId: string, cardId: string): string | null {
  const items = itemsOf(s, boardId);
  return itemIdsWhere(s, boardId, (m) => isCard(m, cardId) && items!.get((m.get("dbId") as string) ?? "")?.get("type") !== "database")[0] ?? null;
}

/** 這個資料庫裡的這張卡片；一張卡片最多一列 */
export function findInDb(s: Store, boardId: string, dbId: string, cardId: string): string | null {
  return itemIdsWhere(s, boardId, (m) => isCard(m, cardId) && m.get("dbId") === dbId)[0] ?? null;
}

/** 這個白板上引用這張卡片的物件 id，畫布上的優先，沒有就是 null */
export function findCardItem(s: Store, boardId: string, cardId: string): string | null {
  return findOnCanvas(s, boardId, cardId) ?? itemIdsWhere(s, boardId, (m) => isCard(m, cardId))[0] ?? null;
}

/** 接在 from 的線改接到 to */
export function redirectEdges(s: Store, boardId: string, from: string, to: string) {
  const items = itemsOf(s, boardId);
  items?.forEach((m, id) => {
    if (m.get("type") !== "edge") return;
    if (m.get("from") === from) m.set("from", to);
    if (m.get("to") === from) m.set("to", to);
    if (m.get("from") === to && m.get("to") === to) items.delete(id);
  });
}

const CARD_W = 280;
const CARD_GAP = 24;

/** 好幾張卡片一列三張排整齊，左上角是 (0, 0)。高度要畫出來才知道，這裡用字數估，寧可多留 */
export function cardGrid(s: Store, cardIds: string[]): { w: number; h: number; at: { x: number; y: number }[] } {
  const cards = s.getSnapshot().cards;
  const height = (id: string) => 48 + (cards[id]?.body ?? "").split("\n").reduce((h, l) => h + Math.ceil(Math.max(1, l.length) / 12) * 30, 0);
  const at: { x: number; y: number }[] = [];
  let y = 0;
  for (let i = 0; i < cardIds.length; i += 3) {
    const row = cardIds.slice(i, i + 3);
    row.forEach((_, k) => at.push({ x: k * (CARD_W + CARD_GAP), y }));
    y += Math.max(...row.map(height)) + CARD_GAP;
  }
  const cols = Math.min(3, cardIds.length);
  return { w: cols * CARD_W + Math.max(0, cols - 1) * CARD_GAP, h: Math.max(0, y - CARD_GAP), at };
}

/** 一次把好幾張卡片放到白板上；已經在上面的不再加。at 是第一張的左上角，沒給就放在白板內容的右邊 */
export function addCards(s: Store, boardId: string, cardIds: string[], at?: { x: number; y: number }): { added: string[]; existed: number } {
  const ids = cardIds.filter((id) => !findOnCanvas(s, boardId, id));
  let start = at ?? { x: 80, y: 80 };
  if (!at) {
    const boxes = Object.values(s.getSnapshot().items[boardId] ?? {}).filter(isBox).filter((b) => !(b.type === "card" && b.dbId));
    if (boxes.length) start = { x: Math.max(...boxes.map((b) => b.x + b.w)) + 80, y: Math.min(...boxes.map((b) => b.y)) };
  }
  const grid = cardGrid(s, ids);
  const added: string[] = [];
  s.transact(() =>
    ids.forEach((cardId, i) =>
      added.push(addItem(s, boardId, { type: "card", cardId, x: start.x + grid.at[i].x, y: start.y + grid.at[i].y, w: CARD_W, h: null }).id),
    ),
  );
  return { added, existed: cardIds.length - ids.length };
}

export type SendResult = { added: string[]; existed: number; total: number };

/**
 * 把白板上的卡片送到另一個白板（spec「把卡片拖到別的白板」）。
 * 放在目標內容的右邊、保持相對位置；已經在目標上的不再加。
 * 兩端都在送走的卡片之間的連線跟著過去；move 時從原本的白板拿掉（連到它們的線一起拿掉）。
 */
export function sendCards(s: Store, from: string, to: string, itemIds: string[], move: boolean): SendResult {
  const snap = s.getSnapshot();
  const src = snap.items[from] ?? {};
  if (from === to || !snap.boards[to] || !snap.items[to]) return { added: [], existed: 0, total: 0 };
  const cards = itemIds.map((id) => src[id]).filter((it): it is CardItem => it?.type === "card" && !it.dbId);
  const twin = new Map<string, string>();
  for (const c of cards) {
    const t = findOnCanvas(s, to, c.cardId);
    if (t) twin.set(c.id, t);
  }
  const fresh = cards.filter((c) => !twin.has(c.id));
  const boxes = Object.values(snap.items[to]).filter(isBox).filter((b) => !(b.type === "card" && b.dbId));
  const start = boxes.length ? { x: Math.max(...boxes.map((b) => b.x + b.w)) + 80, y: Math.min(...boxes.map((b) => b.y)) } : { x: 80, y: 80 };
  const minX = Math.min(...fresh.map((c) => c.x));
  const minY = Math.min(...fresh.map((c) => c.y));
  const added: string[] = [];
  s.transact(() => {
    for (const c of fresh) {
      const { id: _id, z: _z, dbId: _db, dbOrder: _o, mindParent: _p, mindOrder: _m, ...rest } = c as CardItem & { mindParent?: unknown; mindOrder?: unknown };
      const { id } = addItem(s, to, { ...rest, x: start.x + c.x - minX, y: start.y + c.y - minY } as NewItem);
      twin.set(c.id, id);
      added.push(id);
    }
    const inSet = new Set(cards.map((c) => c.id));
    for (const ed of Object.values(src)) {
      if (ed.type !== "edge" || !inSet.has(ed.from) || !inSet.has(ed.to)) continue;
      const a = twin.get(ed.from)!;
      const b = twin.get(ed.to)!;
      if (a === b) continue;
      const dup = Object.values(s.getSnapshot().items[to] ?? {}).some((e) => e.type === "edge" && ((e.from === a && e.to === b) || (e.from === b && e.to === a)));
      if (dup) continue;
      const { id: _id, ...rest } = ed;
      addItem(s, to, { ...rest, from: a, to: b } as NewItem);
    }
    if (move) removeItemsRaw(s, from, cards.map((c) => c.id), true);
    touchBoard(s, to);
    touchBoard(s, from);
  });
  return { added, existed: cards.length - fresh.length, total: cards.length };
}

export function maxZ(s: Store, boardId: string) {
  let z = 0;
  itemsOf(s, boardId)?.forEach((m) => {
    const v = m.get("z");
    if (typeof v === "number" && v > z) z = v;
  });
  return z;
}

export type AddResult = { id: string; existed: boolean };

/** 新增物件。卡片已經在畫布上時不新增，回傳原本那個物件（只在資料庫裡的不算）。 */
export function addItem(s: Store, boardId: string, item: NewItem): AddResult {
  if (item.type === "card") {
    const existing = findOnCanvas(s, boardId, item.cardId);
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
    if (item.type === "text") {
      delete full.text;
      full.doc = fragmentFromMarkdown(item.text);
    }
    items.set(id, toYMap(full));
    // 原本只在資料庫裡、接在那一列的線，改接到畫布上這一張
    if (item.type === "card") itemIdsWhere(s, boardId, (m) => isCard(m, item.cardId)).forEach((k) => k !== id && redirectEdges(s, boardId, k, id));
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
        if (v !== undefined && m.get(k) !== v) m.set(k, v);
      }
    }
    touchBoard(s, boardId);
  });
}

export function updateItem(s: Store, boardId: string, id: string, patch: Partial<Item>) {
  updateItems(s, boardId, { [id]: patch });
}

/** 摺疊或展開白板上的卡片、文件；其他物件略過 */
export function setCollapsed(s: Store, boardId: string, ids: string[], collapsed: boolean) {
  const items = itemsOf(s, boardId);
  if (!items) return;
  const patches: Record<string, Partial<Item>> = {};
  for (const id of ids) if (["card", "doc", "image"].includes(items.get(id)?.get("type") as string)) patches[id] = { collapsed };
  s.undo.stopCapturing();
  updateItems(s, boardId, patches);
}

/** 這些物件裡的文件 */
const docIdsOf = (s: Store, boardId: string, ids: Iterable<string>): string[] =>
  [...ids].map((id) => itemsOf(s, boardId)?.get(id)).flatMap((m) => (m?.get("type") === "doc" ? [m.get("docId") as string] : []));

/** 有沒有白板上的物件用著這份文件 */
const docInUse = (s: Store, docId: string) => [...s.boards.keys()].some((b) => itemIdsWhere(s, b, (m) => m.get("type") === "doc" && m.get("docId") === docId).length > 0);

/** 文件的物件已經移除了：內容也刪掉（別的白板還有的留著） */
function purgeDocs(s: Store, docIds: string[]) {
  docIds.forEach((id) => !docInUse(s, id) && s.docs.delete(id));
}

/** keepDocs：剪下文件時，內容留著等貼上 */
function removeItemsRaw(s: Store, boardId: string, ids: string[], keepDocs = false) {
  const items = itemsOf(s, boardId);
  if (!items) return;
  const gone = new Set(ids);
  // 心智圖的節點連同下層一起
  const mind = liveMind(s, boardId);
  for (const id of ids) mindTree(mind, id).forEach((k) => gone.add(k));
  items.forEach((m, id) => {
    if (m.get("type") === "edge" && (gone.has(m.get("from") as string) || gone.has(m.get("to") as string))) gone.add(id);
  });
  // 資料庫不見了：還在裡面的卡片變回一般卡片，填的值也刪掉
  for (const id of ids) {
    if (items.get(id)?.get("type") !== "database") continue;
    purgeValues(s, propIdsOf(s, boardId, id));
    const inside = itemIdsWhere(s, boardId, (m) => m.get("dbId") === id)
      .filter((k) => !gone.has(k))
      .sort((a, b) => ((items.get(a)!.get("dbOrder") as number) ?? 0) - ((items.get(b)!.get("dbOrder") as number) ?? 0));
    releaseItems(s, boardId, inside, { x: items.get(id)!.get("x") as number, y: items.get(id)!.get("y") as number });
  }
  const sources = new Set(ids.filter((id) => items.get(id)?.get("type") === "database"));
  const docs = docIdsOf(s, boardId, gone);
  if (!keepDocs) docs.forEach((d) => s.history?.noteDelete("doc", d));
  gone.forEach((id) => items.delete(id));
  if (!keepDocs) purgeDocs(s, docs);
  touchBoard(s, boardId);
  removeLinks(s, sources);
}

/** 這些資料庫不在了，連到它們的連結一起拿掉 */
function removeLinks(s: Store, dbIds: Set<string>) {
  if (!dbIds.size) return;
  s.boards.forEach((_, bid) => {
    const ids = itemIdsWhere(s, bid, (m) => dbIds.has((m.get("source") as { dbId: string } | undefined)?.dbId ?? ""));
    if (ids.length) removeItemsRaw(s, bid, ids);
  });
}

/** 資料庫有哪些屬性 */
function propIdsOf(s: Store, boardId: string, dbId: string): string[] {
  return [...((itemsOf(s, boardId)?.get(dbId)?.get("props") as Y.Map<unknown> | undefined)?.keys() ?? [])];
}

/** 把這些屬性的值從所有卡片上拿掉 */
export function purgeValues(s: Store, propIds: string[]) {
  if (!propIds.length) return;
  s.cards.forEach((m) => propIds.forEach((p) => m.has(PROP_KEY + p) && m.delete(PROP_KEY + p)));
}

/**
 * 資料庫裡的卡片變回一般卡片：一列三張，at 是第一張的左上角。回傳畫布上的物件 id。
 * 畫布上本來就有那張時，只拿掉資料庫裡的；move 是把畫布上那張也搬過來。fresh 是剛為了這次放到畫布上的
 */
export function releaseItems(s: Store, boardId: string, ids: string[], at: { x: number; y: number }, move = false, fresh: ReadonlySet<string> = new Set()): string[] {
  const items = itemsOf(s, boardId);
  if (!items) return [];
  const out: string[] = [];
  const alive: string[] = [];
  for (const id of ids.filter((k) => items.has(k))) {
    const twin = findOnCanvas(s, boardId, items.get(id)!.get("cardId") as string);
    if (twin && twin !== id) {
      redirectEdges(s, boardId, id, twin);
      items.delete(id);
    }
    out.push(twin ?? id);
    if (!twin || move || fresh.has(id)) alive.push(twin ?? id);
  }
  const grid = cardGrid(s, alive.map((id) => items.get(id)!.get("cardId") as string));
  let z = maxZ(s, boardId);
  alive.forEach((id, i) => {
    const m = items.get(id)!;
    m.delete("dbId");
    m.delete("dbOrder");
    if (m.get("mindParent")) m.set("mindParent", null);
    m.set("x", at.x + grid.at[i].x);
    m.set("y", at.y + grid.at[i].y);
    m.set("z", ++z);
  });
  return out;
}

/** 從白板移除物件（卡片本身不刪），連到它們的線一起移除。 */
export function removeItems(s: Store, boardId: string, ids: string[], keepDocs = false) {
  s.transact(() => removeItemsRaw(s, boardId, ids, keepDocs));
}

// ---------- 心智圖 ----------

/** 直接從 Yjs 讀樹的結構：transaction 做到一半時快照還是舊的 */
function liveMind(s: Store, boardId: string) {
  const plain: Record<string, Item> = {};
  itemsOf(s, boardId)?.forEach((m, id) => {
    plain[id] = { id, type: m.get("type"), mindParent: m.get("mindParent"), mindOrder: m.get("mindOrder") } as unknown as Item;
  });
  return buildMind(plain);
}

/** 這些節點要消失了：它們的下層改接到上一層；沒有上一層的就地變成新的心智圖 */
export function orphanMind(s: Store, boardId: string, ids: string[]) {
  const items = itemsOf(s, boardId)!;
  for (const id of ids) {
    const mind = liveMind(s, boardId);
    const up = mind.parent.get(id) ?? null;
    kidsOf(mind, id).forEach((k, i) => {
      const m = items.get(k)!;
      m.set("mindParent", up);
      if (!up) {
        m.set("x", (items.get(id)!.get("x") as number) ?? 0);
        m.set("y", ((items.get(id)!.get("y") as number) ?? 0) + i * 60);
      }
    });
  }
}

/** 接到 place 時要存的欄位；要先決定好才新增或搬移 */
function mindFields(s: Store, boardId: string, id: string | null, place: MindPlace) {
  const items = itemsOf(s, boardId)!;
  const mind = liveMind(s, boardId);
  const sibs = kidsOf(mind, place.parent).filter((k) => k !== id);
  const ord = (k: string) => (items.get(k)!.get("mindOrder") as number | undefined) ?? 0;
  let i = place.ref ? sibs.indexOf(place.ref) : -1;
  if (i < 0) i = sibs.length;
  else if (place.where === "after") i++;
  const mindOrder = !sibs.length ? 0 : i === 0 ? ord(sibs[0]) - 1 : i === sibs.length ? ord(sibs[i - 1]) + 1 : (ord(sibs[i - 1]) + ord(sibs[i])) / 2;
  const out: Partial<BoxItem> = { mindParent: place.parent, mindOrder };
  const isRoot = !mind.parent.has(place.parent);
  if (isRoot && items.get(place.parent)!.get("mindLayout") === "both") {
    const left = sibs.filter((k) => items.get(k)!.get("mindSide") === "left").length;
    out.mindSide = place.side ?? (left < sibs.length - left ? "left" : "right");
  }
  const wasTop = id !== null && mind.parent.has(id) && !mind.parent.has(mind.parent.get(id)!);
  // 變成第一層時，挑一個還沒用到的配色
  if (isRoot && !(wasTop && mind.parent.get(id) === place.parent)) {
    const used = sibs.map((k, n) => hueOf(items.get(k)!, n));
    const free = [...Array(HUES).keys()].find((n) => !used.includes(n));
    out.mindHue = free ?? sibs.length % HUES;
  }
  return { fields: out, isRoot, wasTop };
}

/** 舊的分支把自動配的顏色存在 color，對應到「繽紛」的順序 */
const OLD_HUES: Color[] = ["blue", "green", "orange", "purple", "pink", "red"];

/** 第一層分支用配色裡的第幾個顏色 */
function hueOf(m: Y.Map<unknown>, index: number): number {
  const old = OLD_HUES.indexOf(m.get("color") as Color);
  return (m.get("mindHue") as number | undefined) ?? (old >= 0 ? old : index % HUES);
}

/** 在 place 新增一個文字節點，回傳 id；上層收合著就展開 */
export function addMindNode(s: Store, boardId: string, place: MindPlace): string {
  const { fields } = mindFields(s, boardId, null, place);
  let id = "";
  s.transact(() => {
    const item = { type: "node" as const, text: "", x: 0, y: 0, w: 100, h: null, color: "default" as Color, ...fields };
    id = addItem(s, boardId, item as NewItem).id;
    updateItems(s, boardId, { [place.parent]: { mindCollapsed: false } });
  });
  return id;
}

/** 把節點（或卡片）連同下層接到 place；不能接到自己的下層 */
export function attachMind(s: Store, boardId: string, id: string, place: MindPlace) {
  if (mindTree(liveMind(s, boardId), id).includes(place.parent)) return;
  const mind = liveMind(s, boardId);
  const { fields, isRoot, wasTop } = mindFields(s, boardId, id, place);
  const node = itemsOf(s, boardId)?.get(id);
  // 文字節點離開第一層時改跟著上層；搬到別的心智圖用那邊的配色
  if (node?.get("type") === "node" && ((!isRoot && wasTop) || mindRoot(mind, id) !== mindRoot(mind, place.parent))) fields.color = "default";
  updateItems(s, boardId, { [place.parent]: { mindCollapsed: false }, [id]: fields });
}

/** 從心智圖拆下來，放在 at，自己成為一個新的心智圖 */
export function detachMind(s: Store, boardId: string, id: string, at: { x: number; y: number }) {
  const node = itemsOf(s, boardId)?.get(id);
  updateItems(s, boardId, { [id]: { mindParent: null, x: at.x, y: at.y, mindPalette: itemsOf(s, boardId)?.get(mindRoot(liveMind(s, boardId), id))?.get("mindPalette") as MindPalette | undefined, ...(node?.get("type") === "node" ? { color: "default" as Color } : {}) } });
}

/** 改心智圖的排列方向；第一次改成左右兩邊時，後半排到左邊 */
export function setMindLayout(s: Store, boardId: string, root: string, layout: MindLayout) {
  const items = itemsOf(s, boardId);
  if (!items) return;
  const kids = kidsOf(liveMind(s, boardId), root);
  const patches: Record<string, Partial<Item>> = { [root]: { mindLayout: layout } };
  if (layout === "both" && !kids.some((k) => items.get(k)!.get("mindSide") === "left"))
    kids.slice(Math.ceil(kids.length / 2)).forEach((k) => (patches[k] = { mindSide: "left" }));
  updateItems(s, boardId, patches);
}

/** 換配色：自己設過的顏色都清掉，跟著新的配色；卡片的顏色是底色，不動 */
export function setMindPalette(s: Store, boardId: string, root: string, palette: MindPalette) {
  const items = itemsOf(s, boardId);
  if (!items) return;
  const mind = liveMind(s, boardId);
  const patches: Record<string, Partial<Item>> = {};
  for (const id of mindTree(mind, root)) patches[id] = items.get(id)!.get("type") === "node" ? { color: "default" } : {};
  kidsOf(mind, root).forEach((id, i) => (patches[id] = { ...patches[id], mindHue: hueOf(items.get(id)!, i) } as Partial<Item>));
  patches[root] = { ...patches[root], mindPalette: palette } as Partial<Item>;
  updateItems(s, boardId, patches);
}

/** 文字節點轉成卡片：文字變成卡片的標題，id 不變，所以下層與連線都還在 */
export function nodeToCard(s: Store, boardId: string, id: string) {
  const m = itemsOf(s, boardId)?.get(id);
  if (m?.get("type") !== "node") return;
  s.transact(() => {
    const [title, ...rest] = String(m.get("text") ?? "").trim().split("\n");
    const cardId = createCard(s, [`# ${title}`, ...rest].join("\n\n"));
    m.set("type", "card");
    m.set("cardId", cardId);
    m.set("w", 280);
    m.set("color", "default");
    m.delete("text");
    touchBoard(s, boardId);
  });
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
 * into 是要貼進哪個資料庫（只有卡片會進去）。子白板入口不貼。線只有兩端都有貼上時才一起貼。回傳新物件的 id。
 */
export function paste(s: Store, boardId: string, clip: Clip, dx: number, dy: number, into?: string): string[] {
  /** 舊的屬性 id → 新的（一起貼上資料庫時，值要跟著搬） */
  const propMap = new Map<string, string>();
  const dbMap = new Map<string, string>();
  const inDb = (it: Item): it is CardItem => it.type === "card" && !!it.dbId;
  const idMap = new Map<string, string>();
  const created: string[] = [];
  s.transact(() => {
    const items = itemsOf(s, boardId);
    if (!items) return;
    let z = maxZ(s, boardId);
    for (const it of clip.items) {
      if (it.type !== "database") continue;
      const id = uid();
      idMap.set(it.id, id);
      // 連結貼出來還是連結，用原本的屬性
      if (!it.source) {
        dbMap.set(it.id, id);
        it.props.forEach((p) => propMap.set(p.id, uid()));
      }
      const mapProp = (p: string) => (it.source ? p : (propMap.get(p) ?? p));
      const keys = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [mapProp(k), v]));
      const props = new Y.Map<unknown>();
      it.props.forEach(({ id: pid, ...p }) => props.set(mapProp(pid), p));
      const views = new Y.Map<unknown>();
      it.views.forEach(({ id: _, order: __, ...v }) =>
        views.set(
          uid(),
          toYMap({
            ...v,
            group: v.group && mapProp(v.group),
            ...Object.fromEntries((["date", "end", "colorBy", "by", "measure"] as const).filter((k) => v[k]).map((k) => [k, mapProp(v[k]!)])),
            filters: v.filters.map((f) => ({ ...f, prop: mapProp(f.prop) })),
            sorts: v.sorts.map((f) => ({ ...f, prop: mapProp(f.prop) })),
            shown: v.shown.map(mapProp),
            hidden: v.hidden.map(mapProp),
            cols: v.cols.map(mapProp),
            widths: keys(v.widths),
            calcs: keys(v.calcs),
            ...(v.calcOpts ? { calcOpts: keys(v.calcOpts) } : {}),
          }),
        ),
      );
      items.set(id, toYMap({ ...it, props: it.source ? undefined : props, lost: undefined, views, x: it.x + dx, y: it.y + dy, z: ++z }));
      created.push(id);
    }
    const copies = new Map<string, string>();
    for (const it of clip.items) {
      if (it.type === "edge" || it.type === "database") continue;
      let extra: Record<string, unknown> = {};
      if (it.type === "card") {
        const src = s.cards.get(it.cardId);
        if (!src) continue;
        if (boardId === clip.sourceBoard) {
          // 同一張在畫布上又在資料庫裡，一起貼上還是同一張
          const copy = copies.get(it.cardId) ?? createCard(s, cardBody(s, it.cardId) ?? "");
          copies.set(it.cardId, copy);
          extra = { cardId: copy };
        } else {
          const to = (it.dbId && dbMap.get(it.dbId)) ?? into;
          if (to ? findInDb(s, boardId, to, it.cardId) : findOnCanvas(s, boardId, it.cardId)) continue;
        }
      }
      // 子白板只有一個上層，入口不能複製；要搬家請把白板拖進畫布
      if (it.type === "board") continue;
      const id = uid();
      idMap.set(it.id, id);
      if (it.type === "text") {
        // 複製原本的格式；原物件已經不在就用純文字
        const src = textDoc(s, clip.sourceBoard, it.id);
        extra = { text: undefined, doc: src ? src.clone() : fragmentFromMarkdown(it.text) };
      }
      if (it.type === "doc") {
        const src = s.docs.get(it.docId);
        if (!src) continue;
        // 剪下的：同一份搬過來；還在某個白板上的：複製一份
        if (docInUse(s, it.docId)) {
          const copy = new Y.Map<unknown>();
          copy.set("body", (src.get("body") as Y.XmlFragment).clone());
          for (const k of ["title", "page"]) if (src.get(k) !== undefined) copy.set(k, src.get(k));
          copy.set("createdAt", now());
          copy.set("updatedAt", now());
          const docId = uid();
          s.docs.set(docId, copy);
          extra = { docId };
        }
      }
      if (it.type === "table") extra = copyOf(s, clip.sourceBoard, it);
      if (it.type === "card") {
        const dbId = it.dbId && dbMap.has(it.dbId) ? dbMap.get(it.dbId) : (into ?? undefined);
        extra = { ...extra, dbId, dbOrder: dbId ? (inDb(it) && dbMap.has(it.dbId!) ? it.dbOrder : Date.now() + created.length) : undefined };
        if (dbId && into) extra = { ...extra, mindParent: undefined };
        // 屬性的值：資料庫一起貼上的換成新的屬性；貼回同一個資料庫的照抄
        const src = s.cards.get(it.cardId)!;
        const dst = s.cards.get((extra.cardId as string) ?? it.cardId)!;
        if (dbId && it.dbId)
          [...src.keys()].forEach((k) => {
            if (!k.startsWith(PROP_KEY)) return;
            const old = k.slice(PROP_KEY.length);
            if (dbMap.has(it.dbId!) && propMap.has(old)) dst.set(PROP_KEY + propMap.get(old), src.get(k));
            else if (dbId === it.dbId && propIdsOf(s, boardId, dbId).includes(old)) dst.set(k, src.get(k));
          });
        if (dbId && !dbMap.has(it.dbId ?? "")) {
          items.set(id, toYMap({ ...it, ...extra, x: it.x + dx, y: it.y + dy, z: ++z }));
          created.push(id);
          continue;
        }
      }
      const zz = it.type === "section" ? it.z : ++z;
      items.set(id, toYMap({ ...it, ...extra, x: it.x + dx, y: it.y + dy, z: zz }));
      // 資料庫裡的卡片跟著資料庫，不另外選取
      if (!(it.type === "card" && extra.dbId)) created.push(id);
    }
    // 心智圖：上層也一起貼上的照樣接著，其他的成為新的心智圖
    for (const it of clip.items) {
      const id = idMap.get(it.id);
      if (id && it.type !== "edge" && it.mindParent && !items.get(id)!.get("dbId")) {
        const up = idMap.get(it.mindParent);
        items.get(id)!.set("mindParent", up && !items.get(up)!.get("dbId") ? up : null);
      }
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
