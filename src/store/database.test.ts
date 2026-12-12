import { describe, expect, it } from "vitest";
import * as A from "./actions";
import * as D from "./dbActions";
import { arrange, calc, chartData, dateProp, monthDays, NONE, rowsOf, ticks } from "./database";
import { Store } from "./doc";
import type { CardItem, DatabaseItem } from "./model";

const setup = () => {
  const s = new Store();
  const b = A.createBoard(s, "A");
  const id = D.createDatabase(s, b, { x: 100, y: 100 });
  const cards = ["甲", "乙", "丙"].map((t) => A.createCard(s, `# ${t}`));
  const db = () => D.getDb(s, b, id)!;
  const status = db().props[0].id;
  const [todo, doing, done] = db().props[0].options.map((o) => o.id);
  const [board, table] = db().views.map((v) => v.id);
  const snap = () => s.getSnapshot();
  const rows = () => rowsOf(snap().items[b], id);
  const lanes = (v = 0, q = "") =>
    arrange(db(), db().views[v], rows(), snap().cards, q).map((l) => [l.label, l.rows.map((r) => snap().cards[r.cardId].name).join("")]);
  const put = (ids: string[], lane?: string, more = {}) => D.putInDb(s, b, ids, { dbId: id, viewId: board, lane, ...more });
  const val = (c: string, p = status) => snap().cards[c].props?.[p];
  s.undo.stopCapturing();
  return { s, b, id, cards, db, status, todo, doing, done, board, table, snap, rows, lanes, put, val };
};

