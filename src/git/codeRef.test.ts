// @vitest-environment jsdom
import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
import { describe, expect, it } from "vitest";
import { PURIFY } from "../editor/media";
import { contentHtml, serialize } from "../editor/wysiwyg";
import { codeHref, codeLabel, codeLink, codeRefMarkdown, langOf, normRef, parseCodeHref, sliceLines, webLink } from "./codeRef";

describe("程式碼引用", () => {
  it("網址照 GitHub 的行號寫法，路徑照段落編碼，讀回來一樣", () => {
    expect(codeHref({ path: "src/graph.ts", start: 12, end: 20 })).toBe("code:src/graph.ts#L12-L20");
    expect(codeHref({ path: "src/graph.ts", start: 3 })).toBe("code:src/graph.ts#L3");
    expect(codeHref({ path: "docs/my file (1).md" })).toBe("code:docs/my%20file%20(1).md");
    for (const r of [{ path: "src/graph.ts", start: 12, end: 20 }, { path: "中文/檔案 1.md", start: 5 }, { path: "a#b.txt" }]) {
      expect(parseCodeHref(codeHref(r))).toEqual(r);
    }
  });

  it("整理行號：對調、同一行、只有 end、反斜線與 ./", () => {
    expect(normRef({ path: ".\\src\\a.ts", start: 9, end: 3 })).toEqual({ path: "src/a.ts", start: 3, end: 9 });
    expect(normRef({ path: "a", start: 4, end: 4 })).toEqual({ path: "a", start: 4 });
    expect(normRef({ path: "a", end: 7 })).toEqual({ path: "a", start: 7 });
  });

  it("不是 code: 或壞掉的讀不到；行號寫錯就當整個檔案", () => {
    expect(parseCodeHref("https://x.com")).toBeNull();
    expect(parseCodeHref("code:")).toBeNull();
    expect(parseCodeHref("code:%E0%A4%A")).toBeNull();
    expect(parseCodeHref("code:a.ts#nope")).toEqual({ path: "a.ts" });
    expect(parseCodeHref("CODE:a.ts#L2-5")).toEqual({ path: "a.ts", start: 2, end: 5 });
  });

  it("連結文字是行內程式碼：路徑裡的 _ 不會變成強調、反引號會加長", () => {
    expect(codeLabel({ path: "a.py", start: 1, end: 2 })).toBe("a.py:1-2");
    expect(codeLink({ path: "pkg/__init__.py" })).toBe("[`pkg/__init__.py`](code:pkg/__init__.py)");
    expect(codeLink({ path: "we`ird" })).toBe("[``we`ird``](code:we%60ird)");
  });

  it("附上程式碼時下面是程式碼區塊，語言依副檔名", () => {
    expect(codeRefMarkdown({ path: "src/a.ts", start: 2 }, "const a = 1;\n")).toBe("[`src/a.ts:2`](code:src/a.ts#L2)\n\n```typescript\nconst a = 1;\n```");
    expect(langOf("x/Main.java")).toBe("java");
    expect(langOf("Cargo.toml")).toBe("");
    expect(langOf("Makefile")).toBe("");
    expect(langOf(".gitignore")).toBe("");
  });

  it("拿某幾行", () => {
    expect(sliceLines("a\nb\nc\nd", 2, 3)).toBe("b\nc");
    expect(sliceLines("a\nb", 2)).toBe("b");
    expect(sliceLines("a\nb")).toBe("a\nb");
  });

  it("markdown-it 渲染成連結，編輯器的 DOMPurify 設定留著 code: 網址（不然編輯一次連結就不見）", () => {
    const html = new MarkdownIt("commonmark").render(codeLink({ path: "src/my file.ts", start: 3 }));
    const clean = DOMPurify.sanitize(html, PURIFY) as string;
    expect(clean).toContain('href="code:src/my%20file.ts#L3"');
    expect(DOMPurify.sanitize('<a href="javascript:alert(1)">x</a>', PURIFY)).not.toContain("javascript:");
  });

  it("所見即所得編輯後轉回 Markdown，連結原樣保留", () => {
    const md = `See ${codeLink({ path: "pkg/__init__.py", start: 3, end: 8 })} and ${codeLink({ path: "my file.ts" })}`;
    const el = document.createElement("div");
    el.innerHTML = contentHtml(md);
    expect(serialize(el).content).toBe(md);
  });

  it("網頁的永久連結：GitHub、GitLab、Bitbucket 各自的行號寫法，固定在提交上", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const ref = { path: "src/my file.ts", start: 12, end: 20 };
    expect(webLink("git@github.com:ada/banyan.git", sha, ref)).toEqual({ url: `https://github.com/ada/banyan/blob/${sha}/src/my%20file.ts#L12-L20`, site: "GitHub" });
    expect(webLink("https://gitlab.com/ada/banyan.git", sha, { path: "a.ts", start: 3 })?.url).toBe(`https://gitlab.com/ada/banyan/-/blob/${sha}/a.ts#L3`);
    expect(webLink("https://bitbucket.org/ada/banyan", sha, ref)?.url).toBe(`https://bitbucket.org/ada/banyan/src/${sha}/src/my%20file.ts#lines-12:20`);
    expect(webLink("https://git.example.com/ada/banyan.git", sha, { path: "a.ts" })).toEqual({ url: `https://git.example.com/ada/banyan/blob/${sha}/a.ts`, site: "web" });
    expect(webLink("/Users/ada/repos/banyan", sha, ref)).toBeNull();
    expect(webLink("git@github.com:ada/banyan.git", "HEAD", ref)).toBeNull();
  });
});
