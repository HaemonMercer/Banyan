// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { snapCard, snapItems, snapSvg } from "./cardImage";

function card(): HTMLElement {
  document.body.innerHTML = `
    <div class="board-card selected" data-id="c1" style="position:absolute;left:120px;top:40px;width:200px;height:100px">
      <div class="bc-head"><span class="bc-title">Hello</span></div>
      <div class="bc-body"><p>Body <img src="data:image/png;base64,AAAA"></p><textarea>typed</textarea></div>
      <span class="bc-dot top"></span><span class="bc-resize both"></span>
      <button class="bd-edit board-ui">Edit</button>
    </div>`;
  return document.querySelector(".board-card") as HTMLElement;
}

describe("snapCard", () => {
  it("拿掉連線點、拉大小、浮動按鈕，保留內容", () => {
    const s = snapCard(card());
    expect(s.node.querySelector(".bc-dot, .bc-resize, .board-ui")).toBeNull();
    expect(s.node.querySelector(".bc-title")?.textContent).toBe("Hello");
    expect(s.node.querySelector("textarea")?.textContent).toBe("typed");
  });

  it("卡片放在左上角、沒有陰影；拍完還原選取與主題", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    const el = card();
    const s = snapCard(el);
    expect(s.node.style.left).toBe("0px");
    expect(s.node.style.boxShadow).toBe("none");
    expect(s.node.classList.contains("selected")).toBe(false);
    expect(el.classList.contains("selected")).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.head.querySelector("style")).toBeNull();
    document.documentElement.removeAttribute("data-theme");
  });

  it("SVG 用 foreignObject 包住 XHTML", async () => {
    const svg = await snapSvg(snapCard(card()));
    expect(svg).toContain("<foreignObject");
    expect(svg).toContain('xmlns="http://www.w3.org/1999/xhtml"');
    expect(svg).toContain("data:image/png;base64,AAAA");
    expect(() => new DOMParser().parseFromString(svg, "image/svg+xml")).not.toThrow();
    expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
  });
});

describe("snapItems", () => {
  it("只留下要的東西，選取的樣子拿掉，位置移到範圍左上角加邊距", () => {
    document.body.innerHTML = `
      <div class="board-world" style="transform: scale(2)">
        <div class="board-card selected" data-id="a" style="position:absolute;left:100px;top:50px;width:80px;height:40px">A</div>
        <div class="board-card" data-id="b" style="position:absolute;left:300px;top:50px;width:80px;height:40px">B</div>
        <svg class="board-edges"><g class="board-edge on"><path class="edge-line" marker-end="url(#m-s)"></path><path class="edge-hit" data-edge="e1"></path></g><g class="board-edge"><path class="edge-line"></path><path class="edge-hit" data-edge="e2"></path></g></svg>
        <svg class="al-overlay"></svg>
      </div>`;
    const world = document.querySelector(".board-world") as HTMLElement;
    const keep = (el: Element) => {
      const h = el as HTMLElement;
      if (h.dataset.id) return h.dataset.id === "a";
      if (el.classList.contains("board-edges")) return true;
      return (el.querySelector<HTMLElement>("[data-edge]")?.dataset.edge ?? "") === "e1";
    };
    const s = snapItems(world, keep, { x: 100, y: 50, w: 80, h: 40 }, 10);
    expect([s.w, s.h]).toEqual([100, 60]);
    expect(s.node.style.left).toBe("-90px");
    expect(s.node.style.transform).toBe("none");
    expect(s.node.querySelector('[data-id="b"]')).toBeNull();
    expect(s.node.querySelector(".al-overlay, .edge-hit")).toBeNull();
    expect(s.node.querySelectorAll(".board-edge").length).toBe(1);
    expect(s.node.querySelector(".board-edge")!.classList.contains("on")).toBe(false);
    expect(s.node.querySelector(".edge-line")!.getAttribute("marker-end")).toBe("url(#m-a)");
    expect(world.querySelector(".board-card")!.classList.contains("selected")).toBe(true);
    expect(world.querySelector(".board-edge")!.classList.contains("on")).toBe(true);
  });
});
