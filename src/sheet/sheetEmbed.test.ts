// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { objectEmbed, objectRef, renameDocInLinks } from "../desk/docLinks";
import { embedPages } from "../editor/embed";
import { md } from "../editor/markdown";
import { setSheetSources } from "../pages/embeds";
import { editEmbedCell, evenColumns, evenRows, fitColumns, fitRows, setSheetWriter, writeEmbedCell } from "./embedEdit";
import { gridTable, key, parseWorkbook, serializeWorkbook, type Chart, type Workbook } from "./model";
import { formatLook, loadChartRenderer, parseLook, renderSheetObject, sheetObjects } from "./sheetEmbed";

function book(): Workbook {
  const t = gridTable("Sales", ["Month", "Amount"], [["Jan", "10"], ["Feb", "20"], ["Total", "=SUM(B2:B3)"]]);
  t.id = "t1";
  t.hc = 1;
  t.cells[key(2, 1)].s = { b: true };
  const ch: Chart = { id: "c1", type: "column", title: "", x: 0, y: 0, w: 400, h: 260, table: "t1", r0: 0, c0: 0, r1: 2, c1: 1, legend: true, byRow: false };
  return { sheets: [{ id: "s1", name: "Sheet 1", tables: [t], charts: [ch] }] };
}

describe("Excel 物件的參照", () => {
  it("objectRef 拆出文件名稱、id 與選項", () => {
    expect(objectRef("Budget/Q1#^abc123")).toEqual({ doc: "Budget/Q1", id: "abc123", opts: "" });
    expect(objectRef("Budget/Q1#^abc123|green banded")).toEqual({ doc: "Budget/Q1", id: "abc123", opts: "green banded" });
    expect(objectRef("Budget/Q1")).toBeNull();
    expect(objectRef("@key#r1")).toBeNull();
  });
  it("objectEmbed 跳脫 Markdown 字元、加上選項", () => {
    expect(objectEmbed("My_File", "Q*1", "t1")).toBe(String.raw`![[My\_File/Q\*1#^t1]]`);
    expect(objectEmbed("Budget", "Q1", "t1", "red full")).toBe("![[Budget/Q1#^t1|red full]]");
    expect(objectRef(md.renderInline(String.raw`My\_File/Q\*1#^t1`))).toEqual({ doc: "My_File/Q*1", id: "t1", opts: "" });
  });
  it("文件改名時連結跟著改，id 與選項留著", () => {
    expect(renameDocInLinks("![[Budget/Q1#^t1|green]]", "Budget", [{ from: "Q1", to: "Q2" }])).toBe("![[Budget/Q2#^t1|green]]");
  });
});

describe("這個位置的樣子", () => {
  it("parseLook／formatLook", () => {
    expect(parseLook("Green banded large full junk")).toEqual({ theme: "green", banded: true, size: "large", full: true });
    expect(parseLook("plain unbanded small")).toEqual({ theme: "plain", banded: false, size: "small" });
    expect(formatLook({ full: true, theme: "red", banded: false })).toBe("red unbanded full");
    expect(formatLook({})).toBe("");
  });
  it("樣子只改這個位置的畫法", () => {
    const json = serializeWorkbook(book());
    const plain = renderSheetObject(json, "t1")!.el.querySelector("table")!;
    expect(plain.className).toBe("xl-table theme-blue full");
    expect(plain.querySelector("col")!.style.width).toMatch(/%$/);
    const t = renderSheetObject(json, "t1", parseLook("red banded small full"))!.el.querySelector("table")!;
    expect(t.className).toBe("xl-table theme-red size-small full");
    expect(t.querySelectorAll("tr")[2].className).toBe("band");
    expect(t.querySelector("col")!.style.width).toMatch(/%$/);
  });
});

