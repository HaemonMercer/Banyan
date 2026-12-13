import { describe, expect, it } from "vitest";
import { Store } from "./doc";
import * as A from "./actions";
import { addMedia, boardSize, deleteMedia, mediaUses, renameMedia } from "./media";
import { mediaName } from "../editor/markdown";

const ID = "a".repeat(64);
const ID2 = "b".repeat(64);
const media = (id: string) => ({ id, name: "示意圖", mime: "image/png", size: 10, w: 1600, h: 900, createdAt: 1, createdBy: "" });

describe("媒體庫", () => {
  it("同一份內容只加一次；改名；用在哪裡", () => {
    const s = new Store();
    expect(addMedia(s, media(ID))).toBe(false);
    expect(addMedia(s, media(ID))).toBe(true);
    renameMedia(s, ID, "  流程圖 ");
    expect(s.getSnapshot().media[ID]).toMatchObject({ name: "流程圖", w: 1600 });
    renameMedia(s, ID, "   ");
    expect(s.getSnapshot().media[ID].name).toBe("流程圖");

    const b = A.createBoard(s, "白板");
    A.addItem(s, b, { type: "image", media: ID, x: 0, y: 0, w: 100, h: 60 });
    A.addItem(s, b, { type: "image", media: ID, x: 200, y: 0, w: 100, h: 60 });
    const c = A.createCard(s, `# 卡片\n\n![流程圖](banyan:media/${ID})\n\n![x](banyan:media/${ID2})`);
    const uses = mediaUses(s);
    // 同一個白板用兩次只算一處
    expect(uses.get(ID)).toEqual([expect.objectContaining({ kind: "board", boardId: b }), { kind: "card", cardId: c }]);
    expect(uses.get(ID2)).toEqual([{ kind: "card", cardId: c }]);
  });

  it("永久刪除可以復原；用到的地方顯示「圖片已刪除」；卡片摘要跟著圖片名字更新", () => {
    const s = new Store();
    addMedia(s, media(ID));
    const c = A.createCard(s, `# 卡片\n\n![示意圖](banyan:media/${ID})`);
    s.undo.stopCapturing();
    renameMedia(s, ID, "新名字");
    expect(s.getSnapshot().cards[c].rest).toContain("新名字");
    s.undo.stopCapturing();
    deleteMedia(s, [ID]);
    expect(s.getSnapshot().media[ID]).toBeUndefined();
    expect(mediaName(s.doc, ID)).toBe("圖片已刪除");
    expect(s.getSnapshot().cards[c].rest).toContain("圖片已刪除");
    s.undo.undo();
    expect(s.getSnapshot().media[ID].name).toBe("新名字");
  });

  it("放上白板的大小：最長邊不超過 480，小圖不放大", () => {
    expect(boardSize({ w: 1600, h: 900 })).toEqual({ w: 480, h: 270 });
    expect(boardSize({ w: 300, h: 200 })).toEqual({ w: 300, h: 200 });
    expect(boardSize({ w: 4000, h: 10 })).toEqual({ w: 480, h: 24 });
  });
});
