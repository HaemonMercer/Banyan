// 文獻庫的操作（spec「文獻庫與想法」的「文獻庫」）：內建的資料庫、新增與匯入文獻、書目資料、收藏集、重複與合併。
// 文獻就是文獻庫這個資料庫裡的卡片，書目資料存在卡片的 ref；表格、篩選、檢視都照一般的資料庫。
import * as Y from "yjs";
import { CARD_LINK } from "../editor/cardLink";
import { fragmentFromMarkdown } from "../editor/markdown";
import { cleanTitles, dupReason, makeCitekey, nameKeys, sameName, titleKey, TYPE_GROUPS, TYPE_NAMES, typeFields, yearOf, type AltTitle, type Csl, type CslKey, type DupReason, type RefType } from "../refs/csl";
import { P, REFS_BOARD, REFS_DB } from "../refs/ids";
import { deleteCard, itemsOf, redirectEdges, toYMap, touchBoard, uid } from "./actions";
import { PROP_KEY, UNTRACKED, type Store, type Snapshot } from "./doc";
import type { Card, Color, PropDef } from "./model";

type YMap = Y.Map<unknown>;

// ---------- 內建的文獻庫 ----------

/** 類型的顏色照分組（學術藍、新聞與網路棕、影音紫、表演與藝術粉紅、遊戲與軟體綠、其他灰） */
const GROUP_COLORS: Color[] = ["blue", "brown", "purple", "pink", "green", "gray"];
const TYPE_OPTIONS = TYPE_GROUPS.flatMap((g, i) => g.types.map((t) => ({ id: t, name: TYPE_NAMES[t], color: GROUP_COLORS[i] })));

const BUILTIN: (Omit<PropDef, "order" | "options"> & { options?: PropDef["options"] })[] = [
  { id: P.author, name: "作者", type: "text", locked: true, ref: "author" },
  { id: P.year, name: "年份", type: "number", locked: true, ref: "year", numFormat: { thousands: false } },
  { id: P.type, name: "類型", type: "select", locked: true, ref: "type", options: TYPE_OPTIONS },
  { id: P.source, name: "出處", type: "text", locked: true, ref: "source" },
  { id: P.ident, name: "識別碼", type: "text", locked: true, ref: "ident" },
  { id: P.tags, name: "標籤", type: "multi", locked: true },
  { id: P.coll, name: "收藏集", type: "multi", locked: true },
  { id: P.added, name: "加入時間", type: "created", locked: true },
  {
    id: P.attach,
    name: "附件",
    type: "select",
    locked: true,
    ref: "attach",
    options: [
      { id: "pdf", name: "有 PDF", color: "red" },
      { id: "some", name: "有附件", color: "gray" },
    ],
  },
  { id: P.names, name: "其他名字", type: "text", locked: true, ref: "names" },
];

/** 文獻庫還沒建立 */
export const hasRefs = (s: Store) => itemsOf(s, REFS_BOARD)?.get(REFS_DB)?.get("type") === "database";

/**
 * 建立內建的文獻庫；已經有就只補上缺的內建屬性。不進復原紀錄。
 * 用固定的 id，兩台裝置同時建立時合併成同一份。
 */
