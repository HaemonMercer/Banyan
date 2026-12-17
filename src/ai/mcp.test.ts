import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as A from "../store/actions";
import * as D from "../store/dbActions";
import { Store } from "../store/doc";
import { createDoc } from "../store/docs";
import { addMedia } from "../store/media";
import { addAttachments, makeRefs, setRefField } from "../store/refs";
import { handle, type Ctx } from "./mcp";
import { readPdf, type OpenPdf } from "./pdf";
import { aiHiddenBy, hiddenOf } from "./scope";
import { links, PART, read, search } from "./tools";

const setup = () => {
  const s = new Store();
  const b = A.createBoard(s, "第二章");
  const a = A.createCard(s, "# 拖延的定義\n\n明知會有壞處，還是自願延後。");
  const c = A.createCard(s, "# 自我慈悲\n\n拖延的人對自己比較嚴格。");
  A.createCard(s, "# 購物清單\n\n牛奶");
  A.addItem(s, b, { type: "card", cardId: a, x: 0, y: 0, w: 200, h: 100 });
  return { s, b, a, c };
};
const ctx = (s: Store | null, more: Partial<Ctx> = {}): Ctx => ({ store: s, workspace: "我的研究", enabled: true, version: "0.1.0", ...more });
const rpc = async (c: Ctx, method: string, params?: object, id: number | undefined = 1) =>
  (await handle(c, JSON.stringify({ jsonrpc: "2.0", id, method, params }))) as Record<string, any> | null;
const call = async (c: Ctx, name: string, args: object) => (await rpc(c, "tools/call", { name, arguments: args }))!.result;

/** 文件物件 → 文件 id */
const docOf = (s: Store, b: string, item: string) => {
  const it = s.getSnapshot().items[b][item];
  return it.type === "doc" ? it.docId : "";
};

/** 在卡片內文放一個連到 target 的連結 */
const linkTo = (s: Store, from: string, target: string, text = "見") =>
  s.transact(() => {
    const body = s.cards.get(from)!.get("body") as Y.XmlFragment;
    const p = new Y.XmlElement("paragraph");
    const link = new Y.XmlElement("cardLink");
    link.setAttribute("id", target);
    p.insert(0, [new Y.XmlText(text), link]);
    body.push([p]);
  });

describe("search", () => {
  it("每個詞都要有，名字裡有的排前面", () => {
    const { s, a, c } = setup();
    expect(search(s, "拖延").results.map((r) => r.id)).toEqual([a, c]);
    expect(search(s, "拖延 嚴格").results.map((r) => r.id)).toEqual([c]);
    expect(search(s, "不存在的字").total).toBe(0);
  });
  it("空白的查詢列出最近的，limit 有上限", () => {
    const { s } = setup();
    expect(search(s, { query: "", kind: ["card"] }).total).toBe(3);
    expect(search(s, "", 1).results).toHaveLength(1);
    expect(search(s, { query: "", limit: 999 }).results.length).toBeLessThanOrEqual(50);
  });
  it("找得到白板、文件、資料庫，可以只找某一種", () => {
    const { s, b } = setup();
    const doc = docOf(s, b, createDoc(s, b, { x: 0, y: 400, w: 600, h: null }));
    s.docs.get(doc)!.set("title", "第二章初稿");
    const db = D.createDatabase(s, b, { x: 900, y: 0 });
    s.transact(() => A.itemsOf(s, b)!.get(db)!.set("title", "讀書清單"));
    expect(search(s, "第二章").results.map((r) => r.kind).sort()).toEqual(["board", "doc"]);
    expect(search(s, { query: "第二章", kind: ["doc"] }).results.map((r) => r.id)).toEqual([doc]);
    expect(search(s, "讀書清單").results[0]).toMatchObject({ id: db, kind: "database" });
  });
  it("只找某個資料庫的列，可以加欄位條件；空字串找沒填的", () => {
    const { s, b, a, c } = setup();
    const db = D.createDatabase(s, b, { x: 900, y: 0 });
    const get = () => D.getDb(s, b, db)!;
    const view = get().views[0].id;
    D.putInDb(s, b, [a, c], { dbId: db, viewId: view });
    const status = get().props[0];
    D.setValue(s, [a], status.id, status.options[2].id);
    const all = search(s, { database: db });
    expect(all.results.map((r) => r.id).sort()).toEqual([a, c].sort());
    expect(search(s, { database: db, where: { 狀態: status.options[2].name } }).results.map((r) => r.id)).toEqual([a]);
    expect(search(s, { database: db, where: { 狀態: "" } }).results.map((r) => r.id)).toEqual([c]);
    expect(() => search(s, { database: db, where: { 沒有: "x" } })).toThrow(/沒有「沒有」這個欄位/);
    expect(() => search(s, { where: { 狀態: "x" } })).toThrow(/要和 database 一起用/);
  });
});

