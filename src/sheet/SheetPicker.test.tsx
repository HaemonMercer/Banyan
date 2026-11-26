// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { gridTable, serializeWorkbook } from "./model";
import { SheetPicker } from "./SheetPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function json(): string {
  const t = gridTable("Sales", ["Region", "Amount"], [["North", "10"], ["South", "20"], ["North", "5"]]);
  t.id = "t1";
  return serializeWorkbook({ sheets: [{ id: "s1", name: "Sheet 1", tables: [t], charts: [] }] });
}

function open() {
  const host = document.createElement("div");
  document.body.append(host);
  const done: (string | null)[] = [];
  const root = createRoot(host);
  act(() => root.render(<SheetPicker books={[{ file: "Budget", title: "Q1", json: json() }]} onDone={(md) => done.push(md)} />));
  const btn = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;
  return { done, btn, close: () => act(() => root.unmount()) };
}

describe("插入 Excel 表格：普通表格或樞紐分析表", () => {
  it("預設插入普通表格，沒有樞紐分析的欄位清單", () => {
    const p = open();
    expect(p.btn("Table").getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector(".xp-view")?.textContent).not.toContain("Pivot table");
    act(() => p.btn("Insert").click());
    expect(p.done).toEqual(["![[Budget/Q1#^t1]]"]);
    p.close();
  });
  it("選 Pivot Table：預覽變成樞紐分析表，插入的連結帶著樞紐分析設定", () => {
    const p = open();
    act(() => p.btn("Pivot Table").click());
    expect(document.querySelector(".xp-preview-box .xe-pivot")).not.toBeNull();
    expect(document.querySelector(".xp-view")?.textContent).toContain("Pivot table");
    act(() => p.btn("Insert").click());
    expect(p.done[0]).toMatch(/^!\[\[Budget\/Q1#\^t1\|.*prow:0.*pval:1\.sum/);
    p.close();
  });
  it("切回 Table 就拿掉樞紐分析", () => {
    const p = open();
    act(() => p.btn("Pivot Table").click());
    act(() => p.btn("Table").click());
    expect(document.querySelector(".xp-preview-box .xe-pivot")).toBeNull();
    act(() => p.btn("Insert").click());
    expect(p.done).toEqual(["![[Budget/Q1#^t1]]"]);
    p.close();
  });
});
