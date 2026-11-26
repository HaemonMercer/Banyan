import { describe, expect, it } from "vitest";
import { addShape, copyItems, diagramFrom, diagramData, emptyDiagram, groupItems, pasteClip, patchShapes, removeItems, setShapeStyle, ungroupItems, type Diagram } from "../desk/draw";
import { createComponent, detachInstances, insertModule, instanceShapes, instantiate, mainShapes, renameComponent, resetInstances, starterSketch, syncComponents } from "./sketch";
import { MODULES, moduleShapes, moduleSize } from "./modules";

/** 一個按鈕元件（底＋文字）和它的一個實例 */
function setup() {
  const m = insertModule(emptyDiagram(), "button", { x: 0, y: 0 })!;
  const c = createComponent(m.diagram, m.ids)!;
  const i = instantiate(c.diagram, c.comp, { x: 300, y: 100 })!;
  return { d: i.diagram, comp: c.comp, inst: i.inst, main: m.ids };
}
/** 改本體並同步（DrawView 的 apply 就是這樣做） */
const edit = (d: Diagram, fn: (d: Diagram) => Diagram) => syncComponents(d, fn(d));

describe("Sketch：元件", () => {
  it("選取的群組做成元件，名稱取最下面圖形的圖層名稱", () => {
    const { d, comp } = setup();
    expect(d.components).toEqual([{ id: comp, name: "Button" }]);
    expect(mainShapes(d, comp).every((s) => s.group === comp)).toBe(true);
  });

  it("畫板、本體、實例不能再做成元件；名稱重複加號碼", () => {
    const { d, inst } = setup();
    expect(createComponent(d, instanceShapes(d, inst).map((s) => s.id))).toBeNull();
    const m = insertModule(d, "button", { x: 0, y: 300 })!;
    expect(createComponent(m.diagram, m.ids)!.diagram.components!.map((c) => c.name)).toEqual(["Button", "Button 2"]);
  });

  it("實例是本體的複本，放在指定的位置，一起成為一個群組", () => {
    const { d, inst, main } = setup();
    const shapes = instanceShapes(d, inst);
    expect(shapes).toHaveLength(2);
    expect(shapes[0]).toMatchObject({ x: 300, y: 100, group: inst, inst: { src: main[0] } });
    expect(shapes[0].master).toBeUndefined();
  });

  it("本體改了的屬性同步到實例，實例自己改過的保留", () => {
    const { d, inst, main } = setup();
    const label = instanceShapes(d, inst)[1];
    // 實例改文字（覆寫）
    let x = edit(d, (d) => patchShapes(d, [label.id], (s) => ({ ...s, text: "Buy now" })));
    // 本體改底色與文字
    x = edit(x, (d) => setShapeStyle(d, [main[0]], { fill: "red" }));
    x = edit(x, (d) => setShapeStyle(d, [main[1]], { size: 18 }));
    const [bg, lb] = instanceShapes(x, inst);
    expect(bg.style.fill).toBe("red");
    expect(lb.style.size).toBe(18);
    expect(lb.text).toBe("Buy now");
    // 本體的文字改了才覆蓋實例的文字
    x = edit(x, (d) => patchShapes(d, [main[1]], (s) => ({ ...s, text: "Go" })));
    expect(instanceShapes(x, inst)[1].text).toBe("Go");
  });

  it("搬整個本體不動實例；本體裡的圖形改大小，實例跟著改", () => {
    const { d, inst, main } = setup();
    let x = edit(d, (d) => ({ ...d, shapes: d.shapes.map((s) => (s.master ? { ...s, x: s.x + 50, y: s.y + 50 } : s)) }));
    expect(instanceShapes(x, inst)[0]).toMatchObject({ x: 300, y: 100 });
    x = edit(x, (d) => patchShapes(d, [main[0]], (s) => ({ ...s, w: 200 })));
    expect(instanceShapes(x, inst)[0]).toMatchObject({ x: 300, y: 100, w: 200 });
  });

  it("本體新增或刪掉圖形，實例也一樣；本體全刪掉，實例變成一般的群組", () => {
    const { d, comp, inst, main } = setup();
    const add = addShape(d, "ellipse", 10, 10, { master: comp, group: comp });
    let x = syncComponents(d, add.diagram);
    expect(instanceShapes(x, inst)).toHaveLength(3);
    expect(instanceShapes(x, inst)[2]).toMatchObject({ kind: "ellipse", x: 310, y: 110 });
    x = edit(x, (d) => removeItems(d, [main[1]]));
    expect(instanceShapes(x, inst).map((s) => s.kind)).toEqual(["rect", "ellipse"]);
    x = edit(x, (d) => removeItems(d, mainShapes(d, comp).map((s) => s.id)));
    expect(x.components).toBeUndefined();
    expect(x.shapes.every((s) => !s.inst && s.group === inst)).toBe(true);
  });

  it("本體沒變就原封不動", () => {
    const { d, inst } = setup();
    const next = patchShapes(d, [instanceShapes(d, inst)[0].id], (s) => ({ ...s, text: "x" }));
    expect(syncComponents(d, next)).toBe(next);
  });

  it("重設實例拿掉覆寫，位置照舊；解除連結變成一般群組", () => {
    const { d, inst } = setup();
    const lb = instanceShapes(d, inst)[1];
    let x = patchShapes(d, [lb.id], (s) => ({ ...s, text: "Changed", style: { ...s.style, color: "red" } }));
    x = resetInstances(x, [lb.id]);
    expect(instanceShapes(x, inst)[1]).toMatchObject({ id: lb.id, text: "Button", x: 300, y: 100 });
    x = detachInstances(x, [lb.id]);
    expect(instanceShapes(x, inst)).toHaveLength(0);
    expect(x.shapes.filter((s) => s.group === inst)).toHaveLength(2);
  });

  it("複製本體貼上的是實例；取消群組就是解除連結，本體不能取消群組", () => {
    const { d, comp, main, inst } = setup();
    const p = pasteClip(d, copyItems(d, main), 0, 200);
    const pasted = p.diagram.shapes.filter((s) => p.ids.includes(s.id));
    expect(pasted.every((s) => s.inst?.comp === comp && !s.master)).toBe(true);
    expect(ungroupItems(d, main)).toEqual(d);
    const ids = instanceShapes(d, inst).map((s) => s.id);
    expect(ungroupItems(d, ids).shapes.filter((s) => ids.includes(s.id)).every((s) => !s.inst && !s.group)).toBe(true);
    expect(groupItems(d, [...main, ...ids]).group).toBeNull();
  });

  it("改名不重複；存檔讀回元件與標記，壞掉的參照拿掉", () => {
    const { d, comp } = setup();
    expect(renameComponent(d, comp, "  Primary  ").components![0].name).toBe("Primary");
    const back = diagramFrom(JSON.parse(JSON.stringify(diagramData(d))));
    expect(back).toEqual(d);
    const broken = diagramFrom({ ...diagramData(d), components: [] });
    expect(broken.shapes.some((s) => s.master || s.inst)).toBe(false);
  });
});

