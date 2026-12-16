import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";
import { diff } from "./diff";
import { markdownToJSON } from "./markdown";

/** {+ +} 是這個版本才有，{- -} 是目前才有 */
const show = (n: JSONContent): string => {
  const side = n.attrs?.diff ?? n.marks?.find((m) => m.type === "diff")?.attrs?.side;
  const inner = n.text ?? (n.content ?? []).map(show).join(n.type === "doc" ? "|" : n.type?.endsWith("List") ? "," : "");
  return side === "add" ? `{+${inner}+}` : side === "del" ? `{-${inner}-}` : inner;
};
const run = (was: string, now: string) => show(diff(markdownToJSON(was), markdownToJSON(now)));

describe("顯示修改", () => {
  it("一樣的不標", () => expect(run("# 甲\n\n一段", "# 甲\n\n一段")).toBe("甲|一段"));
  it("整段的增減", () => {
    expect(run("# 甲\n\n只有舊的\n\n同", "# 甲\n\n同")).toBe("甲|{+只有舊的+}|同");
    expect(run("# 甲\n\n同", "# 甲\n\n後來寫的\n\n同")).toBe("甲|{-後來寫的-}|同");
  });
  it("像的兩段逐字比，英文整個字", () => {
    expect(run("今天先寫緒論", "今天先寫結論")).toBe("今天先寫{-結-}{+緒+}論");
    expect(run("the quick brown fox", "the slow brown fox")).toBe("the {-slow-}{+quick+} brown fox");
  });
  it("完全不同的兩段不逐字比", () => expect(run("蘋果和香蕉", "下雨了要帶傘")).toBe("{-下雨了要帶傘-}|{+蘋果和香蕉+}"));
  it("清單一項一項比", () => expect(run("- 一樣的\n- 訪談時多問一句原因", "- 一樣的\n- 再談計畫怎麼排")).toBe("一樣的,{-再談計畫怎麼排-},{+訪談時多問一句原因+}"));
  it("格式不同也算不同", () => expect(run("看**這裡**再說", "看這裡再說")).toBe("看{-這裡-}{+這裡+}再說"));
});
