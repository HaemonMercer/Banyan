// Yjs 文件的結構與快照。
//
//   cards  : Y.Map<cardId, Y.Map{ body: Y.XmlFragment（編輯器的文件；第一個標題是名字）, createdAt, updatedAt, idea?: true（想法標籤）,
//                                 ref?: Y.Map<CSL-JSON 欄位, 值>（文獻的書目資料；文獻的名字是書目的標題）, notDup?: 卡片 id 的陣列, merged?: 合併進來的卡片 id }>
//   boards : Y.Map<boardId, Y.Map{ title, parent, order, createdAt, updatedAt, items: Y.Map<itemId, Y.Map<欄位>> }>
//
//   projects: Y.Map<projectId, Y.Map{ name, order, archived, createdAt }>（資料庫的專案；資料庫物件的 project 是專案 id）
//
//   media  : Y.Map<mediaId, Y.Map{ kind, name, mime, size, w, h, createdAt, createdBy, duration?, pages?, url?, desc?, site?, icon?, cover?, frame?, fetchedAt?, content?, revs?, cites? }>
//            （媒體庫；id 是內容或網址的 SHA-256，檔案另外存）
//
//   collections: Y.Map<collectionId, Y.Map{ name, parent, order, createdAt }>（文獻庫的收藏集；文獻的收藏集存在卡片的值 p:ref-coll）
//
//   docs   : Y.Map<docId, Y.Map{ title, body: Y.XmlFragment, page, createdAt, updatedAt }>（文件組件的內容，見 docs.ts）
//
//   slideThemes: Y.Map<themeId, Y.Map{ name, bg, text, bg2, text2, accents, major, minor, sheet?, layouts?, createdAt }>（簡報的「我的主題」，見 slideThemes.ts）
//
// 白板組成一棵樹：parent 是上層白板的 id（最上層是 null），order 是同一層裡的順序。
//
// 資料庫物件的 props 是 Y.Map<屬性 id, 定義>，views 是 Y.Map<檢視 id, Y.Map<設定>>；
// 屬性的值存在卡片上，欄位是 p:<屬性 id>。連結的資料庫有 source，沒有自己的 props。
//
// 文字物件的內容存在 doc: Y.XmlFragment；快照裡的 text 是從它取出的純文字。
//
// 表格物件的 cols、rows、cells 見 table.ts。
//
// 白板上的物件每個欄位分開存，兩台裝置同時改同一個物件的不同欄位不會互相蓋掉；
// 同一個欄位同時被改，以最後寫入的為準。
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { cardOutline, fragmentText, linkIds, mediaIds } from "../editor/markdown";
import { toPage } from "./paper";
import { toTheme } from "./themeData";
import type { Board, Card, Collection, DbView, Doc, Item, Media, Project, PropDef, PropOption, PropValue, SlideTheme, Template } from "./model";
import type { Csl } from "../refs/csl";
import type { History } from "./history";
import { P as REF_PROPS, REFS_BOARD, REFS_DB } from "../refs/ids";

export const LOCAL = "local";
/** 不進復原紀錄的修改（資料搬移、更新修改時間） */
export const UNTRACKED = "untracked";

/** 卡片上存屬性值的欄位 */
export const PROP_KEY = "p:";

export interface Snapshot {
  cards: Record<string, Card>;
  boards: Record<string, Board>;
  docs: Record<string, Doc>;
  projects: Record<string, Project>;
  media: Record<string, Media>;
  collections: Record<string, Collection>;
  templates: Record<string, Template>;
  slideThemes: Record<string, SlideTheme>;
  /** boardId → itemId → 物件 */
  items: Record<string, Record<string, Item>>;
}

/** 不屬於白板的資料庫：各自放在一個藏起來的白板裡，只留在 items，不會出現在 snapshot.boards */
export const LOOSE = "loose:";
export const isLoose = (boardId: string) => boardId.startsWith(LOOSE);

