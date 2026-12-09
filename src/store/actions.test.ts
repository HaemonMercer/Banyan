import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Store } from "./doc";
import * as A from "./actions";

const box = { x: 0, y: 0, w: 200, h: null };

function setup() {
  const s = new Store();
  const b1 = A.createBoard(s, "A");
  const b2 = A.createBoard(s, "B");
  const c = A.createCard(s, "卡", "內容");
  return { s, b1, b2, c };
}

describe("白板操作", () => {
  it("同一張卡片不能在同一個白板放兩次", () => {
    const { s, b1, c } = setup();
    const r1 = A.addItem(s, b1, { type: "card", cardId: c, ...box });
    const r2 = A.addItem(s, b1, { type: "card", cardId: c, ...box, x: 50 });
    expect(r2).toEqual({ id: r1.id, existed: true });
    expect(Object.keys(s.getSnapshot().items[b1])).toHaveLength(1);
  });

  it("從白板移除不刪卡片，連線一起移除", () => {
    const { s, b1, c } = setup();
    const a = A.addItem(s, b1, { type: "card", cardId: c, ...box }).id;
    const t = A.addItem(s, b1, { type: "text", text: "x", ...box }).id;
    A.addItem(s, b1, { type: "edge", from: a, to: t, label: "", arrow: "end", style: "straight", color: "default" });
    A.removeItems(s, b1, [a]);
    const snap = s.getSnapshot();
    expect(Object.values(snap.items[b1]).map((i) => i.type)).toEqual(["text"]);
    expect(snap.cards[c]).toBeDefined();
  });

  it("刪除卡片會移除所有白板上的引用", () => {
    const { s, b1, b2, c } = setup();
    A.addItem(s, b1, { type: "card", cardId: c, ...box });
    A.addItem(s, b2, { type: "card", cardId: c, ...box });
    expect(A.boardsWithCard(s, c).sort()).toEqual([b1, b2].sort());
    A.deleteCard(s, c);
    const snap = s.getSnapshot();
    expect(snap.items[b1]).toEqual({});
    expect(snap.items[b2]).toEqual({});
  });

  it("刪除白板時卡片留著，指向它的子白板入口被移除", () => {
    const { s, b1, b2, c } = setup();
    A.addItem(s, b2, { type: "card", cardId: c, ...box });
    A.addItem(s, b1, { type: "board", boardId: b2, ...box });
    A.deleteBoard(s, b2);
    const snap = s.getSnapshot();
    expect(snap.boards[b2]).toBeUndefined();
    expect(snap.items[b1]).toEqual({});
    expect(snap.cards[c]).toBeDefined();
  });

  it("貼到別的白板是引用，貼回同一個白板建新卡片", () => {
    const { s, b1, b2, c } = setup();
    const a = A.addItem(s, b1, { type: "card", cardId: c, ...box }).id;
    const clip = { sourceBoard: b1, items: [s.getSnapshot().items[b1][a]] };
    A.paste(s, b2, clip, 10, 10);
    A.paste(s, b2, clip, 10, 10); // 已經有了，略過
    const other = Object.values(s.getSnapshot().items[b2]);
    expect(other).toHaveLength(1);
    expect(other[0]).toMatchObject({ type: "card", cardId: c });

    A.paste(s, b1, clip, 10, 10);
    const same = Object.values(s.getSnapshot().items[b1]);
    expect(same).toHaveLength(2);
    const copy = same.find((i) => i.id !== a)!;
    expect(copy.type === "card" && copy.cardId).not.toBe(c);
    expect(Object.values(s.getSnapshot().cards).filter((x) => x.body === "內容")).toHaveLength(2);
  });

  it("復原與重做", () => {
    const { s, b1 } = setup();
    s.undo.clear();
    A.addItem(s, b1, { type: "text", text: "x", ...box });
    s.undo.stopCapturing();
    expect(Object.keys(s.getSnapshot().items[b1])).toHaveLength(1);
    s.undo.undo();
    expect(Object.keys(s.getSnapshot().items[b1])).toHaveLength(0);
    s.undo.redo();
    expect(Object.keys(s.getSnapshot().items[b1])).toHaveLength(1);
  });

  it("兩台裝置同時修改可以合併", () => {
    const { s, b1, c } = setup();
    const id = A.addItem(s, b1, { type: "card", cardId: c, ...box }).id;
    const other = new Store();
    Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(s.doc));
    A.updateItem(s, b1, id, { x: 100 });
    A.updateItem(other, b1, id, { color: "red" });
    A.setCardBody(s, c, "前面內容");
    A.setCardBody(other, c, "內容後面");
    Y.applyUpdate(s.doc, Y.encodeStateAsUpdate(other.doc));
    const snap = s.getSnapshot();
    expect(snap.items[b1][id]).toMatchObject({ x: 100, color: "red" });
    expect(snap.cards[c].body).toBe("前面內容後面");
  });
});
