// 文件組件（spec「白板組件：文件與簡報」）的修改操作。
//
// 內容在 docs: Y.Map<文件 id, Y.Map{ title, body, page, createdAt, updatedAt }>，白板物件只存位置和 docId；
// 所以剪下貼到別的白板時內容不用複製。一份內容只有一個物件。
import type { JSONContent } from "@tiptap/core";
import type { Fragment, Node as PMNode } from "@tiptap/pm/model";
import * as Y from "yjs";
import { normalizeChapters } from "../editor/chapters";
import { withNewPage, withoutPage } from "../editor/pages";
import { blocksFromJSON, docFragment, docSchema, fragmentText, fragmentTitle, fragmentToJSON, writeFragment } from "../editor/markdown";
import { addItem, cardBody, createCard, itemsOf, textDoc, uid } from "./actions";
import { UNTRACKED, type Store } from "./doc";
import { buildMind, inMind, kidsOf, mindRoot, mindTree } from "./mind";
import { isBox, type BoxItem, type Rect } from "./model";
import { toPage, type PageSetup, type Row } from "./paper";

/** 摺疊時的寬度 */
export const DOC_W = 320;

/** 文件；文件模板也用同一個全螢幕編輯，所以 id 也可以是模板的 */
export const docMap = (s: Store, id: string) => s.docs.get(id) ?? s.templates.get(id);

export function docBody(s: Store, docId: string): Y.XmlFragment | undefined {
  const b = docMap(s, docId)?.get("body");
  return b instanceof Y.XmlFragment ? b : undefined;
}

/** 放一份文件到白板上，回傳物件的 id */
export function createDoc(s: Store, boardId: string, box: { x: number; y: number; w: number; h: number | null }, content?: JSONContent[]): string {
  const docId = uid();
  let id = "";
  s.transact(() => {
    const m = new Y.Map<unknown>();
    m.set("body", docFragment(content ?? []));
    m.set("createdAt", Date.now());
    m.set("updatedAt", Date.now());
    s.docs.set(docId, m);
    id = addItem(s, boardId, { type: "doc", docId, ...box }).id;
  });
  return id;
}

/** 編輯器改了內容：只更新修改時間，不進復原紀錄 */
export function touchDoc(s: Store, docId: string) {
  if (s.readOnly) return;
  s.doc.transact(() => docMap(s, docId)?.set("updatedAt", Date.now()), UNTRACKED);
}

/** 舊的內容沒有分章節：補上，名字用原本的標題 */
export function ensureChapters(s: Store, docId: string) {
  const b = docBody(s, docId);
  if (!b || s.readOnly) return;
  s.doc.transact(() => {
    const m = docMap(s, docId)!;
    if (m.get("title") === undefined && b.toArray().some((n) => n instanceof Y.XmlElement && n.nodeName !== "chapter")) m.set("title", fragmentTitle(b));
    if (!b.length) b.insert(0, blocksFromJSON([{ type: "heading", attrs: { level: 1 } }]));
    normalizeChapters(b);
  }, UNTRACKED);
}

export function renameDoc(s: Store, docId: string, title: string) {
  s.transact(() => docMap(s, docId)?.set("title", title.trim()));
}

/** 紙張、方向、邊界；整份文件用同一種 */
export function setPage(s: Store, docIds: string[], patch: Partial<PageSetup>) {
  s.transact(() => docIds.forEach((id) => {
    const m = docMap(s, id);
    m?.set("page", { ...toPage(m.get("page")), ...patch });
  }));
}

/** 最後面加一章 */
export function addChapter(s: Store, docId: string) {
  const b = docBody(s, docId);
  if (!b) return;
  s.transact(() => {
    const c = new Y.XmlElement("chapter");
    c.insert(0, blocksFromJSON([{ type: "heading", attrs: { level: 1 } }]));
    b.insert(b.length, [c]);
    docMap(s, docId)!.set("updatedAt", Date.now());
  });
}