export class Store {
  readonly doc: Y.Doc;
  readonly cards: Y.Map<Y.Map<unknown>>;
  readonly boards: Y.Map<Y.Map<unknown>>;
  readonly docs: Y.Map<Y.Map<unknown>>;
  readonly projects: Y.Map<Y.Map<unknown>>;
  readonly media: Y.Map<Y.Map<unknown>>;
  readonly collections: Y.Map<Y.Map<unknown>>;
  /** 自己的模板（spec「模板」）；裡面的卡片和文件不在 cards、docs */
  readonly templates: Y.Map<Y.Map<unknown>>;
  readonly slideThemes: Y.Map<Y.Map<unknown>>;
  readonly undo: Y.UndoManager;
  private snap: Snapshot | null = null;
  /** 上次算完快照之後變動的地方 */
  private dirty = newDirty();
  /** 內容裡有 @ 連結的卡片與文字物件：別張卡片改名時要跟著重算 */
  private linkedCards = new Set<string>();
  /** 內文有圖片的卡片：圖片改名或刪除時要重算摘要 */
  private imageCards = new Set<string>();
  /** 有附件的文獻：媒體變了要重算（有沒有 PDF） */
  private attachCards = new Set<string>();
  private linkedTexts = new Map<string, { board: string; item: string }>();
  /** 連結的資料庫：名稱和屬性跟著來源 */
  private linkedDbs = new Map<string, { board: string; item: string }>();
  private listeners = new Set<() => void>();

  constructor(doc = new Y.Doc()) {
    this.doc = doc;
    this.cards = doc.getMap("cards");
    this.boards = doc.getMap("boards");
    this.docs = doc.getMap("docs");
    this.projects = doc.getMap("projects");
    this.media = doc.getMap("media");
    this.collections = doc.getMap("collections");
    this.templates = doc.getMap("templates");
    this.slideThemes = doc.getMap("slideThemes");
    this.undo = new Y.UndoManager([this.cards, this.boards, this.docs, this.projects, this.media, this.collections, this.templates, this.slideThemes], {
      // 編輯器打的字由編輯器自己復原；只有表格的格子也記在這裡，因為換一格編輯器就換一個
      trackedOrigins: new Set<unknown>([LOCAL, ySyncPluginKey]),
      captureTransaction: (tx) => tx.origin !== ySyncPluginKey || [...tx.changed.keys()].some((t) => inTable(t as Y.AbstractType<unknown>)),
      captureTimeout: 500,
    });
    doc.on("afterTransaction", (tx: Y.Transaction) => {
      if (!tx.changed.size) return;
      tx.changed.forEach((keys, type) => this.mark(type as Y.AbstractType<unknown>, keys));
      this.listeners.forEach((l) => l());
    });
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): Snapshot => {
    if (!this.snap) {
      this.snap = { cards: {}, boards: {}, docs: {}, projects: {}, media: {}, collections: {}, templates: {}, slideThemes: {}, items: {} };
      this.dirty = newDirty();
      this.cards.forEach((_, id) => this.dirty.cards.add(id));
      this.boards.forEach((_, id) => this.dirty.boards.add(id));
      this.docs.forEach((_, id) => this.dirty.docs.add(id));
      this.projects.forEach((_, id) => this.dirty.projects.add(id));
      this.media.forEach((_, id) => this.dirty.media.add(id));
      this.collections.forEach((_, id) => this.dirty.collections.add(id));
      this.templates.forEach((_, id) => this.dirty.templates.add(id));
      this.slideThemes.forEach((_, id) => this.dirty.slideThemes.add(id));
    }
    const d = this.dirty;
    if (d.cards.size || d.docs.size || d.projects.size || d.media.size || d.collections.size || d.templates.size || d.slideThemes.size || d.boards.size || d.meta.size || d.items.size) {
      this.dirty = newDirty();
      this.snap = this.update(this.snap, d);
    }
    return this.snap;
  };

  /** 檢視者，或版本太舊：所有修改都不做 */
  readOnly = false;

  /** 本地歷史；預覽用的、還沒打開的沒有 */
  history: History | null = null;

  transact(fn: () => void) {
    if (this.readOnly) return;
    this.doc.transact(fn, LOCAL);
  }

