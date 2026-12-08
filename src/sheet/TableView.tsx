import { useMemo, useState } from "react";
import { GripIcon } from "../editor/icons";
import { isFormula, show, type Calc } from "./calc";
import type { ChartRefs } from "./chart";
import { LOOK_STYLE } from "./features";
import { useSheetZoom } from "./zoom";
import { colName, refsOf } from "./formula";
import {
  COL_W,
  key,
  mergeAt,
  MIN_COL_W,
  MIN_ROW_H,
  movesLines,
  nameHeight,
  norm,
  patchTable,
  renameTable,
  resizeTable,
  resolveTable,
  ROW_H,
  rowHeight,
  setRowHeights,
  titleCss,
  type Look,
  type Rect,
  type Sheet,
  type Table,
  type Workbook,
} from "./model";

/**
 * 畫布上的一個表格：名稱、欄名與列號（選取時）、格子、選取框、輸入框、填滿控點、改大小的控點。
 * 列高可以不一樣（`rowH`），篩選掉的列不畫（高度 0），所以位置一律用 `rowYs` 算。
 */

export type Pos = { r: number; c: number };
export type Sel = { k: "cells"; tid: string; a: Pos; b: Pos } | { k: "table"; tid: string } | { k: "chart"; cid: string } | null;
export type Edit = { tid: string; r: number; c: number; text: string; from: "cell" | "bar" };

const REF_COLORS = ["#2f7fd8", "#e0584f", "#34a36d", "#8a63d2", "#f0a030", "#2bb3b8"];

/** 表格上方：名稱（可以藏起來）＋欄名列的空間 */
export const BAR_H = 22;
export const headH = (t: Table) => nameHeight(t) + BAR_H;

export const colXs = (t: Table, widths = t.colW) => {
  const xs = [0];
  for (let c = 0; c < t.cols; c++) xs.push(xs[c] + (widths[c] ?? COL_W));
  return xs;
};

/** 每一列的上緣（長度 rows＋1，最後一個是總高）；藏起來的列高度 0 */
export function rowYs(t: Table, hidden?: Set<number>, live?: { rows: number[]; h: number } | null): number[] {
  const ys = [0];
  for (let r = 0; r < t.rows; r++) {
    const h = hidden?.has(r) ? 0 : live?.rows.includes(r) ? live.h : rowHeight(t, r);
    ys.push(ys[r] + h);
  }
  return ys;
}

