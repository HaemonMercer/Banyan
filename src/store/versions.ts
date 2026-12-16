// 一張卡片、一份文件、一個白板某個時候的樣子（spec「本地歷史」）：取出成一般的 JSON，再寫回 Yjs。
// 歷史（history.ts）和模板（templates.ts）共用。
import type { JSONContent } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { cardOutline, docSchema, fragmentFromJSON, fragmentToJSON, schema } from "../editor/markdown";
import type { Csl } from "../refs/csl";
import { REFS_BOARD, REFS_DB } from "../refs/ids";
import { childrenOf, createBoard, ENTRY, itemsOf, maxZ, removeItems, toYMap, touchBoard, uid } from "./actions";
import { PROP_KEY, type Store } from "./doc";
import type { PropDef, PropValue } from "./model";
import { toPage, type PageSetup } from "./paper";
import { ensureRefs, makeRefs } from "./refs";

export type Kind = "card" | "doc" | "board";

export interface CardData {
  body: JSONContent;
  createdAt: number;
  idea?: true;
  ref?: Csl;
  attach?: string[];
  notDup?: string[];
  props: Record<string, PropValue>;
}
export interface DocData {
  title: string;
  body: JSONContent;
  page: PageSetup;
  createdAt: number;
}
/** 物件的欄位；裡面的 Yjs 型別換成 { $map }、{ $xml }、{ $arr } */
export type ItemData = Record<string, unknown>;
export interface BoardData {
  title: string;
  createdAt: number;
  items: Record<string, ItemData>;
  /** 刪除白板時：上面的資料庫裡填的值（卡片 → 屬性 → 值），刪除會把它們從卡片上拿掉 */
  values?: Record<string, Record<string, PropValue>>;
}
export type Data = CardData | DocData | BoardData;

/** 原本在哪裡：文件在哪個白板的哪個物件；白板的上層、順序、入口的位置 */
export interface From {
  boardId?: string;
  itemId?: string;
  item?: ItemData;
  parent?: string | null;
  order?: number;
  entry?: { x: number; y: number };
}

// ---------- 取出 ----------

export function encode(v: unknown): unknown {
  if (v instanceof Y.Map) {
    const out: Record<string, unknown> = {};
    v.forEach((x, k) => (out[k] = encode(x)));
    return { $map: out };
  }
  if (v instanceof Y.XmlFragment) return { $xml: fragmentToJSON(v) };
  if (v instanceof Y.Array) return { $arr: v.toArray().map(encode) };
  if (v instanceof Y.Text) return v.toString();
  return v;
}

export function decode(v: unknown): unknown {
  if (!v || typeof v !== "object") return v;
  const o = v as { $map?: Record<string, unknown>; $xml?: JSONContent; $arr?: unknown[] };
  if (o.$map) {
    const m = new Y.Map<unknown>();
    for (const [k, x] of Object.entries(o.$map)) m.set(k, decode(x));
    return m;
  }
  if (o.$xml) return fragmentFromJSON(o.$xml);
  if (o.$arr) {
    const a = new Y.Array<unknown>();
    a.insert(0, o.$arr.map(decode));
    return a;
  }
  return v;
}

export function encodeItem(m: Y.Map<unknown>): ItemData {
  const out: ItemData = {};
  m.forEach((v, k) => (out[k] = encode(v)));
  return out;
}
export function decodeItem(d: ItemData): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(d)) if (v !== undefined) m.set(k, decode(v));
  // 互動畫布的程式記成純文字，放回去時要能一起編輯
  if (d.type === "sketch") m.set("code", new Y.Text(String(d.code ?? "")));
  return m;
}

