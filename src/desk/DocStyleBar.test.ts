import { describe, expect, it } from "vitest";
import type { EditorCommands, EditorStatus } from "../editor/Editor";
import type { BoxValue } from "../editor/layout";
import { paraStyleNow, pickParaStyle, textTools, type ParaStyle } from "./DocChrome";

const STYLES: ParaStyle[] = [
  { type: "h1", label: "Title", cls: "s-title" },
  { type: "paragraph", label: "Body", cls: "s-body" },
];

const status = (o: Partial<EditorStatus> = {}): EditorStatus & { active: boolean } => ({
  root: null,
  editing: true,
  selected: 0,
  formattable: true,
  marks: null,
  type: "paragraph",
  bg: null,
  align: "left",
  box: "",
  boxName: "",
  listLevel: -1,
  inList: false,
  childGap: null,
  textSel: false,
  table: "",
  active: true,
  ...o,
});

/** 記下樣式列下了哪些指令 */
function recorder(box: BoxValue = { css: "" }) {
  const calls: string[] = [];
  let value = box;
  const cmds = {
    mark: (m: string) => calls.push(`mark:${m}`),
    color: (k: string, c: string | null) => calls.push(`color:${k}:${c}`),
    box: (fn: (v: BoxValue) => BoxValue) => {
      value = fn(value);
      calls.push(`box:${value.css}${value.name ? `|${value.name}` : ""}`);
    },
    turnInto: (t: string) => calls.push(`turn:${t}`),
  } as unknown as EditorCommands;
  return { calls, run: (fn: (c: EditorCommands) => void) => fn(cmds), value: () => value };
}

describe("下方樣式列的文字規則（textTools）", () => {
  it("有選取文字：粗體、顏色作用在選取的字", () => {
    const r = recorder();
    const t = textTools(status({ textSel: true }), r.run);
    t.toggle("bold");
    t.setColor("red");
    expect(r.calls).toEqual(["mark:bold", "color:color:red"]);
  });

  it("沒有選取：粗體、顏色寫在整段的區塊樣式；標題的粗體按鈕是換成一般", () => {
    const r = recorder();
    textTools(status(), r.run).toggle("bold");
    expect(r.calls[0]).toMatch(/^box:.*font-weight: 700/);
    const h = recorder();
    const tools = textTools(status({ type: "h1" }), h.run);
    expect(tools.on("bold")).toBe(true);
    tools.toggle("bold");
    expect(h.calls[0]).toMatch(/font-weight: (400|normal)/);
  });

  it("段落樣式的名稱：內建的、已存的、改過的加星號、清單", () => {
    expect(paraStyleNow(status({ type: "h1" }), STYLES).label).toBe("Title");
    expect(paraStyleNow(status({ type: "bullet" }), STYLES).label).toBe("List");
    const lib = { styles: [{ name: "Note", css: "font-size: 12pt", type: "paragraph" as const }], change: () => {} };
    const same = paraStyleNow(status({ boxName: "Note", box: "font-size: 12pt" }), STYLES, lib);
    expect([same.value, same.label, same.modified]).toEqual(["s:Note", "Note", false]);
    expect(paraStyleNow(status({ boxName: "Note", box: "font-size: 14pt" }), STYLES, lib).modified).toBe(true);
    expect(paraStyleNow(status({ boxName: "Gone" }), STYLES, lib).label).toBe("Gone (missing)");
  });

  it("選內建的段落樣式：拿掉已存的樣式再換類型；選已存的：寫上樣式與名稱", () => {
    const lib = { styles: [{ name: "Note", css: "color: red", type: "h1" as const }], change: () => {} };
    const a = recorder({ css: "color: red", name: "Note" });
    pickParaStyle(status({ boxName: "Note", box: "color: red" }), a.run, lib, "t:paragraph");
    expect(a.calls).toEqual(["box:", "turn:paragraph"]);
    const b = recorder();
    pickParaStyle(status(), b.run, lib, "s:Note");
    expect(b.calls).toEqual(["box:color: red|Note", "turn:h1"]);
  });
});
