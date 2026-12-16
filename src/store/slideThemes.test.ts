import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Store } from "./doc";
import { deleteSlideTheme, freshName, renameSlideTheme, saveSlideTheme, slideThemeList } from "./slideThemes";
import { contentIds } from "./media";
import { sameLook, toTheme } from "./themeData";

const data = { name: "論文紫", bg: "F7F5FB", text: "2C2440", bg2: "E8E4F1", text2: "5B4F78", accents: ["7A5FB0", "337EA9", "D9730D", "CB912F", "448361", "C14C8A"], major: ["Arial", "思源黑體"] as [string, string], minor: ["Calibri", "微軟正黑體"] as [string, string] };

describe("我的主題", () => {
  it("新增、修改、改名、刪除，都能復原；同步到另一台", () => {
    const s = new Store();
    const id = saveSlideTheme(s, data);
    expect(s.getSnapshot().slideThemes[id]).toMatchObject({ ...data, id });
    saveSlideTheme(s, { ...data, bg: "FFFFFF" }, id);
    expect(s.getSnapshot().slideThemes[id].bg).toBe("FFFFFF");
    s.undo.undo();
    expect(s.getSnapshot().slideThemes[id].bg).toBe("F7F5FB");
    renameSlideTheme(s, id, "  ");
    renameSlideTheme(s, id, " 紫 ");
    expect(slideThemeList(s.getSnapshot()).map((t) => t.name)).toEqual(["紫"]);
    const other = new Store();
    Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(s.doc));
    expect(other.getSnapshot().slideThemes[id].name).toBe("紫");
    deleteSlideTheme(s, id);
    expect(slideThemeList(s.getSnapshot())).toEqual([]);
    s.undo.undo();
    expect(slideThemeList(s.getSnapshot())).toHaveLength(1);
  });
  it("檢視者不能改", () => {
    const s = new Store();
    s.readOnly = true;
    saveSlideTheme(s, data);
    expect(slideThemeList(s.getSnapshot())).toEqual([]);
  });
  it("名字不重複；壞掉的資料補上", () => {
    const s = new Store();
    expect(freshName(s.getSnapshot())).toBe("我的主題");
    saveSlideTheme(s, { ...data, name: freshName(s.getSnapshot()) });
    expect(freshName(s.getSnapshot())).toBe("我的主題 2");
    expect(toTheme({ name: 1 })).toBeNull();
    const t = toTheme({ ...data, accents: ["red;x", "337ea9"], bg2: "url(x)", major: null })!;
    expect([t.accents[0], t.accents[1], t.accents.length, t.bg2, t.major[0]]).toEqual(["2C2440", "337EA9", 6, "F7F5FB", "Calibri"]);
    expect(sameLook(data, { ...data, name: "別的" })).toBe(true);
    expect(toTheme({ ...data, sheet: "../x", layouts: 3 })!.sheet).toBeUndefined();
    const id = saveSlideTheme(s, { ...data, sheet: "b".repeat(64), layouts: 5 });
    expect(s.getSnapshot().slideThemes[id]).toMatchObject({ sheet: "b".repeat(64), layouts: 5 });
    expect(contentIds(s).has("b".repeat(64))).toBe(true);
    expect(sameLook(data, { ...data, bg: "FFFFFF" })).toBe(false);
  });
});
