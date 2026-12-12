import { describe, expect, it } from "vitest";
import * as A from "./actions";
import * as D from "./dbActions";
import { computedCards } from "./compute";
import { arrange, rowsOf } from "./database";
import { Store } from "./doc";

const setup = () => {
  const s = new Store();
  const b = A.createBoard(s, "A");
  const proj = D.createDatabase(s, b, { x: 0, y: 0 });
  const task = D.createDatabase(s, b, { x: 0, y: 900 });
  D.renameDatabase(s, b, proj, "專案");
  D.renameDatabase(s, b, task, "任務");
  const P = { boardId: b, dbId: proj };
  const T = { boardId: b, dbId: task };
  const [p1, p2] = ["論文", "報告"].map((n) => A.createCard(s, `# ${n}`));
  const [t1, t2, t3] = ["讀書", "寫作", "校對"].map((n) => A.createCard(s, `# ${n}`));
  const pv = D.getDb(s, b, proj)!.views[0].id;
  const tv = D.getDb(s, b, task)!.views[0].id;
  D.putInDb(s, b, [p1, p2], { dbId: proj, viewId: pv });
  D.putInDb(s, b, [t1, t2, t3], { dbId: task, viewId: tv });
  const db = (id: string) => D.getDb(s, b, id)!;
  const val = (c: string, p: string) => s.getSnapshot().cards[c].props?.[p];
  return { s, b, proj, task, P, T, p1, p2, t1, t2, t3, db, val };
};

describe("關係屬性", () => {
  it("雙向：兩邊一起改", () => {
    const t = setup();
    const rel = D.addRelation(t.s, t.b, t.proj, "相關任務", t.T, true);
    const twin = t.db(t.proj).props.find((p) => p.id === rel)!.twin!;
    expect(t.db(t.task).props.find((p) => p.id === twin)).toMatchObject({ name: "專案", type: "relation", twin: rel });
    D.setValue(t.s, [t.p1], rel, [t.t1, t.t2]);
    expect(t.val(t.t1, twin)).toEqual([t.p1]);
    expect(t.val(t.t2, twin)).toEqual([t.p1]);
    // 從對面改
    D.setValue(t.s, [t.t3], twin, [t.p1]);
    expect(t.val(t.p1, rel)).toEqual([t.t1, t.t2, t.t3]);
    D.setValue(t.s, [t.p1], rel, [t.t3]);
    expect(t.val(t.t1, twin)).toBeUndefined();
    expect(t.val(t.t3, twin)).toEqual([t.p1]);
  });

  it("後來打開雙向會補值；刪掉一邊可以選只刪這邊", () => {
    const t = setup();
    const rel = D.addRelation(t.s, t.b, t.proj, "相關任務", t.T, false);
    D.setValue(t.s, [t.p1, t.p2], rel, [t.t1]);
    D.setTwoWay(t.s, t.b, t.proj, rel, true);
    const twin = t.db(t.proj).props.find((p) => p.id === rel)!.twin!;
    expect(t.val(t.t1, twin)).toEqual([t.p1, t.p2]);
    D.removeProp(t.s, t.b, t.proj, rel, false);
    expect(t.db(t.task).props.find((p) => p.id === twin)?.twin).toBeUndefined();
    expect(t.val(t.t1, twin)).toEqual([t.p1, t.p2]);
  });

  it("連到自己沒有雙向；排序照張數、篩選有填", () => {
    const t = setup();
    const rel = D.addRelation(t.s, t.b, t.task, "上層", t.T, true);
    expect(t.db(t.task).props.find((p) => p.id === rel)?.twin).toBeUndefined();
    D.setValue(t.s, [t.t1], rel, [t.t2, t.t3]);
    D.setValue(t.s, [t.t2], rel, [t.t3]);
    const db = t.db(t.task);
    const view = { ...db.views[1], sorts: [{ prop: rel, dir: "desc" as const }], filters: [{ id: "f", prop: rel, op: "filled" as const }] };
    const names = arrange(db, view, rowsOf(t.s.getSnapshot().items[t.b], t.task), t.s.getSnapshot().cards).flatMap((l) => l.rows.map((r) => t.s.getSnapshot().cards[r.cardId].name));
    expect(names).toEqual(["讀書", "寫作"]);
  });
});