/** 把第 from 章搬到第 to 章前面（to 是搬之前的順序） */
export function moveChapter(s: Store, docId: string, from: number, to: number) {
  const b = docBody(s, docId);
  if (!b || to === from || to === from + 1 || from < 0 || from >= b.length) return;
  s.transact(() => {
    const old = b.get(from) as unknown as Y.XmlElement;
    const oldSubs = old.toArray().filter((n) => headingLevel(n) === 2);
    const c = old.clone() as Y.XmlElement;
    b.delete(from, 1);
    b.insert(to > from ? to - 1 : to, [c]);
    const newSubs = c.toArray().filter((n) => headingLevel(n) === 2);
    carryFolds(s, docId, [[old, c], ...oldSubs.map((n, i): [unknown, unknown] => [n, newSubs[i]])]);
    normalizeChapters(b);
    docMap(s, docId)!.set("updatedAt", Date.now());
  });
}

const headingLevel = (n: unknown) => (n instanceof Y.XmlElement && n.nodeName === "heading" ? Number(n.getAttribute("level") ?? 1) : 0);
/** 一章裡每個子章節（標題 2）是第幾個區塊 */
const subStarts = (c: Y.XmlElement) => c.toArray().flatMap((n, i) => (headingLevel(n) === 2 ? [i] : []));
const chapterAt = (s: Store, docId: string, ch: number) => (docBody(s, docId)?.toArray()[ch] as Y.XmlElement | undefined) ?? null;

/** 改章名（sub 是 -1）或第 sub 個子章節的名稱：就是改紙上的標題 */
export function renameChapter(s: Store, docId: string, ch: number, sub: number, title: string) {
  const c = chapterAt(s, docId, ch);
  if (!c) return;
  const text = title.trim();
  s.transact(() => {
    let h = (sub < 0 ? c.get(0) : c.get(subStarts(c)[sub] ?? -1)) as Y.XmlElement | undefined;
    if (sub < 0 && headingLevel(h) !== 1) {
      // 第一章可以沒有章名：補上
      if (!text) return;
      c.insert(0, blocksFromJSON([heading(1, "")]));
      h = c.get(0) as Y.XmlElement;
    }
    if (!h) return;
    h.delete(0, h.length);
    if (text) h.insert(0, [new Y.XmlText(text)]);
    docMap(s, docId)!.set("updatedAt", Date.now());
  });
}

/** 一章的內容（ProseMirror 的節點），給算頁用 */
export function chapterNode(s: Store, docId: string, ch: number): PMNode | null {
  const b = docBody(s, docId);
  const json = b && fragmentToJSON(b).content?.[ch];
  return json?.type === "chapter" ? docSchema.nodeFromJSON(json) : null;
}

/** 一章換成新的內容：沒變的區塊不動 */
function writeChapter(c: Y.XmlElement, old: PMNode, content: Fragment) {
  const min = Math.min(old.childCount, content.childCount);
  let a = 0;
  while (a < min && old.child(a).eq(content.child(a))) a++;
  let z = 0;
  while (z < min - a && old.child(old.childCount - 1 - z).eq(content.child(content.childCount - 1 - z))) z++;
  const add: JSONContent[] = [];
  for (let i = a; i < content.childCount - z; i++) add.push(content.child(i).toJSON() as JSONContent);
  if (old.childCount - z > a) c.delete(a, old.childCount - z - a);
  if (add.length) c.insert(a, blocksFromJSON(add));
}

/** 在第 ch 章的第 page 頁後面加一張空白頁；回傳游標要放在第幾個區塊 */
export function addPage(s: Store, docId: string, ch: number, row: Row, page: number, cuts: number[]): number | null {
  const c = chapterAt(s, docId, ch);
  const old = chapterNode(s, docId, ch);
  if (!c || !old) return null;
  const { content, block } = withNewPage(old, row, page, cuts);
  s.transact(() => {
    writeChapter(c, old, content);
    docMap(s, docId)!.set("updatedAt", Date.now());
  });
  return block;
}

/** 刪掉第 ch 章的第 page 頁 */
export function deletePage(s: Store, docId: string, ch: number, row: Row, page: number, cuts: number[]) {
  const b = docBody(s, docId);
  const c = chapterAt(s, docId, ch);
  const old = chapterNode(s, docId, ch);
  const content = old && withoutPage(old, row, page, cuts);
  if (!b || !c || !content) return;
  s.transact(() => {
    if (content.childCount) writeChapter(c, old, content);
    else dropChapter(b, ch);
    normalizeChapters(b);
    docMap(s, docId)!.set("updatedAt", Date.now());
  });
}

