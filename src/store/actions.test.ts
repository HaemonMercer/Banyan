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

describe("卡片摺疊", () => {
  it("摺疊只存在這個白板的物件上，可以復原，高度保留", () => {
    const { s, b1, b2, c } = setup();
    const a = A.addItem(s, b1, { type: "card", cardId: c, ...box, h: 160 }).id;
    const b = A.addItem(s, b2, { type: "card", cardId: c, ...box }).id;
    const t = A.addItem(s, b1, { type: "text", text: "x", ...box }).id;
    s.undo.stopCapturing();
    A.setCollapsed(s, b1, [a, t], true);
    const snap = s.getSnapshot();
    expect(snap.items[b1][a]).toMatchObject({ collapsed: true, h: 160 });
    expect(snap.items[b1][t]).not.toHaveProperty("collapsed");
    expect(snap.items[b2][b]).not.toHaveProperty("collapsed");
    s.undo.undo();
    expect(s.getSnapshot().items[b1][a]).not.toMatchObject({ collapsed: true });
  });
});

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

describe("白板層級", () => {
  const titles = (s: Store, ids: string[]) => ids.map((id) => s.getSnapshot().boards[id].title);

  it("在白板裡建子白板：是它的下層，上層畫布有入口", () => {
    const s = new Store();
    const p = A.createBoard(s, "P");
    const { id, entryId } = A.createBoardIn(s, "C", { parent: p, at: { x: 100, y: 100 } });
    expect(s.getSnapshot().boards[id].parentId).toBe(p);
    expect(s.getSnapshot().items[p][entryId!]).toMatchObject({ type: "board", boardId: id, x: -10, y: 40 });
    expect(A.childrenOf(s, p)).toEqual([id]);
    expect(A.ancestorsOf(s, id)).toEqual([p]);
  });

  it("搬家：舊上層的入口拿掉，新上層放入口；不能搬到自己的下層", () => {
    const s = new Store();
    const a = A.createBoard(s, "A");
    const b = A.createBoard(s, "B");
    const c = A.createBoardIn(s, "C", { parent: a }).id;
    const d = A.createBoardIn(s, "D", { parent: c }).id;
    expect(A.moveBoard(s, c, b, { at: { x: 0, y: 0 } }).ok).toBe(true);
    const snap = s.getSnapshot();
    expect(snap.items[a]).toEqual({});
    expect(Object.values(snap.items[b]).map((i) => i.type === "board" && i.boardId)).toEqual([c]);
    expect(A.moveBoard(s, b, d)).toEqual({ ok: false, reason: "cycle" });
    expect(A.moveBoard(s, b, b)).toEqual({ ok: false, reason: "cycle" });
  });

  it("同一層手動排序", () => {
    const s = new Store();
    const a = A.createBoard(s, "A");
    const b = A.createBoard(s, "B");
    const c = A.createBoard(s, "C");
    A.moveBoard(s, c, null, { index: 0 });
    expect(titles(s, A.childrenOf(s, null))).toEqual(["C", "A", "B"]);
    A.moveBoard(s, c, null, { index: 1 });
    expect(titles(s, A.childrenOf(s, null))).toEqual(["A", "C", "B"]);
    void a;
    void b;
  });

  it("刪除白板：下層整棵一起刪除，卡片留著，可以復原", () => {
    const s = new Store();
    const a = A.createBoard(s, "A");
    const c = A.createBoardIn(s, "C", { parent: a }).id;
    const d = A.createBoardIn(s, "D", { parent: c }).id;
    const card = A.createCard(s, "卡");
    A.addItem(s, d, { type: "card", cardId: card, ...box });
    s.undo.stopCapturing();
    A.deleteBoard(s, c);
    let snap = s.getSnapshot();
    expect(Object.keys(snap.boards)).toEqual([a]);
    expect(snap.items[a]).toEqual({});
    expect(snap.cards[card]).toBeDefined();
    s.undo.undo();
    snap = s.getSnapshot();
    expect(snap.boards[d]?.parentId).toBe(c);
  });

  it("子白板入口不能複製貼上", () => {
    const s = new Store();
    const a = A.createBoard(s, "A");
    const b = A.createBoard(s, "B");
    const { entryId } = A.createBoardIn(s, "C", { parent: a });
    const clip = { sourceBoard: a, items: [s.getSnapshot().items[a][entryId!]] };
    expect(A.paste(s, b, clip, 0, 0)).toEqual([]);
    expect(A.paste(s, a, clip, 0, 0)).toEqual([]);
  });

  it("舊資料轉換：最早放了入口的白板當上層，循環的放最上層，多的入口拿掉", () => {
    const s = new Store();
    const a = A.createBoard(s, "A");
    const b = A.createBoard(s, "B");
    const c = A.createBoard(s, "C");
    s.boards.forEach((m) => {
      m.delete("parent");
      m.delete("order");
    });
    A.addItem(s, a, { type: "board", boardId: b, ...box });
    A.addItem(s, b, { type: "board", boardId: a, ...box }); // 循環
    A.addItem(s, a, { type: "board", boardId: c, ...box });
    A.addItem(s, b, { type: "board", boardId: c, ...box }); // 多的入口
    A.migrateBoardTree(s);
    const snap = s.getSnapshot();
    expect(snap.boards[a].parentId).toBe(b);
    expect(snap.boards[b].parentId).toBe(null);
    expect(snap.boards[c].parentId).toBe(a);
    const entries = (id: string) => Object.values(snap.items[id]).map((i) => i.type === "board" && i.boardId);
    expect(entries(a)).toEqual([c]);
    expect(entries(b)).toEqual([a]);
  });
});