/** 轉成文字，鍵照字母順序：內容一樣，結果就一樣 */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => stable(x === undefined ? null : x)).join()}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join()}}`;
  return JSON.stringify(v) ?? "null";
}

export function captureCard(s: Store, id: string): CardData | null {
  const m = s.cards.get(id);
  const body = m?.get("body");
  if (!m || !(body instanceof Y.XmlFragment)) return null;
  const ref = m.get("ref");
  const attach = m.get("attach");
  const notDup = m.get("notDup");
  const props: Record<string, PropValue> = {};
  m.forEach((v, k) => k.startsWith(PROP_KEY) && (props[k.slice(PROP_KEY.length)] = v as PropValue));
  return {
    body: fragmentToJSON(body),
    createdAt: (m.get("createdAt") as number) ?? 0,
    ...(m.get("idea") === true && { idea: true as const }),
    ...(ref instanceof Y.Map && { ref: ref.toJSON() as Csl }),
    ...(attach instanceof Y.Array && attach.length && { attach: attach.toArray() as string[] }),
    ...(Array.isArray(notDup) && notDup.length && { notDup: notDup as string[] }),
    props,
  };
}

export function captureDoc(s: Store, id: string): DocData | null {
  const m = s.docs.get(id);
  const body = m?.get("body");
  if (!m || !(body instanceof Y.XmlFragment)) return null;
  return { title: (m.get("title") as string | undefined) ?? "", body: fragmentToJSON(body), page: toPage(m.get("page")), createdAt: (m.get("createdAt") as number) ?? 0 };
}

export function captureBoard(s: Store, id: string, withValues = false): BoardData | null {
  const m = s.boards.get(id);
  const items = itemsOf(s, id);
  if (!m || !items) return null;
  const out: BoardData = { title: (m.get("title") as string) ?? "", createdAt: (m.get("createdAt") as number) ?? 0, items: {} };
  items.forEach((im, iid) => (out.items[iid] = encodeItem(im)));
  if (withValues) {
    const props = new Set<string>();
    items.forEach((im) => im.get("type") === "database" && !im.get("source") && (im.get("props") as Y.Map<unknown> | undefined)?.forEach((_, p) => props.add(p)));
    const values: BoardData["values"] = {};
    if (props.size)
      s.cards.forEach((c, cid) => {
        for (const p of props) if (c.has(PROP_KEY + p)) (values[cid] ??= {})[p] = c.get(PROP_KEY + p) as PropValue;
      });
    if (Object.keys(values).length) out.values = values;
  }
  return out;
}

export const capture = (s: Store, kind: Kind, id: string, deleting = false): Data | null =>
  kind === "card" ? captureCard(s, id) : kind === "doc" ? captureDoc(s, id) : captureBoard(s, id, deleting);

export const exists = (s: Store, kind: Kind, id: string) => (kind === "card" ? s.cards : kind === "doc" ? s.docs : s.boards).has(id);

/** 現在的名字；沒有名字是空字串 */
export function nameOf(s: Store, kind: Kind, id: string): string {
  if (kind !== "card") return ((kind === "doc" ? s.docs : s.boards).get(id)?.get("title") as string | undefined) ?? "";
  const m = s.cards.get(id);
  const ref = m?.get("ref");
  if (ref instanceof Y.Map) return ((ref.get("title") as string | undefined) ?? "").trim();
  const body = m?.get("body");
  return body instanceof Y.XmlFragment ? cardOutline(body).name : "";
}

/** 現在放在哪裡（卡片不記） */
export function whereIs(s: Store, kind: Kind, id: string): From | undefined {
  if (kind === "card") return undefined;
  if (kind === "doc") {
    for (const boardId of s.boards.keys())
      for (const [itemId, m] of itemsOf(s, boardId) ?? []) if (m.get("type") === "doc" && m.get("docId") === id) return { boardId, itemId, item: encodeItem(m) };
    return undefined;
  }
  const m = s.boards.get(id);
  if (!m) return undefined;
  const parent = (m.get("parent") as string | null | undefined) ?? null;
  const out: From = { parent, order: (m.get("order") as number) ?? 0 };
  if (parent) itemsOf(s, parent)?.forEach((e) => e.get("type") === "board" && e.get("boardId") === id && (out.entry = { x: e.get("x") as number, y: e.get("y") as number }));
  return out;
}

const hasText = (n: JSONContent): boolean => !!n.text?.trim() || !["doc", "chapter", "paragraph", "heading", "bulletList", "orderedList", "listItem", "taskList", "taskItem", "blockquote", "codeBlock", "text", "hardBreak", "pageBreak"].includes(n.type ?? "") || !!n.content?.some(hasText);
/** 沒有寫東西 */
export function isEmpty(kind: Kind, d: Data): boolean {
  if (kind === "board") return !Object.keys((d as BoardData).items).length && !(d as BoardData).title;
  return !hasText((d as CardData | DocData).body) && !(d as CardData).ref && !(d as DocData).title;
}

// ---------- 寫回 ----------

/** 內容換成這一份：沒變的區塊不動，別人的游標才不會跑掉 */
function writeBody(frag: Y.XmlFragment, json: JSONContent, as = schema) {
  prosemirrorJSONToYXmlFragment(as, json, frag);
  if (stable(fragmentToJSON(frag)) === stable(json)) return;
  if (frag.length) frag.delete(0, frag.length);
  prosemirrorJSONToYXmlFragment(as, json, frag);
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b);

/** 還在的屬性和選項才留著；不能用的是 undefined */
function validValue(s: Store, defs: Map<string, PropDef>, id: string, v: PropValue): PropValue | undefined {
  const def = defs.get(id);
  if (!def) return undefined;
  if (def.type !== "select" && def.type !== "multi") return v;
  const ok = (o: string) => (id === "ref-coll" ? s.collections.has(o) : (def.options ?? []).some((x) => x.id === o));
  if (Array.isArray(v)) {
    const list = v.filter(ok);
    return list.length ? list : undefined;
  }
  return typeof v === "string" && ok(v) ? v : undefined;
}

function propDefs(s: Store): Map<string, PropDef> {
  const out = new Map<string, PropDef>();
  s.boards.forEach((_, b) =>
    itemsOf(s, b)?.forEach((m) => {
      if (m.get("type") === "database" && !m.get("source")) (m.get("props") as Y.Map<PropDef> | undefined)?.forEach((p, id) => out.set(id, p));
    }),
  );
  return out;
}

/** 一張卡片換成這個樣子；已經刪掉的重新建立（同一個 id） */
export function restoreCard(s: Store, id: string, d: CardData) {
  if (s.readOnly) return;
  if (d.ref) ensureRefs(s);
  s.transact(() => {
    let m = s.cards.get(id);
    if (!m) {
      m = new Y.Map<unknown>();
      m.set("body", fragmentFromJSON(d.body));
      m.set("createdAt", d.createdAt || Date.now());
      s.cards.set(id, m);
    } else writeBody(m.get("body") as Y.XmlFragment, d.body);
    const put = (k: string, now: unknown, v: unknown, make: () => unknown) => {
      if (v === undefined) return void (m!.has(k) && m!.delete(k));
      if (!same(now, v)) m!.set(k, make());
    };
    const ref = m.get("ref");
    const attach = m.get("attach");
    put("ref", ref instanceof Y.Map ? ref.toJSON() : undefined, d.ref, () => toYMap({ ...d.ref }));
    put("attach", attach instanceof Y.Array ? attach.toArray() : undefined, d.attach, () => Y.Array.from(d.attach!));
    put("notDup", m.get("notDup"), d.notDup, () => d.notDup);
    put("idea", m.get("idea"), d.ref ? undefined : d.idea, () => true);
    const defs = propDefs(s);
    const keep = new Map<string, PropValue>();
    for (const [p, v] of Object.entries(d.props)) {
      const ok = validValue(s, defs, p, v);
      if (ok !== undefined) keep.set(p, ok);
    }
    for (const k of [...m.keys()]) if (k.startsWith(PROP_KEY) && !keep.has(k.slice(PROP_KEY.length))) m.delete(k);
    keep.forEach((v, p) => !same(m!.get(PROP_KEY + p), v) && m!.set(PROP_KEY + p, v));
    m.set("updatedAt", Date.now());
    // 文獻要在文獻庫裡；不是文獻的不能留在裡面
    if (d.ref) makeRefs(s, [id]);
    else {
      const rows = itemsOf(s, REFS_BOARD);
      rows?.forEach((r, rid) => r.get("cardId") === id && r.get("dbId") === REFS_DB && rows.delete(rid));
    }
  });
}

function newDoc(s: Store, id: string, d: DocData) {
  const m = new Y.Map<unknown>();
  m.set("body", fragmentFromJSON(d.body, docSchema));
  if (d.title) m.set("title", d.title);
  m.set("page", d.page);
  m.set("createdAt", d.createdAt || Date.now());
  m.set("updatedAt", Date.now());
  s.docs.set(id, m);
}

/** 一份文件換成這個樣子；已經刪掉的放回原本的白板，白板不在了就放進新的白板。回傳在哪個白板 */
export function restoreDoc(s: Store, id: string, d: DocData, from?: From): string | null {
  if (s.readOnly) return null;
  let board: string | null = null;
  s.transact(() => {
    const m = s.docs.get(id);
    if (m) {
      writeBody(m.get("body") as Y.XmlFragment, d.body, docSchema);
      if (((m.get("title") as string | undefined) ?? "") !== d.title) m.set("title", d.title);
      if (!same(toPage(m.get("page")), d.page)) m.set("page", d.page);
      m.set("updatedAt", Date.now());
    } else newDoc(s, id, d);
    const now = whereIs(s, "doc", id);
    if (now) return void (board = now.boardId!);
    const home = from?.boardId && itemsOf(s, from.boardId) ? from.boardId : null;
    board = home ?? createBoard(s, "還原的文件");
    const it: ItemData = { ...(from?.item ?? { type: "doc", w: 320, h: null, color: "default" }), docId: id, z: maxZ(s, board) + 1 };
    if (!home || typeof it.x !== "number") Object.assign(it, { x: 80, y: 80 });
    const itemId = from?.itemId && !itemsOf(s, board)!.has(from.itemId) ? from.itemId : uid();
    itemsOf(s, board)!.set(itemId, decodeItem(it));
    touchBoard(s, board);
  });
  return board;
}

export interface BoardResult {
  /** 已經永久刪除、沒有放回去的卡片有幾張 */
  lost: number;
}

/**
 * 白板換成這個樣子；已經刪掉的重新建立。docs 是一起刪掉的文件。
 * 現在多出來的東西移除（卡片留在卡片庫），子白板的入口留著；連到不在的東西的略過。
 */
export function restoreBoard(s: Store, id: string, d: BoardData, opts: { from?: From; docs?: Record<string, DocData> } = {}): BoardResult {
  const lost = new Set<string>();
  if (s.readOnly) return { lost: 0 };
  s.transact(() => {
    let m = s.boards.get(id);
    if (!m) {
      const parent = opts.from?.parent && s.boards.has(opts.from.parent) ? opts.from.parent : null;
      const last = childrenOf(s, parent).map((b) => (s.boards.get(b)!.get("order") as number) ?? 0);
      m = toYMap({ title: d.title, parent, order: parent === (opts.from?.parent ?? null) ? (opts.from?.order ?? 0) : Math.max(-1, ...last) + 1, createdAt: d.createdAt || Date.now(), items: new Y.Map() });
      s.boards.set(id, m);
      const up = parent && itemsOf(s, parent);
      if (up) {
        up.set(uid(), toYMap({ type: "board", boardId: id, x: opts.from?.entry?.x ?? 80, y: opts.from?.entry?.y ?? 80, ...ENTRY, color: "default", z: maxZ(s, parent) + 1 }));
        touchBoard(s, parent);
      }
    } else if (m.get("title") !== d.title) m.set("title", d.title);
    const items = itemsOf(s, id)!;

    // 現在多出來的：移除；子白板的入口留著
    const extra = [...items.keys()].filter((k) => !(k in d.items) && items.get(k)!.get("type") !== "board");
    if (extra.length) removeItems(s, id, extra);

    const gone = (cid: unknown) => !s.cards.has(cid as string) && !!lost.add(cid as string);
    const skip = (k: string, it: ItemData): boolean => {
      if (it.type === "card") return gone(it.cardId);
      if (it.type === "board") {
        const sub = it.boardId as string;
        if ((s.boards.get(sub)?.get("parent") ?? null) !== id) return true;
        return [...items].some(([x, e]) => x !== k && e.get("type") === "board" && e.get("boardId") === sub);
      }
      if (it.type === "doc") {
        const doc = it.docId as string;
        const at = whereIs(s, "doc", doc);
        if (at && (at.boardId !== id || at.itemId !== k)) return true;
        if (!s.docs.has(doc) && opts.docs?.[doc]) newDoc(s, doc, opts.docs[doc]);
        return !s.docs.has(doc);
      }
      if (it.type === "database" && it.source) {
        const src = it.source as { boardId: string; dbId: string };
        return src.boardId === id ? !(src.dbId in d.items) : !itemsOf(s, src.boardId)?.has(src.dbId);
      }
      return false;
    };
    const put = (k: string, it: ItemData) => {
      const now = items.get(k);
      if (!now) return void items.set(k, decodeItem(it));
      for (const f of [...now.keys()]) if (!(f in it)) now.delete(f);
      for (const [f, v] of Object.entries(it)) if (v !== undefined && !same(encode(now.get(f)), v)) now.set(f, decode(v));
    };
    const edges: [string, ItemData][] = [];
    for (const [k, it] of Object.entries(d.items)) {
      if (it.type === "edge") edges.push([k, it]);
      else if (!skip(k, it)) put(k, it);
      else if (items.has(k) && it.type !== "board") items.delete(k);
    }
    // 放在已經不在的資料庫裡的、接在不在的節點底下的：變回一般的物件
    items.forEach((it) => {
      if (it.get("dbId") && !items.has(it.get("dbId") as string)) it.delete("dbId");
      if (it.get("mindParent") && !items.has(it.get("mindParent") as string)) it.set("mindParent", null);
    });
    for (const [k, it] of edges) {
      if (items.has(it.from as string) && items.has(it.to as string)) put(k, it);
      else if (items.has(k)) items.delete(k);
    }
    // 跟著資料庫一起刪掉的值：現在沒有值的才補回去
    for (const [cid, vs] of Object.entries(d.values ?? {})) {
      const c = s.cards.get(cid);
      if (c) for (const [p, v] of Object.entries(vs)) if (!c.has(PROP_KEY + p)) c.set(PROP_KEY + p, v);
    }
    touchBoard(s, id);
  });
  return { lost: lost.size };
}
