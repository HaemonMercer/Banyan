// 本地歷史（spec「本地歷史」）：記下來、留多久、還原、最近刪除。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { addRefs, refIds } from "./refs";
import * as A from "./actions";
import * as D from "./dbActions";
import { createDoc, docBody, renameDoc } from "./docs";
import { Store } from "./doc";
import { expired, History, KEEP, memoryBackend, type Version } from "./history";
import { captureBoard, captureCard, captureDoc, restoreBoard, restoreCard, restoreDoc, stable, type BoardData, type CardData, type DocData } from "./versions";
import { addTable } from "./table";
import { fragmentText } from "../editor/markdown";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = new Date(2026, 11, 15, 12).getTime();
let h: History;
let s: Store;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: T0 });
  s = new Store();
  h = new History(s, memoryBackend());
});
afterEach(async () => {
  await h.close();
  vi.useRealTimers();
});
const wait = (ms: number) => vi.advanceTimersByTime(ms);
const texts = async (id: string) => Promise.all((await h.list("card", id)).map(async (v) => JSON.stringify((await h.read<CardData>(v.id))!.body).match(/改 \d|開頭/)?.[0]));

describe("記錄", () => {
  it("連續的修改合成一個版本，停 5 分鐘後開始新的；和目前一樣的不列", async () => {
    const id = A.createCard(s, "# 開頭");
    wait(6000);
    wait(6 * MIN);
    A.setCardBody(s, id, "# 改 1");
    wait(1000);
    A.setCardBody(s, id, "# 改 2");
    wait(6000);
    wait(6 * MIN);
    A.setCardBody(s, id, "# 改 3");
    wait(6000);
    expect(await texts(id)).toEqual(["改 2", "開頭"]);
  });
  it("滿 10 分鐘就結束", async () => {
    const id = A.createCard(s, "# 開頭");
    for (let i = 0; i < 7; i++) {
      wait(2 * MIN);
      A.setCardBody(s, id, `# 改 ${i}`);
    }
    expect((await h.list("card", id)).length).toBe(1);
  });
  it("改了又改回來的不記", async () => {
    const id = A.createCard(s, "# 開頭");
    wait(10 * MIN);
    A.setCardBody(s, id, "# 改 1");
    wait(6000);
    A.setCardBody(s, id, "# 開頭");
    wait(6000);
    expect(await h.list("card", id)).toEqual([]);
  });
  it("第一次打開先記一個，修改之前的樣子找得回來", async () => {
    await h.close();
    const id = A.createCard(s, "# 開頭");
    h = new History(s, memoryBackend());
    h.opened("card", id);
    wait(MIN);
    A.setCardBody(s, id, "# 改 1");
    expect(await texts(id)).toEqual(["開頭"]);
  });
  it("別人的修改也記，不屬於白板的資料庫不記", async () => {
    const id = A.createCard(s, "# 開頭");
    wait(10 * MIN);
    const other = new Store();
    Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(s.doc));
    A.setCardBody(other, id, "# 改 1");
    Y.applyUpdate(s.doc, Y.encodeStateAsUpdate(other.doc), "net");
    expect(await texts(id)).toEqual(["開頭"]);
  });
});

describe("留多久", () => {
  const v = (over: Partial<Version>): Version => ({ id: String(Math.random()), kind: "card", target: "a", key: "card:a", name: "", start: 0, at: T0, hash: "", size: 10, ...over });
  it("7 天內全留，之後一天一個，90 天刪；最新的一個留著", () => {
    const list = [v({ id: "a", at: T0 - 100 * DAY }), v({ id: "b", at: T0 - 20 * DAY }), v({ id: "c", at: T0 - 20 * DAY + MIN }), v({ id: "d", at: T0 - DAY }), v({ id: "e", at: T0 - DAY + MIN })];
    expect(expired(list, T0, () => true).sort()).toEqual(["a", "b"]);
    expect(expired([list[0]], T0, () => true)).toEqual([]);
  });
  it("刪除滿 90 天全部刪掉", () => {
    expect(expired([v({ id: "a", at: T0 - KEEP - DAY, deleted: T0 - KEEP - 1 })], T0, () => false)).toEqual(["a"]);
    expect(expired([v({ id: "a", at: T0 - KEEP - DAY, deleted: T0 - DAY })], T0, () => false)).toEqual([]);
  });
  it("超過上限從最舊的開始刪", () => {
    expect(expired([v({ id: "a", at: 1 + T0 - DAY }), v({ id: "b", at: T0 }), v({ id: "c", key: "card:c", at: T0 - 2 * DAY })], T0, () => true, 20)).toEqual(["c"]);
  });
});