export function ensureRefs(s: Store) {
  if (s.readOnly) return;
  const missing = () => {
    const db = itemsOf(s, REFS_BOARD)?.get(REFS_DB);
    const props = db?.get("props") as Y.Map<unknown> | undefined;
    return !db || !props || BUILTIN.some((p) => !props.has(p.id)) || staleTypes(props);
  };
  // 類型清單變了（spec「更多類型」）：換掉「類型」屬性的選項
  const staleTypes = (props: Y.Map<unknown>) => {
    const t = props.get(P.type) as PropDef | undefined;
    return !!t && (t.options ?? []).map((o) => `${o.id}:${o.name}:${o.color}`).join() !== TYPE_OPTIONS.map((o) => `${o.id}:${o.name}:${o.color}`).join();
  };
  if (missing()) build();
  repair(s);

  function build() {
    s.run(() => {
      let board = s.boards.get(REFS_BOARD);
      if (!board) s.boards.set(REFS_BOARD, (board = toYMap({ parent: "loose:", items: new Y.Map() })));
      let items = board.get("items") as Y.Map<YMap> | undefined;
      if (!items) board.set("items", (items = new Y.Map()));
      let db = items.get(REFS_DB);
      if (!db) {
        const views = new Y.Map<unknown>();
        const table = { name: "表格", kind: "table", pos: 0, group: null, cols: [P.author, P.year, P.type, P.source, P.added, P.attach], hidden: [P.ident, P.tags, P.coll, P.names], widths: { name: 320, [P.author]: 160, [P.year]: 80, [P.type]: 110, [P.source]: 180, [P.added]: 110, [P.attach]: 72 } };
        views.set("refs-table", toYMap(table));
        views.set("refs-list", toYMap({ name: "清單", kind: "list", pos: 1, group: null, shown: [P.author, P.year] }));
        items.set(REFS_DB, (db = toYMap({ type: "database", title: "文獻庫", x: 0, y: 0, w: 848, h: null, color: "default", z: 1, props: new Y.Map(), views })));
      }
      let props = db.get("props") as Y.Map<unknown> | undefined;
      if (!props) db.set("props", (props = new Y.Map()));
      // 「其他名字」預設不顯示：舊的文獻庫補上這一欄時，表格先藏起來
      if (!props.has(P.names))
        (db.get("views") as Y.Map<YMap> | undefined)?.forEach((v) => {
          const hidden = (v.get("hidden") as string[] | undefined) ?? [];
          if (v.get("kind") === "table" && !hidden.includes(P.names)) v.set("hidden", [...hidden, P.names]);
        });
      BUILTIN.forEach(({ id, ...p }, order) => {
        if (!props!.has(id)) props!.set(id, { options: [], ...p, order });
      });
      if (staleTypes(props)) props.set(P.type, { ...(props.get(P.type) as PropDef), options: TYPE_OPTIONS });
    }, UNTRACKED);
  }
}

/** 補上文獻庫裡缺書目資料的卡片（以前從嵌入白板的文獻庫放進來的，沒有 ref，文獻庫頁看不到）。不進復原紀錄。 */
function repair(s: Store) {
  const items = itemsOf(s, REFS_BOARD);
  if (!items) return;
  const ids: string[] = [];
  items.forEach((it) => {
    const id = it.get("cardId") as string;
    if (it.get("type") === "card" && it.get("dbId") === REFS_DB && s.cards.has(id) && !(s.cards.get(id)!.get("ref") instanceof Y.Map)) ids.push(id);
  });
  if (!ids.length) return;
  const snap = s.getSnapshot();
  s.run(() => ids.forEach((id) => toRef(s.cards.get(id)!, snap.cards[id]?.name)), UNTRACKED);
}

/** 卡片變成文獻：書目資料空白、標題用原本的名字；文獻不能同時是想法（spec 待確認 9） */
function toRef(m: YMap, name: string | undefined) {
  if (!(m.get("ref") instanceof Y.Map)) m.set("ref", refMap({ type: "document", title: name || undefined }));
  m.delete("idea");
}

/** 放進文獻庫的卡片（例如從嵌入白板的文獻庫）都要有書目資料，文獻庫頁才看得到 */
export function asRefs(s: Store, cardIds: string[]) {
  const snap = s.getSnapshot();
  s.transact(() => cardIds.forEach((id) => s.cards.has(id) && toRef(s.cards.get(id)!, snap.cards[id]?.name)));
}

// ---------- 讀 ----------