describe("這個位置的資料檢視（欄、排序、篩選）", () => {
  const rowsOf = (json: string, opts: string) =>
    [...renderSheetObject(json, "t1", parseLook(opts))!.el.querySelectorAll("tr")].map((tr) => [...tr.children].map((td) => td.textContent));

  it("parseLook／formatLook 來回一樣；值裡的空白與 Markdown 字元編碼掉", () => {
    const look = { cols: [0, 2], sort: { col: 1, desc: true }, filters: [{ col: 0, op: "contains" as const, value: "a b_*[x]|" }, { col: 1, op: "between" as const, value: "1", value2: "5" }] };
    const s = formatLook(look);
    expect(s).toBe("cols:0,2 sort:1-desc filter:0:contains:a%20b%5F%2A%5Bx%5D%7C filter:1:between:1:5");
    expect(s).not.toMatch(/[\s[\]|*_]a/);
    expect(parseLook(s)).toEqual(look);
    expect(parseLook("green FILTER:1:NOTCONTAINS:Feb sort:x filter:0:bogus:1")).toEqual({ theme: "green", filters: [{ col: 1, op: "notContains", value: "Feb" }] });
  });

  it("只顯示選的欄、排序內文列、篩選", () => {
    const json = serializeWorkbook(book());
    expect(rowsOf(json, "cols:1")).toEqual([["Amount"], ["10"], ["20"], ["30"]]);
    expect(rowsOf(json, "sort:1-desc")).toEqual([["Month", "Amount"], ["Total", "30"], ["Feb", "20"], ["Jan", "10"]]);
    expect(rowsOf(json, "filter:1:gt:15")).toEqual([["Month", "Amount"], ["Feb", "20"], ["Total", "30"]]);
    // 排序後格子仍指向 Excel 原本的位置（在文件裡改格子改對地方）
    const td = renderSheetObject(json, "t1", parseLook("sort:1-desc"))!.el.querySelectorAll("tr")[2].children[1] as HTMLElement;
    expect([td.dataset.r, td.dataset.c]).toEqual(["2", "1"]);
  });

  it("寫在文件裡的嵌入帶著檢視照樣展開", () => {
    setSheetSources([["Budget/Q1", serializeWorkbook(book())]]);
    const src = objectEmbed("Budget", "Q1", "t1", formatLook({ cols: [0], filters: [{ col: 0, op: "begins", value: "f_e b" }] }));
    const html = embedPages(md.render(src));
    expect(html).toContain("sheet-table");
    expect(html).not.toContain("Jan");
    setSheetSources([]);
  });
});

