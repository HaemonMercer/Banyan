import { emptyHistory, remember, type UndoHistory } from "../ui/undo";
import { trackPointer } from "../ui/track";
import { useFlash } from "../ui/useFlash";
import { errorMessage } from "../util/basics";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CellStyleBar, type BarMenu, type BarPanel, type TablePatch } from "../desk/TableStyleBar";
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  CloseIcon,
  CopyIcon,
  FormulaIcon,
  ImportIcon,
  PlusIcon,
  SendIcon,
  TableIcon,
  TrashIcon,
} from "../editor/icons";
import { ColorPill, MenuItem, Section, Seg, SegBtn, TBtn, TMenu, Toolbar, ZoomMenu } from "../desk/DocChrome";
import { ChartView, type ChartText } from "./ChartView";
import { ChartOptions, chartBarMenus, chartPartMenus } from "./ChartMenu";
import { addChartCells, baseKind, CHART_GROUPS, CHART_LABEL, chartColors, chartData, chartRange, chartRefs, isTextPart, legendCell, partLabel, plotBy, removeChartSeries, removePart, type ChartPart } from "./chart";
import { FormatOptions, formatBarMenus } from "./FormatMenu";
import { fitRows } from "./rowFit";
import { Calc, isFormula, numberOf, show, sortKey } from "./calc";
import { autofill, findAll, hiddenRows, replaceIn, ruleLooks, type Hit } from "./features";
import { cellName, colName, generalNumber, refText, type Ref } from "./formula";
import { addImported } from "./importer";
import { IMPORT_ACCEPT, importTables, readSpreadsheet } from "./formats";
import { ColumnFilters, FindBar, FN_ARGS, fnMatches, fnPrefix, FnList, HighlightRules, type FindState } from "./Panels";
import { colXs, headH, rowYs, TableView, type ChartRefsView, type Edit, type Pos, type Sel } from "./TableView";
import {
  addChart,
  addSheet,
  addTable,
  duplicateSheet,
  duplicateTable,
  clearRange,
  deleteCols,
  deleteRows,
  fill,
  growToMerges,
  insertCols,
  insertRows,
  key,
  mergeAt,
  mergeCells,
  norm,
  parseWorkbook,
  pasteGrid,
  patchChart,
  patchTable,
  removeChart,
  removeSheet,
  removeDuplicates,
  removeTable,
  resizeTable,
  renameSheet,
  renameTable,
  setBorders,
  setCell,
  barMode,
  formatTarget,
  styleSelection,
  moveLines,
  setHidden,
  setRowHeights,
  rowHeight,
  ROW_H,
  MIN_ROW_H,
  COL_W,
  MIN_COL_W,
  sortBody,
  styleRange,
  unmergeCells,
  BORDERS,
  type BorderMode,
  type Chart,
  type ChartType,
  type Rect,
  type Style,
  type Table,
  type TitleStyle,
  TITLE_FS,
  type Workbook,
  TEXT_COLORS,
} from "./model";
import { alignBounds, measureBetween, snapMove, snapResizeGrid, type Guide, type Measure, type Rect as Box } from "../align/align";
import { AlignOverlay } from "../align/AlignMarks";
import { clampZoom, useWheelZoom } from "../desk/wheelZoom";
import { SheetZoom } from "./zoom";
import { parseTsv, quoteTsv } from "../editor/table";
import "./sheet.css";
// 樣式列的設定面板用 Dock 的 Section／Field 樣式（白板上的表格不一定載入過 Desk）
import "../desk/desk.css";
import { toast } from "../ui/dialogs";
import { docHistoryKey, useDocCommands, useDocZoom, useKeptRef, zoomStep } from "../desk/docOps";
import { beginGesture, endGesture, sameGesture } from "../ui/gesture";
import { NumField } from "../ui/NumField";
import { usePopoverClose } from "../ui/popover";

/**
 * 試算表的畫面（參考 Numbers）：上方工具列與公式列、工作表分頁；中間畫布上自由擺放表格與圖表；
 * 右邊「Format」面板（格子的資料格式與文字、表格的標題列與樣式、圖表）。
 *
 * - 選取：點格子、拖曳或 Shift＋點選範圍；點欄名／列號選整欄／整列；點表格名稱選整個表格（可以拖曳搬動）。
 * - 打字直接取代格子內容（一個隱藏的輸入框一直拿著焦點，輸入法也能用）；雙擊或 F2 編輯原本的內容。
 *   編輯公式時點別的格子（或拖一個範圍）插入參照，別的表格會加上「Table 2::」。
 * - 複製貼上用 Tab 分隔的文字（和 Excel、Numbers 互通）；在這裡複製的保留公式與樣式。
 * - Ctrl＋Z／Y 復原、重做（這份文件自己的歷史）；Ctrl＋B／I／U、Ctrl＋D／R 填滿。
 */

type MenuItem = { label: string; hint?: string; onClick: () => void; disabled?: boolean; danger?: boolean } | "sep";

/** 限制在 lo～hi，並去掉浮點的尾巴（0.1 + 0.2） */
const clampTo = (v: number, lo: number, hi: number) => Number(Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), v)).toFixed(10));
/** 工具列 Formula 的常用函式 */
const QUICK_FNS = [
  ["SUM", "Sum"],
  ["AVERAGE", "Average"],
  ["MIN", "Minimum"],
  ["MAX", "Maximum"],
  ["COUNT", "Count"],
  ["PRODUCT", "Product"],
] as const;
/** 工具列 Table 的樣式 */
const TABLE_PRESETS = [
  ["basic", "Basic", "Header row and column"],
  ["header", "Header Row", "A list with column names"],
  ["footer", "With Totals", "Header, rows and a footer row"],
  ["plain", "Plain", "Just cells"],
] as const;

/** 最後選取（或看著）的表格：Dock 的「CSV」匯出這一個 */
let lastTable: string | null = null;
export const activeTableId = () => lastTable;

/** 這裡複製的格子（貼回 Banyan 時保留公式與樣式） */
let clip: { tsv: string; cells: { v: string; s?: Style }[][]; from: Pos } | null = null;

const tableW = (t: Table) => colXs(t)[t.cols];
const NO_LOOKS = new Map<string, never>();
const NO_KEYS = new Set<string>();

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_x, i) => a + i);


const clampPos = (t: Table, p: Pos): Pos => ({ r: Math.max(0, Math.min(t.rows - 1, p.r)), c: Math.max(0, Math.min(t.cols - 1, p.c)) });