/** 文獻：文獻庫裡的卡片，照放進來的先後 */
export function refIds(snap: Snapshot): string[] {
  const items = snap.items[REFS_BOARD] ?? {};
  return Object.values(items)
    .flatMap((i) => (i.type === "card" && i.dbId === REFS_DB && snap.cards[i.cardId]?.ref ? [i] : []))
    .sort((a, b) => (a.dbOrder ?? 0) - (b.dbOrder ?? 0))
    .map((i) => i.cardId);
}

/** 文獻的收藏集（收藏集 id） */
export const collsOf = (card: Card | undefined): string[] => {
  const v = card?.props?.[P.coll];
  return Array.isArray(v) ? v : [];
};

/** 收藏集和它所有的下層 */
export function withDescendants(snap: Snapshot, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length && i < 1000; i++)
    for (const c of Object.values(snap.collections)) if (c.parentId === out[i] && !out.includes(c.id)) out.push(c.id);
  return out;
}

/** 所有用過的引用鍵 */
function citekeys(s: Store): Set<string> {
  const out = new Set<string>();
  s.cards.forEach((m) => {
    const k = (m.get("ref") as YMap | undefined)?.get("citation-key");
    if (typeof k === "string") out.add(k);
  });
  return out;
}

// ---------- 新增 ----------

export interface NewRef {
  csl: Csl;
  tags?: string[];
  /** 筆記（Markdown） */
  notes?: string;
  /** 取代哪幾張已經刪掉的文獻：檔案裡的引用才接得回來 */
  merged?: string[];
}

/** 書目資料寫進 Y.Map；值是一般的 JSON（作者是陣列） */
function refMap(c: Csl): YMap {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(c)) if (v !== undefined && v !== "") m.set(k, v);
  return m;
}

/**
 * 新增好幾篇文獻，放進文獻庫（和 collection 這個收藏集）；回傳卡片 id。一次是一步復原。
 */
export function addRefs(s: Store, list: NewRef[], opts: { collection?: string | null } = {}): string[] {
  if (s.readOnly || !list.length) return [];
  ensureRefs(s);
  const ids: string[] = [];
  s.undo.stopCapturing();
  s.transact(() => {
    const items = itemsOf(s, REFS_BOARD)!;
    let order = 0;
    items.forEach((m) => (order = Math.max(order, (m.get("dbOrder") as number) ?? 0)));
    const keys = citekeys(s);
    const tagProp = items.get(REFS_DB)!.get("props") as Y.Map<PropDef>;
    const tagOptions = [...(tagProp.get(P.tags)?.options ?? [])];
    const tagId = (name: string) => {
      const hit = tagOptions.find((o) => o.name.toLowerCase() === name.toLowerCase());
      if (hit) return hit.id;
      const o = { id: uid(), name, color: TAG_COLORS[tagOptions.length % TAG_COLORS.length] };
      tagOptions.push(o);
      return o.id;
    };
    const t = Date.now();
    for (const { csl, tags = [], notes, merged } of list) {
      const id = uid();
      const c = { ...csl };
      if (!c["citation-key"] || keys.has(c["citation-key"])) c["citation-key"] = makeCitekey(c, keys);
      keys.add(c["citation-key"]);
      const m = new Y.Map<unknown>();
      m.set("body", fragmentFromMarkdown(notes ?? ""));
      m.set("createdAt", t);
      m.set("updatedAt", t);
      m.set("ref", refMap(c));
      if (merged) m.set("merged", merged);
      if (opts.collection) m.set(PROP_KEY + P.coll, [opts.collection]);
      const tagIds = [...new Set(tags.map((x) => x.trim()).filter(Boolean).map(tagId))];
      if (tagIds.length) m.set(PROP_KEY + P.tags, tagIds);
      s.cards.set(id, m);
      items.set(uid(), toYMap({ type: "card", cardId: id, x: 0, y: 0, w: 280, h: null, color: "default", z: 0, dbId: REFS_DB, dbOrder: ++order }));
      ids.push(id);
    }
    const def = tagProp.get(P.tags);
    if (def && tagOptions.length !== def.options.length) tagProp.set(P.tags, { ...def, options: tagOptions });
    touchBoard(s, REFS_BOARD);
  });
  s.undo.stopCapturing();
  return ids;
}