describe("這個位置的欄寬、列高、合併相同的值", () => {
  const team = () => {
    const t = gridTable("Team", ["Dept", "Name", "Note"], [["Sales", "Ann", ""], ["Sales", "Bo", ""], ["Ops", "Cy", ""], ["Sales", "Di", ""]]);
    t.id = "t1";
    return serializeWorkbook({ sheets: [{ id: "s1", name: "Sheet 1", tables: [t], charts: [] }] });
  };
  const table = (opts: string) => renderSheetObject(team(), "t1", parseLook(opts))!.el.querySelector("table")!;

  it("parseLook／formatLook", () => {
    const look = parseLook("colw:2=60,0=200 rowh:30 merge:0,2");
    expect(look).toEqual({ colw: { 0: 200, 2: 60 }, rowh: 30, merge: [0, 2] });
    expect(formatLook(look)).toBe("colw:0=200,2=60 rowh:30 merge:0,2");
    // 太小的值拉到下限，壞的略過
    expect(parseLook("colw:1=2,x=5 rowh:3 merge:a")).toEqual({ colw: { 1: 24 }, rowh: 16 });
    // 一列一列的列高、照內容
    expect(parseLook("rowh:auto rh:3=50,1=40")).toEqual({ rowh: "auto", rh: { 1: 40, 3: 50 } });
    expect(formatLook({ rowh: "auto", rh: { 3: 50, 1: 40 } })).toBe("rowh:auto rh:1=40,3=50");
  });

  it("欄寬照比例、列高寫在每一列", () => {
    const t = table("colw:0=300 rowh:36");
    const cols = [...t.querySelectorAll("col")];
    const ws = cols.map((c) => Number(c.dataset.w));
    expect(ws[0]).toBe(300);
    expect(parseFloat(cols[0].style.width)).toBeCloseTo((300 / ws.reduce((a, b) => a + b, 0)) * 100, 1);
    expect([...t.querySelectorAll("tr")].every((tr) => tr.style.height === "36px" && tr.classList.contains("xe-h"))).toBe(true);
  });

  it("一列一列的列高蓋過所有列的；照內容時不用 Excel 調過的列高", () => {
    const rows = (opts: string) => [...table(opts).querySelectorAll("tr")].map((tr) => tr.style.height);
    expect(rows("rowh:30 rh:2=60")).toEqual(["30px", "30px", "60px", "30px", "30px"]);
    expect(rows("rh:2=60")).toEqual(["", "", "60px", "", ""]);
    const wb = parseWorkbook(team());
    wb.sheets[0].tables[0].rowH = { "1": 70 };
    const json = serializeWorkbook(wb);
    const h = (opts: string) => [...renderSheetObject(json, "t1", parseLook(opts))!.el.querySelectorAll("tr")].map((tr) => tr.style.height)[1];
    expect(h("")).toBe("70px");
    expect(h("rowh:auto")).toBe("");
  });

  it("文字的樣子：字型、粗斜體底線、顏色、對齊、不換行", () => {
    const look = parseLook("font:Times%20New%20Roman bold italic underline color:%23cc0000 align:center nowrap");
    expect(look).toEqual({ font: "Times New Roman", bold: true, italic: true, underline: true, color: "#cc0000", align: "center", nowrap: true });
    expect(parseLook(formatLook(look))).toEqual(look);
    expect(parseLook("color:blue font:Nope align:middle")).toEqual({ color: "blue" });
    const t = table(formatLook(look));
    expect(t.className).toContain("xe-bold");
    expect(t.className).toContain("xe-italic");
    expect(t.className).toContain("xe-underline");
    expect(t.className).toContain("xe-nowrap");
    expect(t.style.fontFamily).toContain("Times New Roman");
    expect(t.style.color).toBe("rgb(204, 0, 0)");
    expect([...t.querySelectorAll("td")].every((td) => td.style.textAlign === "center")).toBe(true);
    // 沒設對齊：照 Excel（文字靠左）
    expect((table("").querySelector("td") as HTMLElement).style.textAlign).toBe("left");
  });

  it("平均欄寬、最適欄寬、平均列高、最適列高", () => {
    const t = table("colw:0=300");
    const even = evenColumns({ colw: { 0: 300 } }, t);
    const ws = Object.values(even.colw!);
    expect(new Set(ws).size).toBe(1);
    // jsdom 沒有 canvas：照字數估；最長的「Sales」「Name」都比 Note（空的）寬，至少是下限
    const fit = fitColumns({}, t);
    expect(fit.colw![0]).toBeGreaterThan(fit.colw![2]);
    expect(fitColumns({ colw: { 0: 300 } }, t, 1).colw).toEqual({ 0: 300, 1: fit.colw![1] });
    expect(evenRows({ rh: { 2: 60 } }, t)).toEqual({ rowh: 16, rh: undefined });
    expect(fitRows({ rowh: 30, rh: { 1: 50 } })).toEqual({ rowh: "auto", rh: undefined });
  });

  it("合併上下相鄰、內容一樣的格子；不相鄰的不併、空的不併", () => {
    const t = table("merge:0,2");
    const first = [...t.querySelectorAll("tr")].map((tr) => (tr.children[0] as HTMLTableCellElement));
    expect(first.map((td) => [td.dataset.r, td.textContent, td.rowSpan])).toEqual([
      ["0", "Dept", 1],
      ["1", "Sales", 2],
      ["2", "Bo", 1],
      ["3", "Ops", 1],
      ["4", "Sales", 1],
    ]);
    // 被併掉的那一列少一格；Note 欄都是空的，不併
    expect(t.querySelectorAll("tr")[2].children.length).toBe(2);
    expect(t.querySelectorAll("tr")[2].children[0].textContent).toBe("Bo");
    // 排序之後相鄰的變了：三個 Sales 併成一格
    const sorted = table("merge:0 sort:0-desc");
    expect((sorted.querySelectorAll("tr")[1].children[0] as HTMLTableCellElement).rowSpan).toBe(3);
  });

  it("選取後拖的細條：欄的右緣（最後一欄沒有）、每一格的下緣（跨列的沒有）", () => {
    const t = table("");
    const head = t.querySelectorAll("tr")[0];
    expect([...head.querySelectorAll(".xe-colrs")].map((x) => (x as HTMLElement).dataset.col)).toEqual(["0", "1"]);
    expect(head.querySelectorAll(".xe-rowrs").length).toBe(3);
    expect((head as HTMLElement).dataset.r).toBe("0");
    const merged = table("merge:0").querySelectorAll("tr")[1];
    expect((merged.children[0] as HTMLTableCellElement).rowSpan).toBe(2);
    expect(merged.children[0].querySelector(".xe-rowrs")).toBeNull();
    expect(merged.children[1].querySelector(".xe-rowrs")).not.toBeNull();
  });
});

