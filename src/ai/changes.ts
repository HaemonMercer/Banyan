// AI 改了什麼（spec「伺服器的 MCP 第三批起」的「技術做法」）：比對一次工具呼叫前後的資料，
// 記下每個有變的欄位的位置、修改前、修改後。白板、資料庫、文獻、媒體、文件都用這一套，
// 還原時只改 AI 改過的欄位，別人同時改的其他東西不會被蓋掉。
import type { JSONContent } from "@tiptap/core";
import * as Y from "yjs";
import { docSchema, fragmentFromJSON, fragmentToJSON, schema } from "../editor/markdown";
import { childrenOf, deleteBoard, deleteCard, itemsOf, moveBoard, orphanMind, purgeValues, removeItems } from "../store/actions";
import { isLoose, PROP_KEY, Store } from "../store/doc";
import { deleteMedia } from "../store/media";
import { ROOT_NAMES, type RootName } from "../store/parts";
import { deleteCollection } from "../store/refs";
import { encode, stable, writeBody } from "../store/versions";

/** 一個欄位的修改。b 沒有：原本沒有這個欄位；a 沒有：被拿掉了 */
export interface Change {
  /** 位置：[根, id, …鍵]，例如 ["boards", 白板, "items", 物件, "x"] */
  p: string[];
  b?: unknown;
  a?: unknown;
  undone?: number;
}

type YMap = Y.Map<unknown>;
const isMap = (v: unknown): v is YMap => v instanceof Y.Map;
const same = (a: unknown, b: unknown) => stable(a) === stable(b);
/** 修改時間每次都變，不算修改 */
const skip = (path: string[], key: string) => key === "updatedAt" && path.length === 2;
export const keyOf = (p: string[]) => p.join("/");
const startsWith = (p: string[], head: string[]) => head.length <= p.length && head.every((x, i) => p[i] === x);
const enc = (v: unknown) => (v === undefined ? undefined : encode(v));

function at(s: Store, p: string[]): unknown {
  let v: unknown = s[p[0] as RootName].get(p[1]);
  for (const k of p.slice(2)) {
    if (!isMap(v)) return undefined;
    v = v.get(k);
  }
  return v;
}
/** 這個位置現在的內容（JSON） */
export const valueAt = (s: Store, p: string[]) => enc(at(s, p));

/** 整個物件的內容拿掉修改時間，比較用 */
function bare(p: string[], v: unknown): unknown {
  const m = (v as { $map?: Record<string, unknown> } | undefined)?.$map;
  if (p.length !== 2 || !m) return v;
  const { updatedAt: _, ...rest } = m;
  return { $map: rest };
}

/** 記錄一次呼叫：建立時記住現在的樣子，collect 回傳從那時到現在變了什麼 */
export class Tracker {
  private base: Store;
  private hit = new Map<string, string[]>();
  private off: () => void;

  constructor(private s: Store) {
    this.base = new Store();
    for (const key of s.partList()) {
      const d = key === "" ? this.base.doc : this.base.addPart(key, new Y.Doc());
      Y.applyUpdate(d, Y.encodeStateAsUpdate(s.part(key)!));
    }
    this.off = s.onTransaction((tx) =>
      tx.changed.forEach((keys, type) => {
        const path: string[] = [];
        let t = type as Y.AbstractType<unknown>;
        while (t._item) {
          if (t._item.parentSub !== null) path.unshift(t._item.parentSub);
          t = t._item.parent as Y.AbstractType<unknown>;
        }
        const root = ROOT_NAMES.find((n) => s[n].owns(t));
        if (!root) return;
        for (const k of keys) {
          const full = [root, ...path, ...(k === null ? [] : [k])];
          if (full.length < 2) continue;
          // 白板很大：只看改到的那個物件；其他的整個看
          const p = full.slice(0, root === "boards" ? (full[2] === "items" ? 4 : 3) : 2);
          this.hit.set(keyOf(p), p);
        }
      }),
    );
  }

  collect(): Change[] {
    this.off();
    const out: Change[] = [];
    const paths = [...this.hit.values()].sort((a, b) => a.length - b.length);
    const done: string[][] = [];
    for (const p of paths) {
      if (done.some((d) => startsWith(p, d))) continue;
      // 上層整個新增或刪除：記整個上層
      let q = p;
      for (let n = 2; n < p.length; n++) {
        const head = p.slice(0, n);
        if (at(this.base, head) === undefined || at(this.s, head) === undefined) {
          q = head;
          break;
        }
      }
      if (q !== p && done.some((d) => startsWith(q, d))) continue;
      done.push(q);
      if (p.length === 3 && skip(p.slice(0, 2), p[2])) continue;
      diff(q, at(this.base, q), at(this.s, q), out);
    }
    return out;
  }
}

