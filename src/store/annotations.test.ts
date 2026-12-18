import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as A from "./actions";
import { Store } from "./doc";
import { addMedia, deleteMedia } from "./media";
import {
  addAnnotation,
  annoCount,
  annoRights,
  annotationsMarkdown,
  annotationsOf,
  deleteAnnotation,
  migrateAnnotations,
  parseAnnoHref,
  privacyOf,
  refsWith,
  setAnnoIdea,
  setAnnotationPrivate,
  updateAnnotation,
  type AnnoFields,
} from "./annotations";

const PDF = "c".repeat(64);
const pdf = { id: PDF, kind: "pdf" as const, name: "Sirois 2013", mime: "application/pdf", size: 10, w: 600, h: 800, createdAt: 1, createdBy: "", pages: 24 };
const hl = (page: number, y: number, quote = "mood repair"): AnnoFields => ({ kind: "highlight", color: "yellow", anchor: { page, rects: [{ p: page, x: 10, y, w: 100, h: 12 }] }, quote });

/** 媒體在分享的 s/<id>，個人空間是 "" */
function splitStore() {
  const s = new Store();
  s.route = (root, id) => (root === "media" ? `s/${id}` : "");
  s.makePart = () => new Y.Doc();
  return s;
}

describe("標註就是卡片", () => {
  it("新增標註就新增一張卡片：名字是原文，內文是附註；照頁與位置排序", () => {
    const s = new Store();
    addMedia(s, pdf);
    const b = addAnnotation(s, PDF, hl(3, 200))!;
    const a = addAnnotation(s, PDF, { ...hl(3, 50, "Self-regulation involves both planning and monitoring"), note: "計畫和監控是兩件事" })!;
    const c = addAnnotation(s, PDF, hl(1, 500))!;
    expect(annotationsOf(s, PDF).map((x) => x.id)).toEqual([c, a, b]);
    expect(annoCount(s, PDF)).toBe(3);
    const card = s.getSnapshot().cards[a];
    expect(card.name).toBe("Self-regulation involves both planning and monitoring");
    expect(card.rest).toBe("計畫和監控是兩件事");
    // 原文也搜得到
    expect(card.body).toContain("planning and monitoring");
    expect(card.anno).toMatchObject({ media: PDF, kind: "highlight", color: "yellow" });
    expect(annotationsOf(s, PDF)[1]).toMatchObject({ note: "計畫和監控是兩件事", idea: false });
    // 本機工作區只有自己：沒有「只有我」
    expect(privacyOf(s, PDF)).toBe(false);
  });

  it("單獨的附註、區域的名字", () => {
    const s = new Store();
    addMedia(s, pdf);
    const n = addAnnotation(s, PDF, { ...hl(12, 10, ""), kind: "note" })!;
    const r = addAnnotation(s, PDF, { ...hl(7, 10, ""), kind: "area" })!;
    const m = addAnnotation(s, PDF, { ...hl(9, 10, ""), kind: "note", note: "方法沒說樣本怎麼招募\n\n要查附錄" })!;
    const cards = s.getSnapshot().cards;
    expect(cards[n].name).toBe("第 12 頁的附註");
    expect(cards[r].name).toBe("第 7 頁的區域");
    expect(cards[m].name).toBe("方法沒說樣本怎麼招募");
    expect(annotationsOf(s, PDF).find((x) => x.id === m)?.note).toBe("方法沒說樣本怎麼招募\n要查附錄");
  });

  it("內文有標題就是自己取的名字", () => {
    const s = new Store();
    addMedia(s, pdf);
    const a = addAnnotation(s, PDF, { ...hl(3, 10, "a long quote"), note: "# 自我調節\n\n筆記" })!;
    expect(s.getSnapshot().cards[a]).toMatchObject({ name: "自我調節", anno: { named: true } });
  });

  it("改顏色、標成想法；刪除標註就是刪除卡片，⌘Z 兩邊一起回來", () => {
    const s = new Store();
    addMedia(s, pdf);
    const a = addAnnotation(s, PDF, hl(1, 1))!;
    s.undo.stopCapturing();
    updateAnnotation(s, PDF, a, { color: "green", kind: "underline" });
    setAnnoIdea(s, a, true);
    expect(annotationsOf(s, PDF)[0]).toMatchObject({ color: "green", kind: "underline", idea: true });
    expect(s.getSnapshot().cards[a].idea).toBe(true);
    s.undo.stopCapturing();
    deleteAnnotation(s, PDF, a);
    expect(annoCount(s, PDF)).toBe(0);
    expect(s.cards.has(a)).toBe(false);
    s.undo.undo();
    expect(annoCount(s, PDF)).toBe(1);
    // 在卡片庫刪除卡片：檔案上的標註也不見
    A.deleteCard(s, a);
    expect(annoCount(s, PDF)).toBe(0);
  });

  it("只有我：卡片在個人空間；公開的卡片跟著媒體；來回切換時卡片 id 與內文不變", () => {
    const s = splitStore();
    addMedia(s, pdf);
    expect(privacyOf(s, PDF)).toBe(true);
    const share = s.part(`s/${PDF}`)!;
    const pub = addAnnotation(s, PDF, { ...hl(2, 10), note: "公開的附註" })!;
    const mine = addAnnotation(s, PDF, hl(2, 40), true)!;
    expect(share.getMap("cards").has(pub)).toBe(true);
    expect(s.doc.getMap("cards").has(mine)).toBe(true);
    expect(annotationsOf(s, PDF).map((a) => [a.id, a.private])).toEqual([
      [pub, false],
      [mine, true],
    ]);
    setAnnotationPrivate(s, PDF, pub, true);
    expect(share.getMap("cards").has(pub)).toBe(false);
    expect(s.doc.getMap("cards").has(pub)).toBe(true);
    expect(annotationsOf(s, PDF).find((a) => a.id === pub)).toMatchObject({ private: true, note: "公開的附註" });
    setAnnotationPrivate(s, PDF, mine, false);
    expect(annotationsOf(s, PDF).find((a) => a.id === mine)?.private).toBe(false);
  });

  it("只能檢視的分享檔案：公開的不能加，只有我的可以", () => {
    const s = splitStore();
    addMedia(s, pdf);
    s.setPartReadOnly(`s/${PDF}`, true);
    expect(annoRights(s, PDF)).toEqual({ public: false, private: true });
    const id = addAnnotation(s, PDF, hl(1, 1))!;
    expect(annotationsOf(s, PDF)[0]).toMatchObject({ id, private: true });
  });

  it("永久刪除媒體：標註卡片一起刪", () => {
    const s = new Store();
    addMedia(s, pdf);
    const a = addAnnotation(s, PDF, hl(1, 1))!;
    deleteMedia(s, [PDF]);
    expect(s.cards.has(a)).toBe(false);
  });

  it("文獻的附件；標註連結", () => {
    const s = new Store();
    addMedia(s, pdf);
    const ref = A.createCard(s, "# Sirois 2013");
    s.transact(() => {
      const m = s.cards.get(ref)!;
      m.set("ref", new Y.Map());
      const arr = new Y.Array<string>();
      arr.push([PDF]);
      m.set("attach", arr);
    });
    expect(refsWith(s, PDF)).toEqual([ref]);
    expect(parseAnnoHref(`banyan:anno/${PDF}/abc`)).toEqual({ media: PDF, id: "abc" });
  });

  it("第 1 批的舊資料搬成卡片：記成想法的用那張想法卡片", () => {
    const s = new Store();
    addMedia(s, pdf);
    const idea = A.createCard(s, "# 舊的想法", { idea: true });
    s.transact(() => {
      const annos = new Y.Map<Y.Map<unknown>>();
      s.media.get(PDF)!.set("annos", annos);
      const old = (id: string, f: Record<string, unknown>) => {
        const y = new Y.Map<unknown>();
        for (const [k, v] of Object.entries(f)) y.set(k, v);
        annos.set(id, y);
      };
      old("o1", { kind: "highlight", color: "pink", anchor: { page: 2, rects: [{ p: 2, x: 1, y: 1, w: 9, h: 9 }] }, quote: "舊的原文", note: "舊的附註", author: "", created: 5, updated: 6 });
      old("o2", { kind: "highlight", color: "yellow", anchor: { page: 1, rects: [{ p: 1, x: 1, y: 1, w: 9, h: 9 }] }, quote: "記過想法的", note: "", idea, author: "", created: 5, updated: 6 });
    });
    expect(migrateAnnotations(s, PDF)).toBe(2);
    expect(s.media.get(PDF)!.has("annos")).toBe(false);
    const list = annotationsOf(s, PDF);
    expect(list.map((a) => [a.id, a.quote, a.color])).toEqual([
      [idea, "記過想法的", "yellow"],
      ["o1", "舊的原文", "pink"],
    ]);
    expect(list[1].note).toBe("舊的附註");
    expect(s.getSnapshot().cards[idea]).toMatchObject({ name: "舊的想法", idea: true });
    expect(migrateAnnotations(s, PDF)).toBe(0);
  });

  it("匯出 Markdown：依頁分組", () => {
    const s = new Store();
    addMedia(s, pdf);
    addAnnotation(s, PDF, hl(3, 10, "第三頁的字"));
    addAnnotation(s, PDF, { ...hl(1, 10, ""), kind: "note", note: "第一頁的附註" });
    const md = annotationsMarkdown("Sirois 2013.pdf", annotationsOf(s, PDF));
    expect(md).toBe("# Sirois 2013.pdf 的標註\n\n## 第 1 頁\n\n第一頁的附註\n\n## 第 3 頁\n\n> 第三頁的字\n");
  });
});
