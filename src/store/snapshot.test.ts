// 快照只更新變動的部分：結果要和整份重算的一樣。
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as A from "./actions";
import * as D from "./dbActions";
import { Store } from "./doc";

/** 用同一份 Yjs 文件從頭算 */
const fresh = (s: Store) => new Store(s.doc).getSnapshot();

describe("快照", () => {
  it("隨機操作後，和整份重算的一樣（含復原、別的裝置的修改）", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const s = new Store();
    const remote = new Store();
    s.doc.on("update", (u: Uint8Array, o: unknown) => o !== "net" && Y.applyUpdate(remote.doc, u, "net"));
    remote.doc.on("update", (u: Uint8Array, o: unknown) => o !== "net" && Y.applyUpdate(s.doc, u, "net"));
    s.getSnapshot();
    const boards = [A.createBoard(s, "一"), A.createBoard(s, "二")];
    const db = D.createDatabase(s, boards[0], { x: 0, y: 0 });
    D.createLink(s, boards[1], { x: 0, y: 0 }, { boardId: boards[0], dbId: db });
    const base = () => Object.keys(s.getSnapshot().cards);
    for (let i = 0; i < 300; i++) {
      const on = rnd(2) ? s : remote;
      const cards = base();
      const pick = cards[rnd(cards.length || 1)];
      const b = boards[rnd(2)];
      const alive = on.boards.has(b);
      const items = Object.values(on.getSnapshot().items[b] ?? {});
      const item = items[rnd(items.length || 1)];
      switch (rnd(11)) {
        case 0:
        case 1: {
          const id = A.createCard(on, `# 卡 ${i}`);
          if (alive) A.addItem(on, b, { type: "card", cardId: id, x: i, y: 0, w: 200, h: null });
          break;
        }
        case 2: if (pick) A.setCardBody(on, pick, `# 改 ${i}\n\n內容`); break;
        case 3: if (pick) on.transact(() => {
          const link = new Y.XmlElement("cardLink");
          link.setAttribute("id", cards[0]);
          const p = new Y.XmlElement("paragraph");
          p.insert(0, [link]);
          (on.cards.get(pick)!.get("body") as Y.XmlFragment).insert(0, [p]);
        }); break;
        case 4: if (pick && rnd(3) === 0) A.deleteCard(on, pick); break;
        case 5: if (item && "x" in item) A.updateItem(on, b, item.id, { x: i }); break;
        case 6: if (item && rnd(3) === 0 && item.type === "card") A.removeItems(on, b, [item.id]); break;
        case 7: if (alive) A.renameBoard(on, b, `板 ${i}`); break;
        case 8: if (on.getSnapshot().items[boards[0]]?.[db]) D.addProp(on, boards[0], db, `屬性 ${i}`, "number"); break;
        case 9: if (rnd(2)) on.undo.undo(); else on.undo.redo(); break;
        case 10: if (alive) A.addItem(on, b, { type: "text", text: `字 ${i}`, x: 0, y: 0, w: 100, h: null }); break;
      }
      if (rnd(3) === 0) {
        expect(s.getSnapshot()).toEqual(fresh(s));
        expect(remote.getSnapshot()).toEqual(fresh(remote));
      }
    }
    A.removeItems(s, boards[0], [db]);
    expect(s.getSnapshot()).toEqual(fresh(s));
    s.undo.undo();
    expect(s.getSnapshot()).toEqual(fresh(s));
    if (s.boards.has(boards[0])) A.deleteBoard(s, boards[0]);
    expect(s.getSnapshot()).toEqual(fresh(s));
  });

  it("被連結的卡片改名，連過去的卡片名字跟著變", () => {
    const s = new Store();
    const a = A.createCard(s, "# 甲");
    const b = A.createCard(s);
    s.transact(() => {
      const link = new Y.XmlElement("cardLink");
      link.setAttribute("id", a);
      const p = new Y.XmlElement("paragraph");
      p.insert(0, [link]);
      (s.cards.get(b)!.get("body") as Y.XmlFragment).insert(0, [p]);
    });
    expect(s.getSnapshot().cards[b].name).toBe("甲");
    A.setCardBody(s, a, "# 乙");
    expect(s.getSnapshot().cards[b].name).toBe("乙");
  });

  it("沒變的物件沿用原本的；1 萬張卡片時改一張 16 毫秒內", () => {
    const s = new Store();
    const ids: string[] = [];
    s.transact(() => {
      for (let i = 0; i < 10000; i++) {
        const m = new Y.Map<unknown>();
        const f = new Y.XmlFragment();
        const h = new Y.XmlElement("heading");
        h.insert(0, [new Y.XmlText(`卡片 ${i}`)]);
        f.insert(0, [h]);
        m.set("body", f);
        s.cards.set(String(i), m);
        ids.push(String(i));
      }
    });
    const before = s.getSnapshot();
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      s.transact(() => (((s.cards.get(ids[i])!.get("body") as Y.XmlFragment).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, "x"));
      const t = performance.now();
      s.getSnapshot();
      times.push(performance.now() - t);
    }
    expect(s.getSnapshot().cards["0"].name).toBe("x卡片 0");
    expect(s.getSnapshot().cards["500"]).toBe(before.cards["500"]);
    expect(s.getSnapshot().items).toEqual(before.items);
    times.sort((a, b) => a - b);
    expect(times[10]).toBeLessThan(16);
  });
});

it("不認得的物件（例如拿掉的互動畫布）：畫面上略過，資料留著，連到它的線不會出錯", () => {
  const s = new Store();
  const b = A.createBoard(s, "板");
  const cardId = A.createCard(s, "# 卡");
  const { id } = A.addItem(s, b, { type: "card", cardId, x: 0, y: 0, w: 200, h: null });
  const old = () => A.toYMap({ type: "sketch", engine: "p5", code: "x", x: 0, y: 0, w: 480, h: 320, z: 9 });
  s.transact(() => A.itemsOf(s, b)!.set("old", old()));
  A.addItem(s, b, { type: "edge", from: id, to: "old", arrow: "end" } as never);
  expect(s.getSnapshot().items[b].old).toBeUndefined();
  expect(s.getSnapshot()).toEqual(fresh(s));
  // 只有這一個物件變了，走部分更新
  s.transact(() => A.itemsOf(s, b)!.get("old")!.set("x", 5));
  expect(s.getSnapshot().items[b].old).toBeUndefined();
  expect(A.edgeLinksOf(s, cardId)).toEqual([]);
  expect(A.itemsOf(s, b)!.get("old")!.get("code")).toBe("x");
});
