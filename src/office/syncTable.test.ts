import { describe, expect, it } from "vitest";
import * as A from "../store/actions";
import * as D from "../store/dbActions";
import { Store } from "../store/doc";
import { dbTable } from "./dbTable";
import { putDbTable } from "./slides/dbTable";
import { blankSlides, boxOf, shapesOf, SlideFile } from "./slides/file";
import { descrOf, editsFrames, frameGrid, rebuildFrame, setDescr, syncedFrames } from "./slides/syncTable";
import { tableOf } from "./slides/table";
import { refreshSlides, refreshWord } from "./refreshSync";
import { dropWholeTable, tableTails } from "./word/editor";
import { CellSelection } from "@tiptap/pm/tables";
import { EditorState } from "@tiptap/pm/state";
import { staleSync } from "./staleSync";
import { gridOf, readSync, resolveSync, sigOf, syncHere, syncText } from "./syncTable";
import { blankWord, WordFile } from "./word/file";
import type { PageSetup } from "./word/schema";
import { descOf, editsSynced, nodeGrid, rebuild, syncedIn } from "./word/syncTable";
import { els } from "./xml";

const setup = () => {
  const s = new Store();
  const b = A.createBoard(s, "A");
  const id = D.createDatabase(s, b, { x: 0, y: 0 });
  const db = () => D.getDb(s, b, id)!;
  const table = db().views[1];
  const cards = ["訪談", "問卷"].map((t) => A.createCard(s, `# ${t}`));
  D.putInDb(s, b, cards, { dbId: id, viewId: table.id });
  const src = { ws: "", board: b, db: id, view: table.id };
  const make = () => dbTable(s.getSnapshot(), b, db(), db().views.find((v) => v.id === table.id)!);
  const add = (name: string) => D.putInDb(s, b, [A.createCard(s, `# ${name}`)], { dbId: id, viewId: table.id });
  return { s, b, id, db, table, src, make, add };
};

describe("同步表格的來源", () => {
  it("替代文字寫得回來；別的工作區的當成一般的表格", () => {
    const text = syncText({ ws: "w1", board: "b 1", db: "d", view: "v", sig: "x", pt: 12 }, "專案進度", "表格");
    expect(text.startsWith("Banyan 同步表格：專案進度（表格）")).toBe(true);
    expect(readSync(text)).toEqual({ ws: "w1", board: "b 1", db: "d", view: "v", sig: "x", pt: 12 });
    expect(readSync("隨便的說明")).toBeNull();
    const s = new Store();
    s.workspace = "w2";
    expect(syncHere(s, text)).toBeNull();
    s.workspace = "w1";
    expect(syncHere(s, text)?.db).toBe("d");
  });

  it("資料庫、檢視刪掉了；看不到白板", () => {
    const t = setup();
    expect(resolveSync(t.s, { ...t.src, sig: "" }).kind).toBe("ok");
    expect(resolveSync(t.s, { ...t.src, sig: "", view: "nope" }).kind).toBe("view");
    expect(resolveSync(t.s, { ...t.src, sig: "", db: "nope" }).kind).toBe("deleted");
    expect(resolveSync(t.s, { ...t.src, sig: "", board: "nope" }).kind).toBe("hidden");
  });
});