/** 公式編輯中，游標前面是運算子、括號、逗號（可以插入參照） */
const refSpot = (text: string, caret: number) => text.startsWith("=") && /[=(+\-*/^&,:<>;]\s*$/.test(text.slice(0, caret));

/**
 * 白板上的表格（`SheetView` 的 `board`）：只有畫布（沒有工具列、工作表分頁、公式列、狀態列；設定在樣式列的面板），
 * 大小剛好包住表格與圖表，跟著白板縮放。
 */
export interface SheetBoard {
  /** 白板的縮放（外面的 transform）：拖曳的距離要再除以它 */
  scale: number;
  /** 改成新的值（不是 0）就選取第一格並拿到焦點（新增的表格、選取卡片時按 Enter） */
  focus?: number;
  /** 畫布的大小（含邊距）改變：白板照它調整卡片大小 */
  onSize?: (w: number, h: number) => void;
  /** 沒有在編輯時按 Esc：離開表格（回到白板） */
  onExit?: () => void;
  /** 拖表格的名稱、握把：搬的是白板上的卡片（表格在畫布裡的位置不動） */
  onGrab?: (e: React.PointerEvent) => void;
}

/** 白板上的表格畫布四周的邊距：很小，像一張圖片；欄名列、列號欄與增減列欄的控點畫在外面（overflow 看得到） */
export const BOARD_SHEET_PAD = 4;

export function SheetView(props: {
  /** Dock 文件的 id：復原歷史、縮放跟著文件（`desk/docOps.ts`）；白板上的表格沒有 */
  docId?: string;
  json: string;
  onModify: (fn: (wb: Workbook) => Workbook) => void;
  /** 選取的列變成白板上的便利貼 */
  onSendNotes?: (texts: string[]) => void;
  /** 放在白板上（只有畫布） */
  board?: SheetBoard;
}) {
  const board = props.board;
  const wb = useMemo(() => parseWorkbook(props.json), [props.json]);
  const calc = useMemo(() => new Calc(wb), [wb]);
  const [sheetId, setSheetId] = useState(wb.sheets[0].id);
  const sheet = wb.sheets.find((s) => s.id === sheetId) ?? wb.sheets[0];
  // 篩選掉的列、條件式醒目提示（每個版本算一次）
  const hiddenOf = useMemo(
    () =>
      new Map(
        sheet.tables.map((t) => {
          const h = hiddenRows(t, calc);
          for (const r of t.hideR ?? []) h.add(r);
          return [t.id, h];
        }),
      ),
    [sheet, calc],
  );
  const looksOf = useMemo(() => new Map(sheet.tables.map((t) => [t.id, ruleLooks(t, calc)])), [sheet, calc]);
  const NONE = useMemo(() => new Set<number>(), []);
  const ysOf = (t: Table) => rowYs(t, hiddenOf.get(t.id));
  const tableH = (t: Table) => ysOf(t)[t.rows];
  const [sel, setSel] = useState<Sel>(() => {
    const t = wb.sheets[0].tables[0];
    // 白板上的表格一開始不選（不然每張表格都出現欄名列；要選由 focus 決定）
    if (board) return null;
    return t ? { k: "cells", tid: t.id, a: { r: 0, c: 0 }, b: { r: 0, c: 0 } } : null;
  });
  const [edit, setEditState] = useState<Edit | null>(null);
  const editRef = useRef<Edit | null>(null);
  const setEdit = (e: Edit | null) => {
    editRef.current = e;
    setEditState(e);
  };
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const hist = useKeptRef<UndoHistory<Workbook>>(props.docId && docHistoryKey(props.docId, "sheet"), emptyHistory);
  // 格子上的輸入框與公式列都是 textarea：格子裡可以 Alt＋Enter 換行，換行不會被 input 拿掉
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const barRef = useRef<HTMLTextAreaElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  /** 畫布的縮放（Ctrl＋滾輪；只改畫面）：sv-paper 用 transform 縮放，拖曳的距離要除以它 */
  const [zoom, setZoom] = useDocZoom(board ? undefined : props.docId);
  // 白板上：Ctrl＋滾輪縮放的是白板
  useWheelZoom(canvasRef, zoom, setZoom, () => canvasRef.current?.querySelector<HTMLElement>(".sv-paper") ?? null, !board);
  /** 螢幕上的距離換成畫布座標要除以的值（自己的縮放 × 白板的縮放） */
  const pz = zoom * (board?.scale ?? 1);
  const caret = useRef(0);
  /** 拖曳插入參照：插入的位置與原本的文字 */
  const refDrag = useRef<{ start: number; text: string; tid: string; a: Pos } | null>(null);

  // 用 ref 拿最新的 onModify：modify、commit 不隨每次重畫改變（卸載時才存編輯中的內容）
  const onModifyRef = useRef(props.onModify);
  onModifyRef.current = props.onModify;
  const modify = useCallback(
    (fn: (w: Workbook) => Workbook) =>
      onModifyRef.current((w) => {
        // 自動換行：內容、欄寬、字級改了，列高不夠就加高（同 Excel）
        const changed = fn(w);
        const next = changed === w ? w : fitRows(changed, w);
        // 拖數字欄（`NumField`）一次拖曳只記一筆
        if (next !== w && !sameGesture(hist.current)) remember(hist.current, w);
        return next;
      }),
    [],
  );
  const undo = () => {
    const prev = hist.current.past.pop();
    if (!prev) return;
    props.onModify((w) => {
      hist.current.future.push(w);
      return prev;
    });
  };
  const redo = () => {
    const next = hist.current.future.pop();
    if (!next) return;
    props.onModify((w) => {
      hist.current.past.push(w);
      return next;
    });
  };

  const tableOf = (tid: string) => sheet.tables.find((t) => t.id === tid) ?? null;
  // 選取的表格被刪掉、換了工作表：清掉
  const selTable = sel && sel.k !== "chart" ? tableOf(sel.tid) : null;
  const selChart = sel?.k === "chart" ? (sheet.charts.find((c) => c.id === sel.cid) ?? null) : null;
  // 匯出 CSV 用：最後選的表格（沒有就是這張工作表的第一個）
  lastTable = selTable?.id ?? sheet.tables[0]?.id ?? lastTable;
  const cells = sel?.k === "cells" && selTable ? { ...sel, a: clampPos(selTable, sel.a), b: clampPos(selTable, sel.b) } : null;
  const rect: Rect | null = cells && selTable ? growToMerges(selTable, norm(cells.a, cells.b)) : null;

  /*
   * 編輯圖表的資料參照（Numbers 的 Edit Data References）：表格上每組數列一塊顏色、欄名（列號）上一個圓點；
   * 拖過格子＝加進圖表、點圓點＋Delete＝拿掉那組、拖右下角控點改範圍，下方的列是 Plot Columns／Rows as Series 與 Done。
   * 只在選著那張圖表時有效（選了別的就結束）。
   */
  const [dataEdit, setDataEdit] = useState<{ cid: string; line: number | null } | null>(null);
  /** 拖曳中：要加進來的格子（`add`）或拖角落的新範圍（`range`） */
  const [refDragBox, setRefDragBox] = useState<{ add: Rect | null; range: Rect | null } | null>(null);
  const deChart = dataEdit && selChart?.id === dataEdit.cid ? selChart : null;
  /** 選了圖上的哪一部分（像 Numbers：選了圖表再點一下） */
  const selPart = sel?.k === "chart" && selChart ? (sel.part ?? null) : null;
  /** 在圖上直接改的字（標題、軸的名稱、圖例的一項） */
  const [chartEdit, setChartEdit] = useState<{ cid: string; what: ChartText } | null>(null);
  useEffect(() => {
    if (chartEdit && !(sel?.k === "chart" && sel.cid === chartEdit.cid)) setChartEdit(null);
  }, [chartEdit, sel]);
  const deTable = deChart ? tableOf(deChart.table) : null;
  useEffect(() => {
    if (dataEdit && !deChart) setDataEdit(null);
  }, [dataEdit, deChart]);

  // 馬上給焦點（點完立刻打字也收得到），畫完再給一次（輸入框剛出現的時候）
  const focusInput = () => {
    inputRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };
  // 圖上改字的輸入框剛拿到焦點（連按兩下：第一下選取排了這個、第二下打開輸入框）就不搶
  const focusCanvas = () =>
    requestAnimationFrame(() => {
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".sc-edit")) return;
      canvasRef.current?.focus({ preventScroll: true });
    });

  /* ─── 編輯 ─── */

  const commit = useCallback(() => {
    const e = editRef.current;
    if (!e) return;
    setEdit(null);
    refDrag.current = null;
    const t = wbRef.current.sheets.flatMap((s) => s.tables).find((x) => x.id === e.tid);
    if (!t) return;
    const old = t.cells[key(e.r, e.c)]?.v ?? "";
    if (e.text === old) return;
    // 有換行的內容列高不夠會在 modify 裡自動加高（rowFit.ts）
    modify((w) => setCell(w, e.tid, e.r, e.c, e.text.trim() === "=" ? "" : e.text));
  }, [modify]);
  const wbRef = useRef(wb);
  wbRef.current = wb;

  const startEdit = (text?: string, from: Edit["from"] = "cell") => {
    if (!cells || !selTable) return;
    const raw = selTable.cells[key(cells.a.r, cells.a.c)]?.v ?? "";
    const t = text ?? raw;
    setEdit({ tid: cells.tid, r: cells.a.r, c: cells.a.c, text: t, from });
    caret.current = t.length;
    if (from === "cell")
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(t.length, t.length);
      });
  };

  // 換工作表、文件卸載前把編輯中的內容存起來
  useEffect(() => () => commit(), [commit]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const root = canvasRef.current?.closest(".sv");
      // 白板上的格子樣式列（portal 到白板）也算在表格裡
      if (root && !root.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".sv-pop, .sv-cellbar")) {
        commit();
        // 白板上：點到表格外面就取消選取（欄名列、列號欄收起來）
        if (boardRef.current) setSel(null);
      }
    };
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, [commit]);
  const boardRef = useRef(board);
  boardRef.current = board;
  // 白板上：選了格子之後輸入框一定拿到焦點（白板會搶焦點，focusInput 的那一幀輸入框可能還沒畫出來）
  useEffect(() => {
    if (!board || sel?.k !== "cells") return;
    const el = inputRef.current;
    if (el && document.activeElement !== el) el.focus({ preventScroll: true });
  }, [sel, board]);
  // 白板上新增的表格、按 Enter：選取第一格，直接可以打字
  const focusSig = board?.focus ?? 0;
  useEffect(() => {
    const t = focusSig ? wbRef.current.sheets.find((x) => x.id === sheetId)?.tables[0] : undefined;
    if (!t) return;
    setSel({ k: "cells", tid: t.id, a: { r: 0, c: 0 }, b: { r: 0, c: 0 } });
    focusInput();
  }, [focusSig]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (s: Sel) => {
    setSel(s);
    if (s?.k === "cells") focusInput();
    else focusCanvas();
  };

  const startDataEdit = (cid: string) => {
    commit();
    setSel({ k: "chart", cid });
    setDataEdit({ cid, line: null });
    focusCanvas();
    flash("Drag over cells to add them to the chart · click a series dot, then press Delete to remove it · Done or Esc to finish");
  };
  const endDataEdit = () => {
    setDataEdit(null);
    setRefDragBox(null);
    focusCanvas();
  };

  /* ─── 圖上的各部分：選取、改字、拿掉 ─── */

  const selectPart = (cid: string, part: ChartPart | null) => select({ k: "chart", cid, ...(part ? { part } : {}) });
  /** 開始在圖上改字：還沒有名稱的軸先放預設的名稱（像 Numbers 勾了 Axis Name 出現「Value Axis」） */
  const startChartEdit = (ch: Chart, what: ChartText) => {
    if (what === "xtitle" && !ch.xTitle) run((w) => patchChart(w, ch.id, { xTitle: baseKind(ch.type) === "scatter" ? "X Values" : "Category Axis" }));
    if (what === "ytitle" && !ch.yTitle) run((w) => patchChart(w, ch.id, { yTitle: "Value Axis" }));
    setSel({ k: "chart", cid: ch.id, part: what.startsWith("legend") ? "legend" : (what as ChartPart) });
    setChartEdit({ cid: ch.id, what });
  };
  /** 改好（null＝取消）：標題、軸的名稱改圖表；圖例的一項改表格裡那一格 */
  const finishChartEdit = (ch: Chart, what: ChartText, text: string | null) => {
    setChartEdit(null);
    focusCanvas();
    if (text === null) return;
    const v = text.trim();
    if (what === "title") {
      if (v !== ch.title) run((w) => patchChart(w, ch.id, { title: v }));
      if (!v) setSel({ k: "chart", cid: ch.id });
    } else if (what === "xtitle" || what === "ytitle") {
      const k = what === "xtitle" ? "xTitle" : "yTitle";
      if (v !== (ch[k] ?? "")) run((w) => patchChart(w, ch.id, { [k]: v || undefined }));
      if (!v) setSel({ k: "chart", cid: ch.id });
    } else {
      const t = tableOf(ch.table);
      const at = t && legendCell(ch, chartRefs(ch, t, calc), Number(what.slice(6)));
      if (t && at) run((w) => setCell(w, t.id, at.r, at.c, v));
    }
  };
  /** 選了某一部分按 Delete：拿掉、藏起來或不畫那組數列 */
  const removeChartPart = (ch: Chart, part: ChartPart) => {
    const t = tableOf(ch.table);
    const patch = removePart(ch, part, t ? chartRefs(ch, t, calc) : null);
    if (!patch) {
      flash(part.startsWith("s") ? "A chart needs at least one series — a slice can't be left out on its own" : "Nothing to remove");
      return;
    }
    run((w) => patchChart(w, ch.id, patch));
    setSel({ k: "chart", cid: ch.id });
  };
  /** 編輯資料參照時在格子上按下：拖過的格子加進圖表（只能是圖表的那個表格） */
  const refCellDown = (e: React.PointerEvent, t: Table, p: Pos) => {
    if (!deChart) return;
    e.preventDefault();
    if (t.id !== deChart.table) {
      flash(`This chart's data comes from ${deTable?.name ?? "another table"} · pick cells there`);
      return;
    }
    const ch = deChart;
    let box: Rect = { r0: p.r, c0: p.c, r1: p.r, c1: p.c };
    setRefDragBox({ add: box, range: null });
    const move = (ev: PointerEvent) => {
      const hit = cellAt(ev.clientX, ev.clientY, t.id);
      if (!hit) return;
      box = norm(p, hit.p);
      setRefDragBox({ add: box, range: null });
    };
    const up = () => {
      setRefDragBox(null);
      run((w) => patchChart(w, ch.id, addChartCells(ch, box)));
      setDataEdit({ cid: ch.id, line: null });
      focusCanvas();
    };
    trackPointer(move, up);
  };
  /** 拖範圍右下角的控點：左上角不動 */
  const refCornerDown = () => {
    if (!deChart || !deTable) return;
    const ch = deChart;
    const tid = deTable.id;
    let r: Rect = { r0: ch.r0, c0: ch.c0, r1: ch.r1, c1: ch.c1 };
    setRefDragBox({ add: null, range: r });
    const move = (ev: PointerEvent) => {
      const hit = cellAt(ev.clientX, ev.clientY, tid);
      if (!hit) return;
      r = norm({ r: ch.r0, c: ch.c0 }, hit.p);
      setRefDragBox({ add: null, range: r });
    };
    const up = () => {
      setRefDragBox(null);
      if (r.r0 !== ch.r0 || r.c0 !== ch.c0 || r.r1 !== ch.r1 || r.c1 !== ch.c1) run((w) => patchChart(w, ch.id, chartRange(ch, r)));
      focusCanvas();
    };
    trackPointer(move, up);
  };
  const refsView: ChartRefsView | null =
    deChart && deTable
      ? {
          refs: chartRefs(deChart, deTable, calc),
          colors: chartColors(deChart.palette),
          line: dataEdit?.line ?? null,
          add: refDragBox?.add ?? null,
          range: refDragBox?.range ?? null,
          onDot: (line) => {
            setDataEdit({ cid: deChart.id, line: dataEdit?.line === line ? null : line });
            focusCanvas();
          },
          onCorner: refCornerDown,
        }
      : null;

  /** 編輯公式時插入參照（從 tid 表格的 a 到 b） */
  const insertRef = (tid: string, a: Pos, b: Pos) => {
    const e = editRef.current;
    const d = refDrag.current;
    if (!e || !d) return;
    const t = tableOf(tid);
    if (!t) return;
    const here = tableOf(e.tid);
    const q = tid === e.tid ? {} : here && sheet.tables.includes(t) ? { table: t.name } : { table: t.name };
    const r = norm(a, b);
    const one: Ref = { ...q, col: r.c0, row: r.r0, absC: false, absR: false };
    const txt = r.r0 === r.r1 && r.c0 === r.c1 ? refText(one) : `${refText(one)}:${refText({ col: r.c1, row: r.r1, absC: false, absR: false })}`;
    const text = d.text.slice(0, d.start) + txt + d.text.slice(d.start);
    setEdit({ ...e, text });
    const pos = d.start + txt.length;
    caret.current = pos;
    requestAnimationFrame(() => {
      const el = e.from === "bar" ? barRef.current : inputRef.current;
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(pos, pos);
      caret.current = pos;
    });
  };

  /* ─── 指標：格子 ─── */

  const cellAt = (x: number, y: number, tid?: string): { tid: string; p: Pos } | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-r]");
    const root = el?.closest<HTMLElement>("[data-tid]");
    if (!el || !root || (tid && root.dataset.tid !== tid)) return null;
    return { tid: root.dataset.tid!, p: { r: Number(el.dataset.r), c: Number(el.dataset.c) } };
  };

  const onCellDown = (e: React.PointerEvent, t: Table, p: Pos) => {
    if (deChart) {
      if (e.button === 0) refCellDown(e, t, p);
      return;
    }
    if (e.button === 2) {
      if (!(cells?.tid === t.id && rect && p.r >= rect.r0 && p.r <= rect.r1 && p.c >= rect.c0 && p.c <= rect.c1)) {
        commit();
        setSel({ k: "cells", tid: t.id, a: p, b: p });
      }
      return;
    }
    if (e.button !== 0) return;
    const ed = editRef.current;
    if (ed && !(ed.tid === t.id && ed.r === p.r && ed.c === p.c) && refSpot(ed.text, caret.current)) {
      // 公式裡插入參照，拖曳變成範圍
      e.preventDefault();
      refDrag.current = { start: caret.current, text: ed.text, tid: t.id, a: p };
      insertRef(t.id, p, p);
      const move = (ev: PointerEvent) => {
        const hit = cellAt(ev.clientX, ev.clientY, t.id);
        if (hit) insertRef(t.id, p, hit.p);
      };
      const up = () => {
        refDrag.current = null;
      };
      trackPointer(move, up);
      return;
    }
    if (ed && ed.tid === t.id && ed.r === p.r && ed.c === p.c) return;
    commit();
    const target = e.target as HTMLElement;
    const cell = t.cells[key(p.r, p.c)];
    // 勾選格、星等：點了直接改
    if (target.closest(".sc-check") && !isFormula(cell?.v)) {
      const on = show(calc.value(t.id, p.r, p.c), cell?.s).check;
      modify((w) => setCell(w, t.id, p.r, p.c, on ? "FALSE" : "TRUE"));
    }
    // 步進器：− ＋ 照間距改，不超出最小、最大
    const stepBtn = target.closest<HTMLElement>("[data-step]");
    if (stepBtn && !isFormula(cell?.v)) {
      const s = cell?.s;
      const now = numberOf(calc.value(t.id, p.r, p.c)) ?? s?.lo ?? 0;
      const next = clampTo(now + (s?.step ?? 1) * Number(stepBtn.dataset.step), s?.lo ?? 0, s?.hi ?? 100);
      if (next !== now) modify((w) => setCell(w, t.id, p.r, p.c, String(next)));
    }
    // 滑桿：按下就跳到那裡，拖著改（整次拖曳一個復原點）
    const slider = target.closest<HTMLElement>(".sc-slider");
    if (slider && !isFormula(cell?.v)) {
      e.preventDefault();
      const s = cell?.s;
      const lo = s?.lo ?? 0;
      const hi = s?.hi ?? 100;
      const step = s?.step ?? 1;
      const box = slider.getBoundingClientRect();
      const at = (x: number) => clampTo(lo + Math.round((((x - box.left) / box.width) * (hi - lo)) / step) * step, lo, hi);
      let last = numberOf(calc.value(t.id, p.r, p.c));
      const set = (x: number) => {
        const v = at(x);
        if (v === last) return;
        last = v;
        modify((w) => setCell(w, t.id, p.r, p.c, String(v)));
      };
      beginGesture();
      set(e.clientX);
      select({ k: "cells", tid: t.id, a: p, b: p });
      const move = (ev: PointerEvent) => set(ev.clientX);
      trackPointer(move, endGesture);
      return;
    }
    const star = target.closest<HTMLElement>("[data-star]");
    if (star && !isFormula(cell?.v)) {
      const n = Number(star.dataset.star);
      const cur = show(calc.value(t.id, p.r, p.c), cell?.s).stars;
      modify((w) => setCell(w, t.id, p.r, p.c, String(cur === n ? 0 : n)));
    }
    const a = e.shiftKey && cells?.tid === t.id ? cells.a : p;
    select({ k: "cells", tid: t.id, a, b: p });
    if (target.closest(".sc-pop") && cell?.s?.opts?.length) {
      e.preventDefault();
      openPopup(t, p, target.getBoundingClientRect());
      return;
    }
    const move = (ev: PointerEvent) => {
      const hit = cellAt(ev.clientX, ev.clientY, t.id);
      if (hit) setSel({ k: "cells", tid: t.id, a, b: hit.p });
    };
    const up = () => {
    };
    trackPointer(move, up);
  };

  /** 下拉選單的選項（像 Excel 的資料驗證清單） */
  const openPopup = (t: Table, p: Pos, at: DOMRect) => {
    const s = t.cells[key(p.r, p.c)]?.s;
    if (!s?.opts?.length) return;
    const cur = t.cells[key(p.r, p.c)]?.v ?? "";
    setMenu({
      x: at.left,
      y: at.bottom,
      items: [
        ...s.opts.map((o) => ({ label: o, hint: o === cur ? "✓" : undefined, onClick: () => run((w) => setCell(w, t.id, p.r, p.c, o)) })),
        "sep" as const,
        { label: "Clear", onClick: () => run((w) => setCell(w, t.id, p.r, p.c, "")) },
      ],
    });
  };

  /* ─── 鍵盤 ─── */

  const moveSel = (dr: number, dc: number, extend: boolean, jump = false) => {
    if (!cells || !selTable) return;
    const from = extend ? cells.b : cells.a;
    const hidden = hiddenOf.get(selTable.id) ?? NONE;
    let to = jump
      ? clampPos(selTable, { r: dr ? (dr > 0 ? selTable.rows - 1 : 0) : from.r, c: dc ? (dc > 0 ? selTable.cols - 1 : 0) : from.c })
      : clampPos(selTable, { r: from.r + dr, c: from.c + dc });
    // 篩選掉的列跳過：一般往同一個方向找，跳到邊緣（Ctrl）時往回找
    if (to.r !== from.r && hidden.has(to.r)) {
      const dir = (dr > 0 ? 1 : -1) * (jump ? -1 : 1);
      while (hidden.has(to.r) && to.r + dir >= 0 && to.r + dir < selTable.rows) to = { ...to, r: to.r + dir };
      if (hidden.has(to.r)) return;
    }
    // 藏起來的欄跳過
    const hidC = new Set(selTable.hideC ?? []);
    if (dc && hidC.has(to.c)) {
      const dir = dc > 0 ? 1 : -1;
      while (hidC.has(to.c) && to.c + dir >= 0 && to.c + dir < selTable.cols) to = { ...to, c: to.c + dir };
      if (hidC.has(to.c)) return;
    }
    // 落在合併格子裡：換成它的左上角；本來就在這個合併格子裡就跳出去
    if (!extend) {
      const m = mergeAt(selTable, to.r, to.c);
      const here = mergeAt(selTable, from.r, from.c);
      if (m && m === here) {
        const next = clampPos(selTable, { r: dr > 0 ? m.r1 + 1 : dr < 0 ? m.r0 - 1 : from.r, c: dc > 0 ? m.c1 + 1 : dc < 0 ? m.c0 - 1 : from.c });
        const m2 = mergeAt(selTable, next.r, next.c);
        to = m2 ? { r: m2.r0, c: m2.c0 } : next;
      } else if (m) to = { r: m.r0, c: m.c0 };
    }
    setSel(extend ? { ...cells, b: to } : { ...cells, a: to, b: to });
  };

  const run = (fn: (w: Workbook) => Workbook) => modify(fn);

  const toggleStyle = (k: "b" | "i" | "u") => {
    if (!cells || !rect || !selTable) return;
    const on = !!selTable.cells[key(cells.a.r, cells.a.c)]?.s?.[k];
    run((w) => styleRange(w, cells.tid, rect, { [k]: !on }));
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    const lower = k.toLowerCase();
    const ed = editRef.current;
    if (ed) {
      // 函式自動完成的清單開著：上下選、Tab／Enter 插入、Esc 關掉
      if (ac) {
        if (k === "ArrowDown" || k === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          setAcIndex((i) => (i + (k === "ArrowDown" ? 1 : -1) + ac.items.length) % ac.items.length);
          return;
        }
        if (k === "Tab" || k === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          pickFn(ac.items[Math.min(acIndex, ac.items.length - 1)]);
          return;
        }
        if (k === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setAcOff(ed.text);
          return;
        }
      }
      // Alt＋Enter：格子裡換行（同 Excel；Numbers 是 Option＋Enter）
      if (k === "Enter" && e.altKey && !ctrl) {
        e.preventDefault();
        e.stopPropagation();
        document.execCommand("insertText", false, "\n");
        return;
      }
      if (k === "Enter" || k === "Tab") {
        e.preventDefault();
        commit();
        if (ed.from === "bar") focusInput();
        if (k === "Enter") moveSel(e.shiftKey ? -1 : 1, 0, false);
        else moveSel(0, e.shiftKey ? -1 : 1, false);
      } else if (k === "Escape") {
        e.preventDefault();
        setEdit(null);
        focusInput();
      }
      e.stopPropagation();
      return;
    }
    if (ctrl && lower === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (ctrl && lower === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if (ctrl && (lower === "f" || lower === "h")) {
      e.preventDefault();
      openFind(lower === "h");
      return;
    }
    if (deChart && deTable) {
      // 編輯資料參照：Delete 拿掉選的那組數列（不是刪圖表），Esc／Enter 結束
      if (k === "Delete" || k === "Backspace") {
        e.preventDefault();
        const line = dataEdit?.line;
        if (line === null || line === undefined) flash("Click a series dot first, then press Delete to remove that series");
        else {
          const patch = removeChartSeries(deChart, chartRefs(deChart, deTable, calc), line);
          if (!patch) flash("A chart needs at least one series");
          else {
            run((w) => patchChart(w, deChart.id, patch));
            setDataEdit({ cid: deChart.id, line: null });
          }
        }
      } else if (k === "Escape" || k === "Enter") {
        e.preventDefault();
        endDataEdit();
      }
      return;
    }
    if (sel?.k === "chart" && selChart && selPart) {
      if (k === "Delete" || k === "Backspace") {
        e.preventDefault();
        removeChartPart(selChart, selPart);
      } else if (k === "Escape") {
        e.preventDefault();
        setSel({ k: "chart", cid: selChart.id });
      } else if ((k === "Enter" || k === "F2") && isTextPart(selPart)) {
        e.preventDefault();
        startChartEdit(selChart, selPart);
      }
      return;
    }
    if (sel?.k === "chart" || sel?.k === "table") {
      if (k === "Delete" || k === "Backspace") {
        e.preventDefault();
        if (sel.k === "chart") run((w) => removeChart(w, sel.cid));
        else deleteTable(sel.tid);
        setSel(null);
      } else if (k === "Escape") setSel(null);
      return;
    }
    if (!cells || !rect || !selTable) return;
    const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[k]) {
      e.preventDefault();
      moveSel(arrows[k][0], arrows[k][1], e.shiftKey, ctrl);
    } else if (k === "Tab") {
      e.preventDefault();
      moveSel(0, e.shiftKey ? -1 : 1, false);
    } else if (k === "Enter") {
      e.preventDefault();
      moveSel(e.shiftKey ? -1 : 1, 0, false);
    } else if (k === "F2") {
      e.preventDefault();
      startEdit();
    } else if (k === "Delete" || k === "Backspace") {
      e.preventDefault();
      run((w) => clearRange(w, cells.tid, rect));
    } else if (k === "Escape") {
      // 白板上只選一格時按 Esc：離開表格
      if (board && cells.a.r === cells.b.r && cells.a.c === cells.b.c) {
        setSel(null);
        board.onExit?.();
      } else setSel({ ...cells, b: cells.a });
    } else if (ctrl && lower === "a") {
      e.preventDefault();
      setSel({ ...cells, a: { r: 0, c: 0 }, b: { r: selTable.rows - 1, c: selTable.cols - 1 } });
    } else if (ctrl && (k === ";" || k === ":")) {
      // 像 Excel、Google 試算表：Ctrl＋; 今天的日期、Ctrl＋Shift＋; 現在的時間
      e.preventDefault();
      const d = new Date();
      const pad = (x: number) => String(x).padStart(2, "0");
      const text = e.shiftKey ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      run((w) => setCell(w, cells.tid, cells.a.r, cells.a.c, text));
    } else if (ctrl && (k === "-" || k === "_")) {
      // 像 Excel 的 Ctrl＋−：選了整列就刪列、選了整欄就刪欄
      e.preventDefault();
      const wholeRows = rect.c0 === 0 && rect.c1 === selTable.cols - 1;
      const wholeCols = rect.r0 === 0 && rect.r1 === selTable.rows - 1;
      if (wholeRows && !wholeCols) removeRows(selTable, rect.r0, rect.r1 - rect.r0 + 1);
      else if (wholeCols && !wholeRows) removeCols(selTable, rect.c0, rect.c1 - rect.c0 + 1);
      else flash("Select whole rows (click a row number) or whole columns (click a column letter), then press Ctrl+− to delete them");
    } else if (ctrl && k === "5") {
      e.preventDefault();
      const on = !!selTable.cells[key(cells.a.r, cells.a.c)]?.s?.st;
      run((w) => styleRange(w, cells.tid, rect, { st: !on }));
    } else if (e.altKey && k === "ArrowDown") {
      e.preventDefault();
      const el = canvasRef.current?.querySelector<HTMLElement>(`[data-tid="${cells.tid}"] [data-r="${cells.a.r}"][data-c="${cells.a.c}"]`);
      if (el) openPopup(selTable, cells.a, el.getBoundingClientRect());
    } else if (ctrl && (lower === "b" || lower === "i" || lower === "u")) {
      e.preventDefault();
      toggleStyle(lower as "b" | "i" | "u");
    } else if (ctrl && lower === "d") {
      e.preventDefault();
      run((w) => fill(w, cells.tid, rect, "down"));
    } else if (ctrl && lower === "r") {
      e.preventDefault();
      run((w) => fill(w, cells.tid, rect, "right"));
    } else if (k === " " && selTable.cells[key(cells.a.r, cells.a.c)]?.s?.fmt === "checkbox") {
      e.preventDefault();
      const on = show(calc.value(cells.tid, cells.a.r, cells.a.c), selTable.cells[key(cells.a.r, cells.a.c)]?.s).check;
      run((w) => setCell(w, cells.tid, cells.a.r, cells.a.c, on ? "FALSE" : "TRUE"));
    }
  };

  /* ─── 剪貼簿 ─── */

  const copyRange = (e: React.ClipboardEvent, cut: boolean) => {
    if (editRef.current || !cells || !rect || !selTable) return;
    e.preventDefault();
    const grid: { v: string; s?: Style }[][] = [];
    const lines: string[] = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      const row: { v: string; s?: Style }[] = [];
      const txt: string[] = [];
      for (let c = rect.c0; c <= rect.c1; c++) {
        const cell = selTable.cells[key(r, c)];
        row.push({ v: cell?.v ?? "", s: cell?.s });
        // 有 Tab、換行、引號的格子加引號（同 Excel），貼回來才是一格
        txt.push(quoteTsv(show(calc.value(selTable.id, r, c), cell?.s).text));
      }
      grid.push(row);
      lines.push(txt.join("\t"));
    }
    const tsv = lines.join("\n");
    e.clipboardData.setData("text/plain", tsv);
    clip = { tsv, cells: grid, from: { r: rect.r0, c: rect.c0 } };
    if (cut) run((w) => clearRange(w, cells.tid, rect, true));
  };

  const paste = (e: React.ClipboardEvent) => {
    if (editRef.current || !cells || !rect) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    const ours = clip && clip.tsv === text.replace(/\r\n/g, "\n") ? clip : null;
    // 引號裡的 Tab、換行是同一格的內容（Excel、Numbers 複製有換行的格子就是這樣）
    const grid = ours ? ours.cells : parseTsv(text).map((l) => l.map((v) => ({ v: v.trim() })));
    run((w) => pasteGrid(w, cells.tid, rect.r0, rect.c0, grid, ours?.from));
    setSel({ ...cells, a: { r: rect.r0, c: rect.c0 }, b: { r: rect.r0 + grid.length - 1, c: rect.c0 + Math.max(...grid.map((g) => g.length)) - 1 } });
  };

  /* ─── 表格與圖表 ─── */

  const bottom = Math.max(0, ...sheet.tables.map((t) => t.y + headH(t) + tableH(t)), ...sheet.charts.map((c) => c.y + c.h));
  const newTable = (preset: "basic" | "header" | "plain" | "footer") => {
    commit();
    const opts =
      preset === "plain" ? { hr: 0, hc: 0 } : preset === "header" ? { hr: 1, hc: 0 } : preset === "footer" ? { hr: 1, hc: 1, fr: 1, rows: 8 } : {};
    let id = "";
    run((w) => {
      const r = addTable(w, sheet.id, 40, bottom ? bottom + 64 : 40, opts);
      id = r.id;
      return r.wb;
    });
    if (id) select({ k: "cells", tid: id, a: { r: 0, c: 0 }, b: { r: 0, c: 0 } });
  };

  /** 刪除一律不問、給 Undo（DesignGuide 6.3）：復原歷史最上面還是這次刪除才復原，否則說明 */
  const undoable = (text: string, fn: (w: Workbook) => Workbook) => {
    let before: Workbook | null = null;
    run((w) => {
      before = w;
      return fn(w);
    });
    toast({
      text,
      action: {
        label: "Undo",
        run: () => (before && hist.current.past[hist.current.past.length - 1] === before ? undo() : void toast({ text: "Can't undo: the spreadsheet was edited since" })),
      },
    });
  };
  const deleteTable = (tid: string) => {
    const t = tableOf(tid);
    if (!t) return;
    undoable(`Deleted “${t.name}”`, (w) => removeTable(w, tid));
    setSel(null);
  };

  const newChart = (type: ChartType) => {
    if (!cells || !rect || !selTable) return;
    // 只選一格：用整個表格
    const r = rect.r0 === rect.r1 && rect.c0 === rect.c1 ? { r0: 0, c0: 0, r1: selTable.rows - 1, c1: selTable.cols - 1 } : rect;
    let id = "";
    run((w) => {
      const out = addChart(w, sheet.id, {
        type,
        title: selTable.name,
        // 放在表格下面（畫布往下長，比較容易看到）
        x: selTable.x,
        y: selTable.y + headH(selTable) + tableH(selTable) + 48,
        w: 440,
        h: 290,
        table: selTable.id,
        ...r,
        legend: true,
        byRow: false,
      });
      id = out.id;
      return out.wb;
    });
    if (id) {
      select({ k: "chart", cid: id });
      // 焦點給畫布：剛放的圖表馬上可以 Delete、Ctrl+Z（從工具列按的，焦點原本不在畫布上）
      canvasRef.current?.focus({ preventScroll: true });
    }
  };

  /* ─── 輔助對齊（和 Draw、白板共用 src/align）：搬表格與圖表、改圖表大小時吸到其他東西的邊、中線或等距，
   *     顯示距離；選取後按住 Alt 滑過別的表格或圖表量距離。拖曳時按住 Alt 暫時不吸附。 ─── */

  const [guides, setGuides] = useState<Guide[]>([]);
  const [measures, setMeasures] = useState<Measure[]>([]);
  const clearAlign = () => {
    setGuides([]);
    setMeasures([]);
  };
  /** 畫布上每個表格、圖表的外框 */
  const objRects = (): { id: string; r: Box }[] => [
    ...sheet.tables.map((t) => ({ id: t.id, r: { x: t.x, y: t.y, w: tableW(t), h: headH(t) + tableH(t) } })),
    ...sheet.charts.map((c) => ({ id: c.id, r: { x: c.x, y: c.y, w: c.w, h: c.h } })),
  ];
  const [altAt, setAltAt] = useState<{ x: number; y: number } | null>(null);
  const altRef = useRef(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Alt") altRef.current = true;
    };
    const off = () => {
      altRef.current = false;
      setAltAt(null);
    };
    const up = (e: KeyboardEvent) => e.key === "Alt" && off();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", off);
    };
  }, []);

  /** 搬動表格、圖表：拖曳中的位移（放開才寫入） */
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const startMove = (e: React.PointerEvent, id: string, at: { x: number; y: number }, onClick?: () => void) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    commit();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    const all = objRects();
    const box = all.find((o) => o.id === id)?.r ?? null;
    const others = all.filter((o) => o.id !== id).map((o) => o.r);
    let last = { dx: 0, dy: 0 };
    const move = (ev: PointerEvent) => {
      // 放開的事件沒收到（瀏覽器開始自己的拖曳、指標被取消）：按鍵已經沒按著就當作放開，不然會一直跟著滑鼠
      if (!ev.buttons) return up();
      let dx = (ev.clientX - x0) / pz;
      let dy = (ev.clientY - y0) / pz;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      // 吸到其他表格、圖表的邊、中線或等距，都沒有才對齊 8px 格線（Alt 暫時不吸附）
      if (box && !ev.altKey) {
        const r = snapMove(box, dx, dy, others, 6, 8);
        dx = r.dx;
        dy = r.dy;
        setGuides(r.guides);
        setMeasures(r.measures);
      } else clearAlign();
      last = { dx: Math.max(-at.x, dx), dy: Math.max(-at.y, dy) };
      setDrag({ id, ...last });
    };
    const up = () => {
      setDrag(null);
      clearAlign();
      if (!moved) return onClick?.();
      const x = Math.max(0, Math.round(at.x + last.dx));
      const y = Math.max(0, Math.round(at.y + last.dy));
      if (sheet.tables.some((t) => t.id === id)) run((w) => patchTable(w, id, { x, y }));
      else run((w) => patchChart(w, id, { x, y }));
    };
    trackPointer(move, up, { cancel: true });
  };

  const sortBy = (desc: boolean) => {
    if (!cells || !selTable) return;
    const c = cells.a.c;
    run((w) => sortBody(w, cells.tid, desc, (r) => sortKey(calc.value(cells.tid, r, c))));
  };

  const cellMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!cells || !rect || !selTable) return;
    const t = selTable;
    const nr = rect.r1 - rect.r0 + 1;
    const nc = rect.c1 - rect.c0 + 1;
    const rows = nr === 1 ? "Row" : `${nr} Rows`;
    const colsL = nc === 1 ? "Column" : `${nc} Columns`;
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: `Add ${rows} Above`, onClick: () => run((w) => insertRows(w, t.id, rect.r0, nr)) },
        { label: `Add ${rows} Below`, onClick: () => run((w) => insertRows(w, t.id, rect.r1 + 1, nr)) },
        { label: `Add ${colsL} Before`, onClick: () => run((w) => insertCols(w, t.id, rect.c0, nc)) },
        { label: `Add ${colsL} After`, onClick: () => run((w) => insertCols(w, t.id, rect.c1 + 1, nc)) },
        "sep",
        { label: `Delete ${rows}`, hint: "Ctrl+−", onClick: () => removeRows(t, rect.r0, nr), disabled: t.rows <= 1, danger: true },
        { label: `Delete ${colsL}`, onClick: () => removeCols(t, rect.c0, nc), disabled: t.cols <= 1, danger: true },
        "sep",
        { label: `Sort Ascending by Column ${colName(cells.a.c)}`, onClick: () => sortBy(false) },
        { label: `Sort Descending by Column ${colName(cells.a.c)}`, onClick: () => sortBy(true) },
        "sep",
        { label: "Fill Down", hint: "Ctrl+D", onClick: () => run((w) => fill(w, t.id, rect, "down")), disabled: nr < 2 },
        { label: "Fill Right", hint: "Ctrl+R", onClick: () => run((w) => fill(w, t.id, rect, "right")), disabled: nc < 2 },
        { label: "Clear Contents", hint: "Del", onClick: () => run((w) => clearRange(w, t.id, rect)) },
        { label: "Clear All (with Style)", onClick: () => run((w) => clearRange(w, t.id, rect, true)) },
        "sep",
        t.merges?.some((m) => m.r0 <= rect.r1 && rect.r0 <= m.r1 && m.c0 <= rect.c1 && rect.c0 <= m.c1)
          ? { label: "Unmerge Cells", onClick: () => run((w) => unmergeCells(w, t.id, rect)) }
          : { label: "Merge Cells", onClick: () => run((w) => mergeCells(w, t.id, rect)), disabled: nr === 1 && nc === 1 },
        t.cells[key(cells.a.r, cells.a.c)]?.s?.wrap
          ? { label: "Don't Wrap Text", onClick: () => run((w) => styleRange(w, t.id, rect, { wrap: false })) }
          : { label: "Wrap Text", onClick: () => run((w) => styleRange(w, t.id, rect, { wrap: true })) },
        { label: `Hide ${rows}`, onClick: () => run((w) => setHidden(w, t.id, "row", range(rect.r0, rect.r1), true)), disabled: nr >= t.rows },
        { label: `Hide ${colsL}`, onClick: () => run((w) => setHidden(w, t.id, "col", range(rect.c0, rect.c1), true)), disabled: nc >= t.cols },
        ...(t.hideR?.length || t.hideC?.length ? [{ label: "Unhide All Rows and Columns", onClick: () => run((w) => patchTable(w, t.id, { hideR: undefined, hideC: undefined })) }] : []),
      ],
    });
  };

  // 選取的格子捲進畫面（白板上的畫布不捲動）
  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el || !cells || !selTable || board) return;
    const xs = colXs(selTable);
    const ys = ysOf(selTable);
    const pad = 40;
    // 畫布座標 × zoom＝捲動區域裡的位置（sv-paper 外面的 40px 邊距不縮放）
    const left = (selTable.x + xs[cells.b.c]) * zoom + pad;
    const right = (selTable.x + xs[cells.b.c + 1]) * zoom + pad;
    const top = (selTable.y + headH(selTable) + ys[cells.b.r]) * zoom + pad;
    const bot = (selTable.y + headH(selTable) + ys[cells.b.r + 1]) * zoom + pad;
    if (left - 40 < el.scrollLeft) el.scrollLeft = Math.max(0, left - 40);
    else if (right + 20 > el.scrollLeft + el.clientWidth) el.scrollLeft = right + 20 - el.clientWidth;
    if (top - 40 < el.scrollTop) el.scrollTop = Math.max(0, top - 40);
    else if (bot + 20 > el.scrollTop + el.clientHeight) el.scrollTop = bot + 20 - el.clientHeight;
  }, [cells?.b.r, cells?.b.c, cells?.tid]); // eslint-disable-line react-hooks/exhaustive-deps

  // 選取的圖表捲進畫面
  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el || !selChart || board) return;
    const pad = 40;
    const { x: x0, y: y0, w: w0, h: h0 } = selChart;
    const [x, y, w, h] = [x0 * zoom, y0 * zoom, w0 * zoom, h0 * zoom];
    if (x + pad < el.scrollLeft || x + w + pad > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, x + pad - 40);
    if (y + pad < el.scrollTop || y + h + pad > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, y + pad - 40);
  }, [selChart?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ─── 公式列、狀態列 ─── */

  const activeRaw = cells && selTable ? (selTable.cells[key(cells.a.r, cells.a.c)]?.v ?? "") : "";
  const barValue = edit ? edit.text : activeRaw;

  const stats = useMemo(() => {
    if (!rect || !selTable || (rect.r0 === rect.r1 && rect.c0 === rect.c1)) return null;
    const xs: number[] = [];
    let count = 0;
    for (let r = rect.r0; r <= rect.r1; r++) {
      if (hiddenOf.get(selTable.id)?.has(r)) continue; // 篩選掉的列不算（像 Excel）
      for (let c = rect.c0; c <= rect.c1; c++) {
        const v = calc.value(selTable.id, r, c);
        if (v.t !== "empty") count++;
        const n = numberOf(v);
        if (n !== null && v.t === "n") xs.push(n);
      }
    }
    if (!xs.length) return { count };
    const sum = xs.reduce((a, b) => a + b, 0);
    return { count, sum, avg: sum / xs.length, min: Math.min(...xs), max: Math.max(...xs) };
  }, [rect?.r0, rect?.r1, rect?.c0, rect?.c1, selTable, calc, hiddenOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const sendRows = () => {
    if (!props.onSendNotes || !rect || !selTable) return;
    const t = selTable;
    const r0 = Math.max(rect.r0, t.hr);
    const r1 = Math.min(rect.r1, t.rows - t.fr - 1);
    const text = (r: number, c: number) => show(calc.value(t.id, r, c), t.cells[key(r, c)]?.s).text.trim();
    const notes: string[] = [];
    for (let r = r0; r <= r1; r++) {
      const vals = Array.from({ length: t.cols }, (_x, c) => text(r, c));
      if (!vals.some(Boolean)) continue;
      const [first, ...rest] = vals;
      const fields = rest
        .map((v, i) => [t.hr ? text(t.hr - 1, i + 1) : colName(i + 1), v] as const)
        .filter(([, v]) => v)
        .map(([k, v]) => `${k || colName(1)}: ${v}`);
      const title = `**${first || "Untitled"}**`;
      notes.push(fields.length ? `${title}\n\n${fields.join(" · ")}` : title);
    }
    if (notes.length) props.onSendNotes(notes);
  };

  // 選取後按住 Alt：量到滑過的表格或圖表
  const altMeasures = (() => {
    if (!altAt || drag || !sel) return [];
    const selId = sel.k === "chart" ? sel.cid : "tid" in sel ? sel.tid : null;
    const all = objRects();
    const box = alignBounds(all.filter((o) => o.id === selId).map((o) => o.r));
    if (!box) return [];
    const hit = all.find(
      (o) => o.id !== selId && altAt.x >= o.r.x && altAt.x <= o.r.x + o.r.w && altAt.y >= o.r.y && altAt.y <= o.r.y + o.r.h,
    );
    return hit ? measureBetween(box, hit.r) : [];
  })();
  // 白板上剛好包住表格與圖表；Excel 裡多留空白可以放新的東西
  const canvasW = board
    ? Math.max(120, ...sheet.tables.map((t) => t.x + tableW(t)), ...sheet.charts.map((c) => c.x + c.w))
    : Math.max(1400, ...sheet.tables.map((t) => t.x + tableW(t) + 400), ...sheet.charts.map((c) => c.x + c.w + 400));
  const canvasH = board ? Math.max(60, bottom) : Math.max(900, bottom + 400);
  const onSize = board?.onSize;
  useEffect(() => {
    onSize?.(Math.ceil(canvasW) + BOARD_SHEET_PAD * 2, Math.ceil(canvasH) + BOARD_SHEET_PAD * 2);
  }, [canvasW, canvasH, onSize]);


  /* ─── 函式自動完成 ─── */

  const [acIndex, setAcIndex] = useState(0);
  /** 按了 Esc 的那段文字（同一段文字不再跳出清單） */
  const [acOff, setAcOff] = useState<string | null>(null);
  const acPrefix = edit && edit.text !== acOff ? fnPrefix(edit.text, caret.current) : null;
  const acItems = acPrefix ? fnMatches(acPrefix).filter((n) => n !== acPrefix.toUpperCase() || fnMatches(acPrefix).length > 1) : [];
  const ac = acPrefix && acItems.length ? { prefix: acPrefix, items: acItems } : null;
  useEffect(() => setAcIndex(0), [acPrefix]);
  const pickFn = (name: string) => {
    const ed = editRef.current;
    if (!ed || !ac) return;
    const at = caret.current;
    const start = at - ac.prefix.length;
    const text = ed.text.slice(0, start) + name + "(" + ed.text.slice(at);
    // 游標位置記在區域變數：React 改 value 時的 select 事件會改 caret.current
    const pos = start + name.length + 1;
    caret.current = pos;
    setEdit({ ...ed, text });
    requestAnimationFrame(() => {
      const el = ed.from === "bar" ? barRef.current : inputRef.current;
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(pos, pos);
      caret.current = pos;
    });
  };
  const acAnchor = ac ? ((edit?.from === "bar" ? barRef.current : inputRef.current)?.getBoundingClientRect() ?? null) : null;

  /* ─── 尋找與取代 ─── */

  const [find, setFind] = useState<FindState | null>(null);
  const [findSeq, setFindSeq] = useState(0);
  const openFind = (replace: boolean) => {
    setFind((f) => ({ ...(f ?? { q: "", by: "", matchCase: false, whole: false, i: 0, replace: false }), replace: replace || !!f?.replace }));
    setFindSeq((n) => n + 1);
  };
  /** 符合寬度：表格與圖表最右邊（加一點邊）剛好放進畫面 */
  const fitZoom = () => {
    const el = canvasRef.current;
    const right = Math.max(400, ...sheet.tables.map((t) => t.x + tableW(t)), ...sheet.charts.map((c) => c.x + c.w)) + 40;
    return el ? clampZoom((el.clientWidth - 24) / right) : zoom;
  };
  /** 選了整列或整欄：Ctrl＋− 是刪除它們（像 Excel），不是縮小 */
  const wholeLines = !!(rect && selTable && ((rect.c0 === 0 && rect.c1 === selTable.cols - 1) || (rect.r0 === 0 && rect.r1 === selTable.rows - 1)));
  // 共同操作（`desk/docOps.ts`）：由 Dock 統一接、只給焦點所在的文件（白板上沒有 Dock，照舊由 onKey 處理 Ctrl＋F）
  useDocCommands({
    find: () => openFind(false),
    replace: () => openFind(true),
    zoomIn: () => setZoom(zoomStep(zoom, 1)),
    zoomOut: () => (wholeLines ? false : setZoom(zoomStep(zoom, -1))),
    zoomReset: () => setZoom(1),
    zoomFit: () => setZoom(fitZoom()),
  });
  const hits: Hit[] = useMemo(() => (find?.q ? findAll(sheet, calc, find.q, find) : []), [find, sheet, calc]);
  const hitAt = find && hits.length ? hits[Math.min(find.i, hits.length - 1)] : null;
  const foundOf = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const h of hits) {
      if (!m.has(h.tid)) m.set(h.tid, new Set());
      m.get(h.tid)!.add(key(h.r, h.c));
    }
    return m;
  }, [hits]);
  const showHit = (h: Hit | null) => h && setSel({ k: "cells", tid: h.tid, a: { r: h.r, c: h.c }, b: { r: h.r, c: h.c } });
  const stepFind = (d: 1 | -1) => {
    if (!find || !hits.length) return;
    const i = (Math.min(find.i, hits.length - 1) + d + hits.length) % hits.length;
    setFind({ ...find, i });
    showHit(hits[i]);
  };
  useEffect(() => {
    if (hitAt) showHit(hitAt);
  }, [find?.q, find?.matchCase, find?.whole]); // eslint-disable-line react-hooks/exhaustive-deps
  const replaceOne = () => {
    if (!find || !hitAt) return;
    let n = 0;
    run((w) => {
      const r = replaceIn(w, [hitAt], find.q, find.by, find);
      n = r.count;
      return r.wb;
    });
    if (!n) stepFind(1);
  };
  const replaceAll = () => {
    if (!find || !hits.length) return;
    let n = 0;
    run((w) => {
      const r = replaceIn(w, hits, find.q, find.by, find);
      n = r.count;
      return r.wb;
    });
    flash(n ? `Replaced ${n} ${n === 1 ? "cell" : "cells"}` : "Nothing to replace (formulas are left alone)");
  };

  /* ─── 匯入 ─── */

  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useFlash<string>(6000);
  const flash = (m: string) => setMsg(m);

  /** 刪掉列、欄（至少留一列一欄），選取移到還在的格子，狀態列提示可以復原 */
  const removeRows = (t: Table, at: number, n: number) => {
    const k = Math.min(n, t.rows - 1 - Math.max(0, at + n - t.rows));
    if (k <= 0) return flash("A table needs at least one row");
    run((w) => deleteRows(w, t.id, at, k));
    const r = Math.min(at, t.rows - k - 1);
    setSel({ k: "cells", tid: t.id, a: { r, c: cells?.a.c ?? 0 }, b: { r, c: cells?.a.c ?? 0 } });
    flash(`Deleted ${k} ${k === 1 ? "row" : "rows"} · Ctrl+Z to undo`);
    focusInput();
  };
  const removeCols = (t: Table, at: number, n: number) => {
    const k = Math.min(n, t.cols - 1 - Math.max(0, at + n - t.cols));
    if (k <= 0) return flash("A table needs at least one column");
    run((w) => deleteCols(w, t.id, at, k));
    const c = Math.min(at, t.cols - k - 1);
    setSel({ k: "cells", tid: t.id, a: { r: cells?.a.r ?? 0, c }, b: { r: cells?.a.r ?? 0, c } });
    flash(`Deleted ${k} ${k === 1 ? "column" : "columns"} · Ctrl+Z to undo`);
    focusInput();
  };
  // 匯入（`formats.ts`）：活頁簿（.xlsx、.xls、.ods）每張變成新的工作表；表格（CSV、JSON、HTML、Markdown）放在目前工作表最下面
  const importFile = async (f: File) => {
    commit();
    try {
      const got = await readSpreadsheet(f.name, new Uint8Array(await f.arrayBuffer()));
      if (got.kind === "workbook") {
        const sheets = got.sheets;
        if (!sheets.length) return flash(`No sheets found in ${f.name}`);
        let id = "";
        run((w) => {
          const r = addImported(w, sheets);
          id = r.id;
          return r.wb;
        });
        if (id) {
          setSheetId(id);
          setSel(null);
        }
        flash(`Imported ${sheets.length} ${sheets.length === 1 ? "sheet" : "sheets"} from ${f.name}`);
      } else {
        const tables = got.tables.filter((t) => t.grid.length);
        if (!tables.length) return flash(`Nothing to import in ${f.name}`);
        let id = "";
        run((w) => {
          const r = importTables(w, sheet.id, tables, bottom ? bottom + 64 : 40);
          id = r.id;
          return r.wb;
        });
        if (id) select({ k: "cells", tid: id, a: { r: 0, c: 0 }, b: { r: 0, c: 0 } });
        flash(tables.length > 1 ? `Imported ${tables.length} tables from ${f.name}` : `Imported ${f.name}`);
      }
    } catch (err) {
      console.error("Import failed", err);
      flash(`Couldn't import ${f.name}: ${errorMessage(err)}`);
    }
  };

  /** 移除重複的列：照 cols 這幾欄比較，留下第一次出現的 */
  const dedupe = (cols: number[]) => {
    if (!selTable) return;
    const t = selTable;
    let removed = 0;
    run((w) => {
      const r = removeDuplicates(w, t.id, cols, (row, c) => show(calc.value(t.id, row, c), t.cells[key(row, c)]?.s).text);
      removed = r.removed;
      return r.wb;
    });
    flash(removed ? `Removed ${removed} duplicate ${removed === 1 ? "row" : "rows"}` : "No duplicate rows found");
  };

  /** 樣式列的設定面板（以前右邊的檢閱器）：Table、Cell、Text，選了圖表是 Chart（排序、篩選在整欄的樣式列） */
  const panelBody = (which: "table" | "cell" | "text") => (
    <SheetFormat
      part={which}
      rules={!!board}
      wb={wb}
      table={selTable}
      chart={selChart}
      rect={rect}
      anchor={cells?.a ?? null}
      hidden={selTable ? (hiddenOf.get(selTable.id)?.size ?? 0) : 0}
      run={run}
      onDedupe={() => selTable && dedupe(range(0, selTable.cols - 1))}
      onDeleteTable={deleteTable}
      onDuplicateTable={(id) => {
        let nid = "";
        run((w) => {
          const r = duplicateTable(w, id);
          nid = r.id;
          return r.wb;
        });
        if (nid) select({ k: "table", tid: nid });
      }}
      onDeleteChart={(id) => {
        run((w) => removeChart(w, id));
        setSel(null);
      }}
      onEditData={startDataEdit}
    />
  );

  /* ─── 下方的樣式列（像 Sketch）：選了格子或圖表（Dock 裡只選了表格也有）時出現。白板上 portal 到白板（取代 Excel 的工具列），
     Dock 裡放在畫布下方中央；最後是設定面板（Table、Cell、Text、Organize 或 Chart） ─── */
  const boardEl = board ? (canvasRef.current?.closest(".board") as HTMLElement | null) : null;
  const boardBar = (() => {
    if (deChart) {
      // Numbers：編輯資料參照時下方是一條只有「Plot … as Series」與 Done 的列
      const ch = deChart;
      const bar = (
        <CellStyleBar
          onStyle={() => {}}
          chip="Edit Data References"
          chipTitle="Drag over cells to add them · click a series dot, then press Delete to remove it · drag the corner handle to change the range"
          onMerge={() => {}}
          menus={[
            {
              id: "plotby",
              wide: true,
              icon: <span className="mmb-text">{ch.byRow ? "Plot Rows as Series" : "Plot Columns as Series"}</span>,
              title: "Plot rows or columns as series",
              items: [
                { label: "Plot Columns as Series", on: !ch.byRow, onClick: () => run((w) => patchChart(w, ch.id, plotBy(false))) },
                { label: "Plot Rows as Series", on: ch.byRow, onClick: () => run((w) => patchChart(w, ch.id, plotBy(true))) },
              ],
            },
            { id: "done", wide: true, className: "sv-refdone", icon: <span className="mmb-text">Done</span>, title: "Finish editing data references (Esc)", items: [], onClick: endDataEdit },
          ]}
          formats={[]}
          panels={[]}
          label="Edit data references"
        />
      );
      if (!board || !boardEl) return bar;
      return createPortal(bar, boardEl);
    }
    const mode = barMode(selTable, rect, !!selChart);
    if ((board && !boardEl) || !mode || (board && mode === "table")) return null;
    const keep = (fn: () => void) => () => {
      fn();
      if (cells) focusInput();
    };
    // Dock 裡上方工具列已經有 Insert、Delete、Formula、Chart：樣式列不再重複，只有白板上（沒有工具列）才放
    const noToolbar = !!board;
    const menus: BarMenu[] = [];
    const formats: BarMenu[] = [];
    let style: Style | undefined;
    let merge: "merge" | "unmerge" | null | undefined;
    let onMerge = () => {};
    let onStyle: (patch: Partial<Record<keyof Style, unknown>>) => void = () => {};
    let chip: string | undefined;
    let chipTitle: string | undefined;
    /** 資料格式要看的樣式（選整欄時是第一個內文格，不是標題） */
    let fmtStyle: Style | undefined;
    let table: { table: Table; onPatch: (patch: TablePatch) => void } | undefined;
    if (mode === "table" && selTable) {
      // 整張表格：表格的樣式（主題、標題列欄、表尾、交錯列、名稱）；說明是名稱與大小
      const t = selTable;
      chip = `${t.name} · ${t.rows} × ${t.cols}`;
      chipTitle = `${t.name}: ${t.rows} rows × ${t.cols} columns`;
      table = { table: t, onPatch: (patch) => run((w) => patchTable(w, t.id, patch)) };
      menus.push({
        id: "rules",
        icon: (
          <>
            <HighlightGlyph />
            <span className="mmb-text">{t.rules.length ? `Highlight · ${t.rules.length}` : "Highlight"}</span>
          </>
        ),
        title: "Conditional highlighting — color the cells that match a condition",
        wide: true,
        panel: true,
        items: [],
        body: (
          <div className="sv-insp-old">
            <HighlightRules t={t} run={run} />
          </div>
        ),
      });
    } else if (mode !== "chart" && cells && rect && selTable) {
      const t = selTable;
      const r = rect;
      const nr = r.r1 - r.r0 + 1;
      const nc = r.c1 - r.c0 + 1;
      style = t.cells[key(cells.a.r, cells.a.c)]?.s ?? {};
      const st = style;
      onStyle = (patch) => run((w) => styleSelection(w, t.id, r, patch));
      const hiddenN = (t.hideR?.length ?? 0) + (t.hideC?.length ?? 0);
      const unhide = hiddenN ? [{ label: "Unhide All Rows and Columns", onClick: keep(() => run((w) => patchTable(w, t.id, { hideR: undefined, hideC: undefined }))) }] : [];
      if (mode === "rows") {
        // 整列：藏起來、列高（新增、刪除在上方工具列；白板上才放進選單）＋格子的樣式
        chip = nr === 1 ? `Row ${r.r0 + 1}` : `Rows ${r.r0 + 1}–${r.r1 + 1}`;
        const rowsL = nr === 1 ? "Row" : `${nr} Rows`;
        const hs = range(r.r0, r.r1).map((i) => rowHeight(t, i));
        const same = hs.every((h) => h === hs[0]);
        const hideRows = keep(() => run((w) => setHidden(w, t.id, "row", range(r.r0, r.r1), true)));
        menus.push(
          !noToolbar && !hiddenN
            ? { id: "rows", icon: <><RowsGlyph /><span className="mmb-text">Hide</span></>, title: `Hide ${rowsL}`, wide: true, disabled: nr >= t.rows, items: [], onClick: hideRows }
            : {
            id: "rows",
            icon: <RowsGlyph />,
            title: "Rows",
            items: [
              ...(noToolbar
                ? [
                    { label: `Add ${rowsL} Above`, onClick: keep(() => run((w) => insertRows(w, t.id, r.r0, nr))) },
                    { label: `Add ${rowsL} Below`, onClick: keep(() => run((w) => insertRows(w, t.id, r.r1 + 1, nr))) },
                    null,
                  ]
                : []),
              { label: `Hide ${rowsL}`, disabled: nr >= t.rows, onClick: hideRows },
              ...unhide,
              ...(noToolbar ? [null, { label: `Delete ${rowsL}`, hint: nr >= t.rows ? "Keeps one row" : "Ctrl+−", onClick: keep(() => removeRows(t, r.r0, nr)) }] : []),
            ],
          },
          {
            id: "rowh",
            icon: <span className="mmb-text">{same ? `${hs[0]} px` : "Mixed"}</span>,
            title: "Row height",
            wide: true,
            items: [],
            body: (
              <div className="sv-bar-size">
                <NumField label="Height" unit="px" value={same ? hs[0] : undefined} placeholder="Mixed" base={ROW_H} min={MIN_ROW_H} max={400} step={1} digits={0} onSet={(h) => h !== undefined && run((w) => setRowHeights(w, t.id, range(r.r0, r.r1), h))} />
                <button className="dp-btn" disabled={same && hs[0] === ROW_H} onClick={() => run((w) => setRowHeights(w, t.id, range(r.r0, r.r1), ROW_H))}>
                  Default Height
                </button>
              </div>
            ),
          },
        );
      } else if (mode === "cols") {
        // 整欄：藏起來、欄寬、排序、篩選＋格子的樣式
        chip = nc === 1 ? `Column ${colName(r.c0)}` : `Columns ${colName(r.c0)}–${colName(r.c1)}`;
        const colsL = nc === 1 ? "Column" : `${nc} Columns`;
        const ws = range(r.c0, r.c1).map((i) => t.colW[i] ?? COL_W);
        const same = ws.every((x) => x === ws[0]);
        const setWidth = (v: number) => {
          const nw = Math.max(MIN_COL_W, Math.min(2000, Math.round(v)));
          run((w) => patchTable(w, t.id, { colW: t.colW.map((x, i) => (i >= r.c0 && i <= r.c1 ? nw : x)) }));
        };
        const hideCols = keep(() => run((w) => setHidden(w, t.id, "col", range(r.c0, r.c1), true)));
        menus.push(
          !noToolbar && !hiddenN
            ? { id: "cols", icon: <><ColsGlyph /><span className="mmb-text">Hide</span></>, title: `Hide ${colsL}`, wide: true, disabled: nc >= t.cols, items: [], onClick: hideCols }
            : {
            id: "cols",
            icon: <ColsGlyph />,
            title: "Columns",
            items: [
              ...(noToolbar
                ? [
                    { label: `Add ${colsL} Before`, onClick: keep(() => run((w) => insertCols(w, t.id, r.c0, nc))) },
                    { label: `Add ${colsL} After`, onClick: keep(() => run((w) => insertCols(w, t.id, r.c1 + 1, nc))) },
                    null,
                  ]
                : []),
              { label: `Hide ${colsL}`, disabled: nc >= t.cols, onClick: hideCols },
              ...unhide,
              ...(noToolbar ? [null, { label: `Delete ${colsL}`, hint: nc >= t.cols ? "Keeps one column" : "Ctrl+−", onClick: keep(() => removeCols(t, r.c0, nc)) }] : []),
            ],
          },
          {
            id: "colw",
            icon: <span className="mmb-text">{same ? `${ws[0]} px` : "Mixed"}</span>,
            title: "Column width",
            wide: true,
            items: [],
            body: (
              <div className="sv-bar-size">
                <NumField label="Width" unit="px" value={same ? ws[0] : undefined} placeholder="Mixed" base={COL_W} min={MIN_COL_W} max={2000} step={1} digits={0} onSet={(v) => v !== undefined && setWidth(v)} />
                <button className="dp-btn" disabled={same && ws[0] === COL_W} onClick={() => setWidth(COL_W)}>
                  Default Width
                </button>
              </div>
            ),
          },
          {
            id: "sort",
            icon: (
              <>
                <SortGlyph />
                <span className="mmb-text">Sort</span>
              </>
            ),
            title: `Sort and tidy by column ${colName(cells.a.c)}`,
            wide: true,
            items: [
              { label: `Sort ${colName(cells.a.c)} Ascending`, hint: "A→Z", onClick: keep(() => sortBy(false)) },
              { label: `Sort ${colName(cells.a.c)} Descending`, hint: "Z→A", onClick: keep(() => sortBy(true)) },
              null,
              { label: "Remove Duplicate Rows", hint: nc === 1 ? `by ${colName(r.c0)}` : `by ${colName(r.c0)}–${colName(r.c1)}`, onClick: keep(() => dedupe(range(r.c0, r.c1))) },
            ],
          },
          (() => {
            const n = t.filters.filter((fl) => fl.col >= r.c0 && fl.col <= r.c1).length;
            return {
              id: "filter",
              icon: (
                <>
                  <FilterGlyph />
                  <span className="mmb-text">{n ? `Filter · ${n}` : "Filter"}</span>
                </>
              ),
              title: "Filter — only show the rows that match",
              wide: true,
              panel: true,
              items: [],
              body: (
                <div className="sv-insp-old">
                  <ColumnFilters t={t} cols={range(r.c0, r.c1)} hidden={hiddenOf.get(t.id)?.size ?? 0} run={run} />
                </div>
              ),
            };
          })(),
        );
      } else {
        // 格子：說明是幾格（格子名稱已經在公式列）＋格子的樣式＋合併；插入、公式、圖表只有白板上才放
        chip = nr === 1 && nc === 1 ? (mergeAt(t, r.r0, r.c0) ? "Merged cell" : "1 cell") : `${nr * nc} cells · ${nr} × ${nc}`;
        const merged = !!t.merges?.some((m) => m.r0 <= r.r1 && r.r0 <= m.r1 && m.c0 <= r.c1 && r.c0 <= m.c1);
        merge = merged ? "unmerge" : nr === 1 && nc === 1 ? null : "merge";
        onMerge = () => run((w) => (merged ? unmergeCells(w, t.id, r) : mergeCells(w, t.id, r)));
        if (noToolbar)
          menus.push(
            {
              id: "rows",
              icon: <PlusIcon />,
              title: "Rows & columns",
              items: [
                { label: nr === 1 ? "Row Above" : `${nr} Rows Above`, onClick: keep(() => run((w) => insertRows(w, t.id, r.r0, nr))) },
                { label: nr === 1 ? "Row Below" : `${nr} Rows Below`, onClick: keep(() => run((w) => insertRows(w, t.id, r.r1 + 1, nr))) },
                { label: nc === 1 ? "Column Before" : `${nc} Columns Before`, onClick: keep(() => run((w) => insertCols(w, t.id, r.c0, nc))) },
                { label: nc === 1 ? "Column After" : `${nc} Columns After`, onClick: keep(() => run((w) => insertCols(w, t.id, r.c1 + 1, nc))) },
                null,
                { label: nr === 1 ? `Delete Row ${r.r0 + 1}` : `Delete Rows ${r.r0 + 1}–${r.r1 + 1}`, hint: nr >= t.rows ? "Keeps one row" : undefined, onClick: keep(() => removeRows(t, r.r0, nr)) },
                { label: nc === 1 ? `Delete Column ${colName(r.c0)}` : `Delete Columns ${colName(r.c0)}–${colName(r.c1)}`, hint: nc >= t.cols ? "Keeps one column" : undefined, onClick: keep(() => removeCols(t, r.c0, nc)) },
              ],
            },
            {
              id: "formula",
              icon: <FormulaIcon />,
              title: "Formula",
              items: [
                ...QUICK_FNS.map(([fn, label]) => ({ label, hint: `=${fn}()`, onClick: () => startEdit(`=${fn}(`) })),
                null,
                { label: "New Formula", hint: "=", onClick: () => startEdit("=") },
              ],
            },
            {
              id: "chart",
              icon: <ChartGlyph />,
              title: "Chart",
              items: CHART_GROUPS.map((ty) => ty && { label: CHART_LABEL[ty], onClick: () => newChart(ty) }),
            },
          );
      }
      const ft = formatTarget(t, r);
      fmtStyle = ft ? t.cells[key(ft.r0, ft.c0)]?.s : st;
      const fmt = fmtStyle?.fmt ?? "auto";
      const fs = st.fs ?? 13;
      formats.push(
        ...formatBarMenus({ fmt, style: fmtStyle ?? {}, sample: ft ? calc.value(t.id, ft.r0, ft.c0) : null, onStyle, keep }),
        {
          id: "borders",
          icon: <BorderGlyph mode="all" />,
          title: "Borders",
          className: "bar-opt1",
          items: BORDERS.map((b) => ({ label: BORDER_LABEL[b], onClick: keep(() => run((w) => setBorders(w, t.id, r, b))) })),
        },
        {
          id: "fs",
          icon: <span className="mmb-text">{fs} pt</span>,
          title: "Font size",
          className: "bar-opt2",
          wide: true,
          items: [],
          body: (
            <div className="sv-bar-size">
              <NumField label="Size" unit="pt" value={fs} min={6} max={96} step={1} digits={1} onSet={(n) => n !== undefined && onStyle({ fs: n === 13 ? undefined : n })} />
              <div className="sv-bar-sizes">
                {FONT_SIZES.map((n) => (
                  <button key={n} className={`mmb-btn${fs === n ? " on" : ""}`} onClick={() => onStyle({ fs: n === 13 ? undefined : n })}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
          ),
        },
      );
    } else if (selChart) {
      const ch = selChart;
      const src = tableOf(ch.table);
      const data = src ? chartData(ch, src, calc) : null;
      const onPatch = (patch: Partial<Omit<Chart, "id">>) => run((w) => patchChart(w, ch.id, patch));
      if (selPart) {
        // 選了圖上的某一部分：樣式列只有那一部分的設定（像 Numbers 的格式面板換成數列、座標軸…）
        chip = partLabel(ch, selPart, data);
        chipTitle = `${chip} — Esc selects the whole chart`;
        const p = selPart;
        const canRemove = !!removePart(ch, p, src ? chartRefs(ch, src, calc) : null);
        menus.push(
          ...chartPartMenus({
            ch,
            part: p,
            data,
            onPatch,
            onEdit: (what) => startChartEdit(ch, what),
            onRemove: canRemove ? () => removeChartPart(ch, p) : null,
            onBack: () => selectPart(ch.id, null),
          }),
        );
      } else {
        chip = ch.title || `${CHART_LABEL[ch.type]} chart`;
        menus.push(...chartBarMenus({ ch, data, typeIcon: <ChartGlyph />, onPatch }));
      }
    }
    const panel = (id: "table" | "cell" | "text", label: string, title: string, className?: string): BarPanel => ({ id, label, title, body: panelBody(id), className });
    // 面板只放樣式列上沒有的設定（樣式列放不下藏起來的那幾個，才在面板裡出現：`bar-dup1`／`bar-dup2`）：
    // Text 面板平常是空的，樣式列精簡到第二層才出現；Table 面板在 Dock 裡選整張表格才有，白板上選格子時也放（白板選表格卡片是 `TableStyleBar`）
    const panels: BarPanel[] =
      mode === "chart"
        ? [{ id: "chart", label: "Chart", title: "Chart", body: panelBody("table") }]
        : mode === "table"
          ? [panel("table", "Table", "Table — title, size, duplicates, filter")]
          : [
              panel("cell", "Cell", "Cell — the settings the bar hides when it's narrow", "bar-dup1"),
              panel("text", "Text", "Text — the settings the bar hides when it's narrow", "bar-dup2"),
              ...(noToolbar ? [panel("table", "Table", "Table — title, size, duplicate")] : []),
            ];
    const label = mode === "table" ? "Table style" : mode === "rows" ? "Row style" : mode === "cols" ? "Column style" : mode === "chart" ? "Chart" : undefined;
    const bar = (
      <CellStyleBar style={style} onStyle={onStyle} table={table} chip={chip} chipTitle={chipTitle} merge={merge} onMerge={onMerge} menus={menus} formats={formats} panels={panels} label={label} />
    );
    if (!board || !boardEl) return bar;
    return createPortal(bar, boardEl);
  })();

  return (
    <div className={board ? "sv sv-board" : "sv"}>
      {!board && (
      <>
      <Toolbar>
        <ZoomMenu percent={zoom} pick={setZoom} step={(d) => setZoom(zoomStep(zoom, d))} fit={{ label: "Fit Width", on: Math.abs(zoom - fitZoom()) < 0.005, run: () => setZoom(fitZoom()) }} />
        <span className="dc-sep" />
        <TMenu icon={<PlusIcon />} label="Insert" title="Add rows or columns next to the selected cells" disabled={!rect || !selTable}>
          {(close) => {
            const t = selTable!;
            const r = rect!;
            const nr = r.r1 - r.r0 + 1;
            const nc = r.c1 - r.c0 + 1;
            const act = (fn: (w: Workbook) => Workbook) => () => {
              close();
              run(fn);
              focusInput();
            };
            return (
              <>
                <MenuItem label={nr === 1 ? "Row Above" : `${nr} Rows Above`} onClick={act((w) => insertRows(w, t.id, r.r0, nr))} />
                <MenuItem label={nr === 1 ? "Row Below" : `${nr} Rows Below`} onClick={act((w) => insertRows(w, t.id, r.r1 + 1, nr))} />
                <div className="popover-sep" />
                <MenuItem label={nc === 1 ? "Column Before" : `${nc} Columns Before`} onClick={act((w) => insertCols(w, t.id, r.c0, nc))} />
                <MenuItem label={nc === 1 ? "Column After" : `${nc} Columns After`} onClick={act((w) => insertCols(w, t.id, r.c1 + 1, nc))} />
              </>
            );
          }}
        </TMenu>
        <TMenu icon={<TrashIcon />} label="Delete" title="Delete the selected rows or columns" disabled={!rect || !selTable}>
          {(close) => {
            const t = selTable!;
            const r = rect!;
            const nr = r.r1 - r.r0 + 1;
            const nc = r.c1 - r.c0 + 1;
            return (
              <>
                <MenuItem
                  label={nr === 1 ? `Delete Row ${r.r0 + 1}` : `Delete Rows ${r.r0 + 1}–${r.r1 + 1}`}
                  hint={nr >= t.rows ? "Keeps one row" : undefined}
                  onClick={() => (close(), removeRows(t, r.r0, nr))}
                />
                <MenuItem
                  label={nc === 1 ? `Delete Column ${colName(r.c0)}` : `Delete Columns ${colName(r.c0)}–${colName(r.c1)}`}
                  hint={nc >= t.cols ? "Keeps one column" : undefined}
                  onClick={() => (close(), removeCols(t, r.c0, nc))}
                />
              </>
            );
          }}
        </TMenu>
        <TMenu icon={<FormulaIcon />} label="Formula" title="Start a formula in the selected cell" disabled={!cells}>
          {(close) => (
            <>
              {QUICK_FNS.map(([fn, label]) => (
                <MenuItem
                  key={fn}
                  label={label}
                  hint={`=${fn}()`}
                  onClick={() => {
                    close();
                    startEdit(`=${fn}(`);
                  }}
                />
              ))}
              <div className="popover-sep" />
              <MenuItem
                label="New Formula"
                hint="="
                onClick={() => {
                  close();
                  startEdit("=");
                }}
              />
            </>
          )}
        </TMenu>
        <span className="dc-sep" />
        <TMenu icon={<TableIcon />} label="Table" title="Add a table to this sheet">
          {(close) =>
            TABLE_PRESETS.map(([id, label, hint]) => (
              <MenuItem
                key={id}
                label={label}
                hint={hint}
                onClick={() => {
                  close();
                  newTable(id);
                }}
              />
            ))
          }
        </TMenu>
        <TMenu icon={<ChartGlyph />} label="Chart" title={cells ? "Chart the selected cells" : "Select cells in a table first"} disabled={!cells}>
          {(close) =>
            CHART_GROUPS.map((ty, i) =>
              ty ? (
                <MenuItem
                  key={ty}
                  label={CHART_LABEL[ty]}
                  onClick={() => {
                    close();
                    newChart(ty);
                  }}
                />
              ) : (
                <div key={`sep${i}`} className="popover-sep" />
              ),
            )
          }
        </TMenu>
        <TBtn
          icon={<ImportIcon />}
          label="Import"
          title="Import Excel (.xlsx, .xls), OpenDocument (.ods), CSV/TSV, JSON, or tables from a web page (.html) or Markdown (.md)"
          onClick={() => fileRef.current?.click()}
        />
        <input
          ref={fileRef}
          type="file"
          accept={IMPORT_ACCEPT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void importFile(f);
          }}
        />
        {props.onSendNotes && (
          <TBtn icon={<SendIcon />} label="To Whiteboard" title="Turn the selected rows into sticky notes on the whiteboard" disabled={!cells} onClick={sendRows} />
        )}
      </Toolbar>
      <SheetTabs
        wb={wb}
        active={sheet.id}
        onPick={(id) => {
          commit();
          setSheetId(id);
          const t = wb.sheets.find((s) => s.id === id)?.tables[0];
          setSel(t ? { k: "cells", tid: t.id, a: { r: 0, c: 0 }, b: { r: 0, c: 0 } } : null);
        }}
        onAdd={() => {
          commit();
          let id = "";
          run((w) => {
            const r = addSheet(w);
            id = r.id;
            return r.wb;
          });
          if (id) {
            setSheetId(id);
            setSel(null);
          }
        }}
        onRename={(id, name) => run((w) => renameSheet(w, id, name))}
        onDuplicate={(id) => {
          commit();
          let nid = "";
          run((w) => {
            const r = duplicateSheet(w, id);
            nid = r.id;
            return r.wb;
          });
          if (nid) {
            setSheetId(nid);
            setSel(null);
          }
        }}
        onDelete={(id) => {
          const s = wb.sheets.find((x) => x.id === id);
          if (!s || wb.sheets.length <= 1) return;
          undoable(`Deleted the sheet “${s.name}”`, (w) => removeSheet(w, id));
          if (id === sheet.id) setSheetId(wb.sheets.find((x) => x.id !== id)!.id);
          setSel(null);
        }}
      />
      <div className="sv-formula">
        <span className="sv-cellname">{cells && selTable ? (rect && (rect.r0 !== rect.r1 || rect.c0 !== rect.c1) ? `${cellName(rect.r0, rect.c0)}:${cellName(rect.r1, rect.c1)}` : cellName(cells.a.r, cells.a.c)) : ""}</span>
        <span className="sv-fx">fx</span>
        <textarea
          ref={barRef}
          className="sv-bar"
          rows={1}
          value={barValue}
          disabled={!cells}
          placeholder={cells ? "Type a value, or = to start a formula" : ""}
          spellCheck={false}
          onFocus={() => {
            if (!editRef.current && cells) startEdit(undefined, "bar");
            else if (editRef.current) setEdit({ ...editRef.current, from: "bar" });
          }}
          onChange={(e) => {
            const ed = editRef.current;
            if (!ed) return;
            caret.current = e.target.selectionStart ?? e.target.value.length;
            setEdit({ ...ed, text: e.target.value, from: "bar" });
          }}
          onSelect={(e) => (caret.current = e.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKey}
        />
        {edit && !ac && <FormulaHint text={edit.text} />}
      </div>
      </>
      )}
      {find && !board && (
        <FindBar
          focus={findSeq}
          state={find}
          count={hits.length}
          onChange={setFind}
          onStep={stepFind}
          onReplace={replaceOne}
          onReplaceAll={replaceAll}
          onClose={() => {
            setFind(null);
            focusInput();
          }}
        />
      )}
      {ac && acAnchor && <FnList at={acAnchor} items={ac.items} index={Math.min(acIndex, ac.items.length - 1)} onPick={pickFn} />}
      <div className="sv-main">
        <div className="sv-stage">
        {!board && boardBar}
        <div
          className="sv-canvas"
          ref={canvasRef}
          tabIndex={-1}
          onKeyDown={onKey}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("sv-paper") || (e.target as HTMLElement).classList.contains("sv-zoom")) {
              commit();
              setSel(null);
              focusCanvas();
            }
          }}
        >
          <SheetZoom.Provider value={pz}>
          <div className="sv-zoom" style={{ width: canvasW * zoom, height: canvasH * zoom }}>
          <div
            className="sv-paper"
            style={{ width: canvasW, height: canvasH, transform: zoom === 1 ? undefined : `scale(${zoom})` }}
            onPointerMove={(e) => {
              if (!altRef.current && !e.altKey) {
                if (altAt) setAltAt(null);
                return;
              }
              const r = e.currentTarget.getBoundingClientRect();
              setAltAt({ x: (e.clientX - r.left) / pz, y: (e.clientY - r.top) / pz });
            }}
          >
            <AlignOverlay guides={guides} measures={[...measures, ...altMeasures]} zoom={1} />
            {sheet.tables.map((t) => {
              const d = drag?.id === t.id ? drag : null;
              return (
                <TableView
                  key={t.id}
                  renameOnDouble={!!board}
                  t={t}
                  sheet={sheet}
                  wb={wb}
                  calc={calc}
                  dx={d?.dx ?? 0}
                  dy={d?.dy ?? 0}
                  hidden={hiddenOf.get(t.id) ?? NONE}
                  looks={looksOf.get(t.id) ?? NO_LOOKS}
                  found={foundOf.get(t.id) ?? NO_KEYS}
                  foundAt={hitAt?.tid === t.id ? key(hitAt.r, hitAt.c) : null}
                  chartRefs={refsView && deTable?.id === t.id ? refsView : null}
                  onMoveLines={(axis, from, n, to) => {
                    run((w) => moveLines(w, t.id, axis, from, n, to));
                    // 選取跟著搬過去的列／欄
                    const at = to <= from ? to : to - n;
                    if (axis === "row") setSel({ k: "cells", tid: t.id, a: { r: at, c: 0 }, b: { r: at + n - 1, c: t.cols - 1 } });
                    else setSel({ k: "cells", tid: t.id, a: { r: 0, c: at }, b: { r: t.rows - 1, c: at + n - 1 } });
                    flash(`Moved ${n} ${axis === "row" ? (n === 1 ? "row" : "rows") : n === 1 ? "column" : "columns"} · Ctrl+Z to undo`);
                  }}
                  onFill={(src, to) => {
                    run((w) => autofill(w, t.id, src, to));
                    setSel({ k: "cells", tid: t.id, a: { r: to.r0, c: to.c0 }, b: { r: to.r1, c: to.c1 } });
                    focusInput();
                  }}
                  objectSel={sel?.k === "table" && sel.tid === t.id}
                  cells={cells?.tid === t.id ? cells : null}
                  edit={edit?.tid === t.id ? edit : null}
                  refEdit={edit}
                  inputRef={cells?.tid === t.id ? inputRef : null}
                  onCellDown={onCellDown}
                  onCellDouble={() => startEdit()}
                  onMenu={cellMenu}
                  onSelect={(s) => {
                    commit();
                    select(s);
                  }}
                  onMove={(e) => {
                    if (!board?.onGrab) return startMove(e, t.id, t, () => select({ k: "table", tid: t.id }));
                    // 白板上拖名稱、握把＝選取卡片：離開格子（格子的樣式列收起來，下方換成表格的樣式列）
                    commit();
                    setSel(null);
                    board.onGrab(e);
                  }}
                  onInput={(text, pos) => {
                    caret.current = pos;
                    const ed = editRef.current;
                    if (ed) setEdit({ ...ed, text, from: "cell" });
                    else if (cells) setEdit({ tid: cells.tid, r: cells.a.r, c: cells.a.c, text, from: "cell" });
                  }}
                  onCaret={(pos) => (caret.current = pos)}
                  onCopy={(e) => copyRange(e, false)}
                  onCut={(e) => copyRange(e, true)}
                  onPaste={paste}
                  run={run}
                  onNote={flash}
                />
              );
            })}
            {sheet.charts.map((ch) => {
              const t = sheet.tables.find((x) => x.id === ch.table);
              const d = drag?.id === ch.id ? drag : null;
              return (
                <ChartView
                  key={ch.id}
                  chart={{ ...ch, x: ch.x + (d?.dx ?? 0), y: ch.y + (d?.dy ?? 0) }}
                  table={t ?? null}
                  calc={calc}
                  selected={sel?.k === "chart" && sel.cid === ch.id}
                  part={sel?.k === "chart" && sel.cid === ch.id ? sel.part : null}
                  onDown={(e, part) => startMove(e, ch.id, ch, () => selectPart(ch.id, part))}
                  onPart={(part) => selectPart(ch.id, part)}
                  onPatch={(patch) => run((w) => patchChart(w, ch.id, patch))}
                  editing={chartEdit?.cid === ch.id ? chartEdit.what : null}
                  onEdit={(what) => startChartEdit(ch, what)}
                  onEditDone={(what, text) => finishChartEdit(ch, what, text)}
                  legendEditable={(i) => !!t && !!legendCell(ch, chartRefs(ch, t, calc), i)}
                  onResize={(w, h) => run((wb2) => patchChart(wb2, ch.id, { w, h }))}
                  snapSize={(w, h, alt) => {
                    if (alt) {
                      clearAlign();
                      return { w, h };
                    }
                    const r0 = { x: ch.x, y: ch.y, w: ch.w, h: ch.h };
                    const others = objRects()
                      .filter((o) => o.id !== ch.id)
                      .map((o) => o.r);
                    const sr = snapResizeGrid({ ...r0, w, h }, r0, "se", others, 6, 8, 150);
                    setGuides(sr.guides);
                    setMeasures(sr.measures);
                    return { w: Math.max(200, sr.rect.w), h: Math.max(150, sr.rect.h) };
                  }}
                  onResizeEnd={clearAlign}
                  onEditData={() => startDataEdit(ch.id)}
                  editingData={deChart?.id === ch.id}
                />
              );
            })}
            {!sheet.tables.length && !sheet.charts.length && (
              <div className="sv-empty">
                <p>This sheet is empty.</p>
                <button className="dp-btn" onClick={() => newTable("basic")}>
                  <PlusIcon /> Add a table
                </button>
              </div>
            )}
          </div>
          </div>
          </SheetZoom.Provider>
        </div>
        </div>
      </div>
      <div className="sv-status">
        {msg ? (
          <span className="sv-msg" role="status">
            {msg}
          </span>
        ) : stats ? (
          <>
            {stats.sum !== undefined && (
              <>
                <span>
                  SUM <b>{generalNumber(stats.sum)}</b>
                </span>
                <span>
                  AVERAGE <b>{generalNumber(Number(stats.avg!.toPrecision(10)))}</b>
                </span>
                <span>
                  MIN <b>{generalNumber(stats.min!)}</b>
                </span>
                <span>
                  MAX <b>{generalNumber(stats.max!)}</b>
                </span>
              </>
            )}
            <span>
              COUNT <b>{stats.count}</b>
            </span>
          </>
        ) : (
          <span className="sv-tip">Select cells to see their sum. Type = to start a formula; click cells to add them.</span>
        )}
      </div>
      {menu && (
        <Pop at={new DOMRect(menu.x, menu.y, 0, 0)} below={false} onClose={() => setMenu(null)}>
          {menu.items.map((it, i) =>
            it === "sep" ? (
              <div key={i} className="sv-pop-sep" />
            ) : (
              <button
                key={i}
                className={it.danger ? "danger" : ""}
                disabled={it.disabled}
                onClick={() => {
                  setMenu(null);
                  it.onClick();
                  focusInput();
                }}
              >
                <span className="label">{it.label}</span>
                {it.hint && <span className="hint">{it.hint}</span>}
              </button>
            ),
          )}
        </Pop>
      )}
      {/* 白板上選了格子或圖表：下方是 Excel 的樣式列，Format／Organize 浮在白板右邊 */}
      {board && boardBar}
    </div>
  );
}