const TAG_COLORS: Color[] = ["orange", "blue", "pink", "purple", "green", "yellow", "brown", "red", "gray"];

/** 把卡片庫裡已經有的卡片變成文獻：書目資料空白，標題用原本的名字 */
export function makeRefs(s: Store, cardIds: string[], collection?: string | null) {
  ensureRefs(s);
  s.transact(() => {
    const items = itemsOf(s, REFS_BOARD)!;
    let order = 0;
    items.forEach((m) => (order = Math.max(order, (m.get("dbOrder") as number) ?? 0)));
    const snap = s.getSnapshot();
    for (const id of cardIds) {
      const m = s.cards.get(id);
      if (!m) continue;
      toRef(m, snap.cards[id]?.name);
      if (collection) m.set(PROP_KEY + P.coll, [...new Set([...collsOf(snap.cards[id]), collection])]);
      let inDb = false;
      items.forEach((it) => (inDb ||= it.get("cardId") === id && it.get("dbId") === REFS_DB));
      if (!inDb) items.set(uid(), toYMap({ type: "card", cardId: id, x: 0, y: 0, w: 280, h: null, color: "default", z: 0, dbId: REFS_DB, dbOrder: ++order }));
    }
  });
}

/** 移出文獻庫：書目資料、收藏集、標籤一起刪除，卡片和筆記留著 */
export function unmakeRefs(s: Store, cardIds: string[]) {
  s.undo.stopCapturing();
  s.transact(() => {
    const items = itemsOf(s, REFS_BOARD);
    const rows: string[] = [];
    items?.forEach((m, id) => m.get("dbId") === REFS_DB && cardIds.includes(m.get("cardId") as string) && rows.push(id));
    rows.forEach((id) => items!.delete(id));
    const props = items?.get(REFS_DB)?.get("props") as Y.Map<unknown> | undefined;
    for (const id of cardIds) {
      const m = s.cards.get(id);
      if (!m) continue;
      // 名字原本是書目的標題：寫回內文最前面當標題，名字才不會不見
      const title = ((m.get("ref") as YMap | undefined)?.get("title") as string | undefined)?.trim();
      const body = m.get("body");
      if (title && body instanceof Y.XmlFragment) {
        const h = new Y.XmlElement("heading");
        h.setAttribute("level", 1 as unknown as string);
        const t = new Y.XmlText();
        t.insert(0, title);
        h.insert(0, [t]);
        body.insert(0, [h]);
      }
      m.delete("ref");
      m.delete("notDup");
      m.delete("merged");
      // 附件清單一起拿掉，媒體還在媒體庫
      m.delete("attach");
      // 只在文獻庫填的屬性一起拿掉
      props?.forEach((_, p) => m.delete(PROP_KEY + p));
    }
  });
  s.undo.stopCapturing();
}

// ---------- 書目資料 ----------

/** 改一個欄位；undefined 是清掉 */
export function setRefField<K extends CslKey>(s: Store, cardId: string, key: K, value: Csl[K] | undefined) {
  const m = s.cards.get(cardId)?.get("ref");
  if (!(m instanceof Y.Map)) return;
  const empty = value === undefined || value === "" || (Array.isArray(value) && !value.length);
  if (empty ? !m.has(key) : JSON.stringify(m.get(key)) === JSON.stringify(value)) return;
  s.transact(() => {
    if (empty) m.delete(key);
    else m.set(key, value);
    // 標題改成和某個其他名字一樣：那個名字不用再列
    if (key === "title" && !empty) putTitles(m as YMap, (m.get("titles") as AltTitle[] | undefined) ?? []);
    s.cards.get(cardId)!.set("updatedAt", Date.now());
  });
}

