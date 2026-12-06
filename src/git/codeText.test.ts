import { describe, expect, it } from "vitest";
import { highlightLines, spanOf, splitHighlighted } from "./codeText";

describe("程式碼一行一行顯示", () => {
  it("跨行的 span 在行尾關掉、下一行重新打開，每行的標籤都成對", () => {
    const html = 'a <span class="c">/* one\ntwo <span class="k">x\ny</span> */</span> b';
    expect(splitHighlighted(html)).toEqual([
      'a <span class="c">/* one</span>',
      '<span class="c">two <span class="k">x</span></span>',
      '<span class="c"><span class="k">y</span> */</span> b',
    ]);
  });

  it("上色後行數和原文一樣（最後的換行不算），Windows 換行也一樣", () => {
    const code = "const a = 1;\n/* x\n y */\nlet b = `\n`;\n";
    const lines = highlightLines(code, "typescript");
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain("hljs-comment");
    expect(lines[2]).toContain("hljs-comment");
    expect(highlightLines("a\r\nb\r\n", "")).toEqual(["a", "b"]);
  });

  it("沒有語言只跳脫", () => {
    expect(highlightLines("<a> & b", "")).toEqual(["&lt;a&gt; &amp; b"]);
  });

  it("拖曳的範圍不管方向", () => {
    expect(spanOf(9, 3)).toEqual({ start: 3, end: 9 });
    expect(spanOf(4, 4)).toEqual({ start: 4, end: 4 });
  });
});