/* ─── 工作表分頁 ─── */

function SheetTabs(props: {
  wb: Workbook;
  active: string;
  onPick: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
}) {
  const [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; at: DOMRect } | null>(null);
  return (
    <div className="sv-tabs" role="tablist">
      {props.wb.sheets.map((s) => (
        <div key={s.id} className={`sv-tab${s.id === props.active ? " on" : ""}`} role="tab" aria-selected={s.id === props.active}>
          {naming === s.id ? (
            <input
              autoFocus
              defaultValue={s.name}
              onBlur={(e) => {
                setNaming(null);
                props.onRename(s.id, e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setNaming(null);
              }}
            />
          ) : (
            <button
              onClick={() => props.onPick(s.id)}
              onDoubleClick={() => setNaming(s.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ id: s.id, at: new DOMRect(e.clientX, e.clientY, 0, 0) });
              }}
              title="Double-click to rename · right-click for more"
            >
              {s.name}
            </button>
          )}
          {props.wb.sheets.length > 1 && s.id === props.active && (
            <button className="sv-tab-x" title="Delete this sheet" onClick={() => props.onDelete(s.id)}>
              <CloseIcon />
            </button>
          )}
        </div>
      ))}
      <button className="sv-tab-add" title="Add a sheet" onClick={props.onAdd}>
        <PlusIcon />
      </button>
      {menu && (
        <Pop at={menu.at} below={false} onClose={() => setMenu(null)}>
          <button
            onClick={() => {
              setNaming(menu.id);
              setMenu(null);
            }}
          >
            <span className="label">Rename</span>
          </button>
          <button
            onClick={() => {
              props.onDuplicate(menu.id);
              setMenu(null);
            }}
          >
            <span className="label">Duplicate Sheet</span>
          </button>
          <button
            className="danger"
            disabled={props.wb.sheets.length <= 1}
            onClick={() => {
              props.onDelete(menu.id);
              setMenu(null);
            }}
          >
            <span className="label">Delete Sheet</span>
          </button>
        </Pop>
      )}
    </div>
  );
}