  /** 記下這個 Yjs 型別的變動落在哪張卡片、哪個白板的哪個物件 */
  private mark(type: Y.AbstractType<unknown>, keys: Set<string | null>) {
    // path 是從最外層往內的 key：cards → [卡片]；boards → [白板, "items", 物件]
    const path: (string | null)[] = [];
    let t = type;
    while (t._item) {
      path.unshift(t._item.parentSub);
      t = t._item.parent as Y.AbstractType<unknown>;
    }
    const d = this.dirty;
    const changed = path.length ? null : keys;
    if ((t as unknown) === this.cards) {
      if (changed) changed.forEach((k) => k && d.cards.add(k));
      else d.cards.add(path[0]!);
    } else if ((t as unknown) === this.projects) {
      if (changed) changed.forEach((k) => k && d.projects.add(k));
      else d.projects.add(path[0]!);
    } else if ((t as unknown) === this.collections) {
      if (changed) changed.forEach((k) => k && d.collections.add(k));
      else d.collections.add(path[0]!);
    } else if ((t as unknown) === this.templates) {
      if (changed) changed.forEach((k) => k && d.templates.add(k));
      else d.templates.add(path[0]!);
    } else if ((t as unknown) === this.slideThemes) {
      if (changed) changed.forEach((k) => k && d.slideThemes.add(k));
      else d.slideThemes.add(path[0]!);
    } else if ((t as unknown) === this.media) {
      if (changed) changed.forEach((k) => k && d.media.add(k));
      else d.media.add(path[0]!);
    } else if ((t as unknown) === this.docs) {
      if (changed) changed.forEach((k) => k && d.docs.add(k));
      else d.docs.add(path[0]!);
    } else if ((t as unknown) === this.boards) {
      if (changed) changed.forEach((k) => k && d.boards.add(k));
      else if (path.length === 1) (keys.has("items") ? d.boards : d.meta).add(path[0]!);
      else {
        let set = d.items.get(path[0]!);
        if (!set) d.items.set(path[0]!, (set = new Set()));
        if (path.length === 2) for (const k of keys) k && set.add(k);
        else set.add(path[2]!);
      }
    }
  }

