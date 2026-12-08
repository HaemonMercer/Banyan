import { trackPointer } from "../ui/track";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { HandleGlyph } from "./icons";
import type { Surface } from "./RichBlock";
import {
  clearColWidths,
  clearRange,
  colName,
  fillRange,
  fillSeries,
  hasContent,
  insertCols,
  insertRows,
  parseTable,
  parseTsv,
  pasteCells,
  rectOf,
  removeCols,
  removeRows,
  resizeTable,
  setAlign,
  setCell,
  setColWidths,
  sortRows,
  tableSource,
  toAdvancedTable,
  toSimpleTable,
  toTsv,
  type Align,
  type CellRect,
  type TableData,
} from "./table";
import { isFormula, tableValues } from "./tableCalc";
import { useMenuPosition, usePopoverClose } from "../ui/popover";

interface Props {
  /** 表格的原始碼（HTML 區塊或 Markdown 表格） */
  text: string;
  /** 點擊進入編輯時的滑鼠位置（選取點到的儲存格） */
  point: { x: number; y: number } | null;
  /** 剛進入編輯時要選的格子（沒有點擊位置時，例如 `| 標題 |` 按 Enter 變成表格後選第一列內容） */
  cell?: { r: number; c: number } | null;
  onChange: (text: string) => void;
  /** Esc：離開編輯並選取表格 */
  onLeave: () => void;
  onBlur: (el: HTMLElement, related: Element | null) => void;
}

type Pos = { r: number; c: number };
type Geo = { xs: number[]; ys: number[] };
type Item = { label: string; hint?: string; danger?: boolean; disabled?: boolean; onClick: () => void } | "sep";

/**
 * 表格編輯，介面與操作照內建 Excel 表格（`src/sheet/TableView.tsx`、`SheetView.tsx`）：
 * - 點格子選取、拖曳或 Shift＋點選範圍；欄名列（A、B…）、列號欄（1、2…）點了選整欄、整列，左上角的圓選整個表格。
 * - 選取時直接打字取代內容，連按兩下或 F2 編輯原本的內容；Enter／Tab 存起來並往下／往右，Esc 取消；
 *   編輯中 Alt＋Enter／Shift＋Enter 換行。方向鍵移動（Shift 延伸、Ctrl 到邊緣），Delete 清除，
 *   Ctrl＋C／X／V 用 Tab 分隔的文字，Ctrl＋D／R 往下／往右填滿，選取時 Esc 離開表格。
 * - 打字靠選取格上一個透明的 textarea 一直拿著焦點（輸入法、字預測才能用），和 Excel 的 `.st-input` 一樣。
 * - 四角的圓：右上 ‖ 拖曳增減欄、左下 = 增減列、右下兩個一起（點一下加一欄／一列）；
 *   欄名列、列號欄上的色條拖曳切換標題欄、標題列。右鍵選單：加減列欄、排序、填滿、清除、標題。
 * 文件本體仍是原本的寫法（`table.ts` 的 HTML 表格或 Markdown 表格），每次改動都整個重寫那個區塊。
 * Markdown 表格一定有標題列、沒有標題欄與欄寬（那兩個的控制項不出現），多了欄的對齊（右鍵選單）。
 * 進階表格（HTML 表格）可以用 Excel 的公式：格子顯示算好的值（`tableCalc.ts`），編輯時是公式；右鍵選單兩種互換。
 */