/** 刪掉整章（sub 是 -1，連同子章節）或一個子章節 */
export function deleteUnit(s: Store, docId: string, ch: number, sub: number) {
  const b = docBody(s, docId);
  const c = chapterAt(s, docId, ch);
  if (!b || !c) return;
  s.transact(() => {
    const starts = subStarts(c);
    const from = sub < 0 ? 0 : (starts[sub] ?? c.length);
    const to = sub < 0 ? c.length : (starts[sub + 1] ?? c.length);
    if (from === 0 && to === c.length) dropChapter(b, ch);
    else if (to > from) c.delete(from, to - from);
    normalizeChapters(b);
    docMap(s, docId)!.set("updatedAt", Date.now());
  });
}

/** 拿掉一章；最後一章拿掉就剩一張白紙 */
function dropChapter(b: Y.XmlFragment, ch: number) {
  b.delete(ch, 1);
  if (b.length) return;
  const c = new Y.XmlElement("chapter");
  c.insert(0, blocksFromJSON([heading(1, "")]));
  b.insert(0, [c]);
}

/** 把第 ch 章的第 sub 個子章節搬到第 toCh 章的第 at 個子章節前面（at 等於個數就是最後；都是搬之前的順序） */
export function moveSubchapter(s: Store, docId: string, ch: number, sub: number, toCh: number, at: number) {
  const b = docBody(s, docId);
  const from = chapterAt(s, docId, ch);
  const to = chapterAt(s, docId, toCh);
  if (!b || !from || !to || (ch === toCh && (at === sub || at === sub + 1))) return;
  const starts = subStarts(from);
  if (starts[sub] === undefined) return;
  s.transact(() => {
    const start = starts[sub];
    const n = (starts[sub + 1] ?? from.length) - start;
    const olds = from.slice(start, start + n);
    const blocks = olds.map((x) => (x as Y.XmlElement).clone() as Y.XmlElement);
    let i = subStarts(to)[at] ?? to.length;
    from.delete(start, n);
    if (from === to && i > start) i -= n;
    to.insert(i, blocks);
    carryFolds(s, docId, [[olds[0], blocks[0]]]);
    if (!from.length) b.delete(ch, 1);
    normalizeChapters(b);
    docMap(s, docId)!.set("updatedAt", Date.now());
  });
}

// ---------- 摺疊章節（spec「章節和子章節摺疊」） ----------

/** Yjs 節點自己的 id，換順序、別人編輯都不變（搬動時會複製，要自己接過去） */
export function yKey(n: unknown): string {
  const id = (n as { _item?: { id: { client: number; clock: number } } } | null)?._item?.id;
  return id ? `${id.client}:${id.clock}` : "";
}

/** 每一章和它的子章節（標題 2）的 key */
export function chapterKeys(s: Store, docId: string): { key: string; subs: string[] }[] {
  return (docBody(s, docId)?.toArray() ?? []).map((c) => {
    const el = c as Y.XmlElement;
    const kids = el instanceof Y.XmlElement ? el.toArray() : [];
    return { key: yKey(el), subs: kids.filter((n) => headingLevel(n) === 2).map(yKey) };
  });
}

const foldList = (s: Store, docId: string) => (docMap(s, docId)?.get("folds") as string[] | undefined) ?? [];

/** 收起或展開這些章、子章節；可以復原 */
export function setFolds(s: Store, docId: string, keys: string[], folded: boolean) {
  const m = docMap(s, docId);
  if (!m || !keys.length) return;
  const now = new Set(foldList(s, docId));
  keys.forEach((k) => (folded ? now.add(k) : now.delete(k)));
  // 已經不在的章節順便清掉
  const alive = new Set(chapterKeys(s, docId).flatMap((c) => [c.key, ...c.subs]));
  s.transact(() => m.set("folds", [...now].filter((k) => alive.has(k))));
}

/** 搬動時節點換成複製的：收起來的記號跟著換 */
function carryFolds(s: Store, docId: string, pairs: [from: unknown, to: unknown][]) {
  const list = foldList(s, docId);
  const map = new Map(pairs.map(([a, b]) => [yKey(a), yKey(b)]));
  if (list.some((k) => map.has(k))) docMap(s, docId)!.set("folds", list.map((k) => map.get(k) ?? k));
}