  /** 只重算變動的部分；沒變的物件沿用原本的，畫面才不會跟著重畫 */
  private update(prev: Snapshot, d: Dirty): Snapshot {
    let { cards, boards, docs, projects, media, collections, templates, slideThemes, items } = prev;
    if (d.templates.size) {
      templates = { ...templates };
      for (const id of d.templates) {
        const m = this.templates.get(id);
        if (m) templates[id] = { id, kind: m.get("kind") as Template["kind"], name: (m.get("name") as string) ?? "", createdAt: (m.get("createdAt") as number) ?? 0, updatedAt: (m.get("updatedAt") as number) ?? 0, page: toPage(m.get("page")) };
        else delete templates[id];
      }
    }
    if (d.slideThemes.size) {
      slideThemes = { ...slideThemes };
      for (const id of d.slideThemes) {
        const m = this.slideThemes.get(id);
        const t = m && toTheme(m.toJSON());
        if (t) slideThemes[id] = { ...t, id, createdAt: (m.get("createdAt") as number) ?? 0 };
        else delete slideThemes[id];
      }
    }
    if (d.collections.size) {
      collections = { ...collections };
      for (const id of d.collections) {
        const m = this.collections.get(id);
        if (m) collections[id] = { id, name: (m.get("name") as string) ?? "", parentId: (m.get("parent") as string | null) ?? null, order: (m.get("order") as number) ?? 0, createdAt: (m.get("createdAt") as number) ?? 0 };
        else delete collections[id];
      }
      this.collOptions = collectionOptions(collections);
    }
    if (d.media.size) {
      media = { ...media };
      for (const id of d.media) {
        const m = this.media.get(id);
        if (m) media[id] = mediaOf(m, id);
        else delete media[id];
      }
      // 卡片摘要裡的圖片名字跟著改：只重算內文有圖片的卡片；文獻的附件（有沒有 PDF）也一樣
      for (const id of this.imageCards) d.cards.add(id);
      for (const id of this.attachCards) d.cards.add(id);
    }
    if (d.cards.size) {
      cards = { ...cards };
      let renamed = false;
      for (const id of d.cards) {
        const was = cards[id];
        const m = this.cards.get(id);
        if (m) cards[id] = cardOf(m, id, this.media);
        else delete cards[id];
        if (cards[id]?.attach) this.attachCards.add(id);
        else this.attachCards.delete(id);
        const body = m?.get("body");
        if (body instanceof Y.XmlFragment && linkIds(body).length) this.linkedCards.add(id);
        else this.linkedCards.delete(id);
        if (body instanceof Y.XmlFragment && mediaIds(body).length) this.imageCards.add(id);
        else this.imageCards.delete(id);
        renamed ||= !was || !m || was.name !== cards[id].name;
      }
      if (renamed) {
        for (const id of this.linkedCards) {
          const m = this.cards.get(id);
          if (m) cards[id] = cardOf(m, id, this.media);
        }
        for (const { board, item } of this.linkedTexts.values()) addTo(d.items, board, item);
      }
    }
    if (d.docs.size) {
      docs = { ...docs };
      for (const id of d.docs) {
        const m = this.docs.get(id);
        if (m) docs[id] = { id, name: (m.get("title") as string | undefined) ?? "", updatedAt: (m.get("updatedAt") as number) ?? 0, page: toPage(m.get("page")), folds: (m.get("folds") as string[] | undefined) ?? [] };
        else delete docs[id];
      }
    }
    if (d.projects.size) {
      projects = { ...projects };
      for (const id of d.projects) {
        const m = this.projects.get(id);
        if (m) projects[id] = { id, name: (m.get("name") as string) ?? "", order: (m.get("order") as number) ?? 0, archived: m.get("archived") === true, createdAt: (m.get("createdAt") as number) ?? 0 };
        else delete projects[id];
      }
    }
    if (d.boards.size || d.meta.size) {
      boards = { ...boards };
      for (const id of new Set([...d.boards, ...d.meta])) {
        const m = this.boards.get(id);
        if (m && !isLoose(id)) boards[id] = boardOf(m, id);
        else delete boards[id];
      }
    }
    if (d.boards.size || d.items.size || d.cards.size) items = { ...items };
    for (const id of d.boards) {
      const m = this.boards.get(id);
      for (const k of Object.keys(items[id] ?? {})) this.track(id, k, undefined);
      if (!m) {
        delete items[id];
        continue;
      }
      const list: Record<string, Item> = {};
      (m.get("items") as Y.Map<Y.Map<unknown>> | undefined)?.forEach((im, iid) => {
        if (!known(im)) return;
        list[iid] = itemOf(im, iid);
        this.track(id, iid, im);
      });
      items[id] = list;
    }
    for (const [id, ids] of d.items) {
      if (d.boards.has(id) || !this.boards.has(id)) continue;
      const list = { ...items[id] };
      const ms = this.boards.get(id)!.get("items") as Y.Map<Y.Map<unknown>> | undefined;
      for (const iid of ids) {
        const raw = ms?.get(iid);
        const im = raw && known(raw) ? raw : undefined;
        if (im) list[iid] = itemOf(im, iid);
        else delete list[iid];
        this.track(id, iid, im);
      }
      items[id] = list;
    }
    // 連結的資料庫：名稱和屬性用來源的
    for (const { board, item } of this.linkedDbs.values()) {
      const it = items[board]?.[item];
      if (it?.type !== "database" || !it.source) continue;
      const src = items[it.source.boardId]?.[it.source.dbId];
      const ok = src?.type === "database";
      if (ok ? it.title === src.title && it.props === src.props && !it.lost : it.lost) continue;
      // 來源不見了：名稱和屬性回到連結自己存的
      const own = itemOf((this.boards.get(board)!.get("items") as Y.Map<Y.Map<unknown>>).get(item)!, item);
      const next = (ok ? { ...own, title: src.title, props: src.props } : { ...own, lost: true }) as Item;
      items = { ...items, [board]: { ...items[board], [item]: next } };
    }
    // 文獻庫的「收藏集」屬性：選項就是收藏集，照樹的順序
    const refs = items[REFS_BOARD]?.[REFS_DB];
    if (refs?.type === "database") {
      const coll = refs.props.find((p) => p.id === REF_PROPS.coll);
      if (coll && coll.options !== this.collOptions) {
        const props = refs.props.map((p) => (p.id === REF_PROPS.coll ? { ...p, options: this.collOptions } : p));
        items = { ...items, [REFS_BOARD]: { ...items[REFS_BOARD], [REFS_DB]: { ...refs, props } } };
      }
    }
    return { cards, boards, docs, projects, media, collections, templates, slideThemes, items };
  }