describe("sheetEmbed", () => {
  it("列出表格與圖表", () => {
    expect(sheetObjects(book())).toEqual([
      { id: "t1", kind: "table", name: "Sales", sheet: "Sheet 1" },
      { id: "c1", kind: "chart", name: "Column chart", sheet: "Sheet 1" },
    ]);
  });
  it("表格照公式算值、標題列用 th、格子帶座標", () => {
    const r = renderSheetObject(serializeWorkbook(book()), "t1")!;
    expect(r.kind).toBe("table");
    const rows = [...r.el.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => c.textContent));
    expect(rows).toEqual([["Month", "Amount"], ["Jan", "10"], ["Feb", "20"], ["Total", "30"]]);
    expect(r.el.querySelector("tr")!.className).toBe("h");
    expect((r.el.querySelectorAll("td")[1] as HTMLElement).style.fontWeight).toBe("600");
    const last = r.el.querySelectorAll<HTMLElement>("[data-r]");
    expect([last[last.length - 1].dataset.r, last[last.length - 1].dataset.c]).toEqual(["3", "1"]);
  });
  it("藏起來的欄不顯示", () => {
    const wb = book();
    wb.sheets[0].tables[0].hideC = [0];
    const r = renderSheetObject(serializeWorkbook(wb), "t1")!;
    expect([...r.el.querySelectorAll("tr")].map((tr) => tr.textContent)).toEqual(["Amount", "10", "20", "30"]);
  });
  it("圖表的畫法還沒載入：先留空、載入後通知重畫", async () => {
    const { citeStamp } = await import("../drawer/citeRef");
    const r = renderSheetObject(serializeWorkbook(book()), "c1")!;
    const before = citeStamp();
    if (!r.el.querySelector("svg")) {
      expect(r.el.querySelector(".pe-note")).not.toBeNull();
      await loadChartRenderer();
      await new Promise((ok) => setTimeout(ok, 0));
      expect(citeStamp()).toBeGreaterThan(before);
    }
  });
  it("圖表是可以縮放的 SVG", async () => {
    await loadChartRenderer();
    const r = renderSheetObject(serializeWorkbook(book()), "c1")!;
    const svg = r.el.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toMatch(/^0 0 400 /);
    expect(svg.getAttribute("width")).toBe("100%");
    // 長條（clipPath 裡的 rect 是數值軸的裁切範圍，不算）
    expect(r.el.querySelectorAll("g[clip-path] path").length).toBe(2);
  });
  it("找不到是 null", () => {
    expect(renderSheetObject(serializeWorkbook(book()), "zzz")).toBeNull();
  });
  it("嵌入 ![[檔案/標題#^id|選項]] 顯示表格與 Style", () => {
    setSheetSources([["Budget/Q1", serializeWorkbook(book())]]);
    const t = document.createElement("template");
    t.innerHTML = embedPages(md.render("![[Budget/Q1#^t1|green]]"));
    const box = t.content.querySelector<HTMLElement>(".sheet-embed")!;
    expect(box.querySelector(".xe-title")?.textContent).toBe("Sales");
    expect(box.querySelector(".page-ref")?.getAttribute("data-page")).toBe("Budget/Q1");
    expect([box.dataset.doc, box.dataset.object]).toEqual(["Budget/Q1", "t1"]);
    expect(box.classList.contains("sheet-table")).toBe(true);
    expect([...box.querySelectorAll(".xe-tool")].map((b) => (b as HTMLElement).dataset.sec)).toEqual(["filter", "sort", "pivot", "props", "style"]);
    expect(box.querySelector(".xe-newrow")).not.toBeNull();
    expect(box.querySelector("table")!.className).toBe("xl-table theme-green full");
    const chart = document.createElement("template");
    chart.innerHTML = embedPages(md.render("![[Budget/Q1#^c1]]"));
    expect(chart.content.querySelector(".xe-tool")).toBeNull();
    expect(chart.content.querySelector(".pe-sub")?.textContent).toBe("Column chart");
    const gone = document.createElement("template");
    gone.innerHTML = embedPages(md.render("![[Budget/Q1#^nope]]"));
    expect(gone.content.querySelector(".pe-note")?.textContent).toBe("This table or chart was deleted");
  });
});

