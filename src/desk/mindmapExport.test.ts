import { describe, expect, it } from "vitest";
import { newMap, setMapStyle, toggleCollapse } from "./mindmap";
import { mapSvg, solidColor } from "./mindmapExport";

describe("mapSvg", () => {
  it("每個主題的文字、白底、沒有 CSS 變數", () => {
    const m = newMap(0, 0);
    const { svg, w, h } = mapSvg(m);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(w).toBeGreaterThan(0);
    expect(h).toBeGreaterThan(0);
    expect(svg).toContain("Central Topic");
    expect(svg).toContain("Main Topic 4");
    expect(svg).not.toContain("var(");
  });

  it("配色主題的變數換成淺色值", () => {
    const [m] = setMapStyle([newMap(0, 0)], "", {});
    const ink = setMapStyle([m], m.id, { theme: "ink" })[0];
    expect(mapSvg(ink).svg).not.toContain("var(");
    expect(solidColor("var(--mm-root-bg)")).toBe("#2f3437");
  });

  it("給主題就只畫它和底下的主題", () => {
    const m = newMap(0, 0, 2);
    const [a, b] = m.root.children;
    a.children = [{ id: "kid", text: "Kid", children: [], collapsed: false }];
    const whole = mapSvg(m);
    const part = mapSvg(m, a.id);
    expect(part.svg).toContain(a.text);
    expect(part.svg).toContain(">Kid<");
    expect(part.svg).not.toContain("Central Topic");
    expect(part.svg).not.toContain(b.text);
    expect((part.svg.match(/<path/g) ?? []).length).toBeLessThan((whole.svg.match(/<path/g) ?? []).length);
    expect(part.w * part.h).toBeLessThan(whole.w * whole.h);
    // 中心主題＝整張圖
    expect(mapSvg(m, m.root.id).svg).toBe(whole.svg);
  });

  it("選好幾個主題：都畫出來，中間沒選的不畫", () => {
    const m = newMap(0, 0, 3);
    const [a, b, c] = m.root.children;
    const { svg } = mapSvg(m, [a.id, c.id]);
    expect(svg).toContain(a.text);
    expect(svg).toContain(c.text);
    expect(svg).not.toContain(b.text);
    expect(svg).not.toContain("Central Topic");
    // 兩個主題之間沒有連線
    expect(svg).not.toMatch(/<path[^>]*stroke-width="2\.6"/);
    expect(mapSvg(m, [a.id, m.root.id]).svg).toBe(mapSvg(m).svg);
  });

  it("收起的主題顯示藏了幾個", () => {
    const m = newMap(0, 0, 1);
    const main = m.root.children[0];
    main.children = [{ id: "a", text: "A", children: [], collapsed: false }, { id: "b", text: "B", children: [], collapsed: false }];
    const [shut] = toggleCollapse([m], m.id, main.id, true);
    const { svg } = mapSvg(shut);
    expect(svg).not.toContain(">A<");
    expect(svg).toMatch(/>2<\/text>/);
  });
});