  /** 收藏集當成「收藏集」屬性的選項 */
  private collOptions: PropOption[] = [];

  /** 記住哪些物件的內容會跟著別的東西變 */
  private track(board: string, item: string, im: Y.Map<unknown> | undefined) {
    const key = `${board}/${item}`;
    const type = im?.get("type");
    const docs = type === "text" ? [im!.get("doc")] : type === "table" ? [...((im!.get("cells") as Y.Map<unknown> | undefined)?.values() ?? [])] : [];
    if (docs.some((doc) => doc instanceof Y.XmlFragment && linkIds(doc).length)) this.linkedTexts.set(key, { board, item });
    else this.linkedTexts.delete(key);
    if (im?.get("type") === "database" && im.get("source")) this.linkedDbs.set(key, { board, item });
    else this.linkedDbs.delete(key);
  }
}

interface Dirty {
  cards: Set<string>;
  collections: Set<string>;
  templates: Set<string>;
  slideThemes: Set<string>;
  docs: Set<string>;
  projects: Set<string>;
  media: Set<string>;
  /** 整個白板（含物件）要重算 */
  boards: Set<string>;
  /** 只有白板自己的欄位變了 */
  meta: Set<string>;
  /** 白板 → 變動的物件 */
  items: Map<string, Set<string>>;
}

const newDirty = (): Dirty => ({ cards: new Set(), collections: new Set(), templates: new Set(), slideThemes: new Set(), docs: new Set(), projects: new Set(), media: new Set(), boards: new Set(), meta: new Set(), items: new Map() });