describe("Word 的同步表格", () => {
  const open = async () => {
    const f = await WordFile.open(await blankWord());
    const page = JSON.parse(f.doc.child(0).attrs.page as string) as PageSetup;
    return { f, page };
  };
  const withTable = (f: WordFile, n: ReturnType<WordFile["doc"]["copy"]>) => f.doc.type.create(null, [f.doc.child(0).copy(f.doc.child(0).content.append(f.doc.type.schema.nodes.section.create(null, [n]).content))]);

  it("放進去的表格記得來源；資料庫加了卡片，更新後多一列，樣式照舊", async () => {
    const t = setup();
    const { f, page } = await open();
    const n = await rebuild(f, f.doc, null, t.make(), t.src, "表格", page);
    const doc = withTable(f, n);
    const [s] = syncedIn(t.s, doc);
    expect(s.src.db).toBe(t.id);
    expect(s.src.sig).toBe(sigOf(nodeGrid(n)));
    expect(staleSync(t.s, doc)).toBe(false);
    t.add("文獻");
    expect(staleSync(t.s, doc)).toBe(true);
    const next = await rebuild(f, doc, n, t.make(), t.src, "表格", page);
    expect(next.childCount).toBe(n.childCount + 1);
    expect(next.attrs.pr).toContain("w:tblStyle");
    expect(descOf(next.attrs.pr as string)).toContain("Banyan 同步表格：");
    // 存檔後讀得回來，還認得
    const g = await WordFile.open(await f.save(withTable(f, next)));
    expect(syncedIn(t.s, g.doc)).toHaveLength(1);
  });

  it("改格子的字要擋；整個表格刪掉不擋", async () => {
    const t = setup();
    const { f, page } = await open();
    const n = await rebuild(f, f.doc, null, t.make(), t.src, "表格", page);
    const doc = withTable(f, n);
    const [s] = syncedIn(t.s, doc);
    let at = -1;
    doc.nodesBetween(s.pos, s.pos + n.nodeSize, (x, p) => void (at < 0 && x.isText && x.text === "訪談" && (at = p)));
    const typed = doc.replace(at, at + 2, doc.slice(at, at + 1));
    expect(editsSynced(t.s, doc, typed)).not.toBeNull();
    const gone = doc.replace(s.pos, s.pos + n.nodeSize, doc.slice(0, 0));
    expect(editsSynced(t.s, doc, gone)).toBeNull();
  });
});

describe("PowerPoint 的同步表格", () => {
  it("一張放得下：記得來源；更新時位置照舊、往下長", async () => {
    const t = setup();
    const f = await SlideFile.open(await blankSlides());
    const tb = t.make();
    const out = (await putDbTable(f, f.deck.slides, 1, tb, null, async () => "split", { src: t.src, viewName: "表格" }))!;
    const sl = out[1];
    const [fr] = syncedFrames(t.s, sl.root);
    expect(fr.src.sig).toBe(sigOf(gridOf(tb)));
    expect(sigOf(frameGrid(fr.e))).toBe(fr.src.sig);
    const box = boxOf(fr.e, f.layoutOf(sl));
    t.add("文獻");
    const next = rebuildFrame(fr.e, fr.id, box, t.make(), t.src, "表格");
    expect(els(tableOf(next), "a:tr")).toHaveLength(els(tableOf(fr.e), "a:tr").length + 1);
    const nb = boxOf(next, f.layoutOf(sl));
    expect([nb.x, nb.y, Math.round(nb.w)]).toEqual([box.x, box.y, Math.round(box.w)]);
    expect(nb.h).toBeGreaterThan(box.h);
    expect(readSync(descrOf(next))?.sig).toBe(sigOf(gridOf(t.make())));
  });

  it("改格子的字要擋；取消同步之後可以改", async () => {
    const t = setup();
    const f = await SlideFile.open(await blankSlides());
    const out = (await putDbTable(f, f.deck.slides, 1, t.make(), null, async () => "split", { src: t.src, viewName: "表格" }))!;
    const [fr] = syncedFrames(t.s, out[1].root);
    const xml = JSON.stringify(fr.e).replace("訪談", "訪問");
    const swap = (root: typeof fr.e, e: typeof fr.e) => JSON.parse(JSON.stringify(root).replace(JSON.stringify(fr.e), JSON.stringify(e)));
    const typed = [out[0], { ...out[1], root: swap(out[1].root, JSON.parse(xml)) }];
    expect(editsFrames(t.s, out, typed)).not.toBeNull();
    const off = setDescr(fr.e, null);
    const plain = [out[0], { ...out[1], root: swap(out[1].root, off) }];
    expect(editsFrames(t.s, out, plain)).toBeNull();
    expect(editsFrames(t.s, plain, [out[0], { ...out[1], root: swap(out[1].root, JSON.parse(JSON.stringify(off).replace("訪談", "訪問"))) }])).toBeNull();
  });

  it("分成好幾張的不同步", async () => {
    const t = setup();
    for (let i = 0; i < 30; i++) t.add(`第 ${i} 項`);
    const f = await SlideFile.open(await blankSlides());
    const out = (await putDbTable(f, f.deck.slides, 1, t.make(), null, async () => "split", { src: t.src, viewName: "表格" }))!;
    expect(out.length).toBeGreaterThan(2);
    expect(out.flatMap((s) => syncedFrames(t.s, s.root))).toHaveLength(0);
    expect(out.flatMap((s) => shapesOf(s.root)).some((x) => tableOf(x.e))).toBe(true);
  });
});