describe("在文件裡改格子", () => {
  it("writeEmbedCell 改的是 Excel 的活頁簿", () => {
    let json = serializeWorkbook(book());
    setSheetWriter((doc, change) => {
      if (doc !== "Budget/Q1") return false;
      json = serializeWorkbook(change(parseWorkbook(json)));
      return true;
    });
    expect(writeEmbedCell("Budget/Q1", "t1", 1, 1, "15")).toBe(true);
    expect(writeEmbedCell("Nope/X", "t1", 1, 1, "1")).toBe(false);
    const r = renderSheetObject(json, "t1")!;
    expect([...r.el.querySelectorAll("tr")].map((tr) => tr.textContent)).toEqual(["MonthAmount", "Jan15", "Feb20", "Total35"]);
    setSheetWriter(null);
  });

  /** 文件裡的嵌入表格（掛在 document 上，輸入框才拿得到焦點）；回傳第二列第二格與寫入的紀錄 */
  function mount() {
    setSheetSources([["Budget/Q1", serializeWorkbook(book())]]);
    const writes: string[] = [];
    setSheetWriter((_doc, change) => {
      const t = change(parseWorkbook(serializeWorkbook(book()))).sheets[0].tables[0];
      writes.push(t.cells[key(1, 1)]?.v ?? "");
      return true;
    });
    const root = document.createElement("div");
    root.innerHTML = embedPages(md.render("![[Budget/Q1#^t1]]"));
    document.body.append(root);
    const td = root.querySelector<HTMLElement>('td[data-r="1"][data-c="1"]')!;
    const done = () => {
      root.remove();
      document.querySelectorAll(".xe-input").forEach((x) => x.remove());
      setSheetWriter(null);
      setSheetSources([]);
    };
    return { root, td, writes, done };
  }
  const frame = () => new Promise((r) => setTimeout(r, 40));

  it("沒打過字就不寫回 Excel（失去焦點時）；打了字才寫", () => {
    const m = mount();
    editEmbedCell(m.td);
    const input = document.querySelector<HTMLInputElement>(".xe-input")!;
    expect(document.activeElement).toBe(input);
    input.blur();
    expect(m.writes).toEqual([]);
    editEmbedCell(m.td);
    const again = document.querySelector<HTMLInputElement>(".xe-input")!;
    again.value = "99";
    again.dispatchEvent(new Event("input"));
    again.blur();
    expect(m.writes).toEqual(["99"]);
    m.done();
  });

  it("表格重畫（格子不見了）：輸入框收掉，沒打字就不寫", async () => {
    const m = mount();
    editEmbedCell(m.td);
    expect(document.querySelectorAll(".xe-input").length).toBe(1);
    m.root.innerHTML = "";
    await frame();
    expect(document.querySelectorAll(".xe-input").length).toBe(0);
    expect(m.writes).toEqual([]);
    m.done();
  });

  it("拿不到焦點（格子不在文件裡）：不留下輸入框", () => {
    const m = mount();
    const lone = m.td.cloneNode(true) as HTMLElement;
    m.root.remove();
    const holder = document.createElement("div");
    holder.className = "sheet-embed";
    holder.dataset.doc = "Budget/Q1";
    holder.dataset.object = "t1";
    const table = document.createElement("table");
    const tr = document.createElement("tr");
    tr.append(lone);
    table.append(tr);
    holder.append(table);
    const stolen = document.createElement("input");
    document.body.append(stolen);
    // 輸入框一拿到焦點就被搶走
    document.addEventListener("focusin", (e) => (e.target as HTMLElement).classList.contains("xe-input") && stolen.focus(), { once: true });
    editEmbedCell(lone);
    expect(document.querySelectorAll(".xe-input").length).toBe(0);
    expect(m.writes).toEqual([]);
    stolen.remove();
    m.done();
  });
});
