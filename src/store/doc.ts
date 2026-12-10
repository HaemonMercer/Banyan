// Yjs 文件的結構與快照。
//
//   cards  : Y.Map<cardId, Y.Map{ body: Y.XmlFragment（編輯器的文件；第一個標題是名字）, createdAt, updatedAt }>
//   boards : Y.Map<boardId, Y.Map{ title, parent, order, createdAt, updatedAt, items: Y.Map<itemId, Y.Map<欄位>> }>
//
// 白板組成一棵樹：parent 是上層白板的 id（最上層是 null），order 是同一層裡的順序。
//
// 資料庫物件的 props 是 Y.Map<屬性 id, 定義>，views 是 Y.Map<檢視 id, Y.Map<設定>>；
// 屬性的值存在卡片上，欄位是 p:<屬性 id>。連結的資料庫有 source，沒有自己的 props。
//
// 文字物件的內容存在 doc: Y.XmlFragment；快照裡的 text 是從它取出的純文字。
//
// 白板上的物件每個欄位分開存，兩台裝置同時改同一個物件的不同欄位不會互相蓋掉；
// 同一個欄位同時被改，以最後寫入的為準。
import * as Y from "yjs";
import { cardOutline, fragmentText } from "../editor/markdown";
import type { Board, Card, DbView, Item, PropDef, PropValue } from "./model";

export const LOCAL = "local";
/** 不進復原紀錄的修改（資料搬移、更新修改時間） */
export const UNTRACKED = "untracked";

/** 卡片上存屬性值的欄位 */
export const PROP_KEY = "p:";

export interface Snapshot {
  cards: Record<string, Card>;
  boards: Record<string, Board>;
  /** boardId → itemId → 物件 */
  items: Record<string, Record<string, Item>>;
}

export class Store {
  readonly doc: Y.Doc;
  readonly cards: Y.Map<Y.Map<unknown>>;
  readonly boards: Y.Map<Y.Map<unknown>>;
  readonly undo: Y.UndoManager;
  private snap: Snapshot | null = null;
  private listeners = new Set<() => void>();

  constructor(doc = new Y.Doc()) {
    this.doc = doc;
    this.cards = doc.getMap("cards");
    this.boards = doc.getMap("boards");
    this.undo = new Y.UndoManager([this.cards, this.boards], {
      trackedOrigins: new Set([LOCAL]),
      captureTimeout: 500,
    });
    doc.on("afterTransaction", () => {
      this.snap = null;
      this.listeners.forEach((l) => l());
    });
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): Snapshot => {
    if (!this.snap) this.snap = this.build();
    return this.snap;
  };

  transact(fn: () => void) {
    this.doc.transact(fn, LOCAL);
  }

  private build(): Snapshot {
    const cards: Snapshot["cards"] = {};
    this.cards.forEach((m, id) => {
      cards[id] = {
        id,
        ...outline(m.get("body")),
        body: plain(m.get("body")),
        createdAt: (m.get("createdAt") as number) ?? 0,
        updatedAt: (m.get("updatedAt") as number) ?? 0,
        props: propsOf(m),
      };
    });
    const boards: Snapshot["boards"] = {};
    const items: Snapshot["items"] = {};
    this.boards.forEach((m, id) => {
      boards[id] = {
        id,
        title: (m.get("title") as string) ?? "",
        parentId: (m.get("parent") as string | null) ?? null,
        order: (m.get("order") as number) ?? 0,
        createdAt: (m.get("createdAt") as number) ?? 0,
        updatedAt: (m.get("updatedAt") as number) ?? 0,
      };
      const list: Record<string, Item> = {};
      (m.get("items") as Y.Map<Y.Map<unknown>> | undefined)?.forEach((im, iid) => {
        const it: Record<string, unknown> = { ...(im.toJSON() as Record<string, unknown>), id: iid };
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
        list[iid] = it as unknown as Item;
      });
      items[id] = list;
    });
    // 連結的資料庫：名稱和屬性用來源的
    for (const list of Object.values(items))
      for (const it of Object.values(list)) {
        if (it.type !== "database" || !it.source) continue;
        const src = items[it.source.boardId]?.[it.source.dbId];
        if (src?.type === "database") {
          it.title = src.title;
          it.props = src.props;
        } else it.lost = true;
      }
    return { cards, boards, items };
  }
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
