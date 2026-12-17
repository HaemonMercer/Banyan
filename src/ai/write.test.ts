// 寫的工具與還原（spec「伺服器的 MCP 第二批」）：直接呼叫 write.ts，伺服器那邊另外測連線與權限。
import { describe, expect, it } from "vitest";
import * as A from "../store/actions";
import * as D from "../store/dbActions";
import { Store } from "../store/doc";
import { captureCard, stable } from "../store/versions";
import type { Fetcher } from "../refs/lookup";
import { describe as describeBatch, laterEdits, newBatch, Recorder, undoBatch, type Batch } from "./batches";
import { read, ToolError } from "./tools";
import { addReferences, createCards, editCard, setCells } from "./write";

const setup = () => {
  const s = new Store();
  const b = A.createBoard(s, "第二章");
  const a = A.createCard(s, "# 拖延的定義\n\n明知會有壞處，還是自願延後。\n\n第二段不要動。");
  const c = A.createCard(s, "# 自我慈悲\n\n拖延的人對自己比較嚴格。");
  A.addItem(s, b, { type: "card", cardId: a, x: 0, y: 0, w: 200, h: 100 });
  const db = D.createDatabase(s, b, { x: 900, y: 0 });
  s.transact(() => A.itemsOf(s, b)!.get(db)!.set("title", "讀書清單"));
  return { s, b, a, c, db };
};

const crossref: Fetcher = async (u) => {
  const url = decodeURIComponent(u).toLowerCase();
  if (url.includes("10.1000/neff")) return { ok: true, status: 200, text: JSON.stringify({ message: { DOI: "10.1000/neff", type: "journal-article", title: ["Self-compassion"], author: [{ given: "Kristin", family: "Neff" }], issued: { "date-parts": [[2003]] }, "container-title": ["Self and Identity"], volume: "2" } }) };
  return { ok: false, status: 404, text: "" };
};

/** 一個連線的寫入：同一批一直接下去 */
function writer(s: Store) {
  return { s, batch: newBatch({ ws: "ws", grant: "g", user: "u", client: "Claude" }) as Batch };
}
type W = ReturnType<typeof writer>;
const ctx = (s: Store, w: W = writer(s)) => w;
const call = async (w: W, name: string, args: any) => {
  const r = new Recorder(w.s, w.batch);
  try {
    const data =
      name === "create_cards" ? createCards(w.s, r, args)
      : name === "edit_card" ? editCard(w.s, r, args)
      : name === "set_values" ? setCells(w.s, r, args)
      : await addReferences(w.s, () => r, args, crossref);
    r.finish();
    return { error: false, text: JSON.stringify(data), data: data as any };
  } catch (e) {
    if (!(e instanceof ToolError)) throw e;
    return { error: true, text: e.message, data: null as any };
  }
};
const all = (s: Store) => stable(Object.fromEntries([...s.cards.keys()].sort().map((id) => [id, captureCard(s, id)])));
const boardState = (s: Store, b: string) => stable(s.getSnapshot().items[b]);

describe("create_cards", () => {
  it("新增卡片：連結變成卡片連結，可以放上白板、放進資料庫填格子（新的選項自動加）", async () => {
    const { s, b, a, db } = setup();
    const w = writer(s);
    const r = await call(ctx(s, w), "create_cards", {
      cards: [
        { markdown: `# Neff 2003 摘要\n\n自我慈悲有三個成分（p. 89），見 [@拖延的定義](card:${a})。`, board: b },
        { markdown: "# 一個想法", idea: true, database: db, values: { 狀態: "要再讀", 名稱: "x" } },
      ],
    });
    expect(r.text).toMatch(/名稱/);
    const ok = await call(ctx(s, w), "create_cards", {
      cards: [
        { markdown: `# Neff 2003 摘要\n\n自我慈悲有三個成分（p. 89），見 [@拖延的定義](card:${a})。`, board: b },
        { markdown: "# 一個想法", idea: true, database: db, values: { 狀態: "要再讀" } },
      ],
    });
    expect(ok.error).toBe(false);
    const [one, two] = ok.data.created;
    expect(one.name).toBe("Neff 2003 摘要");
    expect(read(s, one.id)).toContain(`[@拖延的定義](card:${a})`);
    expect(A.backlinksOf(s, a).map((x) => x.id)).toContain(one.id);
    expect(A.findOnCanvas(s, b, one.id)).not.toBeNull();
    const snap = s.getSnapshot();
    expect(snap.cards[two.id].idea).toBe(true);
    const status = D.getDb(s, b, db)!.props.find((p) => p.name === "狀態")!;
    const opt = status.options.find((o) => o.name === "要再讀")!;
    expect(snap.cards[two.id].props?.[status.id]).toBe(opt.id);
    expect(describeBatch(w.batch!)).toBe("在「讀書清單」填了 1 格、新增 2 張卡片等");
  });
  it("有錯就整個不做，一次列出所有問題", async () => {
    const { s } = setup();
    const before = all(s);
    const r = await call(ctx(s), "create_cards", { cards: [{ markdown: "# 好的" }, { markdown: "" }, { markdown: "# 壞連結 [@x](card:nope)" }, { markdown: "# x", board: "nope" }] });
    expect(r.error).toBe(true);
    expect(r.text).toMatch(/第 2 張：markdown 是空的/);
    expect(r.text).toMatch(/連結的卡片找不到（id: nope）/);
    expect(r.text).toMatch(/第 4 張：找不到白板/);
    expect(all(s)).toBe(before);
  });
  it("一次最多 100 張", async () => {
    const { s } = setup();
    const r = await call(ctx(s), "create_cards", { cards: Array.from({ length: 101 }, (_, i) => ({ markdown: `# ${i}` })) });
    expect(r.text).toMatch(/一次最多 100 項/);
  });
});

