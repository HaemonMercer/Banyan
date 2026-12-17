import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as A from "./actions";
import { Store } from "./doc";
import { linkTarget } from "../editor/markdown";

/** 新增一張卡片並放上白板（同一次修改） */
function addCard(s: Store, b: string, at: { x: number; y: number }) {
  let id = "";
  s.transact(() => {
    id = A.createCard(s, "");
    A.addCards(s, b, [id], at);
  });
  return id;
}

/** 白板放在 b/<id>，其他在個人空間 */
function splitStore() {
  const s = new Store();
  s.route = (root, id) => (root === "boards" ? `b/${id}` : "");
  s.makePart = () => new Y.Doc();
  return s;
}

describe("好幾份文件組成一個工作區", () => {
  it("新白板放進自己的文件，卡片在個人空間；快照合起來", () => {
    const s = splitStore();
    const b = A.createBoard(s, "論文寫作");
    const card = addCard(s, b, { x: 0, y: 0 });
    expect(s.partList()).toEqual(["", `b/${b}`]);
    expect(s.part(`b/${b}`)!.getMap("boards").has(b)).toBe(true);
    expect(s.doc.getMap("boards").has(b)).toBe(false);
    expect(s.doc.getMap("cards").has(card)).toBe(true);
    const snap = s.getSnapshot();
    expect(snap.boards[b].title).toBe("論文寫作");
    expect(Object.values(snap.items[b]).some((it) => it.type === "card")).toBe(true);
  });

  it("後來加入的文件：內容出現在快照；拿掉後消失", () => {
    const s = new Store();
    s.getSnapshot();
    const other = new Store();
    const b = A.createBoard(other, "分享給我的");
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other.doc));
    s.addPart(`b/${b}`, doc);
    expect(s.getSnapshot().boards[b]?.title).toBe("分享給我的");
    s.removePart(`b/${b}`);
    expect(s.getSnapshot().boards[b]).toBeUndefined();
  });

  it("一次修改寫進兩份文件，復原一次就全部回去", () => {
    const s = splitStore();
    const b = A.createBoard(s, "白板");
    s.undo.clear();
    addCard(s, b, { x: 0, y: 0 });
    expect(s.cards.size).toBe(1);
    expect(s.undo.undoStack).toHaveLength(1);
    s.undo.undo();
    expect(s.cards.size).toBe(0);
    expect(Object.values(s.getSnapshot().items[b])).toHaveLength(0);
    s.undo.redo();
    expect(s.cards.size).toBe(1);
  });

  it("分開的兩次修改是兩步", () => {
    const s = splitStore();
    const b = A.createBoard(s, "白板");
    s.undo.clear();
    addCard(s, b, { x: 0, y: 0 });
    s.undo.stopCapturing();
    addCard(s, b, { x: 300, y: 0 });
    expect(s.undo.undoStack).toHaveLength(2);
    s.undo.undo();
    expect(s.cards.size).toBe(1);
  });

  it("唯讀的白板", () => {
    const s = splitStore();
    const b = A.createBoard(s, "白板");
    expect(s.canEditBoard(b)).toBe(true);
    s.setPartReadOnly(`b/${b}`, true);
    expect(s.canEditBoard(b)).toBe(false);
  });

  it("編輯器從白板文件裡的內容也找得到個人空間的卡片", () => {
    const s = splitStore();
    const b = A.createBoard(s, "白板");
    const card = addCard(s, b, { x: 0, y: 0 });
    expect(linkTarget(s.part(`b/${b}`)!, card)).toBe("");
    expect(linkTarget(new Y.Doc(), card)).toBeNull();
  });
});