describe("下載前先更新", () => {
  it("Word：資料庫改了才更新；在別的軟體改過字的不動", async () => {
    const t = setup();
    const f = await WordFile.open(await blankWord());
    const page = JSON.parse(f.doc.child(0).attrs.page as string) as PageSetup;
    const n = await rebuild(f, f.doc, null, t.make(), t.src, "表格", page);
    const sec = f.doc.child(0);
    const doc = f.doc.type.create(null, [sec.copy(sec.content.append(f.doc.type.schema.nodes.section.create(null, [n]).content))]);
    expect(await refreshWord(t.s, f, doc)).toBeNull();
    t.add("文獻");
    const next = await refreshWord(t.s, f, doc);
    expect(next && syncedIn(t.s, next)[0].node.childCount).toBe(n.childCount + 1);
    expect(next && staleSync(t.s, next)).toBe(false);
    // 改過字：不動
    let at = -1;
    doc.descendants((x, p) => void (at < 0 && x.isText && x.text === "訪談" && (at = p)));
    const typed = doc.replace(at, at + 1, doc.slice(at + 1, at + 1));
    expect(await refreshWord(t.s, f, typed)).toBeNull();
  });

  it("PowerPoint：資料庫改了才更新，存檔後讀得回來", async () => {
    const t = setup();
    const f = await SlideFile.open(await blankSlides());
    const out = (await putDbTable(f, f.deck.slides, 1, t.make(), null, async () => "split", { src: t.src, viewName: "表格" }))!;
    const g = await SlideFile.open(await f.save({ ...f.deck, slides: out }));
    expect(refreshSlides(t.s, g)).toBeNull();
    t.add("文獻");
    const slides = refreshSlides(t.s, g)!;
    const [fr] = syncedFrames(t.s, slides[1].root);
    expect(els(tableOf(fr.e), "a:tr")).toHaveLength(t.make().rows.length + 1);
    const h = await SlideFile.open(await g.save({ ...g.deck, slides }));
    expect(staleSync(t.s, h.deck.slides)).toBe(false);
  });
});

describe("表格後面一定有段落", () => {
  it("分節最後是表格：補一個空的段落；已經有的不動", async () => {
    const t = setup();
    const f = await WordFile.open(await blankWord());
    const page = JSON.parse(f.doc.child(0).attrs.page as string) as PageSetup;
    const n = await rebuild(f, f.doc, null, t.make(), t.src, "表格", page);
    const only = f.doc.type.create(null, [f.doc.child(0).copy(f.doc.type.schema.nodes.section.create(null, [n]).content)]);
    const tr = tableTails(EditorState.create({ doc: only }))!;
    expect(tr.doc.child(0).lastChild!.type.name).toBe("paragraph");
    expect(tr.getMeta("addToHistory")).toBe(false);
    expect(tableTails(EditorState.create({ doc: tr.doc }))).toBeNull();
  });
});

describe("刪除整個表格", () => {
  it("選了整個表格按 ⌫：表格刪掉；同步的也可以；只選一部分不刪", async () => {
    const t = setup();
    const f = await WordFile.open(await blankWord());
    const page = JSON.parse(f.doc.child(0).attrs.page as string) as PageSetup;
    const n = await rebuild(f, f.doc, null, t.make(), t.src, "表格", page);
    const sec = f.doc.child(0);
    const doc = f.doc.type.create(null, [sec.copy(sec.content.append(f.doc.type.schema.nodes.section.create(null, [n]).content))]);
    let tpos = -1;
    doc.descendants((x, p) => void (tpos < 0 && x.type.name === "table" && (tpos = p)));
    const cells: number[] = [];
    doc.nodeAt(tpos)!.descendants((x, p) => void (x.type.name === "table_cell" && cells.push(tpos + 1 + p)));
    const whole = EditorState.create({ doc, selection: CellSelection.create(doc, cells[0], cells[cells.length - 1]) });
    let out: EditorState | null = null;
    expect(dropWholeTable(whole, (tr) => void (out = whole.apply(tr)))).toBe(true);
    let left = 0;
    out!.doc.descendants((x) => void (x.type.name === "table" && left++));
    expect(left).toBe(0);
    expect(editsSynced(t.s, doc, out!.doc)).toBeNull();
    const part = EditorState.create({ doc, selection: CellSelection.create(doc, cells[0], cells[1]) });
    expect(dropWholeTable(part)).toBe(false);
  });
});