describe("read", () => {
  it("卡片：Markdown、所在的白板；連結附上 id", () => {
    const { s, a, c } = setup();
    linkTo(s, c, a);
    const t = read(s, a);
    expect(t).toContain("kind: card");
    expect(t).toContain("boards: 第二章");
    expect(t).toContain("明知會有壞處");
    expect(read(s, c)).toContain(`[@拖延的定義](card:${a})`);
  });
  it("文獻附上書目和附件", () => {
    const { s, c } = setup();
    makeRefs(s, [c]);
    setRefField(s, c, "DOI", "10.1/x");
    addMedia(s, { id: "pdf1", kind: "pdf", name: "論文.pdf", mime: "application/pdf", size: 1, w: 0, h: 0, createdAt: 1, createdBy: "", pages: 12 });
    addAttachments(s, c, ["pdf1"]);
    const t = read(s, c);
    expect(t).toContain("kind: reference");
    expect(t).toContain('"DOI": "10.1/x"');
    expect(t).toContain("論文.pdf（pdf，12 頁，id: pdf1）");
  });
  it("太長的分段，告訴 AI 從哪裡繼續", () => {
    const s = new Store();
    const id = A.createCard(s, "# 長\n\n" + "字".repeat(PART + 500));
    const first = read(s, id);
    const m = first.match(/offset: (\d+)/);
    expect(m).not.toBeNull();
    const second = read(s, id, Number(m![1]));
    expect(second).not.toContain("offset:");
    expect(second).not.toContain("kind:");
  });
  it("文件", () => {
    const { s, b } = setup();
    const doc = docOf(s, b, createDoc(s, b, { x: 0, y: 400, w: 600, h: null }, [{ type: "paragraph", content: [{ type: "text", text: "延展心智的論證" }] }]));
    s.docs.get(doc)!.set("title", "第二章初稿");
    const t = read(s, doc);
    expect(t).toContain("kind: doc");
    expect(t).toContain("name: 第二章初稿");
    expect(t).toContain("board: 第二章");
  });
  it("白板：區塊、連線、文字、子白板", () => {
    const { s, b, a, c } = setup();
    A.addItem(s, b, { type: "section", title: "定義", x: -50, y: -50, w: 600, h: 400, color: "default" });
    const ia = Object.values(s.getSnapshot().items[b]).find((i) => i.type === "card")!.id;
    const ic = A.addItem(s, b, { type: "card", cardId: c, x: 900, y: 0, w: 200, h: 100 }).id;
    A.addItem(s, b, { type: "edge", from: ia, to: ic, label: "原因", arrow: "end", style: "straight", color: "default" });
    A.addItem(s, b, { type: "text", text: "待補", x: 900, y: 600, w: 200, h: null, color: "default" });
    const sub = A.createBoard(s, "附錄", b);
    const t = read(s, b);
    expect(t).toContain("kind: board");
    expect(t).toContain(`sub-boards: 附錄（id: ${sub}）`);
    expect(t).toMatch(/## 區塊「定義」\n- card「拖延的定義」/);
    expect(t).toContain("「拖延的定義」 → 「自我慈悲」：原因");
    expect(t).toContain("- 文字：待補");
    expect(t.indexOf("自我慈悲」（id")).toBeLessThan(t.indexOf("## 區塊"));
    void a;
  });
  it("資料庫：欄位和每一列", () => {
    const { s, b, a } = setup();
    const db = D.createDatabase(s, b, { x: 900, y: 0 });
    const get = () => D.getDb(s, b, db)!;
    D.putInDb(s, b, [a], { dbId: db, viewId: get().views[0].id });
    D.setValue(s, [a], get().props[0].id, get().props[0].options[1].id);
    const t = read(s, db);
    expect(t).toContain("kind: database");
    expect(t).toContain("- 狀態（單選）：未開始、進行中、完成");
    expect(t).toContain(`| 拖延的定義 | ${a} | 進行中 |`);
    expect(read(s, a)).toContain("狀態＝進行中");
  });
  it("找不到的說清楚", () => {
    const { s } = setup();
    expect(() => read(s, "nope")).toThrow(/找不到這個項目/);
  });
});

describe("links", () => {
  it("反向連結和白板連線", () => {
    const { s, b, a, c } = setup();
    linkTo(s, c, a, "參考");
    const ia = Object.values(s.getSnapshot().items[b]).find((i) => i.type === "card")!.id;
    const ic = A.addItem(s, b, { type: "card", cardId: c, x: 900, y: 0, w: 200, h: 100 }).id;
    A.addItem(s, b, { type: "edge", from: ia, to: ic, label: "原因", arrow: "end", style: "straight", color: "default" });
    const r = links(s, a);
    expect(r.mentionedBy).toEqual([expect.objectContaining({ id: c, name: "自我慈悲" })]);
    expect(r.boardLinks).toEqual([expect.objectContaining({ id: c, direction: "out", label: "原因" })]);
  });
});

describe("不給 AI 讀", () => {
  const hiddenSetup = () => {
    const t = setup();
    const diary = A.createBoard(s0(t), "日記");
    const sub = A.createBoard(t.s, "十二月", diary);
    const secret = A.createCard(t.s, "# 跟媽媽吵架之後\n\n拖延其實是在氣自己。");
    A.addItem(t.s, sub, { type: "card", cardId: secret, x: 0, y: 0, w: 200, h: 100 });
    // 同一張也放在看得到的白板上
    A.addItem(t.s, t.b, { type: "card", cardId: secret, x: 300, y: 0, w: 200, h: 100 });
    linkTo(t.s, t.a, secret);
    linkTo(t.s, secret, t.a);
    A.setAiHidden(t.s, diary, true);
    return { ...t, diary, sub, secret };
  };
  const s0 = (t: { s: Store }) => t.s;

  it("子白板跟著不給讀", () => {
    const t = hiddenSetup();
    const snap = t.s.getSnapshot();
    expect(aiHiddenBy(snap.boards, t.sub)).toBe(t.diary);
    expect(aiHiddenBy(snap.boards, t.b)).toBeNull();
    expect(hiddenOf(snap).cards.has(t.secret)).toBe(true);
  });
  it("搜尋不到、讀不到，就算也在別的白板上", () => {
    const t = hiddenSetup();
    expect(search(t.s, "拖延").results.map((r) => r.id)).not.toContain(t.secret);
    expect(search(t.s, "日記").total).toBe(0);
    expect(search(t.s, "十二月").total).toBe(0);
    expect(() => read(t.s, t.secret)).toThrow(/找不到/);
    expect(() => read(t.s, t.diary)).toThrow(/找不到/);
    expect(() => read(t.s, t.sub)).toThrow(/找不到/);
    expect(() => links(t.s, t.secret)).toThrow(/找不到/);
  });
  it("從別處連過去，名稱也不給，只說有幾個", () => {
    const t = hiddenSetup();
    const card = read(t.s, t.a);
    expect(card).toContain("@（不給 AI 讀的卡片）");
    expect(card).not.toContain("跟媽媽");
    const board = read(t.s, t.b);
    expect(board).not.toContain("跟媽媽");
    expect(board).not.toContain("日記");
    expect(board).toContain("另有 1 個不給 AI 讀的項目");
    expect(links(t.s, t.a).note).toContain("1 個");
    // 不給讀的子白板在畫布上有入口：只算一次
    A.setAiHidden(t.s, t.diary, false);
    A.setAiHidden(t.s, t.sub, true);
    const diary = read(t.s, t.diary);
    expect(diary).not.toContain("十二月");
    expect(diary).toContain("另有 1 個不給 AI 讀的項目");
  });
  it("關掉之後又看得到", () => {
    const t = hiddenSetup();
    A.setAiHidden(t.s, t.diary, false);
    expect(read(t.s, t.secret)).toContain("跟媽媽吵架之後");
  });
});

describe("read_pdf", () => {
  /** 假的 PDF：每頁的文字照給的；可以給印的頁碼 */
  const fake = (pages: string[], labels: string[] | null = null): OpenPdf => async () => ({
    numPages: pages.length,
    labels: async () => labels,
    pageText: async (n) => pages[n - 1],
    close: () => {},
  });
  const withPdf = () => {
    const { s, c } = setup();
    makeRefs(s, [c]);
    addMedia(s, { id: "pdf1", kind: "pdf", name: "論文.pdf", mime: "application/pdf", size: 1, w: 0, h: 0, createdAt: 1, createdBy: "", pages: 3 });
    addAttachments(s, c, ["pdf1"]);
    return { s, c };
  };
  const blob = async () => new Blob(["x"]);

  it("每頁標明頁碼，有印的頁碼也附上", async () => {
    const { s, c } = withPdf();
    const t = await readPdf(s, { id: c }, blob, fake(["摘要", "方法：樣本 120 人", "結果"], ["i", "1", "2"]));
    expect(t).toContain("--- 第 1 頁（頁面上印的頁碼：i） ---\n摘要");
    expect(t).toContain("--- 第 2 頁（頁面上印的頁碼：1） ---\n方法：樣本 120 人");
    const one = await readPdf(s, { id: "pdf1", pages: "3" }, blob, fake(["a", "b", "c"]));
    expect(one).toContain("--- 第 3 頁 ---\nc");
    expect(one).not.toContain("第 2 頁");
  });
  it("太多頁分次讀", async () => {
    const { s } = withPdf();
    const pages = Array.from({ length: 30 }, (_, i) => `第${i + 1}頁的字`);
    const t = await readPdf(s, { id: "pdf1", pages: "1-30" }, blob, fake(pages));
    expect(t).toContain('pages: "21-30"');
    expect(t).not.toContain("--- 第 21 頁");
  });
  it("讀不到時說明原因", async () => {
    const { s, c } = withPdf();
    await expect(readPdf(s, { id: c }, blob, fake(["", "", ""]))).rejects.toThrow(/掃描檔/);
    await expect(readPdf(s, { id: c }, async () => null, fake(["a"]))).rejects.toThrow(/還沒下載|找不到/);
    const locked: OpenPdf = async () => {
      throw Object.assign(new Error("x"), { name: "PasswordException" });
    };
    await expect(readPdf(s, { id: c }, blob, locked)).rejects.toThrow(/有密碼/);
    await expect(readPdf(s, { id: c, pages: "9" }, blob, fake(["a", "b", "c"]))).rejects.toThrow(/只有 3 頁/);
  });
});

describe("MCP", () => {
  it("initialize 照 AI 要的版本回答，不認得的用最新的", async () => {
    const c = ctx(null);
    expect((await rpc(c, "initialize", { protocolVersion: "2025-06-18" }))!.result.protocolVersion).toBe("2025-06-18");
    expect((await rpc(c, "initialize", { protocolVersion: "1999-01-01" }))!.result.protocolVersion).toBe("2025-11-25");
  });
  it("通知不回覆；不認得的方法回錯誤", async () => {
    expect(await handle(ctx(null), JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).toBeNull();
    expect((await rpc(ctx(null), "nope"))!.error.code).toBe(-32601);
    expect(((await handle(ctx(null), "{壞掉")) as any).error.code).toBe(-32700);
  });
  it("列出四個工具、呼叫工具", async () => {
    const { s, a } = setup();
    const c = ctx(s);
    expect((await rpc(c, "tools/list"))!.result.tools.map((t: { name: string }) => t.name)).toEqual(["search", "read", "read_pdf", "links"]);
    const found = JSON.parse((await call(c, "search", { query: "定義" })).content[0].text);
    expect(found.workspace).toBe("我的研究");
    expect(found.results[0].id).toBe(a);
    expect((await call(c, "read", { id: a })).content[0].text).toContain("明知會有壞處");
    expect(JSON.parse((await call(c, "links", { id: a })).content[0].text).card.id).toBe(a);
  });
  it("沒開啟 AI 的工作區、沒打開工作區、找不到，都回傳說明並標成錯誤", async () => {
    const { s } = setup();
    const off = await call(ctx(s, { enabled: false }), "search", { query: "x" });
    expect(off.isError).toBe(true);
    expect(off.content[0].text).toContain("沒有開啟 AI");
    const r = await call(ctx(s), "read", { id: "nope" });
    expect(r.isError).toBe(true);
    expect((await call(ctx(null), "search", { query: "x" })).content[0].text).toContain("沒有打開任何工作區");
    expect((await call(ctx(s), "write", {})).isError).toBe(true);
  });
  it("換了工作區時告訴 AI", async () => {
    const { s } = setup();
    const r = await call(ctx(s, { note: "工作區換了" }), "search", { query: "" });
    expect(r.content[0].text).toBe("工作區換了");
  });
  it("讀不會改到資料", async () => {
    const { s, a } = setup();
    let changed = 0;
    s.doc.on("update", () => changed++);
    await call(ctx(s), "search", { query: "拖延" });
    await call(ctx(s), "read", { id: a });
    await call(ctx(s), "links", { id: a });
    expect(changed).toBe(0);
  });
});