/** 寫進整理過的其他名字；沒有變就不寫 */
function putTitles(m: YMap, list: AltTitle[]) {
  const next = cleanTitles(list, m.get("title") as string | undefined);
  if (JSON.stringify(next) === JSON.stringify(m.get("titles") ?? [])) return;
  if (next.length) m.set("titles", next);
  else m.delete("titles");
}

/** 改其他名字（spec「文獻的多個名字」）：空白的、和標題一樣的、重複的不存；回傳存下來的 */
export function setRefTitles(s: Store, cardId: string, list: AltTitle[]): AltTitle[] {
  const m = s.cards.get(cardId)?.get("ref");
  if (!(m instanceof Y.Map)) return [];
  const next = cleanTitles(list, m.get("title") as string | undefined);
  setRefField(s, cardId, "titles", next);
  return next;
}

/** 設為主要名稱：和標題對調，原本的標題變成沒有標記的其他名字。一步復原 */
export function swapTitle(s: Store, cardId: string, text: string) {
  const m = s.cards.get(cardId)?.get("ref");
  if (!(m instanceof Y.Map)) return;
  const list = (m.get("titles") as AltTitle[] | undefined) ?? [];
  const hit = list.find((t) => sameName(t.text, text));
  if (!hit) return;
  const old = ((m.get("title") as string | undefined) ?? "").trim();
  s.undo.stopCapturing();
  s.transact(() => {
    m.set("title", hit.text);
    putTitles(m as YMap, list.map((t) => (t === hit ? { text: old } : t)));
    s.cards.get(cardId)!.set("updatedAt", Date.now());
  });
  s.undo.stopCapturing();
}

/** 換類型：已填的值都留著（新類型沒有的欄位只是不顯示）；線上影片、Podcast、遊戲另外寫類別 */
export function setRefType(s: Store, cardId: string, kind: RefType) {
  const m = s.cards.get(cardId)?.get("ref");
  if (!(m instanceof Y.Map)) return;
  const next = typeFields(kind, m.toJSON() as Csl);
  if (m.get("type") === next.type && m.get("genre") === next.genre) return;
  s.transact(() => {
    m.set("type", next.type);
    if (next.genre === undefined) m.delete("genre");
    else m.set("genre", next.genre);
    s.cards.get(cardId)!.set("updatedAt", Date.now());
  });
}

/** 換掉整份書目資料（用識別碼查到之後）；引用鍵和沒查到的欄位留著 */
export function fillRef(s: Store, cardId: string, c: Csl) {
  const m = s.cards.get(cardId)?.get("ref");
  if (!(m instanceof Y.Map)) return;
  s.transact(() => {
    for (const [k, v] of Object.entries(c)) if (k !== "citation-key" && k !== "titles" && v !== undefined && v !== "") m.set(k, v);
    // 其他名字合在一起，自己加的不會不見
    putTitles(m as YMap, [...((m.get("titles") as AltTitle[] | undefined) ?? []), ...(c.titles ?? [])]);
    s.cards.get(cardId)!.set("updatedAt", Date.now());
  });
}

// ---------- 收藏集 ----------

export function createCollection(s: Store, name: string, parent: string | null = null): string {
  const id = uid();
  const siblings = Object.values(s.getSnapshot().collections).filter((c) => c.parentId === parent);
  s.undo.stopCapturing();
  s.transact(() => s.collections.set(id, toYMap({ name, parent, order: Math.max(-1, ...siblings.map((c) => c.order)) + 1, createdAt: Date.now() })));
  return id;
}

export function renameCollection(s: Store, id: string, name: string) {
  const m = s.collections.get(id);
  if (m && m.get("name") !== name) s.transact(() => m.set("name", name));
}