function diff(p: string[], b: unknown, a: unknown, out: Change[]) {
  if (isMap(b) && isMap(a)) {
    for (const k of new Set([...b.keys(), ...a.keys()])) if (!skip(p, k)) diff([...p, k], b.get(k), a.get(k), out);
    return;
  }
  const [x, y] = [enc(b), enc(a)];
  if (!same(x, y)) out.push({ p, ...(x !== undefined && { b: x }), ...(y !== undefined && { a: y }) });
}

/** 在 JSON 裡改一個位置；回傳新的 */
function setIn(v: unknown, keys: string[], x: unknown): unknown {
  if (!keys.length) return x;
  const m = (v as { $map?: Record<string, unknown> } | undefined)?.$map;
  if (!m) return v;
  const next = { ...m };
  const r = setIn(next[keys[0]], keys.slice(1), x);
  if (r === undefined) delete next[keys[0]];
  else next[keys[0]] = r;
  return { $map: next };
}

/** 同一批的好幾次呼叫合在一起：修改前是第一次的，修改後是最後一次的 */
export function mergeChanges(list: Change[], more: Change[]): Change[] {
  let out = list.map((c) => ({ ...c }));
  const put = (c: Change, k: "a" | "b", v: unknown) => (v === undefined ? delete c[k] : (c[k] = v));
  for (const c of more) {
    const up = out.find((o) => startsWith(c.p, o.p));
    if (up) {
      put(up, "a", setIn(up.a, c.p.slice(up.p.length), c.a));
      continue;
    }
    const n = { ...c };
    // 先改了裡面的欄位，後來整個刪掉：修改前要退回第一次改之前
    const inside = out.filter((o) => startsWith(o.p, c.p));
    for (const o of inside) put(n, "b", setIn(n.b, o.p.slice(c.p.length), o.b));
    out = out.filter((o) => !inside.includes(o));
    out.push(n);
  }
  return out.filter((c) => !same(c.a, c.b));
}

// ---------- 還原 ----------

/** 這些修改之後又被改過的：回傳最外層的位置（哪張卡片、哪個物件） */
export function changedLater(s: Store, list: Change[]): string[][] {
  const out = new Map<string, string[]>();
  for (const c of list) {
    if (c.undone) continue;
    const now = valueAt(s, c.p);
    // 已經不在的在還原時略過；刪掉的又自己回來了，不用還原
    if (now === undefined || c.a === undefined) continue;
    if (same(bare(c.p, now), bare(c.p, c.a))) continue;
    const p = c.p.slice(0, c.p[0] === "boards" && c.p[2] === "items" ? 4 : 2);
    out.set(keyOf(p), p);
  }
  return [...out.values()];
}

const isDocPath = (s: Store, p: string[]) => p[0] === "docs" || (p[0] === "templates" && s.templates.get(p[1])?.get("kind") === "doc");

/** JSON 變回 Yjs；文件的內容有章，用文件的格式 */
function build(v: unknown, as: typeof schema): unknown {
  if (!v || typeof v !== "object") return v;
  const o = v as { $map?: Record<string, unknown>; $xml?: JSONContent; $arr?: unknown[] };
  if (o.$map) {
    const m = new Y.Map<unknown>();
    for (const [k, x] of Object.entries(o.$map)) if (x !== undefined) m.set(k, build(x, o.$map.kind === "doc" ? docSchema : as));
    return m;
  }
  if (o.$xml) return fragmentFromJSON(o.$xml, as);
  if (o.$arr) {
    const a = new Y.Array<unknown>();
    a.insert(0, o.$arr.map((x) => build(x, as)));
    return a;
  }
  return v;
}

/** 還原的先後：先有卡片、文件、媒體，白板上的物件才放得回去 */
const rank = (p: string[]) => (p[0] === "boards" ? p.length : 0);