export function TableView(props: {
  t: Table;
  sheet: Sheet;
  wb: Workbook;
  calc: Calc;
  dx: number;
  dy: number;
  hidden: Set<number>;
  looks: Map<string, Look>;
  /** 尋找的結果（這個表格的格子鍵）與目前那一個 */
  found: Set<string>;
  foundAt: string | null;
  objectSel: boolean;
  cells: { a: Pos; b: Pos } | null;
  edit: Edit | null;
  /** 任何地方正在編輯的公式（標出它參照到這個表格的格子） */
  refEdit: Edit | null;
  inputRef: React.RefObject<HTMLTextAreaElement | null> | null;
  onCellDown: (e: React.PointerEvent, t: Table, p: Pos) => void;
  onCellDouble: () => void;
  onMenu: (e: React.MouseEvent) => void;
  onSelect: (s: Sel) => void;
  onMove: (e: React.PointerEvent) => void;
  /** 白板上：點名稱是選取（像其他卡片），連按兩下才改名 */
  renameOnDouble?: boolean;
  onInput: (text: string, caret: number) => void;
  onCaret: (caret: number) => void;
  onCopy: (e: React.ClipboardEvent) => void;
  onCut: (e: React.ClipboardEvent) => void;
  onPaste: (e: React.ClipboardEvent) => void;
  onFill: (src: Rect, to: Rect) => void;
  run: (fn: (w: Workbook) => Workbook) => void;
  /** 狀態列的提示 */
  onNote?: (msg: string) => void;
  /** 拖曳選取的整列／整欄搬到別的位置（`to`＝放在原本第幾列／欄前面） */
  onMoveLines?: (axis: "row" | "col", from: number, n: number, to: number) => void;
  /** 正在編輯圖表的資料參照（Numbers 的 Edit Data References）：這個表格是圖表的資料來源 */
  chartRefs?: ChartRefsView | null;
}) {
  const { t, calc, cells, edit, hidden } = props;
  const [colW, setColW] = useState<number[] | null>(null);
  const [liveRows, setLiveRows] = useState<{ rows: number[]; h: number } | null>(null);
  /** 拖標題列、標題欄、表尾控點時的數量 */
  const [ghost, setGhost] = useState<{ rows: number; cols: number } | null>(null);
  const [liveHead, setLiveHead] = useState<{ k: HeadKind; n: number } | null>(null);
  const [fillTo, setFillTo] = useState<Rect | null>(null);
  const [naming, setNaming] = useState(false);
  /** 正在拖曳搬動的列／欄：放下的位置 */
  const [moving, setMoving] = useState<{ axis: "row" | "col"; from: number; n: number; to: number } | null>(null);
  // 藏起來的欄寬度 0
  const hidC = new Set(t.hideC ?? []);
  const widths = (colW ?? t.colW).map((w, i) => (hidC.has(i) ? 0 : w));
  const xs = colXs(t, widths);
  const ys = rowYs(t, hidden, liveRows);
  const W = xs[t.cols];
  const H = ys[t.rows];
  const rh = (r: number) => ys[r + 1] - ys[r];
  const active = !!cells || props.objectSel;
  const rect = cells ? norm(cells.a, cells.b) : null;
  // 選了整列／整欄（不是全部）：列號／欄名可以拖曳搬動
  const wholeRows = !!rect && rect.c0 === 0 && rect.c1 === t.cols - 1 && rect.r1 - rect.r0 + 1 < t.rows;
  const wholeCols = !!rect && rect.r0 === 0 && rect.r1 === t.rows - 1 && rect.c1 - rect.c0 + 1 < t.cols;
  // 名稱：照樣式畫、跟表格一樣寬（才能置中、靠右）；點一下直接改，拖曳搬動表格
  const nameH = nameHeight(t);
  const nameStyle = { ...titleCss(t.titleS), width: W, height: nameH - 2, lineHeight: `${nameH - 2}px` };
  const nameDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    props.onMove(e);
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointerup", up);
      // 選取表格會在下一個畫面把焦點交給畫布，排在它後面才打開輸入框
      if (!props.renameOnDouble && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) requestAnimationFrame(() => setNaming(true));
    };
    window.addEventListener("pointerup", up);
  };
  /** 欄名列在名稱上面：從格子上緣往上的距離 */
  const top = headH(t);
  const box = (r: Rect) => ({ left: xs[r.c0], top: ys[r.r0], width: xs[r.c1 + 1] - xs[r.c0], height: ys[r.r1 + 1] - ys[r.r0] });
  /** 一格（在合併範圍裡就是整個合併範圍） */
  const cellBox = (r: number, c: number) => box(mergeAt(t, r, c) ?? { r0: r, c0: c, r1: r, c1: c });

  // 拖控點時格子的標題、表尾底色跟著變
  const tv = liveHead ? { ...t, [liveHead.k]: liveHead.n } : t;
  const region = (r: number, c: number) =>
    r < tv.hr ? "h" : r >= t.rows - tv.fr ? "f" : c < tv.hc ? "hc" : t.banded && (r - tv.hr) % 2 === 1 ? "band" : "";

  const drag = (e: React.PointerEvent, move: (ev: PointerEvent) => void, up: (ev: PointerEvent) => void) => {
    e.preventDefault();
    e.stopPropagation();
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      up(ev);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };

  // 畫布縮放時：螢幕上移動的距離 ÷ zoom＝畫布座標
  const zoom = useSheetZoom();

  const resizeCol = (e: React.PointerEvent, c: number) => {
    const x0 = e.clientX;
    const w0 = t.colW[c];
    let out = t.colW;
    drag(
      e,
      (ev) => {
        out = t.colW.map((w, i) => (i === c ? Math.max(MIN_COL_W, Math.round(w0 + (ev.clientX - x0) / zoom)) : w));
        setColW(out);
      },
      () => {
        setColW(null);
        if (out !== t.colW) props.run((w) => patchTable(w, t.id, { colW: out }));
      },
    );
  };

  /** 拖列號下緣改列高；拖的列在選取裡就一起改 */
  const resizeRow = (e: React.PointerEvent, r: number) => {
    const y0 = e.clientY;
    const h0 = rowHeight(t, r);
    const rows = rect && r >= rect.r0 && r <= rect.r1 ? Array.from({ length: rect.r1 - rect.r0 + 1 }, (_x, i) => rect.r0 + i) : [r];
    let h = h0;
    drag(
      e,
      (ev) => {
        h = Math.max(MIN_ROW_H, Math.round(h0 + (ev.clientY - y0) / zoom));
        setLiveRows({ rows, h });
      },
      () => {
        setLiveRows(null);
        if (h !== h0) props.run((w) => setRowHeights(w, t.id, rows, h));
      },
    );
  };

  /**
   * 列號／欄名按下：在選取的整列（整欄）上按下是拖曳搬動（畫出放下的位置），沒拖就照舊選那一列（欄）；
   * 其他情況交給 `select`（選取）。
   */
  const lineDown = (e: React.PointerEvent, axis: "row" | "col", i: number, select: () => void) => {
    const whole = rect && (axis === "row" ? rect.c0 === 0 && rect.c1 === t.cols - 1 : rect.r0 === 0 && rect.r1 === t.rows - 1);
    const inSel = rect && (axis === "row" ? i >= rect.r0 && i <= rect.r1 : i >= rect.c0 && i <= rect.c1);
    if (e.button !== 0 || e.shiftKey || !props.onMoveLines || !whole || !inSel || !rect) return select();
    const from = axis === "row" ? rect.r0 : rect.c0;
    const n = axis === "row" ? rect.r1 - rect.r0 + 1 : rect.c1 - rect.c0 + 1;
    if (n >= (axis === "row" ? t.rows : t.cols)) return select();
    const grid = (e.currentTarget as HTMLElement).closest(".st")!.querySelector(".st-grid")!.getBoundingClientRect();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let to: number | null = null;
    // 指標位置 → 放在哪一列（欄）前面：越過一列的中線就算到它後面
    const gapAt = (p: number) => {
      const edges = axis === "row" ? ys : xs;
      const len = axis === "row" ? t.rows : t.cols;
      let g = 0;
      for (let k = 0; k < len; k++) if ((edges[k] + edges[k + 1]) / 2 < p) g = k + 1;
      return g;
    };
    drag(
      e,
      (ev) => {
        if (to === null && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        to = gapAt(axis === "row" ? (ev.clientY - grid.top) / zoom : (ev.clientX - grid.left) / zoom);
        setMoving({ axis, from, n, to });
      },
      () => {
        setMoving(null);
        if (to === null) return select();
        if (movesLines(from, n, to)) props.onMoveLines!(axis, from, n, to);
      },
    );
  };

  /** 指標位置 → 列（超出表格時用預設列高往外推） */
  const rowAt = (y: number) => {
    if (y >= H) return t.rows - 1 + Math.max(1, Math.round((y - H) / ROW_H + 0.5));
    let r = 0;
    while (r < t.rows - 1 && ys[r + 1] <= y) r++;
    return r;
  };
  const colAt = (x: number) => {
    if (x >= W) return t.cols - 1 + Math.max(1, Math.round((x - W) / COL_W + 0.5));
    let c = 0;
    while (c < t.cols - 1 && xs[c + 1] <= x) c++;
    return c;
  };

  /**
   * 表格角落的圓（參考 Numbers）：右上 ‖ 拖曳增減欄（右邊），左下 = 增減列（表尾上面），右下兩個一起；
   * ‖、= 點一下加一欄／一列。中點在指標左邊（上面）的欄（列）都留著；
   * 拿掉有內容的不跳確認視窗（WebView 裡可能被擋掉），提示可以復原。
   */
  const minRows = t.hr + t.fr + 1;
  const sizeDrag = (e: React.PointerEvent, axis: "rows" | "cols" | "both") => {
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    let size = { rows: t.rows, cols: t.cols };
    const count = (edges: number[], n: number, at: number) => Array.from({ length: n }, (_x, i) => (edges[i] + edges[i + 1]) / 2).filter((m) => m < at).length;
    drag(
      e,
      (ev) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        moved = true;
        // 從按下的地方算起（圓在表格外面一點，不能直接用指標位置）
        const x = (ev.clientX - x0) / zoom + W;
        const y = (ev.clientY - y0) / zoom + H;
        const cols = axis === "rows" ? t.cols : x > W ? t.cols + Math.max(0, Math.round((x - W) / COL_W)) : count(xs, t.cols, x);
        const rows = axis === "cols" ? t.rows : y > H ? t.rows + Math.max(0, Math.round((y - H) / ROW_H)) : count(ys, t.rows, y);
        size = { rows: Math.min(5000, Math.max(minRows, rows)), cols: Math.min(200, Math.max(1, cols)) };
        setGhost(size);
      },
      () => {
        setGhost(null);
        if (!moved && axis !== "both") size = axis === "cols" ? { rows: t.rows, cols: Math.min(200, t.cols + 1) } : { rows: Math.min(5000, t.rows + 1), cols: t.cols };
        if (size.rows === t.rows && size.cols === t.cols) return;
        const lost = Object.entries(t.cells).some(([k, v]) => {
          const [r, c] = k.split(",").map(Number);
          return v.v !== "" && ((r >= size.rows - t.fr && r < t.rows - t.fr) || c >= size.cols);
        });
        props.run((w) => resizeTable(w, t.id, size.rows, size.cols));
        const dr = t.rows - size.rows;
        const dc = t.cols - size.cols;
        const parts = [dr > 0 && `${dr} ${dr === 1 ? "row" : "rows"}`, dc > 0 && `${dc} ${dc === 1 ? "column" : "columns"}`].filter(Boolean);
        if (parts.length) props.onNote?.(`Removed ${parts.join(" and ")}${lost ? " with content" : ""} · Ctrl+Z to undo`);
      },
    );
  };

  /** 拖欄名列、列號欄兩端的控點：改標題欄、標題列、表尾列的數量（中點越過指標的欄／列算進去） */
  const headDrag = (e: React.PointerEvent, k: HeadKind) => {
    const grid = (e.currentTarget as HTMLElement).closest(".st")!.querySelector(".st-grid")!.getBoundingClientRect();
    const mids = (edges: number[], n: number) => Array.from({ length: n }, (_x, i) => (edges[i] + edges[i + 1]) / 2);
    let n = t[k];
    drag(
      e,
      (ev) => {
        const x = (ev.clientX - grid.left) / zoom;
        const y = (ev.clientY - grid.top) / zoom;
        n =
          k === "hc"
            ? Math.min(5, t.cols, mids(xs, t.cols).filter((m) => m < x).length)
            : k === "hr"
              ? Math.min(5, t.rows - t.fr, mids(ys, t.rows).filter((m) => m < y).length)
              : Math.min(5, t.rows - t.hr, mids(ys, t.rows).filter((m) => m > y).length);
        setLiveHead({ k, n });
      },
      () => {
        setLiveHead(null);
        if (n !== t[k]) props.run((w) => patchTable(w, t.id, { [k]: n }));
      },
    );
  };
  // 控點可以落在長條兩端的圓頭上（多出 8px）
  const clamp = (v: number, max: number) => Math.max(-HANDLE - 1, Math.min(max + 1, v - HANDLE / 2));

  /** 填滿控點：往下或往右拖，放開時接著數列填 */
  const fillDrag = (e: React.PointerEvent) => {
    if (!rect) return;
    const grid = (e.currentTarget as HTMLElement).closest(".st")!.querySelector(".st-grid")!.getBoundingClientRect();
    let to: Rect | null = null;
    drag(
      e,
      (ev) => {
        const r = Math.min(rowAt((ev.clientY - grid.top) / zoom), t.rows - 1);
        const c = Math.min(colAt((ev.clientX - grid.left) / zoom), t.cols - 1);
        const dr = r - rect.r1;
        const dc = c - rect.c1;
        to = dr <= 0 && dc <= 0 ? null : dr >= dc ? { ...rect, r1: r } : { ...rect, c1: c };
        setFillTo(to);
      },
      () => {
        setFillTo(null);
        if (to) props.onFill(rect, to);
      },
    );
  };

  // 公式參照的格子（編輯中）
  const refBoxes = useMemo(() => {
    const e = props.refEdit;
    if (!e || !isFormula(e.text)) return [];
    const home = props.wb.sheets.flatMap((s) => s.tables.map((x) => ({ s, x }))).find((p) => p.x.id === e.tid);
    if (!home) return [];
    return refsOf(e.text.slice(1))
      .map((r, i) => ({ ...r, color: REF_COLORS[i % REF_COLORS.length] }))
      .filter((r) => resolveTable(props.wb, home.s, home.x, r.a)?.table.id === t.id)
      .map((r) => {
        const c0 = Math.min(r.a.col, r.b.col);
        const c1 = Math.min(Math.max(r.a.col, r.b.col), t.cols - 1);
        const whole = r.a.row === null || r.b.row === null;
        const r0 = whole ? t.hr : Math.min(r.a.row!, r.b.row!);
        const r1 = whole ? t.rows - t.fr - 1 : Math.min(Math.max(r.a.row!, r.b.row!), t.rows - 1);
        return { c0, c1, r0, r1, color: r.color };
      })
      .filter((b) => b.c0 < t.cols && b.r0 < t.rows && b.r1 >= b.r0);
  }, [props.refEdit, props.wb, t]);

  // 編輯框的寬度照最長的那一行（格子裡可以換行）
  const editW = edit ? Math.min(600, Math.max(widths[edit.c] ?? COL_W, Math.max(...edit.text.split("\n").map((l) => l.length)) * 7.5 + 20)) : 0;
  const visible = Array.from({ length: t.rows }, (_x, r) => r).filter((r) => !hidden.has(r));
  const rowIdx = new Map(visible.map((r, i) => [r, i]));
  // 合併：左上角那格跨過整個範圍，其他格子不畫
  const covered = new Set<string>();
  for (const m of t.merges ?? []) for (let r = m.r0; r <= m.r1; r++) for (let c = m.c0; c <= m.c1; c++) if (r !== m.r0 || c !== m.c0) covered.add(key(r, c));
  const filtered = t.filterOn && t.filters.length > 0;

  return (
    <div
      className={`st theme-${t.theme}${active ? " active" : ""}${props.objectSel ? " object" : ""}`}
      style={{ left: t.x + props.dx, top: t.y + props.dy }}
      data-tid={t.id}
    >
      <div className="st-head" style={{ width: W, height: headH(t) }}>
        {!active && (
          <button className="st-grip" title="Drag to move the table · click to select it" onPointerDown={props.onMove}>
            <GripIcon />
          </button>
        )}
        {t.showName &&
          (naming ? (
            <input
              className="st-name-edit"
              style={nameStyle}
              autoFocus
              defaultValue={t.name}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                setNaming(false);
                props.run((w) => renameTable(w, t.id, e.target.value));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setNaming(false);
                e.stopPropagation();
              }}
            />
          ) : (
            <span
              className="st-name"
              style={nameStyle}
              onPointerDown={nameDown}
              onDoubleClick={props.renameOnDouble ? () => setNaming(true) : undefined}
              title={props.renameOnDouble ? "Drag to move the table · double-click to rename" : "Click to edit · drag to move the table"}
            >
              {t.name}
              {filtered && (
                <span className="st-filtered" title="Some rows are hidden by a filter · select a column and use Filter in the bar">
                  Filtered · {hidden.size} hidden
                </span>
              )}
            </span>
          ))}
      </div>
      <div
        className="st-body"
        onMouseDown={(e) => {
          // 焦點留在隱藏的輸入框（編輯中點輸入框本身才讓它放游標）
          if (!(e.target as HTMLElement).classList.contains("st-input")) e.preventDefault();
        }}
      >
        {active && (
          <>
            <div className="st-colbar" style={{ width: W, top: -top }}>
              {Array.from({ length: t.cols }, (_x, c) => (
                <div
                  key={c}
                  className={`st-colh${rect && c >= rect.c0 && c <= rect.c1 ? (wholeCols && props.onMoveLines ? " on grab" : " on") : ""}${t.filterOn && t.filters.some((f) => f.col === c) ? " filter" : ""}${hidC.has(c) ? " hid" : ""}${hidC.has(c + 1) ? " before-hid" : ""}`}
                  style={{ left: xs[c], width: widths[c] }}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).classList.contains("st-colrs")) return;
                    const a = e.shiftKey && cells ? { r: 0, c: cells.a.c } : { r: 0, c };
                    lineDown(e, "col", c, () => props.onSelect({ k: "cells", tid: t.id, a, b: { r: t.rows - 1, c } }));
                  }}
                >
                  {colName(c)}
                  <span className="st-colrs" onPointerDown={(e) => resizeCol(e, c)} />
                </div>
              ))}
              <span
                className={`st-headh col${liveHead?.k === "hc" ? " live" : ""}`}
                style={{ left: clamp(xs[tv.hc], W) }}
                title={`Header columns: ${tv.hc} · drag to change`}
                onPointerDown={(e) => headDrag(e, "hc")}
              />
            </div>
            <div className="st-rowbar" style={{ height: H }}>
              {visible.map((r) => (
                <div
                  key={r}
                  className={`st-rowh${rect && r >= rect.r0 && r <= rect.r1 ? (wholeRows && props.onMoveLines ? " on grab" : " on") : ""}`}
                  style={{ top: ys[r], height: rh(r) }}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).classList.contains("st-rowrs")) return;
                    lineDown(e, "row", r, () => props.onSelect({ k: "cells", tid: t.id, a: e.shiftKey && cells ? { r: cells.a.r, c: 0 } : { r, c: 0 }, b: { r, c: t.cols - 1 } }));
                  }}
                >
                  {r + 1}
                  <span className="st-rowrs" title="Drag to change the row height" onPointerDown={(e) => resizeRow(e, r)} />
                </div>
              ))}
              <span
                className={`st-headh row${liveHead?.k === "hr" ? " live" : ""}`}
                style={{ top: clamp(ys[tv.hr], H) }}
                title={`Header rows: ${tv.hr} · drag to change`}
                onPointerDown={(e) => headDrag(e, "hr")}
              />
              <span
                className={`st-headh row${liveHead?.k === "fr" ? " live" : ""}`}
                style={{ top: clamp(ys[t.rows - tv.fr], H) }}
                title={`Footer rows: ${tv.fr} · drag to change`}
                onPointerDown={(e) => headDrag(e, "fr")}
              />
            </div>
            <button className="st-all" style={{ top: -top - 1 }} title="Select the table · drag to move it" onPointerDown={props.onMove} />
            {t.showName && <span className="st-rowcap" style={{ top: -nameH, height: nameH - 12 }} onPointerDown={props.onMove} />}
          </>
        )}
        <div
          className="st-grid"
          style={{
            gridTemplateColumns: widths.map((w) => `${w}px`).join(" "),
            gridTemplateRows: visible.map((r) => `${rh(r)}px`).join(" "),
            width: W,
          }}
          onPointerDown={(e) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>("[data-r]");
            if (el) props.onCellDown(e, t, { r: Number(el.dataset.r), c: Number(el.dataset.c) });
          }}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest(".sc-check, [data-star]")) return;
            props.onCellDouble();
          }}
          onContextMenu={props.onMenu}
        >
          {visible.map((r) =>
            Array.from({ length: t.cols }, (_y, c) => {
              const k = key(r, c);
              if (covered.has(k)) return null;
              const cell = t.cells[k];
              const m = mergeAt(t, r, c);
              const rowSpan = m ? visible.filter((x) => x >= m.r0 && x <= m.r1).length : 1;
              const v = calc.value(t.id, r, c);
              const s = cell?.s;
              const sh = show(v, s);
              const look = props.looks.get(k);
              const ls = look ? LOOK_STYLE[look] : null;
              const deco = [s?.u && "underline", s?.st && "line-through"].filter(Boolean).join(" ");
              // 格子裡有換行（Alt＋Enter）：照行排，跟自動換行一樣用 flex 垂直對齊
              const multi = sh.text.includes("\n");
              const flow = s?.wrap || multi || (s?.va && s.va !== "middle");
              const style: React.CSSProperties = {
                gridRow: `${(rowIdx.get(r) ?? 0) + 1} / span ${Math.max(1, rowSpan)}`,
                gridColumn: `${c + 1} / span ${m ? m.c1 - m.c0 + 1 : 1}`,
                textAlign: sh.align,
                fontWeight: s?.b || ls?.bold ? 600 : undefined,
                fontStyle: s?.i ? "italic" : undefined,
                textDecoration: deco || undefined,
                color: ls?.color ?? s?.color,
                background: ls?.fill ?? s?.fill,
                fontSize: s?.fs,
                lineHeight: flow ? 1.3 : `${(m ? ys[m.r1 + 1] - ys[m.r0] : rh(r)) - 1}px`,
                boxShadow: s?.bd ? borderShadow(s.bd) : undefined,
                ...(flow
                  ? {
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: s?.va === "top" ? "flex-start" : s?.va === "bottom" ? "flex-end" : "center",
                      whiteSpace: s?.wrap ? (multi ? "pre-wrap" : "normal") : multi ? "pre" : undefined,
                      wordBreak: s?.wrap ? "break-word" : undefined,
                      paddingTop: 3,
                      paddingBottom: 3,
                    }
                  : {}),
              };
              const tip = sh.error ? `${sh.text}: ${sh.error}` : "";
              return (
                <div
                  key={k}
                  data-r={r}
                  data-c={c}
                  className={`sc ${region(r, c)}${sh.error ? " err" : ""}${sh.red ? " neg" : ""}${props.found.has(k) ? (props.foundAt === k ? " found now" : " found") : ""}${hidC.has(c) ? " hid" : ""}${sh.popup ? " popup" : ""}${sh.slider !== undefined || sh.stepper ? " ctl" : ""}`}
                  style={style}
                  title={tip || undefined}
                >
                  {sh.check !== undefined ? (
                    <span className={`sc-check${sh.check ? " on" : ""}`} />
                  ) : sh.stars !== undefined ? (
                    <span className="sc-stars">
                      {Array.from({ length: sh.starMax ?? 5 }, (_x, j) => j + 1).map((i) => (
                        <span key={i} data-star={i} className={i <= sh.stars! ? "on" : ""}>
                          ★
                        </span>
                      ))}
                    </span>
                  ) : sh.slider !== undefined ? (
                    <>
                      <span className="sc-slider" title="Drag to change">
                        <span className="sc-slider-fill" style={{ width: `${sh.slider * 100}%` }} />
                        <span className="sc-slider-knob" style={{ left: `${sh.slider * 100}%` }} />
                      </span>
                      <span className="sc-ctl-val">{sh.text}</span>
                    </>
                  ) : sh.stepper ? (
                    <>
                      <span className="sc-ctl-val grow">{sh.text}</span>
                      <span className="sc-steps">
                        <span data-step="-1" title="Decrease">
                          −
                        </span>
                        <span data-step="1" title="Increase">
                          +
                        </span>
                      </span>
                    </>
                  ) : sh.popup ? (
                    <>
                      <span className="sc-pop-text">{sh.text}</span>
                      <span className="sc-pop" title="Choose from the list">
                        ▾
                      </span>
                    </>
                  ) : (
                    sh.text
                  )}
                </div>
              );
            }),
          )}
        </div>
        {props.chartRefs && <ChartRefsLayer v={props.chartRefs} box={box} xs={xs} ys={ys} top={top} W={W} H={H} widths={widths} rows={visible} />}
        {refBoxes.map((b, i) => (
          <div key={i} className="st-refbox" style={{ ...box(b), borderColor: b.color, background: `${b.color}14` }} />
        ))}
        {rect && <div className="st-sel" style={box(rect)} />}
        {fillTo && <div className="st-fillto" style={box(fillTo)} />}
        {moving && (
          <>
            <div className="st-moving" style={moving.axis === "row" ? box({ r0: moving.from, r1: moving.from + moving.n - 1, c0: 0, c1: t.cols - 1 }) : box({ r0: 0, r1: t.rows - 1, c0: moving.from, c1: moving.from + moving.n - 1 })} />
            {movesLines(moving.from, moving.n, moving.to) && (
              <div className={`st-moveline ${moving.axis}`} style={moving.axis === "row" ? { top: ys[moving.to] - 1.5, left: 0, width: W } : { left: xs[moving.to] - 1.5, top: 0, height: H }} />
            )}
          </>
        )}
        {cells && <div className="st-cur" style={cellBox(cells.a.r, cells.a.c)} />}
        {rect && !edit && (
          <span
            className="st-fill"
            style={{ left: xs[rect.c1 + 1] - 4, top: ys[rect.r1 + 1] - 4 }}
            title="Drag down or right to fill (continues series like 1, 2, 3 or Jan, Feb)"
            onPointerDown={fillDrag}
          />
        )}
        {cells && props.inputRef && (
          // textarea：編輯時 Alt＋Enter 在格子裡換行（SheetView 的 onKey）；高度跟著行數長
          <textarea
            ref={props.inputRef}
            className={`st-input${edit ? " editing" : ""}`}
            rows={1}
            style={{
              left: xs[(edit ?? { c: cells.a.c }).c],
              top: ys[(edit ?? { r: cells.a.r }).r],
              width: Math.max(edit ? editW : 0, cellBox((edit ?? cells.a).r, (edit ?? cells.a).c).width),
              [edit ? "minHeight" : "height"]: Math.max(ROW_H, cellBox((edit ?? cells.a).r, (edit ?? cells.a).c).height),
              textAlign: edit ? "left" : undefined,
            }}
            value={edit ? edit.text : ""}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => props.onInput(e.target.value, e.target.selectionStart ?? e.target.value.length)}
            onSelect={(e) => props.onCaret(e.currentTarget.selectionStart ?? 0)}
            onCopy={props.onCopy}
            onCut={props.onCut}
            onPaste={props.onPaste}
          />
        )}
        {ghost && (
          <div
            className="st-ghost"
            style={{
              width: ghost.cols <= t.cols ? xs[ghost.cols] : W + (ghost.cols - t.cols) * COL_W,
              height: ghost.rows <= t.rows ? ys[ghost.rows] : H + (ghost.rows - t.rows) * ROW_H,
            }}
          >
            <span>
              {ghost.rows} × {ghost.cols}
            </span>
          </div>
        )}
        {active && (
          <>
            <button className="st-size col" style={{ left: W + 12, top: -top - 1 }} title="Drag to add or remove columns · click to add one" onPointerDown={(e) => sizeDrag(e, "cols")}>
              <HandleGlyph d="M4.5 2.5v7M7.5 2.5v7" />
            </button>
            <button className="st-size row" style={{ top: H + 12 }} title="Drag to add or remove rows · click to add one" onPointerDown={(e) => sizeDrag(e, "rows")}>
              <HandleGlyph d="M2.5 4.5h7M2.5 7.5h7" />
            </button>
            <button className="st-size both" style={{ left: W + 12, top: H + 12 }} title="Drag to add or remove rows and columns" onPointerDown={(e) => sizeDrag(e, "both")}>
              <HandleGlyph d="M9 3v6H3" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** 圖表的資料參照畫在表格上的樣子（`SheetView` 算好） */
export interface ChartRefsView {
  refs: ChartRefs;
  /** 每組數列的顏色（跟圖表一樣，照 `refs.series` 的順序） */
  colors: string[];
  /** 選了哪一組（點了圓點；Delete 拿掉） */
  line: number | null;
  /** 拖曳中：要加進來的格子、拖角落時的新範圍 */
  add: Rect | null;
  range: Rect | null;
  onDot: (line: number) => void;
  onCorner: (e: React.PointerEvent) => void;
}

/**
 * Numbers 的 Edit Data References：每組數列一塊（圖表的顏色），類別標籤是灰的；
 * 欄名列（一欄一組時）或列號欄（一列一組時）上每組一個圓點，點了選那一組；範圍右下角的控點拖曳改範圍。
 */
function ChartRefsLayer(props: { v: ChartRefsView; box: (r: Rect) => React.CSSProperties; xs: number[]; ys: number[]; top: number; W: number; H: number; widths: number[]; rows: number[] }) {
  const { v, box, xs, ys } = props;
  const range = v.range ?? v.refs.range;
  const col = v.refs.axis === "col";
  const lines = new Set(v.refs.series.map((s) => s.line));
  return (
    <>
      {/* 欄名列、列號欄（只是看的；數列那一邊的欄名換成圓點，像 Numbers 的參照標籤） */}
      <div className="st-colbar st-refbar" style={{ width: props.W, top: -props.top }}>
        {props.widths.map((w, c) => (
          <div key={c} className="st-colh" style={{ left: xs[c], width: w }}>
            {col && lines.has(c) && !v.range ? "" : w ? colName(c) : ""}
          </div>
        ))}
      </div>
      <div className="st-rowbar st-refbar" style={{ height: props.H }}>
        {props.rows.map((r) => (
          <div key={r} className="st-rowh" style={{ top: ys[r], height: ys[r + 1] - ys[r] }}>
            {!col && lines.has(r) && !v.range ? "" : r + 1}
          </div>
        ))}
      </div>
      {!v.range && v.refs.cats && <div className="st-chartref cats" style={box(v.refs.cats)} />}
      {!v.range &&
        v.refs.series.map((s, i) => {
          const color = v.colors[i % v.colors.length];
          return <div key={s.line} className={`st-chartref${v.line === s.line ? " on" : ""}`} style={{ ...box(s.rect), ["--ref" as string]: color }} />;
        })}
      {v.range && <div className="st-chartref range" style={box(range)} />}
      {v.add && <div className="st-chartref add" style={box(v.add)} />}
      {!v.range &&
        v.refs.series.map((s, i) => {
          const color = v.colors[i % v.colors.length];
          const at = col ? { left: (xs[s.line] + xs[s.line + 1]) / 2, top: -props.top + 8 } : { left: -19, top: (ys[s.line] + ys[s.line + 1]) / 2 };
          return (
            <button
              key={s.line}
              className={`st-refdot${v.line === s.line ? " on" : ""}`}
              style={{ ...at, ["--ref" as string]: color }}
              title={`${col ? "Column" : "Row"} ${col ? colName(s.line) : s.line + 1} · click to select this series, then press Delete to remove it`}
              aria-label={`Series in ${col ? "column" : "row"} ${col ? colName(s.line) : s.line + 1}`}
              aria-pressed={v.line === s.line}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                v.onDot(s.line);
              }}
            />
          );
        })}
      <span
        className="st-refcorner"
        style={{ left: xs[range.c1 + 1], top: ys[range.r1 + 1] }}
        title="Drag to change the chart's cells"
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          v.onCorner(e);
        }}
      />
    </>
  );
}

type HeadKind = "hr" | "hc" | "fr";
/** 標題、表尾控點的粗細 */
const HANDLE = 6;

/** 角落圓裡的小圖（‖、=、右下角） */
function HandleGlyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

/** 框線（格子存的 t、r、b、l）畫成內陰影，不會改變格子大小 */
function borderShadow(bd: string): string {
  const w = "1.5px";
  const col = "var(--sc-border)";
  const parts: string[] = [];
  if (bd.includes("t")) parts.push(`inset 0 ${w} 0 0 ${col}`);
  if (bd.includes("b")) parts.push(`inset 0 -${w} 0 0 ${col}`);
  if (bd.includes("l")) parts.push(`inset ${w} 0 0 0 ${col}`);
  if (bd.includes("r")) parts.push(`inset -${w} 0 0 0 ${col}`);
  return parts.join(", ");
}