/** 換上層、排順序：放在 parent 底下的第 index 個 */
export function moveCollection(s: Store, id: string, parent: string | null, index: number) {
  const snap = s.getSnapshot();
  if (parent && withDescendants(snap, id).includes(parent)) return;
  const list = Object.values(snap.collections)
    .filter((c) => c.parentId === parent && c.id !== id)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    .map((c) => c.id);
  list.splice(Math.max(0, Math.min(index, list.length)), 0, id);
  s.transact(() => {
    s.collections.get(id)?.set("parent", parent);
    list.forEach((c, i) => s.collections.get(c)?.get("order") !== i && s.collections.get(c)?.set("order", i));
  });
}

/** 刪除收藏集和它的下層；裡面的文獻還在，只拿掉歸屬 */
export function deleteCollection(s: Store, id: string) {
  const gone = withDescendants(s.getSnapshot(), id);
  s.undo.stopCapturing();
  s.transact(() => {
    gone.forEach((c) => s.collections.delete(c));
    s.cards.forEach((m) => {
      const v = m.get(PROP_KEY + P.coll);
      if (!Array.isArray(v) || !v.some((c) => gone.includes(c))) return;
      const rest = v.filter((c) => !gone.includes(c));
      if (rest.length) m.set(PROP_KEY + P.coll, rest);
      else m.delete(PROP_KEY + P.coll);
    });
  });
  s.undo.stopCapturing();
}

/** 加進收藏集（不是搬家）；回傳原本不在裡面的篇數 */
export function addToCollection(s: Store, cardIds: string[], coll: string): number {
  let n = 0;
  s.transact(() =>
    cardIds.forEach((id) => {
      const m = s.cards.get(id);
      const v = m?.get(PROP_KEY + P.coll);
      const list = Array.isArray(v) ? (v as string[]) : [];
      if (!m || list.includes(coll)) return;
      m.set(PROP_KEY + P.coll, [...list, coll]);
      n++;
    }),
  );
  return n;
}

/** 從收藏集移出：只拿掉歸屬，不刪除文獻 */
export function removeFromCollection(s: Store, cardIds: string[], coll: string) {
  s.transact(() =>
    cardIds.forEach((id) => {
      const m = s.cards.get(id);
      const v = m?.get(PROP_KEY + P.coll);
      if (!m || !Array.isArray(v) || !v.includes(coll)) return;
      const rest = v.filter((c) => c !== coll);
      if (rest.length) m.set(PROP_KEY + P.coll, rest);
      else m.delete(PROP_KEY + P.coll);
    }),
  );
}

// ---------- 重複 ----------

export interface DupPair {
  a: string;
  b: string;
  reason: DupReason;
}

/** 可能重複的文獻，兩兩成對；先加入的是 a。按過「不是重複」的不列 */
export function duplicates(snap: Snapshot): DupPair[] {
  const ids = refIds(snap);
  const buckets = new Map<string, string[]>();
  const put = (k: string, id: string) => {
    const list = buckets.get(k);
    if (list) list.push(id);
    else buckets.set(k, [id]);
  };
  for (const id of ids) {
    const c = snap.cards[id].ref!;
    if (c.DOI) put(`doi:${c.DOI.toLowerCase()}`, id);
    const isbn = (c.ISBN ?? "").replace(/[^0-9Xx]/g, "").toUpperCase();
    if (isbn) put(`isbn:${isbn}`, id);
    for (const t of nameKeys(c)) put(`title:${t}:${yearOf(c) ?? ""}`, id);
  }
  const seen = new Set<string>();
  const out: DupPair[] = [];
  for (const list of buckets.values()) {
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i], list[j]];
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const ca = snap.cards[a];
        const cb = snap.cards[b];
        if (ca.notDup?.includes(b) || cb.notDup?.includes(a)) continue;
        const reason = dupReason(ca.ref!, cb.ref!);
        if (reason) out.push({ a, b, reason });
      }
  }
  const at = new Map(ids.map((id, i) => [id, i]));
  return out.sort((x, y) => at.get(x.a)! - at.get(y.a)!);
}

