import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { cardOutline, fragmentFromMarkdown, fragmentToMarkdown, markdownToJSON, mediaIds } from "./markdown";

const ID = "a".repeat(64);

describe("圖片區塊", () => {
  it("Markdown 的 banyan:media 連結變成圖片區塊，轉回來還是一樣", () => {
    const json = markdownToJSON(`# 標題\n\n![示意圖](banyan:media/${ID})\n\n內文`);
    expect(json.content?.map((n) => n.type)).toEqual(["heading", "image", "paragraph"]);
    expect(json.content?.[1].attrs?.media).toBe(ID);
    const doc = new Y.Doc();
    doc.getMap("media").set(ID, new Y.Map([["name", "示意圖"]]) as Y.Map<unknown>);
    const m = doc.getMap("cards");
    const card = new Y.Map<unknown>();
    m.set("c", card);
    card.set("body", fragmentFromMarkdown(`# 標題\n\n![x](banyan:media/${ID})\n\n內文`));
    const body = card.get("body") as Y.XmlFragment;
    expect(mediaIds(body)).toEqual([ID]);
    expect(fragmentToMarkdown(body)).toContain(`![示意圖](banyan:media/${ID})`);
  });

  it("圖片不會當成卡片名字，摘要是「🖼 名字」", () => {
    const doc = new Y.Doc();
    doc.getMap("media").set(ID, new Y.Map([["name", "示意圖"]]) as Y.Map<unknown>);
    const card = new Y.Map<unknown>();
    doc.getMap("cards").set("c", card);
    card.set("body", fragmentFromMarkdown(`![x](banyan:media/${ID})\n\n第一行`));
    const out = cardOutline(card.get("body") as Y.XmlFragment);
    expect(out.name).toBe("第一行");
    expect(out.rest).toBe("🖼 示意圖");
  });

  it("一般網址的圖片不變成圖片區塊", () => {
    const json = markdownToJSON("![a](https://example.com/a.png)");
    expect(json.content?.[0].type).not.toBe("image");
    expect(JSON.stringify(json)).not.toContain("banyan");
  });
});

describe("編輯器裡復原貼上", () => {
  it("剛加的媒體沒有地方用就拿掉，重做時放回來，不進白板的復原紀錄", async () => {
    const { Store } = await import("../store/doc");
    const A = await import("../store/actions");
    const { addMedia } = await import("../store/media");
    const { rememberFresh, settleFresh, usedFresh } = await import("./imageUi");
    const s = new Store();
    const id = "c".repeat(64);
    const m = { id, kind: "image" as const, name: "截圖", mime: "image/png", size: 1, w: 10, h: 10, createdAt: 1, createdBy: "" };
    addMedia(s, m);
    rememberFresh([m], [id]);
    const c = A.createCard(s, `# 卡片\n\n![截圖](banyan:media/${id})`);
    s.undo.stopCapturing();
    // 沒有因為這一步而不用的：不動
    settleFresh(s, new Set());
    expect(s.media.has(id)).toBe(true);
    // 復原（這裡用刪掉卡片代替）：之前有用、之後沒用 → 拿掉
    const before = usedFresh(s);
    A.deleteCards(s, [c]);
    settleFresh(s, before);
    expect(s.media.has(id)).toBe(false);
    s.undo.stopCapturing();
    const undoDepth = s.undo.undoStack.length;
    // 重做：又有地方用到這張圖片
    A.createCard(s, `# 另一張\n\n![截圖](banyan:media/${id})`);
    settleFresh(s, new Set());
    expect(s.getSnapshot().media[id]?.name).toBe("截圖");
    expect(s.undo.undoStack.length).toBe(undoDepth + 1); // 只有新增卡片那一步，整理媒體不算
    // 有用到就留著
    settleFresh(s, usedFresh(s));
    expect(s.media.has(id)).toBe(true);
  });
});
