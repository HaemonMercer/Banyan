import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import * as A from "./actions";
import { Store } from "./doc";
import { addMedia } from "./media";
import { addAnnotation, annoCount, annoRights, annotationsMarkdown, annotationsOf, annotationToIdea, deleteAnnotation, parseAnnoHref, privacyOf, setAnnotationPrivate, updateAnnotation, type AnnoFields } from "./annotations";
import { fragmentToMarkdown } from "../editor/markdown";

const PDF = "c".repeat(64);
const pdf = { id: PDF, kind: "pdf" as const, name: "Sirois 2013", mime: "application/pdf", size: 10, w: 600, h: 800, createdAt: 1, createdBy: "", pages: 24 };
const hl = (page: number, y: number, quote = "mood repair"): AnnoFields => ({ kind: "highlight", color: "yellow", anchor: { page, rects: [{ p: page, x: 10, y, w: 100, h: 12 }] }, quote, note: "" });

/** 媒體在分享的 s/<id>，個人空間是 "" */
function splitStore() {
  const s = new Store();
  s.route = (root, id) => (root === "media" ? `s/${id}` : "");
  s.makePart = () => new Y.Doc();
  return s;
}

describe("標註", () => {
  it("新增、照頁與位置排序、修改、刪除、復原", () => {
    const s = new Store();
    addMedia(s, pdf);
    const b = addAnnotation(s, PDF, hl(3, 200))!;
    const a = addAnnotation(s, PDF, hl(3, 50))!;
    const c = addAnnotation(s, PDF, hl(1, 500))!;
    expect(annotationsOf(s, PDF).map((x) => x.id)).toEqual([c, a, b]);
    expect(annoCount(s, PDF)).toBe(3);
    // 本機工作區只有自己：沒有「只有我」
    expect(privacyOf(s, PDF)).toBe(false);
    s.undo.stopCapturing();
    updateAnnotation(s, PDF, a, { color: "green", note: "跟第 1 章對照" });
    expect(annotationsOf(s, PDF)[1]).toMatchObject({ color: "green", note: "跟第 1 章對照" });
    s.undo.stopCapturing();
    deleteAnnotation(s, PDF, a);
    expect(annoCount(s, PDF)).toBe(2);
    s.undo.undo();
    expect(annoCount(s, PDF)).toBe(3);
  });

  it("只有我：拆開的工作區裡存在個人空間，公開的跟著媒體；可以來回切換", () => {
    const s = splitStore();
    addMedia(s, pdf);
    expect(s.media.docOf(PDF)).toBe(s.part(`s/${PDF}`));
    expect(privacyOf(s, PDF)).toBe(true);
    const pub = addAnnotation(s, PDF, hl(2, 10))!;
    const mine = addAnnotation(s, PDF, hl(2, 40), true)!;
    expect(s.part(`s/${PDF}`)!.getMap("media").get(PDF)).toBeInstanceOf(Y.Map);
    expect(s.doc.getMap("annotations").has(mine)).toBe(true);
    expect(s.part(`s/${PDF}`)!.getMap("annotations").size).toBe(0);
    expect(annotationsOf(s, PDF).map((a) => [a.id, a.private])).toEqual([
      [pub, false],
      [mine, true],
    ]);
    setAnnotationPrivate(s, PDF, pub, true);
    expect(s.doc.getMap("annotations").has(pub)).toBe(true);
    setAnnotationPrivate(s, PDF, mine, false);
    expect(s.doc.getMap("annotations").has(mine)).toBe(false);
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

  it("記成想法：引用、附註、標註連結；文獻的附件加上 @ 連結；只記一次", () => {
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
    const a = addAnnotation(s, PDF, { ...hl(3, 10, "procrastination is a form of\nshort-term mood repair"), note: "跟第 1 章對照" })!;
    const card = annotationToIdea(s, PDF, a, "Sirois 2013.pdf")!;
    const c = s.getSnapshot().cards[card];
    expect(c.idea).toBe(true);
    const md = fragmentToMarkdown(s.cards.get(card)!.get("body") as Y.XmlFragment);
    expect(md).toContain("> procrastination is a form of short-term mood repair");
    expect(md).toContain("跟第 1 章對照");
    expect(md).toContain(`[📄 Sirois 2013.pdf・第 3 頁](banyan:anno/${PDF}/${a})`);
    expect(md).toContain("@Sirois 2013");
    expect(annotationsOf(s, PDF)[0].idea).toBe(card);
    expect(annotationToIdea(s, PDF, a, "Sirois 2013.pdf")).toBe(card);
    expect(parseAnnoHref(`banyan:anno/${PDF}/${a}`)).toEqual({ media: PDF, id: a });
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
