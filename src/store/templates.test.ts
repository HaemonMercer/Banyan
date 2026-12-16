// 模板（spec「模板」）：存、套用、換 id、日期、內建。
import { describe, expect, it } from "vitest";
import * as A from "./actions";
import * as D from "./dbActions";
import { Store } from "./doc";
import { createDoc, docBody, setPage } from "./docs";
import { mediaUses } from "./media";
import { addRefs } from "./refs";
import { addTable } from "./table";
import { applyBoard, applyCard, applyDoc, boardShape, builtins, deleteTemplate, leftOut, readTemplate, sameName, saveTemplate, templateOf, today } from "./templates";
import { fragmentText } from "../editor/markdown";
import type { DatabaseItem, Item } from "./model";
import { nameOf } from "./versions";

const items = (s: Store, b: string) => Object.values(s.getSnapshot().items[b]);
const of = <T extends Item["type"]>(s: Store, b: string, type: T) => items(s, b).filter((i): i is Extract<Item, { type: T }> => i.type === type);
const save = (s: Store, kind: "card" | "doc" | "board", id: string, name = "模") => readTemplate(s, saveTemplate(s, templateOf(s, kind, id)!, name))!;

describe("卡片與文件", () => {
  it("存、套用、換日期；改原本的不影響模板", () => {
    const s = new Store();
    const id = A.createCard(s, "# 訪談 {{日期}}\n\n{{別的}}");
    const t = save(s, "card", id);
    A.setCardBody(s, id, "# 改掉");
    const n = applyCard(s, t);
    expect(s.getSnapshot().cards[n]).toMatchObject({ name: `訪談 ${today()}` });
    expect(fragmentText(A.cardBody(s, n)!)).toContain("{{別的}}");
    expect(Object.keys(s.getSnapshot().cards)).toHaveLength(2);
  });
  it("文件帶著紙張設定；空的不能存", () => {
    const s = new Store();
    const b = A.createBoard(s);
    createDoc(s, b, { x: 0, y: 0, w: 320, h: null }, [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "緒論" }] }]);
    const id = [...s.docs.keys()][0];
    setPage(s, [id], { size: "B5" } as never);
    const item = applyDoc(s, save(s, "doc", id), b, { x: 9, y: 9, w: 320, h: null });
    const made = of(s, b, "doc").find((i) => i.id === item)!;
    expect(s.getSnapshot().docs[made.docId].page.size).toBe("B5");
    expect(fragmentText(docBody(s, made.docId)!)).toContain("緒論");
    expect(templateOf(s, "card", A.createCard(s))).toBeNull();
    expect(templateOf(s, "board", A.createBoard(s))).toBeNull();
  });
  it("取代、同名、刪除可以復原", () => {
    const s = new Store();
    const id = A.createCard(s, "# 一");
    const t = saveTemplate(s, templateOf(s, "card", id)!, "訪談 ");
    expect(sameName(s, "card", "訪談")?.id).toBe(t);
    expect(sameName(s, "doc", "訪談")).toBeUndefined();
    A.setCardBody(s, id, "# 二");
    saveTemplate(s, templateOf(s, "card", id)!, "訪談", t);
    expect(Object.keys(s.getSnapshot().templates)).toHaveLength(1);
    expect(nameOf(s, "card", applyCard(s, readTemplate(s, t)!))).toBe("二");
    s.undo.stopCapturing();
    deleteTemplate(s, t);
    expect(s.getSnapshot().templates[t]).toBeUndefined();
    s.undo.undo();
    expect(s.getSnapshot().templates[t].name).toBe("訪談");
  });
});