/* ─── 公式提示 ─── */

function FormulaHint(props: { text: string }) {
  if (!isFormula(props.text)) return null;
  // 游標所在的函式名稱（最後一個沒關起來的「NAME(」）
  const m = /([A-Za-z][A-Za-z0-9.]*)\([^()]*$/.exec(props.text);
  const fn = m?.[1].toUpperCase();
  const help = fn ? FN_ARGS[fn] : undefined;
  return help !== undefined ? (
    <span className="sv-hint">
      <b>{fn}</b>({help})
    </span>
  ) : null;
}


/* ─── 右邊的檢閱器（參考 Numbers）：Format（表格、儲存格、文字；圖表）與 Organize（排序、篩選） ─── */

type FmtTab = "table" | "cell" | "text";

function SheetFormat(props: {
  wb: Workbook;
  table: Table | null;
  chart: Chart | null;
  rect: Rect | null;
  anchor: Pos | null;
  run: (fn: (w: Workbook) => Workbook) => void;
  onDeleteTable: (id: string) => void;
  onDuplicateTable: (id: string) => void;
  onDeleteChart: (id: string) => void;
  onEditData: (id: string) => void;
  /** 樣式列的哪一個面板（選了圖表時一律是圖表的） */
  part: FmtTab;
  /** Table 面板也放條件式醒目提示（白板上：選表格卡片是白板的 `TableStyleBar`，沒有 Highlight） */
  rules?: boolean;
  /** 篩選掉幾列（Table 面板的篩選開關旁邊） */
  hidden: number;
  /** 移除重複的列（整列比較） */
  onDedupe: () => void;
}) {
  const { table: t, chart: ch, rect, anchor, run } = props;
  const shown = props.part;
  const s: Style = (t && anchor && t.cells[key(anchor.r, anchor.c)]?.s) || {};
  // 資料格式的設定在樣式列上（`formatBarMenus`）；樣式列太窄時才在 Cell 面板（看第一個會被套用的格子，選整欄時不是標題）
  const ft = t && rect ? formatTarget(t, rect) : null;
  const fs: Style = (t && ft && t.cells[key(ft.r0, ft.c0)]?.s) || {};
  const style = (patch: Partial<Record<keyof Style, unknown>>) => t && rect && run((w) => styleSelection(w, t.id, rect, patch));
  const merged = !!(t && rect && t.merges?.some((m) => m.r0 <= rect.r1 && rect.r0 <= m.r1 && m.c0 <= rect.c1 && rect.c0 <= m.c1));

  if (ch)
    return (
      <ChartOptions
        ch={ch}
        table={props.wb.sheets.flatMap((x) => x.tables).find((x) => x.id === ch.table)}
        onPatch={(patch) => run((w) => patchChart(w, ch.id, patch))}
        onDelete={() => props.onDeleteChart(ch.id)}
        onEditData={() => props.onEditData(ch.id)}
      />
    );
  if (!t)
    return (
      <Section>
        <p className="dc-empty">Select a table, cells or a chart to format it.</p>
      </Section>
    );
  const needCells = !rect && shown !== "table";
  return (
    <>
      {needCells ? (
        <Section>
          <p className="dc-empty">Select some cells to format them.</p>
        </Section>
      ) : shown === "table" ? (
        <>
          <Section title="Title">
            <input
              className="dc-input"
              key={t.id + t.name}
              defaultValue={t.name}
              onBlur={(e) => run((w) => renameTable(w, t.id, e.target.value))}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
            {t.showName ? <TitleFormat t={t} run={run} /> : <p className="dc-note">The title is hidden. Turn on Title in the bar to show and style it.</p>}
          </Section>
          <Section title="Table Size">
            <div className="dc-nums">
              <Stepper label="Rows" value={t.rows} min={Math.max(1, t.hr + t.fr + 1)} max={5000} onChange={(v) => run((w) => resizeTable(w, t.id, v, t.cols))} />
              <Stepper label="Columns" value={t.cols} min={1} max={200} onChange={(v) => run((w) => resizeTable(w, t.id, t.rows, v))} />
            </div>
            <p className="dc-note">Adds or removes rows above the footer and columns on the right. To remove others, select them and use Delete in the toolbar.</p>
          </Section>
          {props.rules && (
            <div className="sv-insp-old">
              <HighlightRules t={t} run={run} title="Conditional Highlighting" />
            </div>
          )}
          {t.filters.length > 0 && (
            <Section title="Filter">
              <label className="dc-check">
                <input type="checkbox" checked={t.filterOn} onChange={(e) => run((w) => patchTable(w, t.id, { filterOn: e.target.checked }))} /> Filter rows
              </label>
              <p className="dc-note">
                {t.filters.length} {t.filters.length === 1 ? "filter" : "filters"} on {[...new Set(t.filters.map((f) => colName(f.col)))].join(", ")}
                {t.filterOn ? ` · ${props.hidden} rows hidden` : ""}. Select a column to change its filter.
              </p>
            </Section>
          )}
          <Section title="Duplicates">
            <button className="dp-btn" onClick={props.onDedupe}>
              Remove Duplicate Rows
            </button>
            <p className="dc-note">Compares whole rows and keeps the first one. To compare some columns only, select them and use Sort in the bar.</p>
          </Section>
          {(t.hideR?.length || t.hideC?.length) && (
            <Section title="Hidden">
              <button className="dp-btn" onClick={() => run((w) => patchTable(w, t.id, { hideR: undefined, hideC: undefined }))}>
                Unhide {[t.hideR?.length && `${t.hideR.length} rows`, t.hideC?.length && `${t.hideC.length} columns`].filter(Boolean).join(", ")}
              </button>
            </Section>
          )}
          <Section>
            <div className="dc-row">
              <button className="dp-btn" onClick={() => props.onDuplicateTable(t.id)}>
                <CopyIcon /> Duplicate
              </button>
              <button className="dp-btn danger" onClick={() => props.onDeleteTable(t.id)}>
                <TrashIcon /> Delete Table
              </button>
            </div>
          </Section>
        </>
      ) : shown === "cell" ? (
        <>
          <FormatOptions className="bar-dup3" fmt={fs.fmt ?? "auto"} style={fs} sample={null} onStyle={style} />
          <Section title="Border" className="bar-dup1">
            <div className="sv-borders">
              {BORDERS.map((b) => (
                <button key={b} className="sv-border-btn" title={BORDER_LABEL[b]} aria-label={BORDER_LABEL[b]} onClick={() => t && rect && run((w) => setBorders(w, t.id, rect, b))}>
                  <BorderGlyph mode={b} />
                </button>
              ))}
            </div>
          </Section>
          <Section title="Merge" className="bar-dup1">
            {merged ? (
              <button className="dp-btn" onClick={() => t && rect && run((w) => unmergeCells(w, t.id, rect))}>
                Unmerge Cells
              </button>
            ) : (
              <button className="dp-btn" disabled={!rect || (rect.r0 === rect.r1 && rect.c0 === rect.c1)} onClick={() => t && rect && run((w) => mergeCells(w, t.id, rect))}>
                Merge Cells
              </button>
            )}
            <p className="dc-note">Keeps the top-left value, like Excel and Google Sheets.</p>
          </Section>
        </>
      ) : (
        <>
          <Section title="Font" className="bar-dup2">
            <div className="dc-row">
              <Seg label="Character style">
                <SegBtn title="Bold (Ctrl+B)" on={!!s.b} onClick={() => style({ b: !s.b })}>
                  <b>B</b>
                </SegBtn>
                <SegBtn title="Italic (Ctrl+I)" on={!!s.i} onClick={() => style({ i: !s.i })}>
                  <i style={{ fontFamily: "Georgia, serif" }}>I</i>
                </SegBtn>
                <SegBtn title="Underline (Ctrl+U)" on={!!s.u} onClick={() => style({ u: !s.u })}>
                  <u>U</u>
                </SegBtn>
                <SegBtn title="Strikethrough (Ctrl+5)" on={!!s.st} onClick={() => style({ st: !s.st })}>
                  <s>S</s>
                </SegBtn>
              </Seg>
            </div>
            <NumField label="Size" unit="pt" value={s.fs ?? 13} min={6} max={96} step={1} digits={1} onSet={(n) => n !== undefined && style({ fs: n === 13 ? undefined : n })} />
          </Section>
          <Section title="Alignment" className="bar-dup2">
            <Seg label="Alignment">
              <SegBtn title="Align left" on={s.align === "left"} onClick={() => style({ align: s.align === "left" ? undefined : "left" })}>
                <AlignLeftIcon />
              </SegBtn>
              <SegBtn title="Center" on={s.align === "center"} onClick={() => style({ align: s.align === "center" ? undefined : "center" })}>
                <AlignCenterIcon />
              </SegBtn>
              <SegBtn title="Align right" on={s.align === "right"} onClick={() => style({ align: s.align === "right" ? undefined : "right" })}>
                <AlignRightIcon />
              </SegBtn>
            </Seg>
            <p className="dc-note">With no alignment set, numbers line up on the right and text on the left.</p>
            <div className="dc-row" style={{ marginTop: 10 }}>
              <Seg label="Vertical alignment">
                {(["top", "middle", "bottom"] as const).map((v) => (
                  <SegBtn key={v} title={`Align ${v}`} on={(s.va ?? "middle") === v} onClick={() => style({ va: v === "middle" ? undefined : v })}>
                    <VAlignGlyph at={v} />
                  </SegBtn>
                ))}
              </Seg>
            </div>
          </Section>
          <Section className="bar-dup1">
            <label className="dc-check">
              <input type="checkbox" checked={!!s.wrap} onChange={(e) => style({ wrap: e.target.checked })} /> Wrap text
            </label>
          </Section>
        </>
      )}
    </>
  );
}

/** 表格名稱（標題）的樣式：粗斜體、底線、刪除線、字級、顏色、對齊 */
function TitleFormat(props: { t: Table; run: (fn: (w: Workbook) => Workbook) => void }) {
  const { t, run } = props;
  const ts = t.titleS ?? {};
  const set = (p: Partial<TitleStyle>) => run((w) => patchTable(w, t.id, { titleS: { ...t.titleS, ...p } }));
  const bold = ts.b !== false;
  return (
    <>
      <div className="dc-row" style={{ marginTop: 10 }}>
        <Seg label="Character style">
          <SegBtn title="Bold" on={bold} onClick={() => set({ b: bold ? false : undefined })}>
            <b>B</b>
          </SegBtn>
          <SegBtn title="Italic" on={!!ts.i} onClick={() => set({ i: ts.i ? undefined : true })}>
            <i style={{ fontFamily: "Georgia, serif" }}>I</i>
          </SegBtn>
          <SegBtn title="Underline" on={!!ts.u} onClick={() => set({ u: ts.u ? undefined : true })}>
            <u>U</u>
          </SegBtn>
          <SegBtn title="Strikethrough" on={!!ts.st} onClick={() => set({ st: ts.st ? undefined : true })}>
            <s>S</s>
          </SegBtn>
        </Seg>
        <Seg label="Alignment">
          <SegBtn title="Align left" on={!ts.align || ts.align === "left"} onClick={() => set({ align: undefined })}>
            <AlignLeftIcon />
          </SegBtn>
          <SegBtn title="Center" on={ts.align === "center"} onClick={() => set({ align: "center" })}>
            <AlignCenterIcon />
          </SegBtn>
          <SegBtn title="Align right" on={ts.align === "right"} onClick={() => set({ align: "right" })}>
            <AlignRightIcon />
          </SegBtn>
        </Seg>
      </div>
      <NumField label="Size" unit="pt" value={ts.fs ?? TITLE_FS} min={6} max={96} digits={1} onSet={(n) => n !== undefined && set({ fs: n === TITLE_FS ? undefined : n })} />
      <div className="dc-sublabel">Color</div>
      <Swatches title="Title color" value={ts.color} colors={TEXT_COLORS} onPick={(c) => set({ color: c })} />
    </>
  );
}

/** 整數（列數、欄數…）：共用的 `NumField`，左邊名稱、右邊數值，左右拖改數值 */
function Stepper(props: { label: string; value: number; min?: number; max: number; onChange: (v: number) => void }) {
  return (
    <NumField
      label={props.label}
      value={props.value}
      min={props.min ?? 0}
      max={props.max}
      digits={0}
      onSet={(v) => v !== undefined && v !== props.value && props.onChange(v)}
    />
  );
}

/** 顏色：顏色條＋取色器（DocChrome 的 `ColorPill`，使用者畫的草圖），顏色條打開色盤（第一格是沒有顏色） */
function Swatches(props: { value?: string; colors: string[]; title: string; onPick: (c: string | undefined) => void }) {
  return (
    <ColorPill
      title={props.title}
      css={props.value ?? null}
      custom={props.value ?? null}
      onCustom={props.onPick}
      swatches={
        <div className="sv-swatches">
          <button className={`none${!props.value ? " on" : ""}`} title="None" onClick={() => props.onPick(undefined)} />
          {props.colors.map((c) => (
            <button key={c} className={props.value === c ? "on" : ""} style={{ background: c }} title={c} onClick={() => props.onPick(c)} />
          ))}
        </div>
      }
    />
  );
}

/* ─── 浮動選單 ─── */

function Pop(props: { at: DOMRect; below?: boolean; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: props.at.left, top: props.below === false ? props.at.top : props.at.bottom + 4 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos((p) => ({
      left: Math.max(8, Math.min(p.left, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(p.top, window.innerHeight - r.height - 8)),
    }));
  }, []);
  usePopoverClose(ref, props.onClose);
  return createPortal(
    <div className="sv-pop" ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()}>
      {props.children}
    </div>,
    document.body,
  );
}

