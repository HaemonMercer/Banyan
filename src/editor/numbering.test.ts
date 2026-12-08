import { describe, expect, it } from "vitest";
import { mdBlocks } from "../desk/mdblocks";
import { blockStyleCss, formatBlockStyle, parseBlockStyle, setListBullet, setListLevel } from "./blockStyle";
import { blockBox, setBlocksBox } from "./layout";
import { parseDoc, renderMarkdown } from "./markdown";
import { bulletCss, bulletOfCss, defaultFormat, formatSample, formatsKey, levelBullets, levelFormats, wordLevel } from "./numbering";

const doc = (...lines: string[]) => lines.join("\n");

describe("編號格式（一層一種）", () => {
  it("一層一個 --ol-N，值是 @counter-style 名稱；不認得的不讀", () => {
    expect(formatBlockStyle({ ol: { 1: "lower-alpha-paren" } })).toBe("--ol-1: bn-lower-alpha-paren");
    expect(parseBlockStyle("margin: 6pt 0pt 6pt 0pt; --ol-0: bn-cjk-comma; --ol-2: bn-upper-roman-parens")).toEqual({
      margin: [6, 0, 6, 0],
      ol: { 0: "cjk-comma", 2: "upper-roman-parens" },
    });
    expect(parseBlockStyle("--ol-1: bn-nope-paren; --ol-3: decimal")).toEqual({});
  });

  it("只改選取的那一層，子清單不動；跟預設一樣的不寫", () => {
    const css = setListLevel("", 0, "upper-roman-paren");
    expect(css).toBe("--ol-0: bn-upper-roman-paren");
    expect(levelFormats(parseBlockStyle(css)).slice(0, 3)).toEqual(["upper-roman-paren", "lower-alpha-dot", "lower-roman-dot"]);
    const both = setListLevel(css, 1, "decimal-parens");
    expect(both).toBe("--ol-0: bn-upper-roman-paren; --ol-1: bn-decimal-parens");
    expect(setListLevel(both, 1, "lower-alpha-dot")).toBe("--ol-0: bn-upper-roman-paren");
    expect(setListLevel(both, 0, undefined)).toBe("--ol-1: bn-decimal-parens");
  });

  it("舊版整份一組（--numbering）：照樣顯示；設定一層時換成各層自己的設定", () => {
    const old = "--numbering: cjk";
    expect(levelFormats(parseBlockStyle(old)).slice(0, 4)).toEqual(["cjk-comma", "cjk-parens", "decimal-dot", "decimal-parens"]);
    expect(blockStyleCss(old)["--ol-1"]).toBe("bn-cjk-parens");
    const next = parseBlockStyle(setListLevel(old, 1, undefined));
    expect(next.numbering).toBeUndefined();
    expect(levelFormats(next).slice(0, 4)).toEqual(["cjk-comma", "lower-alpha-dot", "decimal-dot", "decimal-parens"]);
  });

  it("畫面：只寫設了的層，其他層照 editor.css 的預設", () => {
    const css = blockStyleCss("--ol-1: bn-cjk-parens");
    expect(css["--ol-1"]).toBe("bn-cjk-parens");
    expect(css).not.toHaveProperty("--ol-0");
    expect(css).not.toHaveProperty("--ol-2");
  });

  it("選單上的樣子", () => {
    expect(formatSample("lower-alpha-paren")).toBe("a)");
    expect(formatSample("cjk-parens")).toBe("(一)");
    expect(formatSample("upper-roman-comma")).toBe("I、");
    expect(defaultFormat(4)).toBe("lower-alpha-dot");
  });

  it("選在子清單的項目上：包住整份清單，只設那一層；原始碼的編號不變", () => {
    const src = doc("Intro", "", "1. A", "   1. a", "2. B");
    const res = setBlocksBox(src, [{ start: 3, end: 4 }], (v) => ({ ...v, css: setListLevel(v.css, 1, "lower-alpha-paren") }));
    expect(res.source).toBe(doc("Intro", "", '<div class="box" style="--ol-1: bn-lower-alpha-paren">', "", "1. A", "   1. a", "2. B", "", "</div>"));
    const d = parseDoc(res.source);
    expect(parseBlockStyle(blockBox(d, d.blocks[2]).css).ol).toEqual({ 1: "lower-alpha-paren" });
    expect(renderMarkdown(res.source)).toContain('style="--ol-1: bn-lower-alpha-paren"');
  });

  it("匯出 Word：清單帶著各層的格式，同樣的共用一組", () => {
    const blocks = mdBlocks(doc('<div class="box" style="--ol-1: bn-cjk-parens">', "", "1. A", "   1. a", "", "</div>", "", "1. B"));
    const lists = blocks.flatMap((b) => (b.type === "para" && b.list ? [[b.list.level, b.list.numbering?.split(",").slice(0, 2) ?? null]] : []));
    expect(lists).toEqual([
      [0, ["decimal-dot", "cjk-parens"]],
      [1, ["decimal-dot", "cjk-parens"]],
      [0, null],
    ]);
    expect(formatsKey(["decimal-dot", "cjk-parens"])).toBe("decimal-dot,cjk-parens");
    expect(wordLevel("cjk-comma")).toEqual({ format: "TAIWANESE_COUNTING_THOUSAND", text: "%1、" });
    expect(wordLevel("upper-alpha-parens")).toEqual({ format: "UPPER_LETTER", text: "(%1)" });
    expect(wordLevel("lower-roman-paren").text).toBe("%1)");
  });
});