describe("資料庫", () => {
  it("新的資料庫有看板、表格和狀態", () => {
    const t = setup();
    expect(t.db().views.map((v) => v.name)).toEqual(["看板", "表格"]);
    expect(t.lanes()).toEqual([["未開始", ""], ["進行中", ""], ["完成", ""]]);
  });

  it("放進一欄就填那一欄的值，排在指定的位置；一次復原", () => {
    const t = setup();
    const [a, b, c] = t.cards;
    t.put([a, b], t.doing);
    t.put([c], t.doing, { before: b });
    expect(t.lanes()[1]).toEqual(["進行中", "甲丙乙"]);
    expect(t.lanes(1)).toEqual([["", "甲乙丙"]]); // 別的檢視排在最後
    t.s.undo.stopCapturing();
    t.put([a], t.done);
    expect(t.lanes()[2]).toEqual(["完成", "甲"]);
    t.s.undo.undo();
    expect(t.lanes()[1]).toEqual(["進行中", "甲丙乙"]);
  });

  it("從白板放進去：原本那張不動；拖出來就搬到放開的位置", () => {
    const t = setup();
    const [a, b] = t.cards;
    const ia = A.addItem(t.s, t.b, { type: "card", cardId: a, x: 0, y: 0, w: 333, h: null, color: "blue" }).id;
    const ib = A.addItem(t.s, t.b, { type: "card", cardId: b, x: 0, y: 0, w: 280, h: null }).id;
    const e = A.addItem(t.s, t.b, { type: "edge", from: ia, to: ib, label: "", arrow: "end", style: "curve", color: "default" }).id;
    const [row] = t.put([a], t.done).ids;
    expect(row).not.toBe(ia);
    expect(t.snap().items[t.b][ia]).toMatchObject({ x: 0, y: 0, w: 333 });
    expect(A.cardCount(t.s, t.b)).toBe(2);
    expect(t.put([a], t.done).ids).toEqual([row]);
    expect(D.takeOut(t.s, t.b, [row], { x: 5, y: 6 }, true)).toEqual([ia]);
    expect(t.rows()).toHaveLength(0);
    const it = t.snap().items[t.b][ia] as CardItem;
    expect(it).toMatchObject({ x: 5, y: 6, w: 333, color: "blue" });
    expect(it.dbId).toBeUndefined();
    expect(t.snap().items[t.b][e]).toBeTruthy();
    expect(t.val(a)).toBe(t.done);
    D.putInDb(t.s, t.b, [a], { dbId: t.id, viewId: t.table });
    expect(t.lanes()[2]).toEqual(["完成", "甲"]);
  });

  it("篩選：自動填空的值，填過的不蓋，還是不符合就算隱藏", () => {
    const t = setup();
    const [a, b] = t.cards;
    D.updateView(t.s, t.b, t.id, t.table, { filters: [{ id: "f", prop: t.status, op: "any", value: [t.doing] }] });
    expect(D.putInDb(t.s, t.b, [a], { dbId: t.id, viewId: t.table }).hidden).toBe(0);
    expect(t.val(a)).toBe(t.doing);
    D.setValue(t.s, [b], t.status, t.done);
    expect(D.putInDb(t.s, t.b, [b], { dbId: t.id, viewId: t.table }).hidden).toBe(1);
    expect(t.val(b)).toBe(t.done);
  });

  it("篩選分組的屬性時，只留符合的欄", () => {
    const t = setup();
    D.updateView(t.s, t.b, t.id, t.board, { filters: [{ id: "f", prop: t.status, op: "any", value: [t.done] }] });
    expect(t.lanes().map((l) => l[0])).toEqual(["完成"]);
  });

  it("沒有填的有卡片才出現一欄；排序時沒填的在最後", () => {
    const t = setup();
    const [a, b, c] = t.cards;
    t.put([a, b, c]);
    expect(t.lanes()[0]).toEqual(["沒有狀態", "甲乙丙"]);
    const n = D.addProp(t.s, t.b, t.id, "年份", "number");
    D.setValue(t.s, [a], n, 2000);
    D.setValue(t.s, [c], n, 1990);
    for (const dir of ["asc", "desc"] as const) {
      D.updateView(t.s, t.b, t.id, t.table, { sorts: [{ prop: n, dir }] });
      expect(t.lanes(1)[0][1]).toBe(dir === "asc" ? "丙甲乙" : "甲丙乙");
    }
    expect(calc("avg", t.db().props[1], Object.values(t.snap().cards))).toBe("1995");
    expect(t.lanes(1, "199")[0][1]).toBe("丙");
    D.setValue(t.s, [a], t.status, undefined);
    D.putInDb(t.s, t.b, [a], { dbId: t.id, viewId: t.board, lane: NONE });
    expect(t.val(a)).toBeUndefined();
  });

  it("移除資料庫：卡片留下、值刪掉、可以復原", () => {
    const t = setup();
    t.put(t.cards, t.done);
    expect(D.filledCount(t.s, [t.db()])).toBe(3);
    t.s.undo.stopCapturing();
    A.removeItems(t.s, t.b, [t.id]);
    const left = Object.values(t.snap().items[t.b]) as CardItem[];
    expect(left.map((i) => [i.x, i.y, i.dbId])).toEqual([[100, 100, undefined], [404, 100, undefined], [708, 100, undefined]]);
    expect(t.val(t.cards[0])).toBeUndefined();
    t.s.undo.undo();
    expect(t.rows()).toHaveLength(3);
    expect(t.val(t.cards[0])).toBe(t.done);
  });

  it("刪掉一邊，另一邊還在；移除資料庫不多一張", () => {
    const t = setup();
    const [a, b] = t.cards;
    const add = (c: string) => A.addItem(t.s, t.b, { type: "card", cardId: c, x: 0, y: 0, w: 280, h: null }).id;
    const ia = add(a);
    const [ra] = t.put([a, b], t.done).ids;
    A.removeItems(t.s, t.b, [ra]);
    expect(t.snap().items[t.b][ia]).toBeTruthy();
    t.put([a]);
    expect(D.takeOut(t.s, t.b, [A.findInDb(t.s, t.b, t.id, a)!], { x: 9, y: 9 })).toEqual([ia]);
    expect(t.snap().items[t.b][ia]).toMatchObject({ x: 0, y: 0 });
    t.put([a]);
    A.removeItems(t.s, t.b, [t.id]);
    const left = Object.values(t.snap().items[t.b]) as CardItem[];
    expect(left.map((i) => i.cardId).sort()).toEqual([a, b].sort());
  });

  it("只在資料庫裡的卡片可以再放到白板上，線改接過去", () => {
    const t = setup();
    const [a, b] = t.cards;
    const [ra] = t.put([a]).ids;
    const ib = A.addItem(t.s, t.b, { type: "card", cardId: b, x: 0, y: 0, w: 280, h: null }).id;
    const e = A.addItem(t.s, t.b, { type: "edge", from: ra, to: ib, label: "", arrow: "end", style: "curve", color: "default" }).id;
    const r = A.addItem(t.s, t.b, { type: "card", cardId: a, x: 0, y: 0, w: 280, h: null });
    expect(r.existed).toBe(false);
    expect(t.snap().items[t.b][e]).toMatchObject({ from: r.id, to: ib });
    expect(t.rows()).toHaveLength(1);
  });

  it("從一個資料庫拖到另一個：搬過去", () => {
    const t = setup();
    const ids = t.put([t.cards[0]]).ids;
    const d2 = D.createDatabase(t.s, t.b, { x: 0, y: 0 });
    const at = { dbId: d2, viewId: D.getDb(t.s, t.b, d2)!.views[0].id };
    expect(D.putInDb(t.s, t.b, [t.cards[0]], at, ids).ids).toEqual(ids);
    expect(t.rows()).toHaveLength(0);
    t.put([t.cards[0]]);
    expect(rowsOf(t.snap().items[t.b], d2)).toHaveLength(1);
  });

  it("日曆：沒有日期就加一個，放在哪天就填哪天，清掉也可以", () => {
    const t = setup();
    const v = D.addView(t.s, t.b, t.id, "calendar");
    const view = () => t.db().views.find((x) => x.id === v)!;
    const date = dateProp(t.db(), view())!;
    expect(date).toMatchObject({ name: "日期", type: "date" });
    expect(D.usedByView(t.s, t.b, t.id, date.id)).toBe(true);
    const [a] = t.cards;
    const at = { dbId: t.id, viewId: v };
    D.putInDb(t.s, t.b, [a], { ...at, day: "2026-12-24" });
    expect(t.val(a, date.id)).toBe("2026-12-24");
    D.putInDb(t.s, t.b, [a], { ...at, day: "" });
    expect(t.val(a, date.id)).toBeUndefined();
    D.setViewKind(t.s, t.b, t.id, v, "list");
    expect(view()).toMatchObject({ kind: "list", name: "日曆" });
    expect(D.usedByView(t.s, t.b, t.id, date.id)).toBe(false);
    expect(monthDays("2026-12-11")).toHaveLength(35);
    expect(monthDays("2026-12-11")[0]).toBe("2026-11-29");
  });

  it("時間軸：拖右邊加結束；放到別天兩個日期一起移；貼出來的用自己的屬性", () => {
    const t = setup();
    const v = D.addView(t.s, t.b, t.id, "timeline");
    const view = () => t.db().views.find((x) => x.id === v)!;
    const start = dateProp(t.db(), view())!.id;
    const [a] = t.cards;
    D.putInDb(t.s, t.b, [a], { dbId: t.id, viewId: v, day: "2026-12-30" });
    t.s.undo.stopCapturing();
    D.setEnd(t.s, t.b, t.id, v, a, "2027-01-02");
    const end = view().end!;
    expect(t.val(a, end)).toBe("2027-01-02");
    t.s.undo.undo();
    expect(view().end).toBeUndefined();
    expect(t.db().props).toHaveLength(2);
    t.s.undo.redo();
    D.putInDb(t.s, t.b, [a], { dbId: t.id, viewId: v, day: "2027-01-01" });
    expect([t.val(a, start), t.val(a, end)]).toEqual(["2027-01-01", "2027-01-04"]);
    const [copy] = A.paste(t.s, t.b, { sourceBoard: t.b, items: [t.db()] }, 0, 0);
    const cdb = D.getDb(t.s, t.b, copy)!;
    const cv = cdb.views.find((x) => x.kind === "timeline")!;
    expect(cdb.props.map((p) => p.id)).toEqual(expect.arrayContaining([cv.date, cv.end]));
    expect(cv.date).not.toBe(start);
  });

  it("圖表：照選項、月份分；張數、加總、平均", () => {
    const t = setup();
    const v = D.addView(t.s, t.b, t.id, "chart");
    const n = D.addProp(t.s, t.b, t.id, "頁數", "number");
    const d = D.addProp(t.s, t.b, t.id, "日", "date");
    const [a, b, c] = t.cards;
    t.put([a, b], t.done);
    t.put([c]);
    D.setValues(t.s, a, { [n]: 10, [d]: "2026-10-03" });
    D.setValues(t.s, b, { [n]: 20, [d]: "2026-12-03" });
    const data = (patch = {}) => chartData(t.db(), { ...t.db().views.find((x) => x.id === v)!, ...patch }, t.cards.map((x) => t.snap().cards[x])).map((s) => [s.label, s.value]);
    expect(data()).toEqual([["未開始", 0], ["進行中", 0], ["完成", 2], ["沒有狀態", 1]]);
    expect(data({ measure: n })[2]).toEqual(["完成", 30]);
    expect(data({ measure: n, agg: "avg" })[2]).toEqual(["完成", 15]);
    expect(data({ measure: n, agg: "avg", chart: "donut" })[2]).toEqual(["完成", 30]);
    expect(data({ by: d }).map((x) => x[1])).toEqual([1, 0, 1, 1]);
    expect(ticks([5, 2])).toEqual([0, 2, 4, 6]);
    expect(ticks([-3, 5])[0]).toBeLessThanOrEqual(-3);
  });

  const linked = () => {
    const t = setup();
    const home = A.createBoard(t.s, "首頁");
    t.put(t.cards.slice(0, 2), t.todo);
    const link = D.createLink(t.s, home, { x: 0, y: 0 }, { boardId: t.b, dbId: t.id });
    const ldb = () => D.getDb(t.s, home, link)!;
    const at = (more = {}) => ({ dbId: link, viewId: ldb().views[0].id, ...more });
    t.s.undo.stopCapturing();
    return { ...t, home, link, ldb, at };
  };

  it("連結：卡片、名稱、屬性同一份，檢視各自獨立", () => {
    const t = linked();
    D.renameDatabase(t.s, t.home, t.link, "讀書");
    expect(t.db().title).toBe("讀書");
    const n = D.addProp(t.s, t.home, t.link, "年份", "number");
    expect(t.db().props.some((p) => p.id === n)).toBe(true);
    D.updateView(t.s, t.home, t.link, t.ldb().views[0].id, { filters: [{ id: "f", prop: n, op: "empty" }] });
    expect(t.db().views[0].filters).toEqual([]);
    expect(D.usedByView(t.s, t.b, t.id, t.status)).toBe(true);
    D.removeProp(t.s, t.b, t.id, n);
    expect(t.ldb().views[0].filters).toEqual([]);
    expect(D.databasesOf(t.s, t.cards[0])).toHaveLength(1);
    expect(D.allDatabases(t.s)).toHaveLength(1);
  });

  it("連結：拖進去放進來源；拖出來放在連結的白板", () => {
    const t = linked();
    const [a, , c] = t.cards;
    const [row] = D.putInDb(t.s, t.home, [c], t.at({ lane: t.done, after: a })).ids;
    expect(t.rows().map((r) => r.id)).toContain(row);
    expect(t.val(c)).toBe(t.done);
    expect(Object.values(t.snap().items[t.home])).toHaveLength(1);
    // 在來源和連結之間拖，不會多一列
    D.putInDb(t.s, t.home, [c], t.at({ lane: t.todo }), [row]);
    expect(t.rows()).toHaveLength(3);
    const [out] = D.takeOut(t.s, t.home, [row], { x: 7, y: 8 }, true);
    expect(t.snap().items[t.home][out]).toMatchObject({ type: "card", cardId: c, x: 7, y: 8 });
    expect(t.rows()).toHaveLength(2);
    // 從連結拖到這個白板自己的資料庫
    const d2 = D.createDatabase(t.s, t.home, { x: 0, y: 0 });
    const ra = t.rows().find((r) => r.cardId === a)!.id;
    D.putInDb(t.s, t.home, [a], { dbId: d2, viewId: D.getDb(t.s, t.home, d2)!.views[0].id }, [ra]);
    expect(t.rows()).toHaveLength(1);
    expect(rowsOf(t.snap().items[t.home], d2)).toHaveLength(1);
  });

  it("移除連結不動卡片；移除來源連結一起消失，可以復原", () => {
    const t = linked();
    D.removeDatabase(t.s, t.home, t.link, [], false);
    expect(t.rows()).toHaveLength(2);
    expect(t.val(t.cards[0])).toBe(t.todo);
    const l2 = D.createLink(t.s, t.home, { x: 0, y: 0 }, { boardId: t.b, dbId: t.id });
    t.s.undo.stopCapturing();
    A.removeItems(t.s, t.b, [t.id]);
    expect(t.snap().items[t.home][l2]).toBeUndefined();
    t.s.undo.undo();
    expect(D.getDb(t.s, t.home, l2)!.lost).toBeUndefined();
    t.s.undo.stopCapturing();
    A.deleteBoard(t.s, t.b);
    expect(t.snap().items[t.home][l2]).toBeUndefined();
    t.s.undo.undo();
    expect(t.rows()).toHaveLength(2);
    expect(t.snap().items[t.home][l2]).toBeTruthy();
  });

  it("複製連結還是連結；貼卡片進連結是放進來源", () => {
    const t = linked();
    const [copy] = A.paste(t.s, t.home, { sourceBoard: t.home, items: [t.ldb()] }, 24, 24);
    expect(D.getDb(t.s, t.home, copy)).toMatchObject({ source: { dbId: t.id } });
    expect(D.getDb(t.s, t.home, copy)!.props.map((p) => p.id)).toEqual([t.status]);
    expect(D.linksTo(t.s, t.id)).toHaveLength(2);
    const [id] = D.pasteIntoLink(t.s, t.home, t.link, t.ldb().views[0].id, { sourceBoard: t.home, items: [t.rows()[0]] });
    const row = t.rows().find((r) => r.id === id)!;
    expect(t.rows()).toHaveLength(3);
    expect(t.val(row.cardId)).toBe(t.todo);
  });

  it("換類型、刪選項、刪屬性", () => {
    const t = setup();
    const [a, b] = t.cards;
    t.put([a], t.done);
    const n = D.addProp(t.s, t.b, t.id, "頁數", "text");
    D.setValue(t.s, [a], n, "12");
    D.setValue(t.s, [b], n, "很多");
    const p = () => t.db().props.find((x) => x.id === n)!;
    expect(D.lossOf(t.s, p(), "number")).toBe(1);
    D.setPropType(t.s, t.b, t.id, n, "number");
    expect([t.val(a, n), t.val(b, n)]).toEqual([12, undefined]);
    D.setPropType(t.s, t.b, t.id, n, "select");
    expect(p().options.map((o) => o.name)).toEqual(["12"]);
    D.removeProp(t.s, t.b, t.id, n);
    expect(t.val(a, n)).toBeUndefined();
    expect(D.usedByView(t.s, t.b, t.id, t.status)).toBe(true);
    D.removeOption(t.s, t.b, t.id, t.status, t.done);
    expect(t.val(a)).toBeUndefined();
    expect(t.lanes()[0]).toEqual(["沒有狀態", "甲"]);
  });

  it("複製整個資料庫：屬性和值換成新的，之後互不相干", () => {
    const t = setup();
    t.put(t.cards.slice(0, 2), t.done);
    const items = Object.values(t.snap().items[t.b]);
    const made = A.paste(t.s, t.b, { sourceBoard: t.b, items }, 24, 24);
    expect(made).toHaveLength(1);
    const copy = t.snap().items[t.b][made[0]] as DatabaseItem;
    expect(copy.props[0].id).not.toBe(t.status);
    const rows = rowsOf(t.snap().items[t.b], copy.id);
    expect(rows).toHaveLength(2);
    const l = arrange(copy, copy.views[0], rows, t.snap().cards);
    expect(l[2].rows).toHaveLength(2);
    D.setValue(t.s, [rows[0].cardId], copy.props[0].id, undefined);
    expect(t.val(t.cards[0])).toBe(t.done);
  });

  it("貼進資料庫：同一個資料庫的值一起複製；沒選資料庫就是一般卡片", () => {
    const t = setup();
    t.put([t.cards[0]], t.done);
    const clip = { sourceBoard: t.b, items: t.rows() };
    A.paste(t.s, t.b, clip, 24, 24, t.id);
    expect(t.lanes()[2][1]).toBe("甲甲");
    const [out] = A.paste(t.s, t.b, clip, 24, 24);
    expect((t.snap().items[t.b][out] as CardItem).dbId).toBeUndefined();
    expect(t.rows()).toHaveLength(2);
  });

  it("檢視可以再製、換順序、刪除，最後一個留著", () => {
    const t = setup();
    t.put(t.cards, t.todo);
    t.put([t.cards[2]], t.todo, { before: t.cards[0] });
    D.duplicateView(t.s, t.b, t.id, t.board);
    expect(t.db().views.map((v) => v.name)).toEqual(["看板", "看板 2", "表格"]);
    expect(t.lanes(1)[0][1]).toBe("丙甲乙");
    D.moveView(t.s, t.b, t.id, 2, 0);
    expect(t.db().views[0].name).toBe("表格");
    t.db().views.forEach((v) => D.removeView(t.s, t.b, t.id, v.id));
    expect(t.db().views).toHaveLength(1);
  });

  it("改卡片名字：換掉標題，內文不動", () => {
    const t = setup();
    const c = A.createCard(t.s, "# 舊\n\n內文");
    D.renameCard(t.s, c, "新");
    expect(t.snap().cards[c]).toMatchObject({ name: "新", rest: "內文" });
    const blank = A.createCard(t.s);
    D.renameCard(t.s, blank, "空白");
    expect(t.snap().cards[blank].name).toBe("空白");
  });

  it("不屬於白板的資料庫：不出現在白板裡，可以連結、刪除、復原", () => {
    const t = setup();
    const id = D.createLooseDatabase(t.s);
    const { boardId } = D.allDatabases(t.s).find((x) => x.db.id === id)!;
    expect(Object.keys(t.snap().boards)).toEqual([t.b]);
    const db = D.getDb(t.s, boardId, id)!;
    D.putInDb(t.s, boardId, [t.cards[0]], { dbId: id, viewId: db.views[0].id, lane: db.props[0].options[0].id });
    expect(A.boardsWithCard(t.s, t.cards[0])).toEqual([]);
    const link = D.createLink(t.s, t.b, { x: 0, y: 0 }, { boardId, dbId: id });
    expect(D.getDb(t.s, t.b, link)!.props).toEqual(db.props);

    D.deleteDatabase(t.s, { boardId, dbId: id });
    expect(D.allDatabases(t.s).map((x) => x.db.id)).toEqual([t.id]);
    expect(D.getDb(t.s, t.b, link)).toBeNull();
    expect(t.val(t.cards[0], db.props[0].id)).toBeUndefined();

    t.s.undo.undo();
    expect(D.allDatabases(t.s).map((x) => x.db.id).sort()).toEqual([t.id, id].sort());
    expect(D.getDb(t.s, t.b, link)).not.toBeNull();
    expect(t.val(t.cards[0], db.props[0].id)).toBeDefined();
  });

  it("刪除資料庫：卡片都在卡片庫，白板上原本那張不動；一次復原", () => {
    const t = setup();
    A.addItem(t.s, t.b, { type: "card", cardId: t.cards[0], x: 0, y: 0, w: 280, h: null });
    t.put(t.cards, t.todo);
    D.deleteDatabase(t.s, { boardId: t.b, dbId: t.id });
    expect(Object.values(t.snap().items[t.b]).map((i) => i.type)).toEqual(["card"]);
    expect(Object.keys(t.snap().cards)).toHaveLength(3);
    t.s.undo.undo();
    expect(t.rows()).toHaveLength(3);
  });

  it("新增時選檢視：第一個是選的，第二個是表格；日曆、時間軸帶日期屬性", () => {
    const s = new Store();
    const b = A.createBoard(s, "A");
    const make = (k: Parameters<typeof D.createDatabase>[3]) => D.getDb(s, b, D.createDatabase(s, b, { x: 0, y: 0 }, k))!;
    const cal = make("calendar");
    expect(cal.views.map((v) => v.kind)).toEqual(["calendar", "table"]);
    expect(cal.props.map((p) => p.name)).toEqual(["狀態", "日期"]);
    expect(dateProp(cal, cal.views[0])?.name).toBe("日期");
    const time = make("timeline");
    expect(time.props.map((p) => p.name)).toEqual(["狀態", "開始", "結束"]);
    expect(time.views[0].date).toBe(time.props[1].id);
    expect(time.views[0].end).toBe(time.props[2].id);
    expect(make("table").views.map((v) => v.kind)).toEqual(["table", "board"]);
    const ch = make("chart");
    expect(ch.views[0].by).toBe(ch.props[0].id);
    expect(make(undefined).views.map((v) => v.name)).toEqual(["看板", "表格"]);
  });
});
