import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Store } from "./doc";
import { addMedia, citedIn, contentIds, contentOf, mediaRevs, officeKind, setCites, setContent } from "./media";
import { addRefs, mergeRefs } from "./refs";

function make() {
  const s = new Store(new Y.Doc());
  addMedia(s, { id: "a", kind: "file", name: "報告", mime: "", size: 1, w: 0, h: 0, createdAt: 0, createdBy: "", ext: "docx" });
  s.undo.stopCapturing();
  return s;
}
const MIN = 60_000;

describe("Office 檔的內容與版本", () => {
  it("照副檔名分辨", () => {
    expect([officeKind({ kind: "file", ext: "docx" }), officeKind({ kind: "file", ext: "pptx" }), officeKind({ kind: "file", ext: "doc" }), officeKind({ kind: "image" })]).toEqual(["word", "slides", null, null]);
  });

  it("存檔換內容、id 不變；同一個人十分鐘內的修改合成一個版本", () => {
    const s = make();
    setContent(s, "a", "v1", 10, "me", 1 * MIN);
    setContent(s, "a", "v2", 11, "me", 5 * MIN);
    expect(mediaRevs(s, "a").map((r) => [r.content, r.base])).toEqual([["v2", "a"]]);
    setContent(s, "a", "v3", 12, "you", 6 * MIN);
    setContent(s, "a", "v4", 12, "you", 30 * MIN);
    expect(mediaRevs(s, "a").map((r) => r.content)).toEqual(["v4", "v3", "v2"]);
    expect(s.getSnapshot().media.a).toMatchObject({ id: "a", content: "v4", size: 12 });
    expect([...contentIds(s)].sort()).toEqual(["a", "v2", "v3", "v4"]);
  });

  it("內容一樣不記；最多留 20 個", () => {
    const s = make();
    setContent(s, "a", "a", 1, "me");
    expect(mediaRevs(s, "a")).toEqual([]);
    for (let i = 0; i < 30; i++) setContent(s, "a", `v${i}`, 1, "me", i * 20 * MIN);
    expect(mediaRevs(s, "a")).toHaveLength(20);
    expect(mediaRevs(s, "a")[0].content).toBe("v29");
  });

  it("可以復原、重做", () => {
    const s = make();
    setContent(s, "a", "v1", 1, "me");
    s.undo.undo();
    expect(contentOf(s, "a")).toBe("a");
    expect(mediaRevs(s, "a")).toEqual([]);
    s.undo.redo();
    expect(contentOf(s, "a")).toBe("v1");
  });
});

describe("文獻的「被引用在」", () => {
  const ref = (title: string) => ({ csl: { type: "book" as const, title } });
  it("存檔時記下來；合併之後算在留下的那一篇；打開後補記不進復原紀錄", () => {
    const s = make();
    const [a, b, c] = addRefs(s, [ref("甲"), ref("乙"), ref("丙")]);
    setContent(s, "a", "v1", 1, "me", 0, { [a]: 3, [b]: 1 });
    const list = (id: string) => citedIn(s.getSnapshot(), [id]).map((x) => [x.media.id, x.n]);
    expect([list(a), list(b), list(c)]).toEqual([[["a", 3]], [["a", 1]], []]);
    mergeRefs(s, a, b, []);
    expect(s.getSnapshot().cards[a].merged).toEqual([b]);
    expect(list(a)).toEqual([["a", 4]]);
    setCites(s, "a", {});
    expect(list(a)).toEqual([]);
    expect(s.getSnapshot().media.a.cites).toBeUndefined();
    // 復原的是合併，不是補記
    s.undo.undo();
    expect(s.getSnapshot().cards[b]).toBeDefined();
    expect(s.getSnapshot().cards[a].merged).toBeUndefined();
  });
});