/** 還原這些修改；回傳因為已經不在而略過的位置 */
export function revert(s: Store, list: Change[]): string[][] {
  const todo = list.filter((c) => !c.undone);
  const missed: string[][] = [];
  const made = new Set(todo.filter((c) => c.b === undefined && c.p.length === 2).map((c) => keyOf(c.p)));
  s.transact(() => {
    const back = todo.filter((c) => !(c.b === undefined && whole(c.p))).sort((x, y) => rank(x.p) - rank(y.p));
    const late: (() => void)[] = [];
    for (const c of back) {
      const as = isDocPath(s, c.p) ? docSchema : schema;
      if (c.p.length === 2) {
        // 整個刪掉的放回來；已經自己放回來的不動
        if (!s[c.p[0] as RootName].has(c.p[1])) s[c.p[0] as RootName].set(c.p[1], build(c.b, as) as YMap);
        continue;
      }
      const key = c.p[c.p.length - 1];
      const box = at(s, c.p.slice(0, -1));
      if (!isMap(box)) {
        missed.push(c.p);
        continue;
      }
      const now = box.get(key);
      if (c.b !== undefined && now !== undefined && isProp(c.p)) {
        late.push(() => box.set(key, withUsed(s, key, c.b as Def, now as Def)));
      } else if (c.b === undefined) {
        if (c.p[0] === "boards" && c.p[4] === "props") purgeValues(s, [key]);
        box.delete(key);
      } else if (now instanceof Y.XmlFragment && (c.b as { $xml?: JSONContent }).$xml) {
        if (!same(fragmentToJSON(now), (c.b as { $xml: JSONContent }).$xml)) writeBody(now, (c.b as { $xml: JSONContent }).$xml, as);
      } else if (!(whole(c.p) && now !== undefined)) box.set(key, build(c.b, as));
    }
    // AI 新增的最後才拿掉，這時別的東西都已經不在裡面
    for (const c of todo) if (c.b === undefined && c.p.length === 4) dropItem(s, c.p[1], c.p[3]);
    for (const c of todo) if (c.b === undefined && c.p.length === 2) dropWhole(s, c.p, made);
    // 欄位的選項：格子都還原了之後才看得出哪些還有人用
    late.forEach((f) => f());
    repair(s, todo);
    const now = Date.now();
    for (const c of todo) {
      const m = ["cards", "docs", "boards", "templates"].includes(c.p[0]) ? (s[c.p[0] as RootName].get(c.p[1]) as YMap | undefined) : undefined;
      m?.set("updatedAt", now);
    }
  });
  return missed;
}

type Def = { options?: { id: string }[] };
/** 資料庫的一個欄位 */
const isProp = (p: string[]) => p[0] === "boards" && p.length === 6 && p[4] === "props";
/** 欄位還原成原本的樣子，但 AI 加的選項如果別人已經在用就留著 */
function withUsed(s: Store, prop: string, was: Def, now: Def): Def {
  const had = new Set((was.options ?? []).map((o) => o.id));
  const extra = (now.options ?? []).filter((o) => {
    if (had.has(o.id)) return false;
    for (const c of s.cards.values()) {
      const v = c.get(PROP_KEY + prop);
      if (v === o.id || (Array.isArray(v) && v.includes(o.id))) return true;
    }
    return false;
  });
  return extra.length ? { ...was, options: [...(was.options ?? []), ...extra] } : was;
}

/** 一整個東西：最外層的一筆，或白板上的一個物件 */
const whole = (p: string[]) => p.length === 2 || (p.length === 4 && p[0] === "boards" && p[2] === "items");

function dropItem(s: Store, board: string, id: string) {
  const m = itemsOf(s, board)?.get(id);
  if (!m) return;
  // 使用者的東西可能接在 AI 的節點底下：先接到上一層，不一起刪掉
  orphanMind(s, board, [id]);
  removeItems(s, board, [id]);
}

function dropWhole(s: Store, p: string[], made: Set<string>) {
  const [root, id] = p as [RootName, string];
  if (!s[root].has(id)) return;
  if (root === "cards") deleteCard(s, id);
  else if (root === "boards") {
    // 使用者後來放進來的子白板移到上一層，不一起刪掉
    const up = (s.boards.get(id)!.get("parent") as string | null | undefined) ?? null;
    for (const k of childrenOf(s, id)) if (!made.has(keyOf(["boards", k]))) moveBoard(s, k, up);
    deleteBoard(s, id);
  } else if (root === "media") deleteMedia(s, [id]);
  else if (root === "collections") deleteCollection(s, id);
  else s[root].delete(id);
}

/** 放回來的東西如果連到已經不在的，拿掉那個連結（例如上層白板也刪了，就放到最上層） */
function repair(s: Store, list: Change[]) {
  const boards = new Set(list.filter((c) => c.p[0] === "boards").map((c) => c.p[1]));
  for (const b of boards) {
    const m = s.boards.get(b);
    const items = itemsOf(s, b);
    if (!m || !items) continue;
    const parent = m.get("parent") as string | null;
    if (parent && !isLoose(parent) && !s.boards.has(parent)) m.set("parent", null);
    const dead = [...items].filter(([, it]) => {
      const t = it.get("type");
      return (t === "card" && !s.cards.has(it.get("cardId") as string)) || (t === "doc" && !s.docs.has(it.get("docId") as string)) || (t === "board" && !s.boards.has(it.get("boardId") as string));
    });
    for (const [k] of dead) items.delete(k);
    for (const [k, it] of [...items]) {
      if (it.get("type") === "edge") {
        if (!items.has(it.get("from") as string) || !items.has(it.get("to") as string)) items.delete(k);
        continue;
      }
      if (it.get("dbId") && !items.has(it.get("dbId") as string)) it.delete("dbId");
      if (it.get("mindParent") && !items.has(it.get("mindParent") as string)) it.set("mindParent", null);
    }
  }
}