/** 「不是重複」：記在兩篇文獻上，會同步 */
export function notDuplicate(s: Store, a: string, b: string) {
  s.transact(() => {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const m = s.cards.get(x);
      const v = m?.get("notDup");
      const list = Array.isArray(v) ? (v as string[]) : [];
      if (m && !list.includes(y)) m.set("notDup", [...list, y]);
    }
  });
}

/**
 * 合併：留下 keep，drop 刪掉。picks 是從 drop 拿過來的欄位。
 * 筆記接在一起；收藏集、標籤、填的值、白板上的位置、連結都改到留下的那一張。
 */
export function mergeRefs(s: Store, keep: string, drop: string, picks: CslKey[]) {
  const km = s.cards.get(keep);
  const dm = s.cards.get(drop);
  if (!km || !dm) return;
  s.undo.stopCapturing();
  s.transact(() => {
    const kr = km.get("ref") as YMap;
    const dr = dm.get("ref") as YMap | undefined;
    const titleOf = (m: YMap | undefined) => (m?.get("title") as string | undefined) ?? "";
    const titlesOf = (m: YMap | undefined) => (m?.get("titles") as AltTitle[] | undefined) ?? [];
    const [names, drNames] = [[titleOf(kr), titleOf(dr)], titlesOf(dr)];
    // 兩篇是靠其他名字認出來的：沒選上的標題也是它的名字，留下來
    const linked = [...titlesOf(kr), ...drNames].some((t) => names.some((n) => titleKey(n) === titleKey(t.text)));
    for (const k of picks) {
      if (k === "titles") continue;
      const v = dr?.get(k);
      if (v === undefined) kr.delete(k);
      else kr.set(k, v);
    }
    // 其他名字合在一起
    putTitles(kr, [...titlesOf(kr), ...drNames, ...(linked ? names.map((text) => ({ text })) : [])]);
    // 筆記接在後面
    const kb = km.get("body");
    const db = dm.get("body");
    if (kb instanceof Y.XmlFragment && db instanceof Y.XmlFragment) {
      const extra = db.toArray().filter((n) => !(n instanceof Y.XmlElement && n.nodeName === "paragraph" && n.length === 0));
      if (extra.length) kb.insert(kb.length, extra.map((n) => (n as Y.XmlElement | Y.XmlText).clone()));
    }
    // 填的值：多選、關係合在一起；其他留下的那一張沒填才拿過來
    dm.forEach((v, k) => {
      if (!k.startsWith(PROP_KEY)) return;
      const cur = km.get(k);
      if (cur === undefined) km.set(k, v);
      else if (Array.isArray(cur) && Array.isArray(v)) km.set(k, [...new Set([...cur, ...v])]);
    });
    // 附件合在一起：留下的那篇在前，重複的只留一份
    const da = dm.get("attach");
    if (da instanceof Y.Array && da.length) {
      const have = new Set(attachOf(km));
      const extra = [...new Set(da.toArray() as string[])].filter((x) => !have.has(x));
      if (extra.length) attachArr(km).push(extra);
    }
    const nd = [...new Set([...((km.get("notDup") as string[] | undefined) ?? []), ...((dm.get("notDup") as string[] | undefined) ?? [])])].filter((x) => x !== keep && x !== drop);
    if (nd.length) km.set("notDup", nd);
    else km.delete("notDup");
    // 檔案裡的引用記的是卡片 id：記下來才找得到留下的這一張
    km.set("merged", [...new Set([...((km.get("merged") as string[] | undefined) ?? []), ...((dm.get("merged") as string[] | undefined) ?? []), drop])]);
    // 白板上的位置：那個白板已經有留下的那一張就把線接過去，沒有就換成留下的那一張
    s.boards.forEach((_, bid) => {
      const items = itemsOf(s, bid);
      if (!items) return;
      const mine = new Map<string, string>();
      items.forEach((m, id) => m.get("type") === "card" && m.get("cardId") === keep && mine.set((m.get("dbId") as string) ?? "", id));
      items.forEach((m, id) => {
        if (m.get("type") !== "card" || m.get("cardId") !== drop) return;
        const there = mine.get((m.get("dbId") as string) ?? "");
        if (there) {
          redirectEdges(s, bid, id, there);
          items.delete(id);
        } else m.set("cardId", keep);
      });
    });
    // 別張卡片裡連到它的 @ 連結
    s.cards.forEach((m) => relink(m.get("body"), drop, keep));
    s.boards.forEach((_, bid) => itemsOf(s, bid)?.forEach((m) => relink(m.get("doc"), drop, keep)));
    km.set("updatedAt", Date.now());
    deleteCard(s, drop);
  });
  s.undo.stopCapturing();
}

