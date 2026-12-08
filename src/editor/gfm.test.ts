// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderEmbedded } from "./embed";
import { anchorTarget, slugify } from "./gfm";

/** 走過 `renderEmbedded`（DOMPurify 清理後）的結果 */
const render = (src: string) => {
  const div = document.createElement("div");
  div.innerHTML = renderEmbedded(src, { gfm: true });
  return div;
};

describe("外來 Markdown 的擴充語法", () => {
  it("註腳：照引用順序編號、內容在最後、可以來回跳", () => {
    const div = render("A[^b] and B[^a] again[^b].\n\n[^a]: First *def*.\n[^b]: Second\n    more lines\n\n    second para\n[^unused]: x");
    const refs = [...div.querySelectorAll(".md-fn-ref a")];
    expect(refs.map((a) => a.textContent)).toEqual(["1", "2", "1"]);
    expect(refs[0].id).toBe("md-fnref-1");
    expect(refs[2].id).toBe("");
    const items = div.querySelectorAll(".md-footnotes li");
    expect(items).toHaveLength(2); // 沒被引用的不列
    expect(items[0].id).toBe("md-fn-1");
    expect(items[0].querySelectorAll("p")).toHaveLength(2);
    expect(items[0].textContent).toContain("Second\nmore lines");
    expect(items[1].querySelector("em")?.textContent).toBe("def");
    expect(items[1].querySelector(".md-fn-back")?.getAttribute("href")).toBe("#fnref-2");
    // 定義不會變成連結定義或段落
    expect(div.textContent).not.toContain("[^a]:");
    expect(anchorTarget(div, "#fn-2")).toBe(items[1]);
    expect(anchorTarget(div, "#fnref-1")).toBe(refs[0]);
  });

  it("沒有定義的 [^x] 照原文", () => {
    expect(render("see [^x]").textContent?.trim()).toBe("see [^x]");
  });

  it("提示框：GitHub 與 Obsidian 的寫法", () => {
    const div = render("> [!NOTE]\n> Read this.\n\n> [!warning] **Careful** now\n> body\n\n> [!faq]- Why?\n> Because.\n\n> [!nope]\n> plain");
    const boxes = [...div.querySelectorAll(".md-alert")];
    expect(boxes).toHaveLength(3);
    expect(boxes[0].className).toBe("md-alert md-alert-note");
    expect(boxes[0].querySelector(".md-alert-title")?.textContent).toBe("Note");
    expect(boxes[0].querySelector("p:not(.md-alert-title)")?.textContent).toBe("Read this.");
    expect(boxes[1].querySelector(".md-alert-title strong")?.textContent).toBe("Careful");
    expect(boxes[1].querySelector("p:not(.md-alert-title)")?.textContent).toBe("body");
    expect(boxes[2].tagName).toBe("DETAILS");
    expect(boxes[2].hasAttribute("open")).toBe(false);
    expect(boxes[2].querySelector("summary")?.textContent).toBe("Why?");
    expect(boxes[2].classList.contains("md-alert-warning")).toBe(true);
    // 不認得的種類是一般引言
    expect(div.querySelectorAll("blockquote:not(.md-alert)")[0].textContent).toContain("[!nope]");
  });

  it("螢光筆 ==文字==", () => {
    const div = render("a ==**hi** there== b, a == b, `==x==`, ===no===");
    expect(div.querySelector("mark")?.innerHTML).toBe("<strong>hi</strong> there");
    expect(div.querySelectorAll("mark")).toHaveLength(1);
  });

  it("標題 id：GitHub 的 slug、重複的加編號、頁內連結找得到", () => {
    const div = render("# Hello, World!\n\n## 研究 方法\n\n## Hello World\n\n[go](#研究-方法)");
    const ids = [...div.querySelectorAll("h1, h2")].map((h) => h.id);
    expect(ids).toEqual(["md-hello-world", "md-研究-方法", "md-hello-world-1"]);
    expect(anchorTarget(div, "#%E7%A0%94%E7%A9%B6-%E6%96%B9%E6%B3%95")?.tagName).toBe("H2");
    expect(anchorTarget(div, "#Hello, World!")?.id).toBe("md-hello-world");
    expect(anchorTarget(div, "#nothing")).toBeNull();
    expect(slugify("  A_b-c d ")).toBe("a_b-c-d");
  });

  it("中文之間的換行不變成空格，英文照舊", () => {
    const div = render("第一行\n第二行\n**粗體**\n文字\nend\nnext\n中文\nEnglish");
    expect(div.querySelector("p")?.textContent).toBe("第一行第二行粗體文字\nend\nnext\n中文\nEnglish");
  });

  it("CommonMark 模式不受影響", () => {
    const div = document.createElement("div");
    div.innerHTML = renderEmbedded("x[^1] ==y==\n\n[^1]: z\n\n> [!NOTE]\n> a");
    expect(div.querySelector(".md-fn-ref, mark, .md-alert")).toBeNull();
  });
});