describe("項目符號（一層一種）", () => {
  it("一層一個 --ul-N：實心圓、空心圓、方塊用 CSS 內建的，其他是 bn-ul-*；不認得的不讀", () => {
    expect(bulletCss("square")).toBe("square");
    expect(bulletCss("diamond")).toBe("bn-ul-diamond");
    expect(bulletOfCss("bn-ul-hollow-diamond")).toBe("hollow-diamond");
    expect(bulletOfCss("circle")).toBe("circle");
    expect(bulletOfCss("bn-ul-square")).toBeNull();
    expect(bulletOfCss("decimal")).toBeNull();
    expect(parseBlockStyle("--ul-0: square; --ul-1: bn-ul-diamond; --ul-2: bn-ul-nope")).toEqual({ ul: { 0: "square", 1: "diamond" } });
    expect(formatBlockStyle({ ul: { 2: "star", 0: "hollow-square" } })).toBe("--ul-0: bn-ul-hollow-square; --ul-2: bn-ul-star");
  });

  it("只改選的那一層；跟預設（● → ○ → ■）一樣的不寫", () => {
    const css = setListBullet("", 1, "diamond");
    expect(css).toBe("--ul-1: bn-ul-diamond");
    expect(levelBullets(parseBlockStyle(css)).slice(0, 3)).toEqual(["disc", "diamond", "square"]);
    expect(setListBullet(css, 1, "circle")).toBe("");
    expect(setListBullet(css, 0, "square")).toBe("--ul-0: square; --ul-1: bn-ul-diamond");
    // 跟編號格式放在同一個區塊樣式裡，互不影響
    expect(setListLevel(css, 0, "upper-roman-dot")).toBe("--ol-0: bn-upper-roman-dot; --ul-1: bn-ul-diamond");
    expect(blockStyleCss(css)["--ul-1"]).toBe("bn-ul-diamond");
    expect(blockStyleCss(css)).not.toHaveProperty("--ul-0");
  });

  it("匯出：清單帶著各層的符號", () => {
    const blocks = mdBlocks(doc('<div class="box" style="--ul-1: bn-ul-diamond">', "", "- A", "  - a", "", "</div>", "", "- B"));
    const lists = blocks.flatMap((b) => (b.type === "para" && b.list ? [[b.list.level, b.list.bullets?.split(",").slice(0, 3) ?? null]] : []));
    expect(lists).toEqual([
      [0, ["disc", "diamond", "square"]],
      [1, ["disc", "diamond", "square"]],
      [0, null],
    ]);
  });
});
