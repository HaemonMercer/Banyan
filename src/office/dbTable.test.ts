import { describe, expect, it } from "vitest";
import * as A from "../store/actions";
import * as D from "../store/dbActions";
import { Store } from "../store/doc";
import { dbTable, htmlOf, tsvOf, type DbTable } from "./dbTable";
import { pagesOf, putDbTable, rowsFit, contentArea } from "./slides/dbTable";
import { blankSlides, boxOf, shapesOf, SlideFile, titleOf } from "./slides/file";
import { tableOf } from "./slides/table";
import { markOf } from "./slides/tableStyle";
import { wordTable } from "./word/dbTable";
import { blankWord, plain, WordFile } from "./word/file";
import type { PageSetup } from "./word/schema";
import { attr, child, els, textOf, xmlText } from "./xml";

const setup = () => {
  const s = new Store();
  const b = A.createBoard(s, "A");
  const id = D.createDatabase(s, b, { x: 0, y: 0 });
  const db = () => D.getDb(s, b, id)!;
  const status = db().props[0].id;
  const [todo, doing] = db().props[0].options.map((o) => o.id);
  const table = db().views[1].id;
  const budget = D.addProp(s, b, id, "預算", "number");
  const cards = ["訪談", "問卷", "文獻"].map((t) => A.createCard(s, `# ${t}`));
  D.putInDb(s, b, cards, { dbId: id, viewId: table });
  D.setValue(s, [cards[0], cards[1]], status, doing);
  D.setValue(s, [cards[2]], status, todo);
  D.setValue(s, [cards[0]], budget, 12000);
  D.setValue(s, [cards[1]], budget, 8500);
  const make = (viewId = table) => dbTable(s.getSnapshot(), b, db(), db().views.find((v) => v.id === viewId)!);
  return { s, b, id, db, status, budget, table, cards, make };
};

const cells = (t: DbTable) => t.rows.map((r) => (r.kind === "group" ? `# ${r.text}` : r.cells.map((c) => c.text).join("|")));

describe("資料庫變成表格", () => {
  it("照檢視的欄、分組和計算；單選只有字", () => {
    const t = setup();
    D.updateView(t.s, t.b, t.id, t.table, { group: t.status, calcs: { [t.budget]: "sum" } });
    const tb = t.make();
    expect(tb.title).toBe(t.db().title || "未命名資料庫");
    expect(tb.head).toEqual(["名稱", "狀態", "預算"]);
    expect(tb.right).toEqual([false, false, true]);
    expect(cells(tb)).toEqual(["# 未開始（1）", "文獻|未開始|", "# 進行中（2）", "訪談|進行中|12000", "問卷|進行中|8500", "加總||20500"]);
    expect(tb.rows[tb.rows.length - 1].kind).toBe("total");
  });

  it("每種檢視都帶計算；某個選項的比例寫出選項", () => {
    const t = setup();
    const list = D.addView(t.s, t.b, t.id, "list");
    const doing = t.db().props[0].options[1].id;
    D.updateView(t.s, t.b, t.id, list, { shown: [t.status, t.budget], calcs: { name: "count", [t.status]: "optPct", [t.budget]: "median" }, calcOpts: { [t.status]: { opts: [doing], bar: true } } });
    const tb = t.make(list);
    expect(cells(tb).slice(-1)[0]).toBe("張數 3|66.7%|10250");
    D.updateView(t.s, t.b, t.id, list, { calcs: { [t.status]: "optPct" } });
    expect(cells(t.make(list)).slice(-1)[0]).toBe("「進行中」比例|66.7%|");
  });

  it("藏起來的屬性、篩掉的卡片不放；搜尋不算", () => {
    const t = setup();
    D.updateView(t.s, t.b, t.id, t.table, { hidden: [t.status], filters: [{ id: "f", prop: t.budget, op: "filled" }] });
    const tb = t.make();
    expect(tb.head).toEqual(["名稱", "預算"]);
    expect(cells(tb)).toEqual(["訪談|12000", "問卷|8500"]);
  });

  it("系統剪貼簿：Tab 分隔的文字和 HTML 表格", () => {
    const tb = setup().make();
    expect(tsvOf(tb).split("\n")[0]).toBe("名稱\t狀態\t預算");
    const html = htmlOf(tb);
    expect(html).toContain("<th>名稱</th>");
    expect(html).toContain('<td style="text-align:right">12000</td>');
  });
});

