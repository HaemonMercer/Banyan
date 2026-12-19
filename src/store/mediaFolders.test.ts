import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Store } from "./doc";
import { addMedia, deleteMedia } from "./media";
import type { Media } from "./model";
import * as F from "./mediaFolders";

const media = (id: string, folder?: string): Media => ({ id, kind: "image", name: id, mime: "image/png", size: 1, w: 1, h: 1, createdAt: 1, createdBy: "", ...(folder && { folder }) });
const names = (s: Store, parent: string | null) => F.childFolders(s.getSnapshot().mediaFolders, parent).map((f) => f.name);

describe("媒體庫的資料夾", () => {
  it("新增、同一層不同名、照名字排，手動拖過照拖的順序", () => {
    const s = new Store();
    const a = F.createFolder(s, null, "研究");
    F.createFolder(s, null, "參考圖");
    expect(F.createFolder(s, null) && names(s, null)).toEqual(["未命名資料夾", "研究", "參考圖"]); // 照筆畫
    F.createFolder(s, null);
    expect(names(s, null)).toContain("未命名資料夾 2");
    expect(F.renameFolder(s, a, "參考圖")).toBe(false);
    expect(F.renameFolder(s, a, "  ")).toBe(true);
    expect(s.getSnapshot().mediaFolders[a].name).toBe("研究");
    F.moveFolder(s, a, null, 0);
    expect(names(s, null)[0]).toBe("研究");
    // 手動排過之後新的放最後
    F.createFolder(s, null, "Z");
    F.createFolder(s, null, "A");
    expect(names(s, null).slice(-2)).toEqual(["Z", "A"]);
  });

  it("不能搬進自己底下；新的一層有同名就不搬", () => {
    const s = new Store();
    const a = F.createFolder(s, null, "研究");
    const b = F.createFolder(s, a, "訪談");
    const c = F.createFolder(s, b, "逐字稿");
    expect(F.moveFolder(s, a, c)).toBe("inside");
    F.createFolder(s, null, "訪談");
    expect(F.moveFolder(s, b, null)).toBe("taken");
    expect(F.moveFolder(s, c, a)).toBe("ok");
    expect(F.pathText(s.getSnapshot().mediaFolders, c)).toBe("研究 › 逐字稿");
  });

  it("搬媒體、數量含子資料夾、刪資料夾時裡面的東西移到上一層，可以復原", () => {
    const s = new Store();
    const a = F.createFolder(s, null, "研究");
    const b = F.createFolder(s, a, "訪談");
    F.createFolder(s, a, "問卷");
    const c = F.createFolder(s, b, "問卷");
    addMedia(s, media("m1"));
    addMedia(s, media("m2"));
    addMedia(s, media("m3"));
    expect(F.moveMedia(s, ["m1", "m2"], b)).toBe(2);
    expect(F.moveMedia(s, ["m1"], b)).toBe(0);
    const snap = () => s.getSnapshot();
    const counts = () => F.folderCounts(snap().mediaFolders, Object.values(snap().media));
    expect(counts()).toMatchObject({ [a]: 2, [b]: 2, [F.UNFILED]: 1 });

    s.undo.stopCapturing();
    F.deleteFolder(s, b);
    expect(snap().media.m1.folder).toBe(a);
    // 同名的子資料夾加上編號
    expect(snap().mediaFolders[c]).toMatchObject({ parentId: a, name: "問卷 2" });
    s.undo.undo();
    expect(snap().mediaFolders[b]).toBeTruthy();
    expect(snap().media.m1.folder).toBe(b);
    expect(snap().mediaFolders[c]).toMatchObject({ parentId: b, name: "問卷" });

    // 最上層的資料夾刪掉：媒體回到未分類
    F.deleteFolder(s, a);
    F.deleteFolder(s, b);
    expect(snap().media.m1.folder).toBeUndefined();
    expect(F.moveMedia(s, ["m1"], null)).toBe(0);
  });

  it("永久刪除媒體再復原，回到原本的資料夾", () => {
    const s = new Store();
    const a = F.createFolder(s, null, "研究");
    addMedia(s, media("m1", a));
    s.undo.stopCapturing();
    deleteMedia(s, ["m1"]);
    s.undo.undo();
    expect(s.getSnapshot().media.m1.folder).toBe(a);
  });

  it("資料夾不在了當作最上層；兩台同時互相搬進去形成迴圈時拆開", () => {
    const s = new Store();
    addMedia(s, media("m1", "gone"));
    expect(F.folderOf(s.getSnapshot().mediaFolders, s.getSnapshot().media.m1)).toBeNull();
    const a = F.createFolder(s, null, "A");
    const b = F.createFolder(s, null, "B");
    // 模擬兩台同時：直接寫 Yjs
    s.transact(() => {
      (s.mediaFolders.get(a) as Y.Map<unknown>).set("parent", b);
      (s.mediaFolders.get(b) as Y.Map<unknown>).set("parent", a);
    });
    const all = s.getSnapshot().mediaFolders;
    const top = a > b ? a : b;
    expect(F.parentOf(all, top)).toBeNull();
    expect(F.flatFolders(all).map((x) => x.folder.id)).toEqual([top, top === a ? b : a]);
  });
});
