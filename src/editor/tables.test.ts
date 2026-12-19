// spec「貼上表格不能遺失內容」。網頁表格（flattenTables）要有 DOM，在瀏覽器裡檢查。
import { describe, expect, it } from "vitest";
import { isMarkdown, jsonToMarkdown, markdownToJSON, schema } from "./markdown";

const T = "| 量表 | 題數 |\n| --- | --- |\n| GPS | 20 |";
const lines = (md: string) => {
  const doc = schema.nodeFromJSON(markdownToJSON(md));
  doc.check();
  const out: string[] = [];
  doc.descendants((n) => void (n.isTextblock && out.push(n.textContent)));
  return out;
};

describe("Markdown 表格變成一列一段", () => {
  it("留在原本的位置，前後的內容都在", () => {
    expect(lines(`# 標題\n\n前\n\n${T}\n\n後`)).toEqual(["標題", "前", "量表 ｜ 題數", "GPS ｜ 20", "後"]);
    expect(lines(`文字\n${T}`)).toEqual(["文字", "量表 ｜ 題數", "GPS ｜ 20"]);
  });

  it("只有表格、沒有外側直線、只有一欄", () => {
    expect(lines(T)).toEqual(["量表 ｜ 題數", "GPS ｜ 20"]);
    expect(lines("量表 | 題數\n--- | ---\nGPS | 20")).toEqual(["量表 ｜ 題數", "GPS ｜ 20"]);
    expect(lines("| a |\n| --- |\n| 1 |")).toEqual(["a", "1"]);
  });

  it("格子裡的格式留著", () => {
    const md = jsonToMarkdown(markdownToJSON("| a | b |\n| --- | --- |\n| **粗** | [站](https://a.com) |"));
    expect(md.trim()).toBe("a ｜ b\n\n**粗** ｜ [站](https://a.com)");
  });

  it("在引用和清單裡：留在那個引用、那一項", () => {
    const q = markdownToJSON(`前\n\n${T.replace(/^/gm, "> ")}`);
    expect(q.content!.map((n) => [n.type, n.content?.length])).toEqual([["paragraph", 1], ["blockquote", 2]]);
    const l = markdownToJSON(`- 項目\n\n${T.replace(/^/gm, "  ")}`);
    expect(l.content![0].content![0].content!.map((n) => n.type)).toEqual(["paragraph", "paragraph", "paragraph"]);
    expect(lines(`> ${T.replace(/\n/g, "\n> ")}`)).toEqual(["量表 ｜ 題數", "GPS ｜ 20"]);
  });

  it("空的格子、太少和太多的格子、\\|", () => {
    const t = lines("| a | b | c |\n| - | - | - |\n| 1 |  | 3 |\n| 1 |\n| 1 | 2 | 3 | **多** | 再多 |\n| x\\|y | 2 | 3 |");
    expect(t).toEqual(["a ｜ b ｜ c", "1 ｜  ｜ 3", "1 ｜  ｜ ", "1 ｜ 2 ｜ 3 ｜ 多 ｜ 再多", "x|y ｜ 2 ｜ 3"]);
  });

  it("整個是空的：不留段落，也不會弄出不合法的內容", () => {
    expect(lines("前\n\n|  |  |\n| - | - |\n|  |  |\n\n後")).toEqual(["前", "後"]);
    expect(lines(">|  |  |\n>| - | - |")).toEqual([""]);
  });

  it("程式碼區塊裡的不動", () => {
    expect(lines(`\`\`\`\n${T}\n\`\`\``)).toEqual([T]);
  });

  it("只有表格也算 Markdown；有直線和減號的一般文字不算", () => {
    expect(isMarkdown(T)).toBe(true);
    expect(isMarkdown("量表 | 題數\n--- | ---\nGPS | 20")).toBe(true);
    expect(isMarkdown("甲 | 乙 - 丙\n丁 | 戊")).toBe(false);
  });
});
