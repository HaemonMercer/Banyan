import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { P, REFS_BOARD, REFS_DB } from "../refs/ids";
import * as A from "./actions";
import * as D from "./dbActions";
import { valueOf } from "./database";
import { Store } from "./doc";
import * as R from "./refs";

const book = (title: string, extra: object = {}) => ({ csl: { type: "book" as const, title, author: [{ family: "Carter", given: "Anne" }], issued: { "date-parts": [[2016]] }, ...extra } });

describe("文獻庫", () => {
  it("內建的文獻庫用固定 id，建立一次；不進復原紀錄", () => {
    const s = new Store();
    R.ensureRefs(s);
    R.ensureRefs(s);
    const db = s.getSnapshot().items[REFS_BOARD][REFS_DB];
    expect(db.type).toBe("database");
    if (db.type !== "database") return;
    expect(db.props.map((p) => p.id)).toEqual([P.author, P.year, P.type, P.source, P.ident, P.tags, P.coll, P.added, P.attach, P.names]);
    expect(db.props.every((p) => p.locked)).toBe(true);
    expect(s.undo.undoStack).toHaveLength(0);
    // 不出現在白板清單
    expect(s.getSnapshot().boards[REFS_BOARD]).toBeUndefined();
  });

  it("從嵌入白板的文獻庫放進卡片：變成文獻，文獻庫頁看得到；以前放進來、缺書目資料的，打開時補上", () => {
    const s = new Store();
    R.ensureRefs(s);
    const b = A.createBoard(s, "A");
    const link = D.createLink(s, b, { x: 0, y: 0 }, { boardId: REFS_BOARD, dbId: REFS_DB });
    const snap = s.getSnapshot();
    const db = snap.items[b][link];
    if (db.type !== "database") throw new Error("not a database");
    const card = A.createCard(s);
    D.renameCard(s, card, "Bakudo");
    D.putInDb(s, b, [card], { dbId: link, viewId: db.views[0].id });
    expect(R.refIds(s.getSnapshot())).toEqual([card]);
    expect(s.getSnapshot().cards[card].ref).toBeTruthy();

    // 舊資料：在文獻庫裡但沒有 ref
    s.cards.get(card)!.delete("ref");
    expect(R.refIds(s.getSnapshot())).toEqual([]);
    const undo = s.undo.undoStack.length;
    R.ensureRefs(s);
    expect(R.refIds(s.getSnapshot())).toEqual([card]);
    expect(s.undo.undoStack).toHaveLength(undo);
  });

  it("兩台裝置都建立過：合併後還是一份", () => {
    const a = new Store();
    const b = new Store();
    R.ensureRefs(a);
    R.ensureRefs(b);
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
    const ids = Object.values(a.getSnapshot().items[REFS_BOARD]).filter((i) => i.type === "database");
    expect(ids).toHaveLength(1);
    R.addRefs(a, [book("X")]);
    expect(R.refIds(a.getSnapshot())).toHaveLength(1);
  });

  it("新增文獻：名字是書目的標題，內建欄讀書目資料；引用鍵自動產生、不重複；一次是一步復原", () => {
    const s = new Store();
    const ids = R.addRefs(s, [{ ...book("Time"), tags: ["拖延", "情緒"], notes: "# 重點\n\n筆記" }, book("Time 2")]);
    const snap = s.getSnapshot();
    const card = snap.cards[ids[0]];
    expect(card.name).toBe("Time");
    expect(card.body).toContain("筆記");
    expect(card.ref?.["citation-key"]).toBe("carter2016");
    expect(snap.cards[ids[1]].ref?.["citation-key"]).toBe("carter2016a");
    const db = snap.items[REFS_BOARD][REFS_DB];
    if (db.type !== "database") throw new Error();
    const prop = (id: string) => db.props.find((p) => p.id === id)!;
    expect(valueOf(card, prop(P.author))).toBe("Carter, A.");
    expect(valueOf(card, prop(P.year))).toBe(2016);
    expect(valueOf(card, prop(P.type))).toBe("book");
    const tags = valueOf(card, prop(P.tags)) as string[];
    expect(tags.map((t) => prop(P.tags).options.find((o) => o.id === t)?.name)).toEqual(["拖延", "情緒"]);
    expect(R.refIds(snap)).toEqual(ids);
    s.undo.undo();
    expect(R.refIds(s.getSnapshot())).toEqual([]);
  });

  it("改書目資料就是改名字", () => {
    const s = new Store();
    const [id] = R.addRefs(s, [book("Old")]);
    R.setRefField(s, id, "title", "New");
    R.setRefField(s, id, "volume", "3");
    R.setRefField(s, id, "volume", "");
    expect(s.getSnapshot().cards[id].name).toBe("New");
    expect(s.getSnapshot().cards[id].ref).not.toHaveProperty("volume");
  });

  it("收藏集：樹狀、可以在好幾個；收藏集的選項跟著收藏集", () => {
    const s = new Store();
    const thesis = R.createCollection(s, "論文");
    const ch2 = R.createCollection(s, "第二章", thesis);
    const todo = R.createCollection(s, "待讀");
    const [a, b] = R.addRefs(s, [book("A"), book("B")], { collection: ch2 });
    expect(R.addToCollection(s, [a, b], todo)).toBe(2);
    expect(R.addToCollection(s, [a], todo)).toBe(0);
    let snap = s.getSnapshot();
    expect(R.collsOf(snap.cards[a])).toEqual([ch2, todo]);
    expect(R.withDescendants(snap, thesis)).toEqual([thesis, ch2]);
    const db = snap.items[REFS_BOARD][REFS_DB];
    if (db.type !== "database") throw new Error();
    expect(db.props.find((p) => p.id === P.coll)!.options.map((o) => o.name)).toEqual(["論文", "第二章", "待讀"]);
    // 移出只拿掉歸屬
    R.removeFromCollection(s, [b], todo);
    expect(R.collsOf(s.getSnapshot().cards[b])).toEqual([ch2]);
    // 換上層、不能放進自己底下
    R.moveCollection(s, thesis, ch2, 0);
    expect(s.getSnapshot().collections[thesis].parentId).toBeNull();
    R.moveCollection(s, todo, thesis, 0);
    snap = s.getSnapshot();
    expect(snap.collections[todo].parentId).toBe(thesis);
    // 刪除收藏集和下層：文獻還在
    R.deleteCollection(s, thesis);
    snap = s.getSnapshot();
    expect(Object.keys(snap.collections)).toEqual([]);
    expect(R.collsOf(snap.cards[a])).toEqual([]);
    expect(R.refIds(snap)).toHaveLength(2);
  });

  it("卡片變成文獻、移出文獻庫：卡片和筆記留著，名字寫回內文", () => {
    const s = new Store();
    const c = A.createCard(s, "# 一張卡片\n\n內容");
    A.setIdea(s, [c], true);
    R.makeRefs(s, [c]);
    let card = s.getSnapshot().cards[c];
    expect(card.ref).toEqual({ type: "document", title: "一張卡片" });
    expect(card.idea).toBeUndefined();
    expect(R.refIds(s.getSnapshot())).toEqual([c]);
    R.setRefField(s, c, "title", "書目標題");
    R.unmakeRefs(s, [c]);
    card = s.getSnapshot().cards[c];
    expect(card.ref).toBeUndefined();
    expect(card.name).toBe("書目標題");
    expect(R.refIds(s.getSnapshot())).toEqual([]);
  });

  it("可能重複的兩兩成對；按「不是重複」就不再列出", () => {
    const s = new Store();
    const [a, b, c, d] = R.addRefs(s, [book("Time, Motivation"), book("time motivation"), book("Other", { DOI: "10.1/x" }), book("Another", { DOI: "10.1/X" })]);
    expect(R.duplicates(s.getSnapshot())).toEqual([
      { a, b, reason: "title" },
      { a: c, b: d, reason: "doi" },
    ]);
    R.notDuplicate(s, a, b);
    expect(R.duplicates(s.getSnapshot())).toEqual([{ a: c, b: d, reason: "doi" }]);
  });

  it("合併：選的欄位、筆記、收藏集、白板上的位置、連結都到留下的那一張；可以復原", () => {
    const s = new Store();
    const coll = R.createCollection(s, "C");
    const [a] = R.addRefs(s, [{ ...book("Same"), notes: "A 的筆記" }]);
    const [b] = R.addRefs(s, [{ ...book("Same", { publisher: "P", ISBN: "1" }), notes: "B 的筆記" }], { collection: coll });
    const board = A.createBoard(s, "白板");
    const onBoard = A.addItem(s, board, { type: "card", cardId: b, x: 0, y: 0, w: 200, h: null }).id;
    const linker = A.createCard(s);
    s.transact(() => {
      const body = s.cards.get(linker)!.get("body") as Y.XmlFragment;
      body.delete(0, body.length);
      const p = new Y.XmlElement("paragraph");
      const link = new Y.XmlElement("cardLink");
      link.setAttribute("id", b);
      p.insert(0, [link]);
      body.insert(0, [p]);
    });
    s.undo.stopCapturing();
    R.mergeRefs(s, a, b, ["publisher"]);
    const snap = s.getSnapshot();
    expect(snap.cards[b]).toBeUndefined();
    expect(snap.cards[a].ref).toMatchObject({ publisher: "P" });
    expect(snap.cards[a].ref).not.toHaveProperty("ISBN");
    expect(snap.cards[a].body).toContain("A 的筆記");
    expect(snap.cards[a].body).toContain("B 的筆記");
    expect(R.collsOf(snap.cards[a])).toEqual([coll]);
    expect(snap.items[board][onBoard]).toMatchObject({ cardId: a });
    expect(R.refIds(snap)).toEqual([a]);
    const linkEl = ((s.cards.get(linker)!.get("body") as Y.XmlFragment).get(0) as Y.XmlElement).get(0) as Y.XmlElement;
    expect(linkEl.getAttribute("id")).toBe(a);
    s.undo.undo();
    expect(s.getSnapshot().cards[b]).toBeDefined();
    expect(R.refIds(s.getSnapshot())).toEqual([a, b]);
  });

  it("更多類型：換成遊戲、再換回來，已填的值都在；表格的類型、作者照類型", () => {
    const s = new Store();
    const [id] = R.addRefs(s, [{ csl: { type: "motion_picture", title: "Inception", director: [{ family: "Nolan", given: "Christopher" }], author: [{ family: "Nolan", given: "Jonathan" }], issued: { "date-parts": [[2010]] }, publisher: "Warner Bros." } }]);
    const db = () => {
      const d = s.getSnapshot().items[REFS_BOARD][REFS_DB];
      if (d.type !== "database") throw new Error();
      return d;
    };
    const val = (prop: string) => valueOf(s.getSnapshot().cards[id], db().props.find((p) => p.id === prop)!);
    expect(val(P.type)).toBe("motion_picture");
    expect(val(P.author)).toBe("Nolan, C.");
    expect(val(P.source)).toBe("Warner Bros.");
    R.setRefType(s, id, "game");
    expect(s.getSnapshot().cards[id].ref).toMatchObject({ type: "software", genre: "遊戲", director: [{ family: "Nolan" }] });
    expect(val(P.type)).toBe("game");
    expect(val(P.author)).toBe("Nolan, J.");
    R.setRefType(s, id, "motion_picture");
    expect(s.getSnapshot().cards[id].ref?.genre).toBeUndefined();
    expect(val(P.author)).toBe("Nolan, C.");
    expect(db().props.find((p) => p.id === P.type)!.options.map((o) => o.id)).toContain("podcast");
  });

  it("舊的文獻庫（8 種類型）打開時換成新的類型清單", () => {
    const s = new Store();
    R.ensureRefs(s);
    const props = s.boards.get(REFS_BOARD)!.get("items") as Y.Map<Y.Map<unknown>>;
    const pm = props.get(REFS_DB)!.get("props") as Y.Map<{ options: { id: string }[] }>;
    pm.set(P.type, { ...pm.get(P.type)!, options: [{ id: "book" }] });
    R.ensureRefs(s);
    const d = s.getSnapshot().items[REFS_BOARD][REFS_DB];
    if (d.type !== "database") throw new Error();
    expect(d.props.find((p) => p.id === P.type)!.options).toHaveLength(29);
    expect(s.undo.undoStack).toHaveLength(0);
  });

  it("檢視者不能新增", () => {
    const s = new Store();
    s.readOnly = true;
    expect(R.addRefs(s, [book("X")])).toEqual([]);
    expect(s.boards.has(REFS_BOARD)).toBe(false);
  });
});

