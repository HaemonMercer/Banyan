import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Store } from "./doc";
import * as A from "./actions";
import { fragmentFromMarkdown } from "../editor/markdown";

const box = { x: 0, y: 0, w: 200, h: null };

function setup() {
  const s = new Store();
  const b1 = A.createBoard(s, "A");
  const b2 = A.createBoard(s, "B");
  const c = A.createCard(s, "內容");
  return { s, b1, b2, c };
}

const st = (s: Store, fn: () => void) => s.doc.transact(fn);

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
    // 編輯器改的是段落裡的文字，兩邊各打一段
    const para = (st: Store) => (A.cardBody(st, c)!.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    st(s, () => para(s).insert(0, "前面"));
    st(other, () => para(other).insert(2, "後面"));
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
    expect(s.getSnapshot().items[p][entryId!]).toMatchObject({ type: "board", boardId: id, x: -10, y: 78 });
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
    const card = A.createCard(s, "# 卡");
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

describe("卡片名字", () => {
  it("名字是整份內容的第一個標題；摘要不含名字", () => {
    const s = new Store();
    const c = A.createCard(s, "前言段落\n\n## 研究問題\n\n敘事與拖延\n\n### 方法");
    expect(s.getSnapshot().cards[c]).toMatchObject({ name: "研究問題", rest: "前言段落\n敘事與拖延\n方法" });
  });

  it("沒有標題時用第一個非空白行；全空是空字串", () => {
    const s = new Store();
    const a = A.createCard(s, "\n\n隨手記一行\n第二行");
    const b = A.createCard(s);
    expect(s.getSnapshot().cards[a].name).toBe("隨手記一行");
    expect(s.getSnapshot().cards[b].name).toBe("");
    expect((A.cardBody(s, b)!.get(0) as Y.XmlElement).nodeName).toBe("heading");
  });

  it("改內容的標題，名字跟著變", () => {
    const s = new Store();
    const c = A.createCard(s, "# 舊名");
    A.setCardBody(s, c, "# 新名\n\n內容");
    expect(s.getSnapshot().cards[c].name).toBe("新名");
  });

  it("舊資料搬移：標題變成內容最前面的標題 1，拿掉 title，不進復原紀錄", () => {
    const s = new Store();
    s.transact(() => {
      const withBody = new Y.Map<unknown>();
      withBody.set("title", "研究問題");
      withBody.set("body", fragmentFromMarkdown("敘事與拖延"));
      s.cards.set("a", withBody);
      const empty = new Y.Map<unknown>();
      empty.set("title", "只有標題");
      empty.set("body", fragmentFromMarkdown(""));
      s.cards.set("b", empty);
      const none = new Y.Map<unknown>();
      none.set("title", "");
      none.set("body", fragmentFromMarkdown("沒有標題"));
      s.cards.set("c", none);
    });
    s.undo.clear();
    A.migrateCardTitles(s);
    const cards = s.getSnapshot().cards;
    expect(cards.a).toMatchObject({ name: "研究問題", body: "研究問題\n敘事與拖延" });
    expect(cards.b).toMatchObject({ name: "只有標題", body: "只有標題" });
    expect(cards.c).toMatchObject({ name: "沒有標題", body: "沒有標題" });
    expect(s.cards.get("a")!.has("title")).toBe(false);
    expect(s.undo.undoStack).toHaveLength(0);
  });
});

describe("Markdown 內文", () => {
  it("建卡片時把 Markdown 轉成文件，快照是每個區塊一行的純文字", () => {
    const s = new Store();
    const c = A.createCard(s, "# 標題\n\n有 **粗體** 的段落\n\n- 一\n- 二\n\n- [x] 完成");
    const frag = A.cardBody(s, c)!;
    expect(frag.toArray().map((e) => (e as Y.XmlElement).nodeName)).toEqual(["heading", "paragraph", "bulletList", "taskList"]);
    expect(s.getSnapshot().cards[c].body).toBe("標題\n有 粗體 的段落\n一\n二\n完成");
  });

  it("#### 以下當成標題 3", () => {
    const s = new Store();
    const c = A.createCard(s, "#### 小標");
    expect((A.cardBody(s, c)!.get(0) as Y.XmlElement).getAttribute("level")).toBe(3);
  });

  it("舊資料搬移：純文字內文與文字物件都換成文件，內容不變，不進復原紀錄", () => {
    const s = new Store();
    const b = A.createBoard(s, "A");
    s.transact(() => {
      const m = new Y.Map<unknown>();
      m.set("title", "舊卡");
      const t = new Y.Text();
      t.insert(0, "第一行\n\n第二行");
      m.set("body", t);
      s.cards.set("old", m);
      const im = new Y.Map<unknown>();
      for (const [k, v] of Object.entries({ type: "text", text: "舊文字", x: 0, y: 0, w: 100, h: null, color: "default", z: 1 })) im.set(k, v);
      (s.boards.get(b)!.get("items") as Y.Map<Y.Map<unknown>>).set("t", im);
    });
    s.undo.clear();
    A.migrateRichText(s);
    expect(A.cardBody(s, "old")).toBeInstanceOf(Y.XmlFragment);
    expect(s.getSnapshot().cards.old.body).toBe("第一行\n第二行");
    expect(A.textDoc(s, b, "t")).toBeInstanceOf(Y.XmlFragment);
    expect(s.getSnapshot().items[b].t).toMatchObject({ type: "text", text: "舊文字" });
    expect(s.undo.undoStack).toHaveLength(0);
  });

  it("貼回同一個白板：卡片與文字都複製格式", () => {
    const s = new Store();
    const b = A.createBoard(s, "A");
    const c = A.createCard(s, "**粗**");
    const a = A.addItem(s, b, { type: "card", cardId: c, ...box }).id;
    const t = A.addItem(s, b, { type: "text", text: "# 大標", ...box }).id;
    const snap = s.getSnapshot();
    const ids = A.paste(s, b, { sourceBoard: b, items: [snap.items[b][a], snap.items[b][t]] }, 20, 20);
    const after = s.getSnapshot().items[b];
    const newCard = after[ids[0]] as { cardId: string };
    expect(newCard.cardId).not.toBe(c);
    expect(A.cardBody(s, newCard.cardId)!.toString()).toBe(A.cardBody(s, c)!.toString());
    expect(A.textDoc(s, b, ids[1])!.toString()).toBe(A.textDoc(s, b, t)!.toString());
    expect(after[ids[1]]).toMatchObject({ type: "text", text: "大標" });
  });
});

describe("想法標籤", () => {
  it("新增時帶標籤、標上與拿掉、可以復原，不改最後修改時間", () => {
    const { s, c } = setup();
    const idea = A.createCard(s, "# 想到的", { idea: true });
    expect(s.getSnapshot().cards[idea].idea).toBe(true);
    expect(s.getSnapshot().cards[c].idea).toBeUndefined();
    const before = s.getSnapshot().cards[c].updatedAt;
    s.undo.stopCapturing();
    A.setIdea(s, [c], true);
    expect(s.getSnapshot().cards[c].idea).toBe(true);
    expect(s.getSnapshot().cards[c].updatedAt).toBe(before);
    s.undo.stopCapturing();
    A.setIdea(s, [c, idea], false);
    expect(s.getSnapshot().cards[c].idea).toBeUndefined();
    expect(s.getSnapshot().cards[idea].idea).toBeUndefined();
    s.undo.undo();
    expect(s.getSnapshot().cards[c].idea).toBe(true);
    expect(s.getSnapshot().cards[idea].idea).toBe(true);
  });

  it("檢視者不能改", () => {
    const { s, c } = setup();
    s.readOnly = true;
    A.setIdea(s, [c], true);
    expect(s.getSnapshot().cards[c].idea).toBeUndefined();
  });
});