describe("白板", () => {
  function sample() {
    const s = new Store();
    const b = A.createBoard(s, "研究");
    const out = A.createCard(s, "# 外面");
    const c1 = A.createCard(s, "# 甲");
    const c2 = A.createCard(s, "# 乙");
    s.transact(() => {
      const body = A.cardBody(s, c2)!;
      body.insert(body.length, [A.cardBody(s, c1)!.get(0).clone()] as never);
    });
    const i1 = A.addItem(s, b, { type: "card", cardId: c1, x: 0, y: 0, w: 200, h: null }).id;
    const [ref] = addRefs(s, [{ csl: { type: "book", title: "書" } }]);
    const i2 = A.addItem(s, b, { type: "card", cardId: ref, x: 300, y: 0, w: 200, h: null }).id;
    A.addItem(s, b, { type: "edge", from: i1, to: i2, label: "", arrow: "end", style: "straight", color: "default" });
    A.addItem(s, b, { type: "text", text: "今天 {{日期}}", x: 0, y: 300, w: 200, h: null });
    addTable(s, b, { x: 0, y: 400 });
    createDoc(s, b, { x: 0, y: 800, w: 320, h: null }, [{ type: "paragraph", content: [{ type: "text", text: "稿子" }] }]);
    const db = D.createDatabase(s, b, { x: 900, y: 0 });
    A.addItem(s, b, { type: "card", cardId: c2, x: 0, y: 0, w: 200, h: null, dbId: db, dbOrder: 1 } as never);
    const sel = (s.getSnapshot().items[b][db] as DatabaseItem).props.find((p) => p.type === "select")!;
    D.setValue(s, [c2], sel.id, sel.options[1].id);
    D.createLink(s, b, { x: 0, y: 2000 }, { boardId: b, dbId: db });
    A.createBoard(s, "下層", b);
    return { s, b, db, sel, ref, c2, out };
  }
  it("套用兩次得到兩份互不影響的；文獻是同一篇；子白板不存", () => {
    const { s, b, sel, ref, c2 } = sample();
    expect(leftOut(s, b)).toEqual({ boards: true, links: false });
    const t = save(s, "board", b, "研究計畫");
    const one = applyBoard(s, t);
    const two = applyBoard(s, t);
    expect(s.getSnapshot().boards[one].title).toBe("研究計畫");
    const ids = [b, one, two].flatMap((x) => items(s, x).map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(of(s, one, "board")).toEqual([]);
    const cards = (x: string) => of(s, x, "card").map((i) => i.cardId);
    expect(cards(one).filter((c) => cards(two).includes(c))).toEqual([ref]);
    expect(cards(one).filter((c) => cards(b).includes(c))).toEqual([ref]);
    expect(of(s, one, "edge")).toHaveLength(1);
    expect(of(s, one, "text")[0].text).toBe(`今天 ${today()}`);
    // 資料庫：屬性是新的，值跟著搬，檢視和連結指到新的
    const dbs = of(s, one, "database");
    const src = dbs.find((d) => !d.source)!;
    const p = src.props.find((x) => x.name === sel.name)!;
    expect(p.id).not.toBe(sel.id);
    expect(src.views.some((v) => v.group === p.id)).toBe(true);
    const row = of(s, one, "card").find((i) => i.dbId === src.id)!;
    expect(s.getSnapshot().cards[row.cardId].props![p.id]).toBe(sel.options[1].id);
    expect(dbs.find((d) => d.source)!.source).toEqual({ boardId: one, dbId: src.id });
    // 原本的不受影響
    expect(s.getSnapshot().cards[c2].props![sel.id]).toBe(sel.options[1].id);
    // 表格的格子跟著欄列換
    const table = of(s, one, "table")[0];
    expect(Object.keys(table.cells).sort()).toEqual(table.rows.flatMap((r) => table.cols.map((c) => `${r.id}:${c.id}`)).sort());
  });
  it("文獻已經刪除就略過，連線也是；⌘Z 一次復原", () => {
    const { s, b, ref } = sample();
    const t = save(s, "board", b);
    A.deleteCard(s, ref);
    const before = Object.keys(s.getSnapshot().cards).length;
    s.undo.stopCapturing();
    const one = applyBoard(s, t, { parent: b, at: { x: 5, y: 5 } });
    expect(of(s, one, "edge")).toEqual([]);
    expect(of(s, b, "board").some((i) => i.boardId === one)).toBe(true);
    s.undo.undo();
    expect(s.getSnapshot().boards[one]).toBeUndefined();
    expect(Object.keys(s.getSnapshot().cards)).toHaveLength(before);
  });
  it("圖片算在媒體的「用在哪裡」", () => {
    const s = new Store();
    const b = A.createBoard(s);
    A.addItem(s, b, { type: "image", media: "abc", x: 0, y: 0, w: 10, h: 10 });
    const t = saveTemplate(s, templateOf(s, "board", b)!, "圖");
    A.deleteBoard(s, b);
    expect(mediaUses(s).get("abc")).toEqual([{ kind: "template", templateId: t }]);
  });
});

it("內建的 8 個都可以套用", () => {
  const s = new Store();
  const list = builtins();
  expect(list.map((t) => t.name)).toEqual(["會議紀錄", "讀書筆記", "每日筆記", "論文", "報告", "腦力激盪", "專案", "比較"]);
  const b = A.createBoard(s);
  for (const x of list) {
    const t = readTemplate(s, x.id)!;
    if (t.kind === "card") expect(nameOf(s, "card", applyCard(s, t))).toBe(t.name === "每日筆記" ? today() : t.name);
    else if (t.kind === "doc") applyDoc(s, t, b, { x: 0, y: 0, w: 320, h: null });
    else {
      const made = applyBoard(s, t);
      expect(items(s, made).length).toBe(Object.keys(boardShape(t)).length);
    }
  }
  expect(of(s, b, "doc")).toHaveLength(2);
});