describe("放進 Word", () => {
  it("標題列每頁重複、分組合併成一格、合計列；存檔後讀得回來", async () => {
    const t = setup();
    D.updateView(t.s, t.b, t.id, t.table, { group: t.status, calcs: { [t.budget]: "sum" } });
    const f = await WordFile.open(await blankWord());
    const page = JSON.parse(f.doc.child(0).attrs.page as string) as PageSetup;
    const n = await wordTable(f, f.doc, t.make(), page);
    expect(n.childCount).toBe(7);
    expect(n.child(0).attrs.pr).toContain("w:tblHeader");
    expect(n.child(1).childCount).toBe(1);
    expect(n.child(1).child(0).attrs.colspan).toBe(3);
    expect(plain(n.child(4).child(2).child(0))).toBe("12000");
    expect(n.attrs.pr).toContain('w:lastRow="1"');
    expect(n.attrs.pr).toContain('w:firstColumn="0"');
    const doc = f.doc.type.create(null, [f.doc.child(0).copy(f.doc.child(0).content.append(f.doc.type.schema.nodes.section.create(null, [n]).content))]);
    const g = await WordFile.open(await f.save(doc));
    let found = 0;
    g.doc.descendants((k) => void (k.type.name === "table" && found++));
    expect(found).toBe(1);
  });
});

describe("放進 PowerPoint", () => {
  const open = async () => SlideFile.open(await blankSlides());

  it("在兩張之間：新的一張，標題是資料庫名稱，表格是格線", async () => {
    const t = setup();
    const f = await open();
    const tb = t.make();
    const out = await putDbTable(f, f.deck.slides, 1, tb, null, async () => "split");
    expect(out).toHaveLength(2);
    expect(titleOf(out![1])).toBe(tb.title);
    const frame = shapesOf(out![1].root).map((x) => x.e).find((e) => tableOf(e))!;
    expect(markOf(frame)?.style).toBe("grid");
    expect(els(tableOf(frame), "a:tr")).toHaveLength(4);
    expect(textOf(els(tableOf(frame), "a:tr")[1])).toContain("訪談");
  });

  it("標題投影片：空的副標題拿掉，表格在標題下面，不蓋住標題", async () => {
    const f = await open();
    const s = f.deck.slides[0];
    const title = shapesOf(s.root)[0];
    const tb = boxOf(title.e, f.layoutOf(s));
    const c = contentArea(f, s);
    expect(c.area.y).toBeGreaterThanOrEqual(tb.y + tb.h);
    expect(shapesOf(c.slide.root)).toHaveLength(1);
  });

  it("放不下時先問：分成好幾張，每張都有標題列，合計列在最後", async () => {
    const t = setup();
    const more = Array.from({ length: 40 }, (_, i) => A.createCard(t.s, `# 第 ${i + 1} 項`));
    D.putInDb(t.s, t.b, more, { dbId: t.id, viewId: t.table });
    D.updateView(t.s, t.b, t.id, t.table, { calcs: { [t.budget]: "sum" } });
    const f = await open();
    const tb = t.make();
    let asked: number[] = [];
    const out = await putDbTable(f, f.deck.slides, { key: f.deck.slides[0].key }, tb, null, async (pages, per) => ((asked = [pages, per]), "split"));
    const per = rowsFit(tb, contentArea(f, f.deck.slides[0]).area);
    const pages = pagesOf(tb, per);
    expect(asked).toEqual([pages.length, per - 1]);
    expect(out).toHaveLength(pages.length);
    expect(titleOf(out![1])).toBe(`${tb.title}（2/${pages.length}）`);
    const last = shapesOf(out![out!.length - 1].root).map((x) => x.e).find((e) => tableOf(e))!;
    const rows = els(tableOf(last), "a:tr");
    expect(textOf(rows[0])).toContain("名稱");
    expect(textOf(rows[rows.length - 1])).toContain("加總");
    expect(attr(child(tableOf(last), "a:tblPr"), "lastRow")).toBe("1");
    // 只放前幾列：一張，沒有合計列
    const first = await putDbTable(f, f.deck.slides, { key: f.deck.slides[0].key }, tb, null, async () => "first");
    expect(first).toHaveLength(1);
    expect(xmlText(first![0].root)).not.toContain("加總");
    // 取消
    expect(await putDbTable(f, f.deck.slides, 1, tb, null, async () => null)).toBeNull();
  });
});