describe("edit_card", () => {
  it("把一段換成另一段，其他段落原樣不動；接在最後面可以加連結", async () => {
    const { s, a, c } = setup();
    const body = () => A.cardBody(s, a)!;
    const second = body().get(2);
    const w = writer(s);
    const r = await call(ctx(s, w), "edit_card", { id: a, replace: [{ old: "還是自願延後", new: "還是**自願**延後" }], append: `相關：[@自我慈悲](card:${c})` });
    expect(r.error).toBe(false);
    expect(r.data.linksAdded).toBe(1);
    const md = read(s, a);
    expect(md).toContain("還是**自願**延後");
    expect(md).toContain(`[@自我慈悲](card:${c})`);
    // 沒碰到的段落是同一個 Yjs 節點
    expect(body().get(2)).toBe(second);
    expect(describeBatch(w.batch!)).toBe("改了 1 張卡片、加了 1 個雙向連結");
  });
  it("找不到、或出現不只一次：退回，請 AI 重新讀", async () => {
    const { s, a } = setup();
    const before = all(s);
    expect((await call(ctx(s), "edit_card", { id: a, replace: [{ old: "沒有這段", new: "x" }] })).text).toMatch(/找不到「沒有這段」.*重新 read/);
    expect((await call(ctx(s), "edit_card", { id: a, replace: [{ old: "延", new: "x" }] })).text).toMatch(/出現不只一次/);
    expect(all(s)).toBe(before);
  });
  it("跨兩段的文字也可以換", async () => {
    const { s, a } = setup();
    await call(ctx(s), "edit_card", { id: a, replace: [{ old: "延後。\n\n第二段", new: "延後，第二段" }] });
    expect(read(s, a)).toContain("明知會有壞處，還是自願延後，第二段不要動。");
  });
});

describe("set_values", () => {
  it("卡片還不在資料庫就放進去；值照欄位的類型讀", async () => {
    const { s, b, a, c, db } = setup();
    const st = s.getSnapshot();
    void st;
    const p = (name: string, type: Parameters<typeof D.addProp>[4]) => D.addProp(s, b, db, name, type);
    const n = p("樣本數", "number");
    const d = p("讀完", "date");
    const k = p("重要", "check");
    const m = p("方法", "multi");
    const r = await call(ctx(s), "set_values", {
      database: db,
      rows: [
        { id: a, values: { 樣本數: "1,200", 讀完: "2026-12-17", 重要: "是", 方法: "問卷、訪談" } },
        { id: c, values: { 樣本數: "24", 方法: "訪談" } },
      ],
    });
    expect(r.error).toBe(false);
    expect(r.data).toMatchObject({ cells: 6, rowsAdded: 2, optionsAdded: ["問卷", "訪談"] });
    const cards = s.getSnapshot().cards;
    expect(cards[a].props?.[n]).toBe(1200);
    expect(cards[a].props?.[d]).toBe("2026-12-17");
    expect(cards[a].props?.[k]).toBe(true);
    const opts = D.getDb(s, b, db)!.props.find((x) => x.id === m)!.options;
    expect(opts.map((o) => o.name)).toEqual(["問卷", "訪談"]);
    expect(cards[c].props?.[m]).toEqual([opts[1].id]);
  });
  it("看不懂的值、算出來的欄：整個不做", async () => {
    const { s, b, a, db } = setup();
    D.addProp(s, b, db, "樣本數", "number");
    D.addProp(s, b, db, "建立", "created");
    const before = all(s);
    const r = await call(ctx(s), "set_values", { database: db, rows: [{ id: a, values: { 樣本數: "很多", 建立: "2026-01-01", 沒有: "x" } }] });
    expect(r.text).toMatch(/「樣本數」要填數字/);
    expect(r.text).toMatch(/「建立」是自動算出來的/);
    expect(r.text).toMatch(/沒有「沒有」這一欄/);
    expect(all(s)).toBe(before);
  });
});