export const TableEditor = forwardRef<Surface, Props>(function TableEditor(p, ref) {
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const data = useRef<TableData>(parseTable(p.text) ?? { rows: [[""]], header: false });
  /** 目前畫面代表的原始碼；外部改了（例如復原）才重新讀 */
  const last = useRef(p.text);
  const [sel, setSel] = useState<{ a: Pos; b: Pos }>({ a: { r: 0, c: 0 }, b: { r: 0, c: 0 } });
  const selRef = useRef(sel);
  selRef.current = sel;
  /** 編輯中的格子與開始編輯前的內容（Esc 還原） */
  const [edit, setEdit] = useState<{ r: number; c: number; orig: string } | null>(null);
  const editRef = useRef(edit);
  editRef.current = edit;
  const [measured, setGeo] = useState<Geo | null>(null);
  const [ghost, setGhost] = useState<{ rows: number; cols: number } | null>(null);
  const [fillTo, setFillTo] = useState<CellRect | null>(null);
  const [liveHead, setLiveHead] = useState<{ k: "row" | "col"; on: boolean } | null>(null);
  /** 拖曳欄寬中：畫面先照這組寬度畫，放開才寫回去 */
  const [liveWidths, setLiveWidths] = useState<number[] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: Item[] } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [, setVersion] = useState(0);
  const rerender = () => setVersion((v) => v + 1);
  const external = useRef(false);

  if (p.text !== last.current) {
    const d = parseTable(p.text);
    if (d) data.current = d;
    last.current = p.text;
    external.current = true;
  }

  const d = data.current;
  const nRows = d.rows.length;
  const nCols = d.rows[0]?.length ?? 1;
  // 加減列欄之後、重新量好之前的那一次 render，量到的位置還是舊的列欄數：先不用
  const geo = measured && measured.xs.length === nCols + 1 && measured.ys.length === nRows + 1 ? measured : null;
  const clampPos = (x: Pos): Pos => ({ r: Math.max(0, Math.min(nRows - 1, x.r)), c: Math.max(0, Math.min(nCols - 1, x.c)) });

  const emit = (next: TableData) => {
    data.current = next;
    const html = tableSource(next);
    last.current = html;
    p.onChange(html);
    rerender();
  };

  const focusInput = () => {
    const el = inputRef.current;
    if (el && document.activeElement !== el) el.focus({ preventScroll: true });
  };

  const select = (a: Pos, b: Pos = a) => {
    const ca = clampPos(a);
    setSel({ a: ca, b: clampPos(b) });
    focusInput();
  };

  /** 結束編輯（內容已經邊打邊寫回去了） */
  const finish = () => {
    if (!editRef.current) return;
    setEdit(null);
    editRef.current = null;
    if (inputRef.current) inputRef.current.value = "";
  };

  const startEdit = (keep: boolean) => {
    const { r, c } = selRef.current.a;
    const orig = data.current.rows[r]?.[c] ?? "";
    const next = { r, c, orig };
    setEdit(next);
    editRef.current = next;
    const el = inputRef.current;
    if (el && keep) {
      el.value = orig;
      el.setSelectionRange(orig.length, orig.length);
    }
  };

  const flash = (msg: string) => setNote(msg);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

  // 外部改了內容（復原、重做）：結束編輯，選取留在表格裡
  useLayoutEffect(() => {
    if (!external.current) return;
    external.current = false;
    finish();
    setSel((s) => ({ a: clampPos(s.a), b: clampPos(s.b) }));
  });

  // 量格子的位置（欄名列、列號欄、選取框、輸入框都照它畫）
  const measure = () => {
    const table = tableRef.current;
    const body = bodyRef.current;
    if (!table || !body) return;
    const base = body.getBoundingClientRect();
    // 白板縮放時畫面上的距離 ÷ 縮放＝CSS px（框、長條都畫在縮放裡面）
    const z = zoomOf(body);
    const trs = [...table.rows];
    const first = trs[0] ? [...trs[0].cells] : [];
    if (!first.length) return;
    const xs = first.map((c) => Math.round((c.getBoundingClientRect().left - base.left) / z));
    xs.push(Math.round((first[first.length - 1].getBoundingClientRect().right - base.left) / z));
    const ys = trs.map((tr) => Math.round((tr.getBoundingClientRect().top - base.top) / z));
    ys.push(Math.round((trs[trs.length - 1].getBoundingClientRect().bottom - base.top) / z));
    setGeo((g) => (g && g.xs.join() === xs.join() && g.ys.join() === ys.join() ? g : { xs, ys }));
  };
  useLayoutEffect(measure);

  // 欄名列一律在表格上方留位置（不蓋住上一行）；列號欄、右邊與下面角落的圓畫在表格外面（負的外距）。
  // 放在會裁切的容器裡（白板卡片、文字方塊）而那一邊放不下時，那一邊改成真的留位置，才不會被切掉
  const [fit, setFit] = useState({ l: false, r: false, b: false });
  useLayoutEffect(() => {
    const root = rootRef.current;
    const body = bodyRef.current;
    if (!root || !body || !geo) return;
    let anc = root.parentElement;
    while (anc && getComputedStyle(anc).overflowX === "visible" && getComputedStyle(anc).overflowY === "visible") anc = anc.parentElement;
    if (!anc) return;
    const st = getComputedStyle(anc);
    const a = anc.getBoundingClientRect();
    // 捲動容器裡最左邊捲不過去；overflow hidden 的右邊看不到
    const left = a.left + anc.clientLeft - anc.scrollLeft;
    const right = a.left + anc.clientLeft + anc.clientWidth;
    const b = body.getBoundingClientRect();
    // 白板縮放時螢幕上的大小跟 CSS px 不一樣
    const s = zoomOf(body);
    // 不留位置時表格的位置（留了位置的那一邊表格往內移了）
    const bl = b.left - (fit.l ? PAD.l * s : 0);
    // 表格是最後一個區塊時，下面角落的圓會超出內容：留位置（卡片裡才不會多出一段捲動）
    const row = root.closest(".row");
    const next = {
      l: bl - PAD.l * s < left - 1,
      r: st.overflowX !== "auto" && st.overflowX !== "scroll" && bl + b.width + PAD.r * s > right + 1,
      b: !!row && !row.nextElementSibling?.classList.contains("row"),
    };
    if (next.l !== fit.l || next.r !== fit.r || next.b !== fit.b) setFit(next);
  }, [geo, fit]);
  useEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(table);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 剛進入編輯：選取點到的儲存格，或第一格
  useLayoutEffect(() => {
    const pt = p.point;
    const hit = pt ? (document.elementFromPoint(pt.x, pt.y) as HTMLElement | null)?.closest<HTMLElement>("[data-r]") : null;
    if (hit && rootRef.current?.contains(hit)) {
      const at = { r: Number(hit.dataset.r), c: Number(hit.dataset.c) };
      setSel({ a: at, b: at });
    } else if (p.cell) {
      const at = clampPos(p.cell);
      setSel({ a: at, b: at });
    }
    inputRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(
    ref,
    (): Surface => ({
      get el() {
        return rootRef.current!;
      },
      rich: false,
      text: () => last.current,
      sel: () => [0, 0],
      setSel: () => {},
      focus: () => focusInput(),
      blur: () => (document.activeElement as HTMLElement | null)?.blur(),
      atStart: () => false,
      atEnd: () => false,
      allSelected: () => false,
      firstLine: () => false,
      lastLine: () => false,
      marks: () => null,
      typingStyle: () => false,
      format: () => null,
      saveSel: () => () => {},
      split: () => null,
    }),
    [],
  );

  const rect = rectOf(sel.a, sel.b);
  const all: CellRect = { r0: 0, c0: 0, r1: nRows - 1, c1: nCols - 1 };

  // ─── 結構操作 ───────────────────────────────────────────────

  /** 改表格並把選取放到 (a, b)（超出的會被夾回表格裡） */
  const change = (next: TableData, a?: Pos, b?: Pos) => {
    finish();
    emit(next);
    const rows = next.rows.length;
    const cols = next.rows[0]?.length ?? 1;
    const cl = (x: Pos) => ({ r: Math.max(0, Math.min(rows - 1, x.r)), c: Math.max(0, Math.min(cols - 1, x.c)) });
    const na = cl(a ?? selRef.current.a);
    setSel({ a: na, b: cl(b ?? (a ? na : selRef.current.b)) });
    focusInput();
  };

  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : one + "s"}`;

  const deleteRows = (r0: number, n: number) => {
    if (n >= nRows) return;
    const lost = hasContent(d, { r0, c0: 0, r1: r0 + n - 1, c1: nCols - 1 });
    change(removeRows(d, r0, n), { r: r0, c: sel.a.c });
    if (lost) flash(`Removed ${plural(n, "row")} with content · Ctrl+Z to undo`);
  };
  const deleteCols = (c0: number, n: number) => {
    if (n >= nCols) return;
    const lost = hasContent(d, { r0: 0, c0, r1: nRows - 1, c1: c0 + n - 1 });
    change(removeCols(d, c0, n), { r: sel.a.r, c: c0 });
    if (lost) flash(`Removed ${plural(n, "column")} with content · Ctrl+Z to undo`);
  };

  const alignOf = (c: number): Align => d.align?.[c] ?? "";

  // 進階表格的公式格顯示算好的值（同一份資料只算一次）
  const calc = useRef<{ d: TableData; values: (string | null)[][] } | null>(null);
  if (!d.md && calc.current?.d !== d) calc.current = { d, values: tableValues(d.rows, d.header) };
  const values = d.md ? null : calc.current!.values;

  const openMenu = (x: number, y: number) => {
    const nr = rect.r1 - rect.r0 + 1;
    const nc = rect.c1 - rect.c0 + 1;
    const rows = nr === 1 ? "Row" : `${nr} Rows`;
    const cols = nc === 1 ? "Column" : `${nc} Columns`;
    setMenu({
      x,
      y,
      items: [
        { label: `Add ${rows} Above`, onClick: () => change(insertRows(d, rect.r0, nr), { r: rect.r0, c: sel.a.c }) },
        { label: `Add ${rows} Below`, onClick: () => change(insertRows(d, rect.r1 + 1, nr), { r: rect.r1 + 1, c: sel.a.c }) },
        { label: `Add ${cols} Before`, onClick: () => change(insertCols(d, rect.c0, nc), { r: sel.a.r, c: rect.c0 }) },
        { label: `Add ${cols} After`, onClick: () => change(insertCols(d, rect.c1 + 1, nc), { r: sel.a.r, c: rect.c1 + 1 }) },
        "sep",
        { label: `Delete ${rows}`, onClick: () => deleteRows(rect.r0, nr), disabled: nr >= nRows, danger: true },
        { label: `Delete ${cols}`, onClick: () => deleteCols(rect.c0, nc), disabled: nc >= nCols, danger: true },
        "sep",
        { label: `Sort Ascending by Column ${colName(sel.a.c)}`, onClick: () => change(sortRows(d, sel.a.c)) },
        { label: `Sort Descending by Column ${colName(sel.a.c)}`, onClick: () => change(sortRows(d, sel.a.c, true)) },
        "sep",
        { label: "Fill Down", hint: "Ctrl+D", onClick: () => change(fillRange(d, rect, "down")), disabled: nr < 2 },
        { label: "Fill Right", hint: "Ctrl+R", onClick: () => change(fillRange(d, rect, "right")), disabled: nc < 2 },
        { label: "Clear Contents", hint: "Del", onClick: () => change(clearRange(d, rect)) },
        "sep",
        ...(d.md
          ? // Markdown 表格：欄的對齊（分隔列的 :），沒有欄寬與標題列、標題欄的開關
            (["left", "center", "right"] as const).map((a) => {
              const on = alignOf(rect.c0) === a && alignOf(rect.c1) === a;
              return {
                label: `Align ${cols} ${a[0].toUpperCase() + a.slice(1)}`,
                hint: on ? "✓" : "",
                onClick: () => change(setAlign(d, rect.c0, rect.c1, on ? "" : a)),
              };
            })
          : ([
              { label: "Reset Column Widths", onClick: () => change(clearColWidths(d)), disabled: !d.widths },
              "sep",
              { label: "Header Row", hint: d.header ? "✓" : "", onClick: () => change({ ...d, header: !d.header }) },
              { label: "Header Column", hint: d.headerCol ? "✓" : "", onClick: () => change({ ...d, headerCol: d.headerCol ? undefined : true }) },
            ] as Item[])),
        "sep",
        // 兩種表格互換：簡單（Markdown 表格）↔ 進階（HTML 表格，可以用公式）
        d.md
          ? { label: "Convert to Advanced Table", hint: "formulas", onClick: () => change(toAdvancedTable(d)) }
          : {
              label: "Convert to Simple Table",
              hint: "Markdown",
              onClick: () => {
                const lost = [
                  d.rows.some((r) => r.some(isFormula)) && "formulas became their values",
                  d.headerCol && "the header column was removed",
                  d.widths && "column widths were reset",
                ].filter(Boolean);
                change(toSimpleTable(d));
                if (lost.length) flash(`${lost.join("; ")} · Ctrl+Z to undo`.replace(/^./, (x) => x.toUpperCase()));
              },
            },
      ],
    });
  };

  // ─── 滑鼠 ───────────────────────────────────────────────

  const drag = (e: ReactPointerEvent, move: (ev: PointerEvent) => void, up: (ev: PointerEvent) => void = () => {}) => {
    e.preventDefault();
    e.stopPropagation();
    trackPointer(move, up);
  };

  /** 指標下的格子（拖曳選範圍） */
  const cellAt = (ev: PointerEvent, attr: "cell" | "row" | "col"): Pos | null => {
    const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>(
      attr === "cell" ? "[data-r]" : attr === "row" ? "[data-row]" : "[data-col]",
    );
    if (!el || !rootRef.current?.contains(el)) return null;
    if (attr === "row") return { r: Number(el.dataset.row), c: 0 };
    if (attr === "col") return { r: 0, c: Number(el.dataset.col) };
    return { r: Number(el.dataset.r), c: Number(el.dataset.c) };
  };

  const onCellDown = (e: ReactPointerEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-r]");
    if (!el) return;
    const at = { r: Number(el.dataset.r), c: Number(el.dataset.c) };
    if (e.button === 2) {
      // 右鍵按在選取範圍外：先選那一格
      const inside = at.r >= rect.r0 && at.r <= rect.r1 && at.c >= rect.c0 && at.c <= rect.c1;
      e.preventDefault();
      finish();
      if (!inside) select(at);
      return;
    }
    if (e.button !== 0) return;
    finish();
    const a = e.shiftKey ? sel.a : at;
    select(a, at);
    drag(e, (ev) => {
      const b = cellAt(ev, "cell");
      if (b) setSel({ a, b });
    });
  };

  const onColDown = (e: ReactPointerEvent, c: number) => {
    if (e.button !== 0) return;
    finish();
    const c0 = e.shiftKey ? sel.a.c : c;
    select({ r: 0, c: c0 }, { r: nRows - 1, c });
    drag(e, (ev) => {
      const b = cellAt(ev, "col");
      if (b) setSel({ a: { r: 0, c: c0 }, b: { r: nRows - 1, c: b.c } });
    });
  };

  const onRowDown = (e: ReactPointerEvent, r: number) => {
    if (e.button !== 0) return;
    finish();
    const r0 = e.shiftKey ? sel.a.r : r;
    select({ r: r0, c: 0 }, { r, c: nCols - 1 });
    drag(e, (ev) => {
      const b = cellAt(ev, "row");
      if (b) setSel({ a: { r: r0, c: 0 }, b: { r: b.r, c: nCols - 1 } });
    });
  };

  /** 角落的圓：拖曳增減欄、列（中點在指標左邊／上面的留著），點一下加一欄／一列 */
  const sizeDrag = (e: ReactPointerEvent, axis: "rows" | "cols" | "both") => {
    if (!geo) return;
    const { xs, ys } = geo;
    const W = xs[nCols];
    const H = ys[nRows];
    const colW = (W - xs[0]) / nCols;
    const rowH = ys[nRows] - ys[nRows - 1];
    const x0 = e.clientX;
    const y0 = e.clientY;
    const z = zoomOf(bodyRef.current!);
    let moved = false;
    let size = { rows: nRows, cols: nCols };
    const count = (edges: number[], n: number, at: number) => Array.from({ length: n }, (_x, i) => (edges[i] + edges[i + 1]) / 2).filter((m) => m < at).length;
    finish();
    drag(
      e,
      (ev) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        moved = true;
        const x = (ev.clientX - x0) / z + W;
        const y = (ev.clientY - y0) / z + H;
        const cols = axis === "rows" ? nCols : x > W ? nCols + Math.max(0, Math.round((x - W) / colW)) : count(xs, nCols, x);
        const rows = axis === "cols" ? nRows : y > H ? nRows + Math.max(0, Math.round((y - H) / rowH)) : count(ys, nRows, y);
        size = { rows: Math.max(1, rows), cols: Math.max(1, cols) };
        setGhost(size);
      },
      () => {
        setGhost(null);
        if (!moved && axis !== "both") size = axis === "cols" ? { rows: nRows, cols: nCols + 1 } : { rows: nRows + 1, cols: nCols };
        if (size.rows === nRows && size.cols === nCols) return focusInput();
        const lost =
          (size.rows < nRows && hasContent(d, { r0: size.rows, c0: 0, r1: nRows - 1, c1: nCols - 1 })) ||
          (size.cols < nCols && hasContent(d, { r0: 0, c0: size.cols, r1: nRows - 1, c1: nCols - 1 }));
        change(resizeTable(d, size.rows, size.cols));
        const dr = nRows - size.rows;
        const dc = nCols - size.cols;
        const parts = [dr > 0 && plural(dr, "row"), dc > 0 && plural(dc, "column")].filter(Boolean);
        if (parts.length) flash(`Removed ${parts.join(" and ")}${lost ? " with content" : ""} · Ctrl+Z to undo`);
      },
    );
  };

  /** 填滿控點（選取範圍右下角的小方塊）：往下或往右拖，放開時接著數列填 */
  const fillDrag = (e: ReactPointerEvent) => {
    if (!geo) return;
    const src = rect;
    const base = bodyRef.current!.getBoundingClientRect();
    const z = zoomOf(bodyRef.current!);
    const idx = (edges: number[], n: number, at: number) => {
      let i = 0;
      while (i < n - 1 && edges[i + 1] <= at) i++;
      return i;
    };
    let to: CellRect | null = null;
    finish();
    drag(
      e,
      (ev) => {
        const r = idx(geo.ys, nRows, (ev.clientY - base.top) / z);
        const c = idx(geo.xs, nCols, (ev.clientX - base.left) / z);
        const dr = r - src.r1;
        const dc = c - src.c1;
        to = dr <= 0 && dc <= 0 ? null : dr >= dc ? { ...src, r1: r } : { ...src, c1: c };
        setFillTo(to);
      },
      () => {
        setFillTo(null);
        if (!to) return focusInput();
        change(fillSeries(d, src, to), { r: to.r0, c: to.c0 }, { r: to.r1, c: to.c1 });
      },
    );
  };

  /** 欄名列、列號欄上的色條：拖過第一欄（列）的中點就是標題欄（列） */
  const headDrag = (e: ReactPointerEvent, k: "row" | "col") => {
    if (!geo) return;
    const base = bodyRef.current!.getBoundingClientRect();
    const z = zoomOf(bodyRef.current!);
    const mid = k === "row" ? (geo.ys[0] + geo.ys[1]) / 2 : (geo.xs[0] + geo.xs[1]) / 2;
    const cur = k === "row" ? d.header : !!d.headerCol;
    let on = cur;
    finish();
    drag(
      e,
      (ev) => {
        on = (k === "row" ? ev.clientY - base.top : ev.clientX - base.left) / z > mid;
        setLiveHead({ k, on });
      },
      () => {
        setLiveHead(null);
        if (on !== cur) change(k === "row" ? { ...d, header: on } : { ...d, headerCol: on || undefined });
        else focusInput();
      },
    );
  };

  /**
   * 欄名列上欄與欄之間的分隔：拖曳調整左邊那一欄的寬度（同 Excel、Numbers）。
   * 選了好幾整欄、拖的是其中一欄時，選取的欄都改成同樣的寬度。
   */
  const widthDrag = (e: ReactPointerEvent, c: number) => {
    if (!geo || e.button !== 0) return;
    const cur = Array.from({ length: nCols }, (_x, i) => geo.xs[i + 1] - geo.xs[i]);
    const z = zoomOf(bodyRef.current!);
    const x0 = e.clientX;
    const whole = rect.r0 === 0 && rect.r1 === nRows - 1 && c >= rect.c0 && c <= rect.c1;
    const span = whole ? { c0: rect.c0, n: rect.c1 - rect.c0 + 1 } : { c0: c, n: 1 };
    let next: TableData | null = null;
    finish();
    document.body.classList.add("tb-resizing");
    drag(
      e,
      (ev) => {
        const w = cur[c] + (ev.clientX - x0) / z;
        next = setColWidths(d, span.c0, Array(span.n).fill(w), cur);
        setLiveWidths(next.widths!);
      },
      () => {
        document.body.classList.remove("tb-resizing");
        setLiveWidths(null);
        if (next && next.widths!.join() !== (d.widths ?? cur).join()) change(next);
        else focusInput();
      },
    );
  };

  // ─── 鍵盤 ───────────────────────────────────────────────

  const move = (dr: number, dc: number, extend: boolean, jump: boolean) => {
    const from = extend ? sel.b : sel.a;
    const to = clampPos({
      r: jump ? (dr < 0 ? 0 : dr > 0 ? nRows - 1 : from.r) : from.r + dr,
      c: jump ? (dc < 0 ? 0 : dc > 0 ? nCols - 1 : from.c) : from.c + dc,
    });
    if (extend) setSel({ a: sel.a, b: to });
    else setSel({ a: to, b: to });
  };

  /** Tab：往右，最後一格再按新增一列（Numbers 也是這樣）；Shift＋Tab 往左 */
  const tab = (back: boolean) => {
    const { r, c } = sel.a;
    if (back) {
      if (c > 0) select({ r, c: c - 1 });
      else if (r > 0) select({ r: r - 1, c: nCols - 1 });
    } else if (c < nCols - 1) select({ r, c: c + 1 });
    else if (r < nRows - 1) select({ r: r + 1, c: 0 });
    else change(insertRows(d, nRows), { r: r + 1, c: 0 });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (edit) {
      if (e.key === "Escape") {
        e.preventDefault();
        if ((data.current.rows[edit.r]?.[edit.c] ?? "") !== edit.orig) emit(setCell(data.current, edit.r, edit.c, edit.orig));
        finish();
      } else if (e.key === "Enter" && (e.altKey || e.shiftKey) && !ctrl) {
        e.preventDefault();
        document.execCommand("insertText", false, "\n");
      } else if (e.key === "Enter" && !ctrl) {
        e.preventDefault();
        finish();
        select({ r: Math.min(nRows - 1, sel.a.r + 1), c: sel.a.c });
      } else if (e.key === "Tab") {
        e.preventDefault();
        finish();
        tab(e.shiftKey);
      }
      return;
    }
    const k = e.key;
    if (ctrl && !e.altKey) {
      const l = k.toLowerCase();
      if (l === "a") {
        e.preventDefault();
        setSel({ a: { r: 0, c: 0 }, b: { r: nRows - 1, c: nCols - 1 } });
      } else if (l === "d" || l === "r") {
        e.preventDefault();
        change(fillRange(d, rect, l === "d" ? "down" : "right"));
      }
      // Ctrl＋C／X／V 交給 copy／cut／paste 事件，Ctrl＋Z／Y 交給編輯器的復原
      if (!k.startsWith("Arrow")) return;
    }
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[k]) {
      e.preventDefault();
      move(arrows[k][0], arrows[k][1], e.shiftKey, ctrl);
    } else if (k === "Tab") {
      e.preventDefault();
      tab(e.shiftKey);
    } else if (k === "Enter") {
      e.preventDefault();
      select({ r: sel.a.r + (e.shiftKey ? -1 : 1), c: sel.a.c });
    } else if (k === "F2") {
      e.preventDefault();
      startEdit(true);
    } else if (k === "Delete" || k === "Backspace") {
      e.preventDefault();
      change(clearRange(d, rect));
    } else if (k === "Escape") {
      e.preventDefault();
      p.onLeave();
    }
  };

  /** 選取時打的字直接開始編輯（取代原本的內容）；輸入法組字中先打開輸入框，送出才寫回去 */
  const onInput = (el: HTMLTextAreaElement, composing: boolean) => {
    if (!editRef.current) startEdit(false);
    if (composing) return;
    const e = editRef.current!;
    if ((data.current.rows[e.r]?.[e.c] ?? "") !== el.value) emit(setCell(data.current, e.r, e.c, el.value));
  };

  const onCopy = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (edit) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", toTsv(d, rect));
    if (e.type === "cut") change(clearRange(d, rect));
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (edit) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    let cells = parseTsv(text);
    // 一格的內容貼到選取的範圍：每一格都貼
    if (cells.length === 1 && cells[0].length === 1) cells = Array.from({ length: rect.r1 - rect.r0 + 1 }, () => Array(rect.c1 - rect.c0 + 1).fill(cells[0][0]));
    const out = pasteCells(d, rect.r0, rect.c0, cells);
    change(out.data, { r: out.rect.r0, c: out.rect.c0 }, { r: out.rect.r1, c: out.rect.c1 });
    if (out.dropped) flash("Some cells didn’t fit: tables can have up to 1000 rows and 60 columns");
  };

  // ─── 畫面 ───────────────────────────────────────────────

  const headerRow = liveHead?.k === "row" ? liveHead.on : d.header;
  const headerCol = liveHead?.k === "col" ? liveHead.on : !!d.headerCol;
  const widths = liveWidths ?? d.widths;
  const box = (x: CellRect) =>
    geo ? { left: geo.xs[x.c0], top: geo.ys[x.r0], width: geo.xs[x.c1 + 1] - geo.xs[x.c0], height: geo.ys[x.r1 + 1] - geo.ys[x.r0] } : undefined;
  const cur = box({ r0: sel.a.r, c0: sel.a.c, r1: sel.a.r, c1: sel.a.c });
  const multi = rect.r0 !== rect.r1 || rect.c0 !== rect.c1;
  const W = geo ? geo.xs[nCols] : 0;
  const H = geo ? geo.ys[nRows] : 0;
  const X0 = geo ? geo.xs[0] : 0;
  const Y0 = geo ? geo.ys[0] : 0;
  const isAll = rect.r0 === 0 && rect.c0 === 0 && rect.r1 === all.r1 && rect.c1 === all.c1;

  return (
    <div
      className={`table-edit${fit.l ? " fit-l" : ""}${fit.r ? " fit-r" : ""}${fit.b ? " fit-b" : ""}`}
      ref={rootRef}
      tabIndex={-1}
      onBlur={(e) => {
        const related = e.relatedTarget as Element | null;
        if (related && rootRef.current?.contains(related)) return;
        finish();
        p.onBlur(rootRef.current!, related);
      }}
    >
      <div
        className="tb-body"
        ref={bodyRef}
        onMouseDown={(e) => {
          // 焦點留在輸入框（編輯中點輸入框本身才讓它放游標）
          if (e.target !== inputRef.current) e.preventDefault();
        }}
        onContextMenu={(e) => {
          if (e.target === inputRef.current && edit) return;
          e.preventDefault();
          if ((e.target as HTMLElement).closest("[data-r], [data-row], [data-col], .tb-all")) openMenu(e.clientX, e.clientY);
        }}
      >
        {geo && (
          <>
            <div className="tb-colbar" style={{ left: X0, width: W - X0, top: Y0 - 24 }}>
              {Array.from({ length: nCols }, (_x, c) => (
                <div
                  key={c}
                  data-col={c}
                  className={`tb-colh${c >= rect.c0 && c <= rect.c1 ? " on" : ""}`}
                  style={{ left: geo.xs[c] - X0, width: geo.xs[c + 1] - geo.xs[c] }}
                  onPointerDown={(e) => onColDown(e, c)}
                >
                  {colName(c)}
                </div>
              ))}
              {!d.md && Array.from({ length: nCols }, (_x, c) => (
                <span
                  key={c}
                  className="tb-colrs"
                  style={{ left: geo.xs[c + 1] - X0 - 3 }}
                  title="Drag to change the column width"
                  onPointerDown={(e) => widthDrag(e, c)}
                />
              ))}
              {!d.md && <span
                className={`tb-headh col${liveHead?.k === "col" ? " live" : ""}`}
                style={{ left: (headerCol ? geo.xs[1] : geo.xs[0]) - X0 - 2 }}
                title={`Header column: ${headerCol ? "on" : "off"} · drag to change`}
                onPointerDown={(e) => headDrag(e, "col")}
              />}
            </div>
            <div className="tb-rowbar" style={{ left: X0 - 28, top: Y0, height: H - Y0 }}>
              {d.rows.map((_r, r) => (
                <div
                  key={r}
                  data-row={r}
                  className={`tb-rowh${r >= rect.r0 && r <= rect.r1 ? " on" : ""}`}
                  style={{ top: geo.ys[r] - Y0, height: geo.ys[r + 1] - geo.ys[r] }}
                  onPointerDown={(e) => onRowDown(e, r)}
                >
                  {r + 1}
                </div>
              ))}
              {!d.md && <span
                className={`tb-headh row${liveHead?.k === "row" ? " live" : ""}`}
                style={{ top: (headerRow ? geo.ys[1] : geo.ys[0]) - Y0 - 2 }}
                title={`Header row: ${headerRow ? "on" : "off"} · drag to change`}
                onPointerDown={(e) => headDrag(e, "row")}
              />}
            </div>
            <button
              className={`tb-all${isAll ? " on" : ""}`}
              style={{ left: X0 - 28, top: Y0 - 25 }}
              title="Select the whole table"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                finish();
                select({ r: 0, c: 0 }, { r: nRows - 1, c: nCols - 1 });
              }}
            />
          </>
        )}
        <table ref={tableRef} onPointerDown={onCellDown} onDoubleClick={() => (finish(), startEdit(true), focusInput())}>
          {widths && (
            <colgroup>
              {Array.from({ length: nCols }, (_x, c) => (
                <col key={c} style={{ width: widths[c] ?? widths[widths.length - 1] }} />
              ))}
            </colgroup>
          )}
          <tbody>
            {d.rows.map((row, r) => (
              <tr key={r}>
                {row.map((v, c) => {
                  const hr = headerRow && r === 0;
                  const hc = !hr && headerCol && c === 0;
                  const Cell = hr || hc ? "th" : "td";
                  const shown = values?.[r]?.[c] ?? null;
                  return (
                    <Cell
                      key={c}
                      data-r={r}
                      data-c={c}
                      scope={hc ? "row" : undefined}
                      className={shown === null ? undefined : shown.startsWith("#") ? "tb-formula tb-err" : "tb-formula"}
                      title={shown === null ? undefined : v}
                      style={alignOf(c) ? { textAlign: alignOf(c) as Exclude<Align, ""> } : undefined}
                    >
                      {shown ?? v}
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {geo && multi && <div className="tb-sel" style={box(rect)} />}
        {geo && <div className="tb-cur" style={cur} />}
        {geo && fillTo && <div className="tb-fillto" style={box(fillTo)} />}
        {geo && !edit && (
          <span
            className="tb-fill"
            style={{ left: geo.xs[rect.c1 + 1] - 4, top: geo.ys[rect.r1 + 1] - 4 }}
            title="Drag down or right to fill (continues series like 1, 2, 3)"
            onPointerDown={fillDrag}
          />
        )}
        <textarea
          ref={inputRef}
          className={`tb-input${edit ? " editing" : ""}${(headerRow && sel.a.r === 0) || (headerCol && sel.a.c === 0) ? " head" : ""}`}
          style={cur ? { left: cur.left, top: cur.top, minWidth: cur.width, minHeight: cur.height, width: edit ? undefined : cur.width, height: edit ? undefined : cur.height } : undefined}
          rows={1}
          spellCheck={false}
          autoComplete="off"
          onKeyDown={onKeyDown}
          onInput={(e) => onInput(e.currentTarget, (e.nativeEvent as InputEvent).isComposing)}
          onCompositionStart={() => !editRef.current && startEdit(false)}
          onCompositionEnd={(e) => onInput(e.currentTarget, false)}
          onCopy={onCopy}
          onCut={onCopy}
          onPaste={onPaste}
        />
        {geo && ghost && (
          <div
            className="tb-ghost"
            style={{
              left: X0,
              top: Y0,
              width: (ghost.cols <= nCols ? geo.xs[ghost.cols] : W + ((ghost.cols - nCols) * (W - X0)) / nCols) - X0,
              height: (ghost.rows <= nRows ? geo.ys[ghost.rows] : H + (ghost.rows - nRows) * (geo.ys[nRows] - geo.ys[nRows - 1])) - Y0,
            }}
          >
            <span>
              {ghost.rows} × {ghost.cols}
            </span>
          </div>
        )}
        {geo && (
          <>
            <button className="tb-size col" style={{ left: W + 10, top: Y0 - 25 }} title="Drag to add or remove columns · click to add one" onPointerDown={(e) => sizeDrag(e, "cols")}>
              <HandleGlyph d="M4.5 2.5v7M7.5 2.5v7" />
            </button>
            <button className="tb-size row" style={{ left: X0 - 28, top: H + 10 }} title="Drag to add or remove rows · click to add one" onPointerDown={(e) => sizeDrag(e, "rows")}>
              <HandleGlyph d="M2.5 4.5h7M2.5 7.5h7" />
            </button>
            <button className="tb-size both" style={{ left: W + 10, top: H + 10 }} title="Drag to add or remove rows and columns" onPointerDown={(e) => sizeDrag(e, "both")}>
              <HandleGlyph d="M9 3v6H3" />
            </button>
            {note && (
              <div className="tb-note" style={{ left: W + 34, top: H + 8 }}>
                {note}
              </div>
            )}
          </>
        )}
      </div>
      {menu && <TableMenu {...menu} onClose={() => (setMenu(null), focusInput())} />}
    </div>
  );
});

/** 外層縮放（白板）：畫面上的寬度 ÷ CSS 寬度 */
function zoomOf(el: HTMLElement): number {
  const w = el.offsetWidth;
  return w ? el.getBoundingClientRect().width / w || 1 : 1;
}

/** `.table-edit` 四邊留給欄名列、列號欄、角落的圓的位置（px，和 editor.css 一致） */
const PAD = { t: 26, r: 34, b: 34, l: 30 };

/** 右鍵選單（樣子同 Excel 的 `.sv-pop`）；按下時不搶走輸入框的焦點 */
function TableMenu(props: { x: number; y: number; items: Item[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useMenuPosition(ref, props.x, props.y);
  usePopoverClose(ref, props.onClose);
  return createPortal(
    <div className="tb-menu editor-ui" ref={ref} style={pos} onMouseDown={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
      {props.items.map((it, i) =>
        it === "sep" ? (
          <div key={i} className="tb-menu-sep" />
        ) : (
          <button
            key={i}
            className={it.danger ? "danger" : ""}
            disabled={it.disabled}
            onClick={() => {
              props.onClose();
              it.onClick();
            }}
          >
            <span className="label">{it.label}</span>
            {it.hint && <span className="hint">{it.hint}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