describe("還原", () => {
  it("卡片：內文、想法、屬性；已刪的選項略過；一步復原", () => {
    const b = A.createBoard(s);
    const db = D.createDatabase(s, b, { x: 0, y: 0 });
    const id = A.createCard(s, "# 甲\n\n第一段\n\n- 一\n- 二", { idea: true });
    A.addItem(s, b, { type: "card", cardId: id, x: 0, y: 0, w: 200, h: null, dbId: db, dbOrder: 1 } as never);
    const props = () => Object.values(s.getSnapshot().items[b]).find((i) => i.type === "database")!;
    const sel = (props() as { props: { id: string; type: string; options: { id: string }[] }[] }).props.find((p) => p.type === "select")!;
    D.setValue(s, [id], sel.id, sel.options[0].id);
    const was = captureCard(s, id)!;
    A.setCardBody(s, id, "# 乙");
    A.setIdea(s, [id], false);
    D.setValue(s, [id], sel.id, sel.options[1].id);
    const mid = stable(captureCard(s, id));
    s.undo.stopCapturing();
    restoreCard(s, id, was);
    s.undo.stopCapturing();
    expect(stable(captureCard(s, id))).toBe(stable(was));
    s.undo.undo();
    expect(stable(captureCard(s, id))).toBe(mid);
    restoreCard(s, id, { ...was, props: { [sel.id]: "不在的選項", nope: 1 } });
    expect(captureCard(s, id)!.props).toEqual({});
  });
  it("文獻：刪掉再還原會回到文獻庫", () => {
    const [id] = addRefs(s, [{ csl: { type: "book", title: "書" }, notes: "筆記" }]);
    const was = captureCard(s, id)!;
    A.deleteCard(s, id);
    expect(refIds(s.getSnapshot())).toEqual([]);
    restoreCard(s, id, was);
    expect(refIds(s.getSnapshot())).toEqual([id]);
    expect(s.getSnapshot().cards[id].name).toBe("書");
  });
  it("文件：內容與名稱", () => {
    const b = A.createBoard(s);
    createDoc(s, b, { x: 0, y: 0, w: 320, h: null }, [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "第一章" }] }]);
    const id = [...s.docs.keys()][0];
    const was = captureDoc(s, id)!;
    renameDoc(s, id, "改名");
    s.transact(() => docBody(s, id)!.delete(0, 1));
    restoreDoc(s, id, was);
    expect(stable(captureDoc(s, id))).toBe(stable(was));
  });
  it("白板：移動、刪除、新增都回到原本；刪掉的卡片和連線略過；子白板留著", () => {
    const b = A.createBoard(s, "論文");
    const c = ["甲", "乙", "丙"].map((t) => A.createCard(s, `# ${t}`));
    const [x, y, z] = c.map((cardId, i) => A.addItem(s, b, { type: "card", cardId, x: i * 300, y: 0, w: 200, h: null }).id);
    A.addItem(s, b, { type: "edge", from: x, to: y, label: "", arrow: "end", style: "straight", color: "default" });
    A.addItem(s, b, { type: "edge", from: y, to: z, label: "", arrow: "end", style: "straight", color: "default" });
    A.addItem(s, b, { type: "text", text: "**字**", x: 0, y: 400, w: 200, h: null });
    addTable(s, b, { x: 0, y: 600 });
    D.createDatabase(s, b, { x: 900, y: 0 });
    const was = captureBoard(s, b)!;
    A.updateItem(s, b, x, { x: 999 });
    A.removeItems(s, b, [y]);
    A.addItem(s, b, { type: "node", text: "多的", x: 0, y: 0, w: 100, h: null });
    const sub = A.createBoard(s, "下層", b);
    A.renameBoard(s, b, "改名");
    restoreBoard(s, b, was);
    const now = captureBoard(s, b)!;
    expect(Object.values(now.items).filter((i) => i.type === "board").length).toBe(1);
    for (const [k, i] of Object.entries(now.items)) if (i.type === "board") delete now.items[k];
    expect(stable(now)).toBe(stable(was));
    expect(s.boards.has(sub)).toBe(true);
    A.deleteCard(s, c[2]);
    expect(restoreBoard(s, b, was).lost).toBe(1);
    expect(Object.values(captureBoard(s, b)!.items).filter((i) => i.type === "edge").length).toBe(1);
  });
});