describe("Sketch：模組", () => {
  it("每個模組的 id 不重複，圖形都在模組範圍裡、有圖層名稱", () => {
    expect(new Set(MODULES.map((m) => m.id)).size).toBe(MODULES.length);
    for (const m of MODULES) {
      const size = moduleSize(m);
      expect(size.w).toBeGreaterThan(0);
      for (const s of moduleShapes(m)) {
        expect(s.x + s.w).toBeLessThanOrEqual(size.w);
        expect(s.name?.startsWith(m.label)).toBe(true);
      }
    }
  });

  it("插入模組：一個群組，位置對齊格線", () => {
    const r = insertModule(emptyDiagram(), "card", { x: 33, y: 47 })!;
    const shapes = r.diagram.shapes;
    expect(new Set(shapes.map((s) => s.group)).size).toBe(1);
    expect(shapes[0]).toMatchObject({ x: 30, y: 50 });
  });

  it("新文件：手機畫面裡有模組與按鈕元件的實例", () => {
    const d = starterSketch();
    const frame = d.shapes.find((s) => s.kind === "frame")!;
    expect(d.components).toHaveLength(1);
    const inst = d.shapes.filter((s) => s.inst);
    expect(inst.length).toBeGreaterThan(0);
    expect(inst.every((s) => s.parent === frame.id)).toBe(true);
    expect(d.shapes.filter((s) => s.master).every((s) => !s.parent)).toBe(true);
  });
});
