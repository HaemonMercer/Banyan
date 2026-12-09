// Yjs 文件的結構與快照。
//
//   cards  : Y.Map<cardId, Y.Map{ title, body: Y.Text, createdAt, updatedAt }>
//   boards : Y.Map<boardId, Y.Map{ title, parent, order, createdAt, updatedAt, items: Y.Map<itemId, Y.Map<欄位>> }>
//
// 白板組成一棵樹：parent 是上層白板的 id（最上層是 null），order 是同一層裡的順序。
//
// 白板上的物件每個欄位分開存，兩台裝置同時改同一個物件的不同欄位不會互相蓋掉；
// 同一個欄位同時被改，以最後寫入的為準。
import * as Y from "yjs";
import type { Board, Card, Item } from "./model";

export const LOCAL = "local";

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
        title: (m.get("title") as string) ?? "",
        body: (m.get("body") as Y.Text | undefined)?.toString() ?? "",
        createdAt: (m.get("createdAt") as number) ?? 0,
        updatedAt: (m.get("updatedAt") as number) ?? 0,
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
        list[iid] = { ...(im.toJSON() as object), id: iid } as Item;
      });
      items[id] = list;
    });
    return { cards, boards, items };
  }
}