describe("add_references", () => {
  it("用 DOI 新增；已經有的不重複加；補空的欄位，不蓋掉填過的", async () => {
    const { s } = setup();
    const r = await call(ctx(s), "add_references", { items: [{ identifier: "10.1000/neff" }] });
    expect(r.data.added[0].title).toBe("Self-compassion");
    const id = r.data.added[0].id;
    expect(s.getSnapshot().cards[id].ref?.DOI).toBe("10.1000/neff");
    const again = await call(ctx(s), "add_references", { items: [{ identifier: "https://doi.org/10.1000/NEFF" }] });
    expect(again.data.alreadyInLibrary[0].id).toBe(id);
    // 補欄位
    s.transact(() => {
      const ref = s.cards.get(id)!.get("ref") as import("yjs").Map<unknown>;
      ref.delete("volume");
      ref.set("title", "我改過的標題");
    });
    const fill = await call(ctx(s), "add_references", { items: [{ identifier: "10.1000/neff", id }] });
    expect(fill.data.filled[0].fields).toEqual(["volume"]);
    expect(s.getSnapshot().cards[id].ref).toMatchObject({ title: "我改過的標題", volume: "2" });
  });
  it("查不到、不是識別碼：整個不做，不收 AI 寫的書目", async () => {
    const { s } = setup();
    const before = all(s);
    const r = await call(ctx(s), "add_references", { items: [{ identifier: "10.1000/neff" }, { identifier: "10.1000/nope" }, { identifier: "Neff (2003) Self-compassion" }] });
    expect(r.text).toMatch(/第 3 項.*不是 DOI、ISBN 或 arXiv/);
    expect(all(s)).toBe(before);
    const r2 = await call(ctx(s), "add_references", { items: [{ identifier: "10.1000/neff" }, { identifier: "10.1000/nope" }] });
    expect(r2.text).toMatch(/第 2 項（DOI 10.1000\/nope）：查不到/);
    expect(all(s)).toBe(before);
  });
});

describe("還原", () => {
  it("填 50 格、新增 5 張卡片後整批還原，內容和之前完全相同（批次 2 的完成標準）", async () => {
    const { s, b, db } = setup();
    const ids = Array.from({ length: 25 }, (_, i) => A.createCard(s, `# 文獻 ${i}`));
    const n = D.addProp(s, b, db, "樣本數", "number");
    D.addProp(s, b, db, "方法", "select");
    D.putInDb(s, b, ids.slice(0, 10), { dbId: db, viewId: D.getDb(s, b, db)!.views[0].id });
    void n;
    const before = all(s);
    const board = boardState(s, b);
    const props = stable(D.getDb(s, b, db)!.props);
    const w = writer(s);
    const c = ctx(s, w);
    expect((await call(c, "set_values", { database: db, rows: ids.map((id, i) => ({ id, values: { 樣本數: String(i * 10), 方法: i % 2 ? "問卷" : "訪談" } })) })).error).toBe(false);
    expect((await call(c, "create_cards", { cards: Array.from({ length: 5 }, (_, i) => ({ markdown: `# 摘要 ${i}`, board: b })) })).error).toBe(false);
    const batch = w.batch!;
    expect(batch.counts).toMatchObject({ cells: 50, cards: 5 });
    expect(describeBatch(batch)).toBe("在「讀書清單」填了 50 格、新增 5 張卡片");
    expect(laterEdits(s, batch)).toEqual([]);
    const done = undoBatch(s, batch).batch;
    expect(done.undone).toBeTypeOf("number");
    expect(all(s)).toBe(before);
    expect(boardState(s, b)).toBe(board);
    expect(stable(D.getDb(s, b, db)!.props)).toBe(props);
  });
  it("之後又有人改過：列出來；只還原一張", async () => {
    const { s, a, c } = setup();
    const w = writer(s);
    await call(ctx(s, w), "edit_card", { id: a, append: "AI 加的" });
    await call(ctx(s, w), "edit_card", { id: c, append: "AI 加的" });
    A.setCardBody(s, a, "# 拖延的定義\n\n使用者後來改的");
    expect(laterEdits(s, w.batch!).map((x) => x.id)).toEqual([a]);
    const one = undoBatch(s, w.batch!, c).batch;
    expect(read(s, c)).not.toContain("AI 加的");
    expect(read(s, a)).toContain("使用者後來改的");
    expect(one.undone).toBeUndefined();
    expect(one.cards.find((x) => x.id === c)!.undone).toBeTypeOf("number");
  });
  it("還原時卡片已經被刪除：略過，寫出名字", async () => {
    const { s, a, c } = setup();
    const w = writer(s);
    await call(ctx(s, w), "edit_card", { id: a, append: "AI 加的" });
    await call(ctx(s, w), "edit_card", { id: c, append: "AI 加的" });
    A.deleteCard(s, a);
    const r = undoBatch(s, w.batch!);
    expect(r.skipped).toEqual(["拖延的定義"]);
    expect(s.cards.has(a)).toBe(false);
    expect(read(s, c)).not.toContain("AI 加的");
  });
});