/** 文件在哪個白板的哪個物件 */
export function findDoc(s: Store, docId: string): { boardId: string; itemId: string } | null {
  for (const boardId of s.boards.keys())
    for (const [itemId, m] of itemsOf(s, boardId) ?? []) if (m.get("type") === "doc" && m.get("docId") === docId) return { boardId, itemId };
  return null;
}

/** 字數：中文一個字算一個，英文一個詞算一個 */
export function wordCount(s: Store, docId: string): number {
  const b = docBody(s, docId);
  return b ? countWords(fragmentText(b)) : 0;
}
export const countWords = (text: string) => text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}]+?(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[^\p{L}\p{N}]|$)/gu)?.length ?? 0;

// ---------- 把卡片放進文件 ----------

const textOf = (n: JSONContent): string => (n.text ?? "") + (n.type === "cardLink" ? "@" : "") + (n.content ?? []).map(textOf).join("");
const blank = (n: JSONContent) => (n.type === "paragraph" || n.type === "heading") && !textOf(n).trim();

/** 標題接在第 level 級標題的底下（0 是最外層）：最大的標題變成 level + 1，最深到標題 3 */
export function demote(blocks: JSONContent[], level: number): JSONContent[] {
  const levels = blocks.filter((b) => b.type === "heading").map((b) => (b.attrs?.level as number) ?? 1);
  if (!level || !levels.length) return blocks;
  const shift = level + 1 - Math.min(...levels);
  if (shift <= 0) return blocks;
  return blocks.map((b) => (b.type === "heading" ? { ...b, attrs: { ...b.attrs, level: Math.min(3, ((b.attrs?.level as number) ?? 1) + shift) } } : b));
}

/** 卡片（或白板文字）的內容，頭尾的空行拿掉；src 是來源卡片 */
function blocksOf(frag: Y.XmlFragment | undefined, level: number, src?: string): JSONContent[] {
  const all = frag ? (fragmentToJSON(frag).content ?? []) : [];
  let a = 0;
  let b = all.length;
  while (a < b && blank(all[a])) a++;
  while (b > a && blank(all[b - 1])) b--;
  return demote(all.slice(a, b), level).map((n) => (src ? { ...n, attrs: { ...n.attrs, src } } : n));
}

export const cardBlocks = (s: Store, cardId: string, level = 0): JSONContent[] => blocksOf(cardBody(s, cardId), level, cardId);

/** 把卡片複製進文件，放在第 chapter 章的第 index 個區塊前面 */
export function insertCards(s: Store, docId: string, chapter: number, index: number, cardIds: string[]) {
  ensureChapters(s, docId);
  const frag = docBody(s, docId);
  if (!frag?.length) return;
  const all = fragmentToJSON(frag).content ?? [];
  const ch = Math.max(0, Math.min(chapter, frag.length - 1));
  const now = all[ch].content ?? [];
  const at = Math.max(0, Math.min(index, now.length));
  const above = now.slice(0, at).filter((n) => n.type === "heading" && !blank(n)).pop();
  // 還沒寫東西的文件照卡片原本的標題；不然最高只到標題 3，才不會每放一張就多一頁
  const empty = all.every((c) => (c.content ?? []).every(blank));
  const blocks = cardIds.flatMap((id) => cardBlocks(s, id, empty ? 0 : Math.max(2, (above?.attrs?.level as number) ?? 0)));
  if (!blocks.length) return;
  s.transact(() => {
    const el = frag.get(ch) as unknown as Y.XmlElement;
    // 還沒寫東西的文件：換成這些內容
    if (empty) {
      frag.delete(0, frag.length);
      const c = new Y.XmlElement("chapter");
      c.insert(0, blocksFromJSON(blocks));
      frag.insert(0, [c]);
    } else el.insert(at, blocksFromJSON(blocks));
    normalizeChapters(frag);
    docMap(s, docId)!.set("updatedAt", Date.now());
  });
}

/** 文件的段落拖到白板上：變成一張新卡片，回傳卡片的 id */
export function cardFromBlocks(s: Store, boardId: string, content: JSONContent[], box: { x: number; y: number; w: number; h: number | null }): string {
  let cardId = "";
  s.transact(() => {
    cardId = createCard(s);
    writeFragment(cardBody(s, cardId)!, { type: "doc", content });
    addItem(s, boardId, { type: "card", cardId, ...box });
  });
  return cardId;
}