/* ─── 圖示 ─── */

const ChartGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
    <path d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" />
  </svg>
);

/** 排序：三條由長到短的線＋往下的箭頭 */
const SortGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2.5 4h6M2.5 8h4.5M2.5 12h3M12 3v10M9.5 10.5 12 13l2.5-2.5" />
  </svg>
);
/** 篩選：漏斗 */
const FilterGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden>
    <path d="M2.5 3h11l-4.2 5v4.5l-2.6 1V8z" />
  </svg>
);

/** 條件式醒目提示：格子裡一半塗色 */
const HighlightGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <path d="M2 8h12M8 2.5v11" strokeOpacity="0.5" />
    <rect x="8" y="8" width="6" height="5.5" fill="currentColor" stroke="none" />
  </svg>
);

/** 整列、整欄的選單圖示：表格裡標出一列／一欄 */
const RowsGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <rect x="2" y="6.3" width="12" height="3.4" fill="currentColor" stroke="none" />
  </svg>
);
const ColsGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <rect x="6.3" y="2.5" width="3.4" height="11" fill="currentColor" stroke="none" />
  </svg>
);

const FONT_SIZES = [9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36];

const BORDER_LABEL: Record<BorderMode, string> = {
  all: "All borders",
  outer: "Outside borders",
  inner: "Inside borders",
  top: "Top border",
  bottom: "Bottom border",
  left: "Left border",
  right: "Right border",
  none: "No borders",
};