function addTo(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

function cardOf(m: Y.Map<unknown>, id: string, media: Y.Map<Y.Map<unknown>>): Card {
  const r = m.get("ref");
  const ref = r instanceof Y.Map ? (r.toJSON() as Csl) : undefined;
  const at = m.get("attach");
  // 附件只有文獻有；同一份出現兩次（兩個人同時附）只算一次
  const attach = ref && at instanceof Y.Array ? [...new Set(at.toArray() as string[])] : [];
  const body = plain(m.get("body"));
  const notDup = m.get("notDup");
  const merged = m.get("merged");
  return {
    id,
    // 文獻的名字是書目的標題，內容全部是筆記（spec 待確認 2）
    ...(ref ? { name: ref.title?.trim() ?? "", rest: body } : outline(m.get("body"))),
    body,
    createdAt: (m.get("createdAt") as number) ?? 0,
    updatedAt: (m.get("updatedAt") as number) ?? 0,
    ...(m.get("idea") === true && { idea: true as const }),
    ...(ref && { ref }),
    ...(attach.length && { attach }),
    ...(attach.some((x) => media.get(x)?.get("kind") === "pdf") && { attachPdf: true as const }),
    ...(Array.isArray(notDup) && notDup.length && { notDup: notDup as string[] }),
    ...(ref && Array.isArray(merged) && merged.length && { merged: merged as string[] }),
    props: propsOf(m),
  };
}

/** 收藏集照樹的順序排成一列（上層在前，下層緊接在後） */
export function collectionOptions(all: Record<string, Collection>): PropOption[] {
  const out: PropOption[] = [];
  const kids = (parent: string | null) => Object.values(all).filter((c) => (c.parentId && all[c.parentId] ? c.parentId : null) === parent).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const walk = (parent: string | null, depth: number) => {
    if (depth > 50) return;
    for (const c of kids(parent)) {
      out.push({ id: c.id, name: c.name || "未命名收藏集", color: "gray" });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const MEDIA_OPTIONAL = ["duration", "pages", "url", "desc", "site", "icon", "cover", "frame", "fetchedAt", "fetchError", "ext", "content", "cites"] as const;

function mediaOf(m: Y.Map<unknown>, id: string): Media {
  const num = (k: string) => (m.get(k) as number | undefined) ?? 0;
  const out: Media = {
    id,
    kind: (m.get("kind") as Media["kind"]) ?? "image",
    name: (m.get("name") as string) ?? "",
    mime: (m.get("mime") as string) ?? "",
    size: num("size"),
    w: num("w"),
    h: num("h"),
    createdAt: num("createdAt"),
    createdBy: (m.get("createdBy") as string) ?? "",
  };
  for (const k of MEDIA_OPTIONAL) {
    const v = m.get(k);
    if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

function boardOf(m: Y.Map<unknown>, id: string): Board {
  return {
    id,
    title: (m.get("title") as string) ?? "",
    parentId: (m.get("parent") as string | null) ?? null,
    order: (m.get("order") as number) ?? 0,
    createdAt: (m.get("createdAt") as number) ?? 0,
    updatedAt: (m.get("updatedAt") as number) ?? 0,
    ...(m.get("aiHidden") ? { aiHidden: true } : {}),
  };
}

/** 這個型別在表格物件裡面 */
function inTable(type: Y.AbstractType<unknown>): boolean {
  for (let t: Y.AbstractType<unknown> | undefined = type; t; t = t._item?.parent as Y.AbstractType<unknown> | undefined)
    if (t instanceof Y.Map && t.get("type") === "table") return true;
  return false;
}

/** 表格的欄或列，照順序 */
export function readLines(map: Y.Map<Y.Map<unknown>> | undefined): { id: string; order: number; w: number }[] {
  return [...(map?.entries() ?? [])]
    .map(([id, m]) => ({ id, order: (m.get("order") as number) ?? 0, w: (m.get("w") as number) ?? 0 }))
    .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

function tableOf(im: Y.Map<unknown>, id: string): Item {
  const it: Record<string, unknown> = { id };
  im.forEach((v, k) => {
    if (!(v instanceof Y.AbstractType)) it[k] = v;
  });
  const cols = readLines(im.get("cols") as Y.Map<Y.Map<unknown>> | undefined).map(({ id, w }) => ({ id, w }));
  const cells: Record<string, string> = {};
  (im.get("cells") as Y.Map<unknown> | undefined)?.forEach((f, k) => (cells[k] = plain(f)));
  it.cols = cols;
  it.rows = readLines(im.get("rows") as Y.Map<Y.Map<unknown>> | undefined).map(({ id }) => ({ id }));
  it.cells = cells;
  it.w = cols.reduce((n, c) => n + c.w, 0);
  it.h = null;
  return it as unknown as Item;
}

const TYPES: Record<Item["type"], true> = { card: true, text: true, section: true, node: true, board: true, database: true, table: true, doc: true, image: true, edge: true };
/** 不認得的物件（較新的版本做的，或已經拿掉的功能，例如互動畫布）：畫面上略過，資料留著 */
const known = (im: Y.Map<unknown>) => (im.get("type") as string) in TYPES;

function itemOf(im: Y.Map<unknown>, id: string): Item {
  if (im.get("type") === "table") return tableOf(im, id);
  const it: Record<string, unknown> = { ...(im.toJSON() as Record<string, unknown>), id };
  if (it.type === "text") {
    delete it.doc;
    it.text = plain(im.get("doc") ?? im.get("text"));
  }
  if (it.type === "database") {
    const list = <T,>(v: unknown) => Object.entries((v as Record<string, T>) ?? {}).map(([id, o]) => ({ ...o, id }));
    it.props = list<PropDef>(it.props).sort((a, b) => a.order - b.order);
    it.views = list<DbView>(it.views)
      .map((v) => ({ ...VIEW_DEFAULTS, ...v }))
      .sort((a, b) => a.pos - b.pos);
  }
  return it as unknown as Item;
}

const VIEW_DEFAULTS = { group: null, filters: [], sorts: [], shown: [], hidden: [], cols: [], widths: {}, calcs: {}, order: {} };

function propsOf(m: Y.Map<unknown>): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  m.forEach((v, k) => {
    if (k.startsWith(PROP_KEY)) out[k.slice(PROP_KEY.length)] = v as PropValue;
  });
  return out;
}

/** 卡片的名字與摘要；舊資料（還沒搬移）當成沒有 */
function outline(v: unknown): { name: string; rest: string } {
  return v instanceof Y.XmlFragment ? cardOutline(v) : { name: "", rest: plain(v) };
}

/** 內文的純文字；舊資料（還沒搬移）是 Y.Text 或字串 */
function plain(v: unknown): string {
  if (v instanceof Y.XmlFragment) return fragmentText(v);
  if (v instanceof Y.Text) return v.toString();
  return typeof v === "string" ? v : "";
}