describe("彙總與公式", () => {
  it("彙總：選項比例、加總、列出名稱，對面的卡片移出資料庫就不算", () => {
    const t = setup();
    const rel = D.addRelation(t.s, t.b, t.proj, "相關任務", t.T, true);
    const status = t.db(t.task).props[0];
    const done = status.options[2].id;
    const hours = D.addProp(t.s, t.b, t.task, "工時", "number");
    D.setValue(t.s, [t.t1], status.id, done);
    D.setValue(t.s, [t.t1], hours, 2);
    D.setValue(t.s, [t.t2], hours, 3.5);
    D.setValue(t.s, [t.p1], rel, [t.t1, t.t2]);
    const pct = D.addProp(t.s, t.b, t.proj, "完成比例", "rollup", { rollup: { rel, prop: status.id, fn: "optPct", options: [done] } });
    const sum = D.addProp(t.s, t.b, t.proj, "工時", "rollup", { rollup: { rel, prop: hours, fn: "sum" } });
    const names = D.addProp(t.s, t.b, t.proj, "任務", "rollup", { rollup: { rel, prop: "name", fn: "show" } });
    const cards = () => computedCards(t.s.getSnapshot(), t.P);
    expect(cards()[t.p1].calc?.[pct]).toEqual({ t: "num", v: 0.5, pct: true });
    expect(cards()[t.p1].props?.[pct]).toBe(50);
    expect(cards()[t.p1].calc?.[sum]).toEqual({ t: "num", v: 5.5 });
    expect(cards()[t.p1].calc?.[names]).toEqual({ t: "list", prop: null, values: [t.t1, t.t2] });
    expect(cards()[t.p2].calc?.[sum]).toEqual({ t: "empty" });
    // t2 移出任務資料庫
    const row = rowsOf(t.s.getSnapshot().items[t.b], t.task).find((r) => r.cardId === t.t2)!;
    D.removeRows(t.s, [row.id]);
    expect(cards()[t.p1].calc?.[sum]).toEqual({ t: "num", v: 2 });
    // 關係被刪掉：設定已失效
    D.removeProp(t.s, t.b, t.proj, rel, true);
    expect(cards()[t.p1].calc?.[sum]).toMatchObject({ t: "err", v: "設定已失效" });
  });

  it("公式：用屬性、彙總、循環參照", () => {
    const t = setup();
    const q = D.addProp(t.s, t.b, t.task, "數量", "number");
    const price = D.addProp(t.s, t.b, t.task, "單價", "number");
    const due = D.addProp(t.s, t.b, t.task, "截止日", "date");
    D.setValue(t.s, [t.t1], q, 2);
    D.setValue(t.s, [t.t1], price, 35000);
    D.setValue(t.s, [t.t1], due, "2026-12-25");
    const amount = D.addProp(t.s, t.b, t.task, "金額", "formula", { formula: `=[#${q}]*[#${price}]` });
    const left = D.addProp(t.s, t.b, t.task, "剩幾天", "formula", { formula: `=[#${due}]-DATE(2026,12,12)&" 天"` });
    const status = t.db(t.task).props[0].id;
    const label = D.addProp(t.s, t.b, t.task, "標籤", "formula", { formula: `=[#name]&"・"&IF(ISBLANK([#${status}]),"未設定",[#${status}])` });
    const a = D.addProp(t.s, t.b, t.task, "A", "formula", { formula: "=1" });
    const bb = D.addProp(t.s, t.b, t.task, "B", "formula", { formula: `=[#${a}]+1` });
    D.updateProp(t.s, t.b, t.task, a, { formula: `=[#${bb}]+1` });
    const c = computedCards(t.s.getSnapshot(), t.T)[t.t1];
    expect(c.calc?.[amount]).toEqual({ t: "num", v: 70000 });
    expect(c.calc?.[left]).toEqual({ t: "text", v: "13 天" });
    expect(c.calc?.[label]).toEqual({ t: "text", v: "讀書・未設定" });
    expect(c.calc?.[a]).toMatchObject({ t: "err", v: "#REF!" });
    // 換成數字：留下算出來的值
    D.setPropType(t.s, t.b, t.task, amount, "number");
    expect(t.val(t.t1, amount)).toBe(70000);
  });
});