/** 框線按鈕的圖示：細線是格線，粗線是會加上的框線 */
function BorderGlyph(props: { mode: BorderMode }) {
  const m = props.mode;
  const on = (x: string) => m === "all" || (m === "outer" && "trbl".includes(x)) || m === x;
  const inner = m === "all" || m === "inner";
  const thin = { stroke: "currentColor", strokeOpacity: 0.3, strokeWidth: 1 };
  const bold = { stroke: "currentColor", strokeWidth: 2 };
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
      <path d="M2 2h14v14H2zM9 2v14M2 9h14" {...thin} />
      {on("t") && <path d="M2 2h14" {...bold} />}
      {on("b") && <path d="M2 16h14" {...bold} />}
      {on("l") && <path d="M2 2v14" {...bold} />}
      {on("r") && <path d="M16 2v14" {...bold} />}
      {inner && <path d="M9 2v14M2 9h14" {...bold} />}
      {m === "none" && <path d="M3 15L15 3" stroke="var(--ed-danger)" strokeWidth="1.5" />}
    </svg>
  );
}

function VAlignGlyph(props: { at: "top" | "middle" | "bottom" }) {
  const y = props.at === "top" ? 4 : props.at === "middle" ? 8 : 12;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
      <path d={props.at === "top" ? "M2 2h12" : props.at === "bottom" ? "M2 14h12" : "M2 8h0"} strokeOpacity={0.5} />
      <path d={`M5 ${y}h6M5 ${y + 2.5}h6`} />
    </svg>
  );
}