// ---------- 寫成文件 ----------

/** 由上到下、由左到右：高度重疊一半以上的算同一列 */
export function readingOrder<T>(list: T[], rectOf: (t: T) => Rect): T[] {
  const rest = list.map((t) => ({ t, r: rectOf(t) })).sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x);
  const out: T[] = [];
  while (rest.length) {
    const top = rest[0].r;
    const row = rest.filter(({ r }) => r.y <= top.y + Math.min(top.h, r.h) / 2);
    row.sort((a, b) => a.r.x - b.r.x).forEach(({ t }) => out.push(t));
    row.forEach((x) => rest.splice(rest.indexOf(x), 1));
  }
  return out;
}

const heading = (level: number, text: string): JSONContent => ({ type: "heading", attrs: { level }, content: text ? [{ type: "text", text }] : [] });

export interface WriteOpts {
  rectOf(id: string): Rect;
  /** 在這個區塊裡的物件 */
  inside(sectionId: string): string[];
}

/** 選取的物件能寫成什麼內容；沒有東西可寫是空的 */
export function writeUp(s: Store, boardId: string, ids: string[], { rectOf, inside }: WriteOpts): JSONContent[] {
  const items = s.getSnapshot().items[boardId] ?? {};
  const mind = buildMind(items);
  const box = (id: string): BoxItem | null => (items[id] && isBox(items[id]) ? (items[id] as BoxItem) : null);

  const mindBlocks = (id: string, level: number): JSONContent[] => {
    const it = box(id)!;
    const kids = kidsOf(mind, id);
    if (level > 3) return [];
    const own = it.type === "card" ? (cardBlocks(s, it.cardId, level - 1)) : it.type === "node" && it.text.trim() ? [heading(level, it.text.trim().replace(/\s*\n\s*/g, " "))] : [];
    return [...own, ...(level < 3 ? kids.flatMap((k) => mindBlocks(k, level + 1)) : kids.length ? [bullets(kids)] : [])];
  };
  /** 第 4 層以後變成清單 */
  const bullets = (kids: string[]): JSONContent => ({
    type: "bulletList",
    content: kids.map((k) => {
      const it = box(k)!;
      const text = it.type === "node" ? it.text.trim() : it.type === "card" ? (s.getSnapshot().cards[it.cardId]?.name ?? "") : "";
      const below = kidsOf(mind, k);
      return { type: "listItem", content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }, ...(below.length ? [bullets(below)] : [])] };
    }),
  });

  const write = (list: string[], level: number): JSONContent[] => {
    // 心智圖整棵一起寫；區塊裡的東西跟著區塊
    const want = new Set(list.map((id) => (box(id) && inMind(mind, items[id]) ? mindRoot(mind, id) : id)));
    for (const id of [...want]) {
      if (box(id)?.type === "section" && want.has(id)) for (const k of inside(id)) want.delete(box(k) && inMind(mind, items[k]) ? mindRoot(mind, k) : k);
    }
    return readingOrder([...want].filter((id) => box(id)), rectOf).flatMap((id) => {
      const it = box(id)!;
      if (inMind(mind, it)) {
        const blocks = mindBlocks(id, 1);
        return demote(blocks, level);
      }
      if (it.type === "card") return it.dbId ? [] : cardBlocks(s, it.cardId, level);
      if (it.type === "text") return blocksOf(textDoc(s, boardId, id), level);
      if (it.type === "section") {
        const l = Math.min(3, level + 1);
        const body = write(inside(id), l);
        return it.title.trim() || body.length ? [...(it.title.trim() ? [heading(l, it.title.trim())] : []), ...body] : [];
      }
      return [];
    });
  };
  return write(ids, 0);
}

/** 可以「寫成文件」的：卡片、區塊、心智圖 */
export const canWriteUp = (items: BoxItem[]) => items.some((i) => i.type === "card" || i.type === "section" || i.type === "node");

/** 選取的裡面，心智圖佔了哪些物件（算範圍用） */
export const withMind = (s: Store, boardId: string, ids: string[]) => {
  const items = s.getSnapshot().items[boardId] ?? {};
  const mind = buildMind(items);
  return [...new Set(ids.flatMap((id) => (items[id] && inMind(mind, items[id]) ? mindTree(mind, mindRoot(mind, id)) : [id])))];
};