describe("最近刪除", () => {
  it("刪除當下的樣子；⌘Z 救回來就不列；空的不記", async () => {
    const id = A.createCard(s, "# 開頭");
    const empty = A.createCard(s);
    s.undo.stopCapturing();
    A.deleteCards(s, [id, empty]);
    s.undo.stopCapturing();
    const [v, ...rest] = await h.deleted();
    expect(rest).toEqual([]);
    expect(v.name).toBe("開頭");
    s.undo.undo();
    expect(await h.deleted()).toEqual([]);
    s.undo.redo();
    expect((await h.deleted()).length).toBe(1);
    restoreCard(s, id, (await h.read<CardData>(v.id))!);
    expect(s.getSnapshot().cards[id].name).toBe("開頭");
    expect(await h.deleted()).toEqual([]);
  });
  it("白板連同文件一起回來，下層各自一列，資料庫的值也回來", async () => {
    const top = A.createBoard(s, "上");
    const b = A.createBoard(s, "中", top);
    A.createBoard(s, "下", b);
    A.createCard(s, "# 無關");
    const card = A.createCard(s, "# 卡");
    const db = D.createDatabase(s, b, { x: 0, y: 0 });
    A.addItem(s, b, { type: "card", cardId: card, x: 0, y: 0, w: 200, h: null, dbId: db, dbOrder: 1 } as never);
    const item = s.getSnapshot().items[b][db] as unknown as { props: { id: string; type: string; options: { id: string }[] }[] };
    const sel = item.props.find((p) => p.type === "select")!;
    D.setValue(s, [card], sel.id, sel.options[0].id);
    createDoc(s, b, { x: 5, y: 6, w: 320, h: null }, [{ type: "paragraph", content: [{ type: "text", text: "稿子" }] }]);
    const docId = [...s.docs.keys()][0];
    A.deleteBoard(s, b);
    const list = await h.deleted();
    expect(list.map((v) => v.name).sort()).toEqual(["下", "中"].sort());
    const v = list.find((x) => x.target === b)!;
    const data = (await h.read<BoardData>(v.id))!;
    restoreBoard(s, b, data, { from: v.from, docs: await h.docs([docId]) });
    expect(s.getSnapshot().boards[b].parentId).toBe(top);
    expect(Object.values(s.getSnapshot().items[top]).some((i) => i.type === "board" && i.boardId === b)).toBe(true);
    expect(fragmentText(docBody(s, docId)!)).toContain("稿子");
    expect(s.getSnapshot().cards[card].props![sel.id]).toBe(sel.options[0].id);
    expect((await h.deleted()).map((x) => x.name)).toEqual(["下"]);
  });
  it("文件放回原本的白板；白板不在了就放進新的白板", async () => {
    const b = A.createBoard(s, "稿");
    const item = createDoc(s, b, { x: 50, y: 60, w: 320, h: null }, [{ type: "paragraph", content: [{ type: "text", text: "稿子" }] }]);
    const id = [...s.docs.keys()][0];
    A.removeItems(s, b, [item]);
    const [v] = await h.deleted();
    const data = (await h.read<DocData>(v.id))!;
    expect(restoreDoc(s, id, data, v.from)).toBe(b);
    expect(s.getSnapshot().items[b][item]).toMatchObject({ x: 50, y: 60, docId: id });
    A.deleteBoard(s, b);
    const nb = restoreDoc(s, id, data, v.from)!;
    expect(s.getSnapshot().boards[nb].title).toBe("還原的文件");
  });
  it("別人刪的：之前記過版本才有", async () => {
    const a = A.createCard(s, "# 記過");
    wait(6000);
    const other = new Store();
    Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(s.doc));
    A.deleteCard(other, a);
    Y.applyUpdate(s.doc, Y.encodeStateAsUpdate(other.doc), "net");
    expect((await h.deleted()).map((v) => v.name)).toEqual(["記過"]);
  });
});