function relink(frag: unknown, from: string, to: string) {
  if (!(frag instanceof Y.XmlFragment) && !(frag instanceof Y.XmlElement)) return;
  for (const c of frag.toArray()) {
    if (!(c instanceof Y.XmlElement)) continue;
    if (c.nodeName === CARD_LINK && c.getAttribute("id") === from) c.setAttribute("id", to);
    else relink(c, from, to);
  }
}

/** 整份書目資料（合併時顯示用） */
export const refOf = (snap: Snapshot, id: string): Csl | undefined => snap.cards[id]?.ref;

// ---------- 附件（spec「文獻的附件」） ----------

/** 卡片的附件清單（媒體 id） */
function attachOf(m: YMap): string[] {
  const a = m.get("attach");
  return a instanceof Y.Array ? (a.toArray() as string[]) : [];
}

function attachArr(m: YMap): Y.Array<string> {
  const a = m.get("attach");
  if (a instanceof Y.Array) return a as Y.Array<string>;
  const n = new Y.Array<string>();
  m.set("attach", n);
  return n;
}

/** 附上媒體（接在最後，或放在 index）；已經附過的跳過。回傳新附上的數量 */
export function addAttachments(s: Store, cardId: string, mediaIds: string[], index?: number): number {
  const m = s.cards.get(cardId);
  if (!m || !(m.get("ref") instanceof Y.Map) || s.readOnly) return 0;
  const have = new Set(attachOf(m));
  const add = [...new Set(mediaIds)].filter((id) => id && !have.has(id));
  if (!add.length) return 0;
  s.transact(() => {
    const a = attachArr(m);
    a.insert(Math.max(0, Math.min(index ?? a.length, a.length)), add);
    m.set("updatedAt", Date.now());
  });
  return add.length;
}

/** 從這篇移除（媒體留在媒體庫） */
export function removeAttachment(s: Store, cardId: string, mediaId: string) {
  const m = s.cards.get(cardId);
  const a = m?.get("attach");
  if (!m || !(a instanceof Y.Array)) return;
  const list = a.toArray() as string[];
  if (!list.includes(mediaId)) return;
  s.transact(() => {
    for (let i = list.length - 1; i >= 0; i--) if (list[i] === mediaId) a.delete(i, 1);
    if (!a.length) m.delete("attach");
    m.set("updatedAt", Date.now());
  });
}

/** 調順序：把 mediaId 移到 to（移動前的位置算法：放在原本第 to 個的前面；to 等於長度是最後） */
export function moveAttachment(s: Store, cardId: string, mediaId: string, to: number) {
  const m = s.cards.get(cardId);
  const a = m?.get("attach");
  if (!m || !(a instanceof Y.Array)) return;
  const list = a.toArray() as string[];
  const from = list.indexOf(mediaId);
  if (from < 0) return;
  const at = to > from ? to - 1 : to;
  if (at === from) return;
  s.transact(() => {
    a.delete(from, 1);
    a.insert(Math.max(0, Math.min(at, a.length)), [mediaId]);
  });
}
