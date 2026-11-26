/**
 * 在 Word、簡報、Note 裡直接編輯嵌入的 Excel 表格（參考 Notion 的 Linked database：改的是本體）。
 *
 * - 點格子：格子上方浮出一個輸入框（portal 到 body），內容是格子的原始文字（公式顯示公式）；
 *   Enter 存並往下一格、Tab／Shift＋Tab 往右／左、Esc 取消、點別處存。存的時候呼叫 App 用
 *   `setSheetWriter` 登記的函式改那份 Excel（`model.ts` 的 `setCell`），活頁簿改了所有嵌入它的地方一起重畫。
 * - 樣式：嵌入標題列的 Style 打開 `TableLookMenu`，只改這個位置的選項（`TableLook`），Excel 不變。
 * Editor 的按下處理認得 `.sheet-table [data-r]`、工具列的 `.xe-tool`／`.xe-chip`、`.xe-newrow` 與拖格線的細條，交給這裡（不會開始編輯那一行原始碼）。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { sheetSource } from "../pages/embeds";
import { CloseIcon, PlusIcon } from "../editor/icons";
import { objectRef } from "../desk/docLinks";
import { BLOCK_FONTS } from "../editor/blockStyle";
import { ColorMenu } from "../editor/ColorPicker";
import { inkCss, inkLabel } from "../editor/inline";
import { insertRows, key, parseWorkbook, setCell, THEMES, type Theme, type Workbook } from "./model";
import { CondEditor } from "./Panels";
import { columnNames, defaultPivotFor, pivotFields } from "./sheetEmbed";
import { isPivot } from "./pivot";
import { PivotFields } from "./PivotFields";
import { columnLabels, hasStyle, hasTextStyle, parseLook, TABLE_ALIGNS, tableFont, MIN_EMBED_COL_W, MIN_EMBED_ROW_H, ROW_HEIGHTS, TEXT_SIZES, viewOnly, type TableLook } from "./sheetEmbed";

/**
 * 拖嵌入表格的格線改這個位置的欄寬、列高（使用者：「插入的表格可以調整它的樣式 例: 欄寬高」，跟 Word 的表格一樣）：
 * - 欄的右緣（`.xe-colrs`）：這一欄和右邊那一欄互相讓（表格總寬不變，仍撐滿文字框），存成 `colw`。
 * - 格子的下緣（`.xe-rowrs`）：只改那一列（使用者：「欄高可以一個一個整調」），存成 `rh`。
 * 拖的時候直接改畫面（col 的寬、tr 的高），放開才交給 onDone（Editor 改寫那一行的選項，Excel 不變）。
 * Word 的紙張會縮放：螢幕上的距離換算成表格自己的大小。
 */
export function startEmbedResize(start: { clientX: number; clientY: number }, handle: HTMLElement, onDone: (patch: Pick<TableLook, "colw" | "rh">) => void): void {
  const table = handle.closest("table");
  if (!table) return;
  const rect = table.getBoundingClientRect();
  const finish: Array<() => void> = [];
  let apply: (ev: PointerEvent) => void;
  let result: () => Pick<TableLook, "colw" | "rh"> | null;

  if (handle.classList.contains("xe-colrs")) {
    const cols = [...table.querySelectorAll<HTMLTableColElement>("col")];
    const i = cols.findIndex((x) => x.dataset.c === handle.dataset.col);
    const a = cols[i];
    const b = cols[i + 1];
    if (!a || !b) return;
    const ws = cols.map((x) => Number(x.dataset.w) || 1);
    const sum = ws.reduce((p, w) => p + w, 0);
    let wa = ws[i];
    let wb = ws[i + 1];
    apply = (ev) => {
      // 螢幕上移動的距離 → 欄寬的單位（表格的總寬對應 sum）
      const d = ((ev.clientX - start.clientX) * sum) / (rect.width || 1);
      wa = Math.max(MIN_EMBED_COL_W, Math.min(ws[i] + ws[i + 1] - MIN_EMBED_COL_W, ws[i] + d));
      wb = ws[i] + ws[i + 1] - wa;
      a.style.width = `${((wa / sum) * 100).toFixed(2)}%`;
      b.style.width = `${((wb / sum) * 100).toFixed(2)}%`;
    };
    result = () => (wa === ws[i] ? null : { colw: { [Number(a.dataset.c)]: Math.round(wa), [Number(b.dataset.c)]: Math.round(wb) } });
    document.body.classList.add("xe-resizing-col");
    finish.push(() => document.body.classList.remove("xe-resizing-col"));
  } else {
    const tr = handle.closest("tr");
    const r = Number(tr?.dataset.r);
    if (!tr || !Number.isInteger(r)) return;
    const scale = table.offsetHeight ? rect.height / table.offsetHeight : 1;
    const h0 = tr.offsetHeight;
    let h = h0;
    // 拖的時候這一列的上下內距變小（跟存了列高的樣子一樣）；沒拖動就換回來
    const had = tr.classList.contains("xe-h");
    tr.classList.add("xe-h");
    finish.push(() => h === h0 && !had && tr.classList.remove("xe-h"));
    apply = (ev) => {
      h = Math.max(MIN_EMBED_ROW_H, Math.min(400, Math.round(h0 + (ev.clientY - start.clientY) / scale)));
      tr.style.height = `${h}px`;
    };
    result = () => (h === h0 ? null : { rh: { [r]: h } });
    document.body.classList.add("xe-resizing-row");
    finish.push(() => document.body.classList.remove("xe-resizing-row"));
  }

  const move = (ev: PointerEvent) => {
    ev.preventDefault();
    apply(ev);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    for (const f of finish) f();
    const r = result();
    if (r) onDone(r);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** 改一份 Excel 文件（`檔案/標題`）；找不到文件回傳 false */
type Writer = (doc: string, change: (wb: Workbook) => Workbook) => boolean;
let writer: Writer | null = null;

/** App 登記：怎麼改 Desk 檔案裡的 Excel 文件 */
export function setSheetWriter(fn: Writer | null): void {
  writer = fn;
}

/** 在嵌入的 Excel 表格裡改一格（原始文字，`=` 開頭是公式）。 */
export function writeEmbedCell(doc: string, tid: string, r: number, c: number, raw: string): boolean {
  return writer ? writer(doc, (wb) => setCell(wb, tid, r, c, raw)) : false;
}

/** 正在編輯的格子（同時只有一個） */
let current: { finish: (commit: boolean) => void } | null = null;

const cellsOf = (table: Element) => [...table.querySelectorAll<HTMLElement>("[data-r][data-c]")];
const at = (el: HTMLElement) => ({ r: Number(el.dataset.r), c: Number(el.dataset.c) });

/** 點了嵌入表格的一格：在上面打開輸入框 */
export function editEmbedCell(td: HTMLElement): void {
  current?.finish(true);
  const box = td.closest<HTMLElement>(".sheet-embed");
  const table = td.closest("table");
  const doc = box?.dataset.doc;
  const tid = box?.dataset.object;
  if (!box || !table || !doc || !tid) return;
  const json = sheetSource(doc);
  if (json === undefined) return;
  const t = parseWorkbook(json).sheets.flatMap((s) => s.tables).find((x) => x.id === tid);
  if (!t) return;
  const { r, c } = at(td);
  const raw = t.cells[key(r, c)]?.v ?? "";
  // 重畫之後用來找回同一個嵌入：所在的區塊列與它在列裡是第幾個嵌入
  const scope = box.closest<HTMLElement>(".row") ?? box.parentElement ?? document.body;
  const index = [...scope.querySelectorAll(".sheet-embed")].indexOf(box);

  // textarea：格子裡可以有換行（input 會把換行拿掉）；Alt＋Enter 換行，Enter 存檔
  const input = document.createElement("textarea");
  input.rows = 1;
  input.className = "xe-input editor-ui";
  input.value = raw;
  input.spellcheck = false;
  const place = () => {
    const rc = td.getBoundingClientRect();
    const cs = getComputedStyle(td);
    // Word 的紙張會縮放（transform）：字的大小跟著畫面上的大小
    const scale = td.offsetWidth ? rc.width / td.offsetWidth : 1;
    Object.assign(input.style, {
      left: `${rc.left}px`,
      top: `${rc.top}px`,
      width: `${Math.max(rc.width, 60)}px`,
      height: `${rc.height}px`,
      fontSize: `${parseFloat(cs.fontSize) * scale}px`,
      padding: `0 ${7 * scale}px`,
      fontWeight: cs.fontWeight,
      textAlign: cs.textAlign,
    });
  };
  place();
  td.classList.add("xe-editing");
  document.body.append(input);
  input.focus();
  input.select();

  let done = false;
  /**
   * 使用者真的改過才存：沒打過字的輸入框（例如沒拿到焦點、表格重畫時留下來的）結束時不寫回 Excel，
   * 免得把舊的值蓋回去（這段時間 Excel 可能已經改了這一格）。
   */
  let dirty = false;
  input.addEventListener("input", () => (dirty = true));
  let watch = 0;
  const finish = (commit: boolean, next?: { r: number; c: number }) => {
    if (done) return;
    done = true;
    current = null;
    cancelAnimationFrame(watch);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onScroll);
    td.classList.remove("xe-editing");
    const value = input.value;
    input.remove();
    const wrote = commit && dirty && value !== raw && writeEmbedCell(doc, tid, r, c, value);
    if (!next) return;
    // 存了之後嵌入會重畫：等畫好（換成新的表格）再到下一格
    whenDrawn(() => {
      const again = scope.querySelectorAll(".sheet-embed")[index]?.querySelector("table");
      if (!again || (wrote && again === table)) return null;
      return cellsOf(again).find((x) => at(x).r === next.r && at(x).c === next.c) ?? null;
    }, editEmbedCell);
  };
  const onScroll = () => finish(true);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onScroll);
  current = { finish: (commit) => finish(commit) };

  // 沒拿到焦點（別的東西搶走了）：輸入框打不了字，直接收掉
  if (document.activeElement !== input) {
    finish(false);
    return;
  }
  // 格子不在畫面上了（文件或 Excel 改了，嵌入重畫）：收掉輸入框，打過的字照存
  const check = () => {
    if (done) return;
    if (!td.isConnected || !input.isConnected) finish(true);
    else watch = requestAnimationFrame(check);
  };
  watch = requestAnimationFrame(check);

  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    } else if (e.key === "Enter" && e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      document.execCommand("insertText", false, "\n");
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      const all = cellsOf(table);
      const i = all.indexOf(td);
      let to: HTMLElement | undefined;
      if (e.key === "Tab") to = all[e.shiftKey ? i - 1 : i + 1];
      else to = all.filter((x) => at(x).c === c && at(x).r > r).sort((a, b) => at(a).r - at(b).r)[0];
      finish(true, to ? at(to) : undefined);
    }
  });
  input.addEventListener("blur", () => finish(true));
}

/* ─── 這個位置的樣子與資料檢視（參考 Notion 的 Linked database：Filter、Sort、Properties、欄的選單） ─── */

const SWATCH: Record<Theme, string> = { gray: "#7a8088", blue: "#2f7fd8", green: "#2e9e65", orange: "#e08a1e", red: "#d9534f", purple: "#7d5bc9" };
const SIZE_LABEL: Record<"small" | "normal" | "large", string> = { small: "Small", normal: "Normal", large: "Large" };

type ViewProps = { look: TableLook; labels: string[]; onChange: (look: TableLook) => void };

const shownCols = (look: TableLook, n: number) => new Set(look.cols?.length ? look.cols.filter((c) => c < n) : Array.from({ length: n }, (_x, c) => c));

/** 只顯示勾的欄（至少留一欄；全部勾就是沒設） */
function setShown(look: TableLook, n: number, next: Set<number>): TableLook | null {
  if (!next.size) return null;
  const cols = [...next].sort((a, b) => a - b);
  return { ...look, cols: cols.length === n ? undefined : cols };
}

function toggleMerge(look: TableLook, c: number, on: boolean): TableLook {
  const next = on ? [...new Set([...(look.merge ?? []), c])].sort((a, b) => a - b) : (look.merge ?? []).filter((x) => x !== c);
  return { ...look, merge: next.length ? next : undefined };
}

/** Properties：每一欄顯示／藏起來、合併相同的值（像 Notion 的 Properties 清單） */
function PropsControl({ look, labels, onChange }: ViewProps) {
  const shown = shownCols(look, labels.length);
  return (
    <div className="xe-props">
      <div className="xe-prop-head">
        <span>Column</span>
        <span title="Show this column here">Show</span>
        <span title="Cells stacked on top of each other with the same value become one cell">Merge</span>
      </div>
      {labels.map((l, c) => (
        <div key={c} className={`xe-prop${shown.has(c) ? "" : " off"}`}>
          <span className="xe-prop-name">{l}</span>
          <input
            type="checkbox"
            aria-label={`Show ${l}`}
            checked={shown.has(c)}
            disabled={shown.has(c) && shown.size === 1}
            onChange={() => {
              const next = new Set(shown);
              if (next.has(c)) next.delete(c);
              else next.add(c);
              const l2 = setShown(look, labels.length, next);
              if (l2) onChange(l2);
            }}
          />
          <input
            type="checkbox"
            aria-label={`Merge same values in ${l}`}
            checked={!!look.merge?.includes(c)}
            disabled={!shown.has(c)}
            onChange={(e) => onChange(toggleMerge(look, c, e.target.checked))}
          />
        </div>
      ))}
    </div>
  );
}

/** Sort：照哪一欄、升降冪 */
function SortControl({ look, labels, onChange }: ViewProps) {
  const n = labels.length;
  return (
    <div className="xe-sort">
      <select
        value={look.sort && look.sort.col < n ? look.sort.col : ""}
        onChange={(e) => onChange({ ...look, sort: e.target.value === "" ? undefined : { col: Number(e.target.value), desc: look.sort?.desc ?? false } })}
      >
        <option value="">Same as Excel</option>
        {labels.map((l, c) => (
          <option key={c} value={c}>
            {l}
          </option>
        ))}
      </select>
      {look.sort && (
        <div className="xe-seg">
          {[false, true].map((desc) => (
            <button key={String(desc)} className={look.sort!.desc === desc ? "on" : ""} onClick={() => onChange({ ...look, sort: { col: look.sort!.col, desc } })}>
              {desc ? "Descending" : "Ascending"}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Filter：這個位置自己的篩選（跟 Excel 的篩選同一套條件） */
function FilterControl({ look, labels, onChange }: ViewProps) {
  const filters = look.filters ?? [];
  const setFilters = (f: typeof filters) => onChange({ ...look, filters: f.length ? f : undefined });
  return (
    <div className="xe-filters">
      {filters.map((f, i) => (
        <div key={i} className="sv-rule">
          <div className="sv-rule-head">
            <select value={f.col} onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, col: Number(e.target.value) } : x)))}>
              {labels.map((l, c) => (
                <option key={c} value={c}>
                  {l}
                </option>
              ))}
            </select>
            <button className="sv-x" title="Delete this filter" onClick={() => setFilters(filters.filter((_x, j) => j !== i))}>
              <CloseIcon />
            </button>
          </div>
          <CondEditor cond={f} onChange={(p) => setFilters(filters.map((x, j) => (j === i ? { ...x, ...p } : x)))} />
        </div>
      ))}
      <button className="sv-add xe-add" onClick={() => setFilters([...filters, { col: look.cols?.[0] ?? 0, op: "contains", value: "" }])} title="Only show rows that match, here">
        <PlusIcon /> Add a Filter
      </button>
    </div>
  );
}

/**
 * 嵌入表格的資料檢視（欄、排序、篩選、合併），插入對話框（`SheetPicker`）用：全部放在一起。
 * labels 是每一欄的名稱（`columnLabels`）。
 */
export function TableViewControls(props: ViewProps & { pivot?: { json: string; id: string } }) {
  const src = props.pivot;
  return (
    <div className="xe-view">
      {src && (
        <>
          <div className="xe-label">Pivot table</div>
          <PivotFields
            look={props.look}
            names={columnNames(src.json, src.id) ?? props.labels}
            fields={pivotFields(src.json, src.id, props.look)}
            start={() => defaultPivotFor(src.json, src.id)}
            onChange={props.onChange}
          />
        </>
      )}
      <div className="xe-label">Properties</div>
      <PropsControl {...props} />
      <div className="xe-label">Sort</div>
      <SortControl {...props} />
      <div className="xe-label">Filter</div>
      <FilterControl {...props} />
    </div>
  );
}

/** 選單打開哪一部分：工具列的四個按鈕，或點了欄標題的欄選單 */
export type LookSection = "filter" | "sort" | "props" | "style" | "column" | "pivot";

/** 欄選單（點選取中表格的欄標題，像 Notion 點屬性名稱）：改名（改 Excel 的標題格）、排序、篩選、藏起來、合併相同的值、還原欄寬 */
/* ─── 平均、最適欄寬列高（使用者：「加一個平均欄寬高或最適高寬」，跟 Word 表格的 Distribute／AutoFit 一樣） ─── */

const hasKeys = (o: object | undefined) => !!o && Object.keys(o).length > 0;

/** 平均欄寬：看得到的欄一樣寬（表格仍撐滿文字框） */
export function evenColumns(look: TableLook, table: HTMLTableElement): TableLook {
  const cols = [...table.querySelectorAll<HTMLTableColElement>("col")];
  if (!cols.length) return look;
  const avg = Math.round(cols.reduce((a, c) => a + (Number(c.dataset.w) || 1), 0) / cols.length);
  const colw = { ...look.colw };
  for (const c of cols) colw[Number(c.dataset.c)] = Math.max(MIN_EMBED_COL_W, avg);
  return { ...look, colw };
}

/** 一格的字要多寬（照它算出來的字型；Word 的紙張縮放不影響 computed style） */
let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(el: HTMLElement): number {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  const cs = getComputedStyle(el);
  const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const lines = (el.textContent ?? "").split("\n");
  if (!measureCtx) return pad + Math.max(...lines.map((l) => l.length)) * 7;
  measureCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return pad + Math.max(...lines.map((l) => measureCtx!.measureText(l).width));
}

/** 最適欄寬：每一欄照它最長的字（跨欄的格子不算）；only 是只調那一欄 */
export function fitColumns(look: TableLook, table: HTMLTableElement, only?: number): TableLook {
  const widest = new Map<number, number>();
  for (const cell of table.querySelectorAll<HTMLTableCellElement>("td[data-c], th[data-c]")) {
    if (cell.colSpan > 1) continue;
    const c = Number(cell.dataset.c);
    if (only !== undefined && c !== only) continue;
    widest.set(c, Math.max(widest.get(c) ?? 0, textWidth(cell)));
  }
  if (!widest.size) return look;
  const colw = { ...look.colw };
  for (const [c, w] of widest) colw[c] = Math.max(MIN_EMBED_COL_W, Math.ceil(w + 6));
  return { ...look, colw };
}

/** 平均列高：所有列一樣高（總高不變） */
export function evenRows(look: TableLook, table: HTMLTableElement): TableLook {
  const rows = [...table.querySelectorAll<HTMLTableRowElement>("tr")];
  if (!rows.length) return look;
  const avg = Math.round(rows.reduce((a, r) => a + r.offsetHeight, 0) / rows.length);
  return { ...look, rowh: Math.max(MIN_EMBED_ROW_H, avg), rh: undefined };
}

/** 最適列高：照內容（Excel 調過的列高也不用） */
export const fitRows = (look: TableLook): TableLook => ({ ...look, rowh: "auto", rh: undefined });

function ColumnMenu(props: {
  look: TableLook;
  labels: string[];
  col: number;
  /** 點的標題格（Excel 的列、欄）與它的原始文字 */
  cell: { r: number; c: number };
  raw: string;
  onRename: (text: string) => void;
  onChange: (look: TableLook) => void;
  onFilter: () => void;
  onClose: () => void;
  table: () => HTMLTableElement | null;
}) {
  const { look, labels, col, onChange, onClose } = props;
  const shown = shownCols(look, labels.length);
  const item = (label: string, run: () => void, opts: { on?: boolean; disabled?: boolean } = {}) => (
    <button className={`xe-item${opts.on ? " on" : ""}`} disabled={opts.disabled} onClick={run}>
      <span>{label}</span>
      {opts.on && <span className="xe-item-check">✓</span>}
    </button>
  );
  return (
    <div className="xe-colmenu">
      <input
        className="xe-rename"
        defaultValue={props.raw}
        placeholder={labels[col]}
        spellCheck={false}
        aria-label="Column name (changes Excel)"
        onBlur={(e) => e.target.value !== props.raw && props.onRename(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <div className="xe-tip">Renaming changes the header in Excel.</div>
      <div className="popover-sep" />
      {item("Sort ascending", () => (onChange({ ...look, sort: { col, desc: false } }), onClose()), { on: look.sort?.col === col && !look.sort.desc })}
      {item("Sort descending", () => (onChange({ ...look, sort: { col, desc: true } }), onClose()), { on: look.sort?.col === col && look.sort.desc })}
      {item("Filter…", props.onFilter)}
      <div className="popover-sep" />
      {item("Merge same values", () => onChange(toggleMerge(look, col, !look.merge?.includes(col))), { on: !!look.merge?.includes(col) })}
      {item(
        "Hide in this copy",
        () => {
          const next = new Set(shown);
          next.delete(col);
          const l2 = setShown(look, labels.length, next);
          if (l2) onChange(l2);
          onClose();
        },
        { disabled: shown.size <= 1 },
      )}
      {item("Fit width to content", () => {
        const t = props.table();
        if (t) onChange(fitColumns(look, t, col));
      })}
      {look.colw?.[col] !== undefined &&
        item("Reset width", () => {
          const { [col]: _gone, ...rest } = look.colw!;
          onChange({ ...look, colw: Object.keys(rest).length ? rest : undefined });
        })}
    </div>
  );
}

/**
 * 嵌入表格這個位置的樣子：顏色、交錯列、字的大小、列高、欄寬列高的平均／最適／還原、回到 Excel 的樣子。
 * Word、簡報放在右邊 Format 的 Style 分頁（使用者：「把表格的樣式完全搬到Style中」，像 Pages 選了表格時的檢閱器），
 * 沒有檢閱器的地方（Note、日記、頁面）在浮動工具列的 Style 選單。外層 `.xe-panel` 讓兩個地方用同一套樣式。
 */
export function TableStyleControls(props: {
  look: TableLook;
  base: { theme: string; banded: boolean };
  /** 文件裡這張表格（平均、最適要量） */
  table: () => HTMLTableElement | null;
  onChange: (look: TableLook) => void;
  /**
   * 只畫哪一部分（使用者：「表格的Format 分成Sytle Text Layout」，檢閱器的三個分頁）：
   * style 是顏色、交錯列、回到 Excel 的樣子；text 是字的大小；layout 是列高與欄寬列高的平均／最適／還原。沒有就是全部（浮動選單）。
   */
  part?: TablePart;
}) {
  const { look, base, onChange } = props;
  const show = (p: TablePart) => !props.part || props.part === p;
  const banded = look.banded ?? base.banded;
  // 一列一列調過、照內容、拖出來的高度都不是三個預設之一
  const rowPreset = hasKeys(look.rh) || look.rowh === "auto" ? null : !look.rowh ? "normal" : look.rowh === ROW_HEIGHTS.compact ? "compact" : look.rowh === ROW_HEIGHTS.tall ? "tall" : null;
  const rowNote = hasKeys(look.rh) ? " · adjusted" : look.rowh === "auto" ? " · fit to content" : rowPreset === null && look.rowh ? ` · ${look.rowh}px` : "";
  const withTable = (fn: (t: HTMLTableElement) => TableLook) => () => {
    const t = props.table();
    if (t) onChange(fn(t));
  };
  return (
    <div className="xe-panel">
      {show("style") && (
        <>
          <div className="xe-label">Color</div>
          <div className="xe-swatches">
            <button className={`xe-auto${!look.theme ? " on" : ""}`} title="Same as in Excel" onClick={() => onChange({ ...look, theme: undefined })}>
              Excel
            </button>
            {THEMES.map((t) => (
              <button
                key={t}
                className={`xe-swatch${look.theme === t ? " on" : ""}`}
                style={{ background: SWATCH[t] }}
                title={t[0].toUpperCase() + t.slice(1)}
                aria-label={t}
                onClick={() => onChange({ ...look, theme: t })}
              />
            ))}
            <button className={`xe-swatch plain${look.theme === "plain" ? " on" : ""}`} title="No color" aria-label="No color" onClick={() => onChange({ ...look, theme: "plain" })} />
          </div>
          <label className="xe-check">
            <input type="checkbox" checked={banded} onChange={(e) => onChange({ ...look, banded: e.target.checked === base.banded ? undefined : e.target.checked })} />
            Banded rows
          </label>
        </>
      )}
      {show("text") && <TableTextControls look={look} onChange={onChange} />}
      {show("layout") && (
        <>
          <div className="xe-label">Row height{rowNote}</div>
          <div className="xe-seg">
            {(["compact", "normal", "tall"] as const).map((r) => (
              <button key={r} className={rowPreset === r ? "on" : ""} onClick={() => onChange({ ...look, rowh: r === "normal" ? undefined : ROW_HEIGHTS[r], rh: undefined })}>
                {r === "compact" ? "Compact" : r === "normal" ? "Normal" : "Tall"}
              </button>
            ))}
          </div>
          <div className="xe-label">Columns</div>
          <div className="xe-btns">
            <button title="Make every column the same width" onClick={withTable((t) => evenColumns(look, t))}>
              Distribute
            </button>
            <button title="Size each column to its longest text" onClick={withTable((t) => fitColumns(look, t))}>
              Fit content
            </button>
            <button title="Widths from Excel" disabled={!hasKeys(look.colw)} onClick={() => onChange({ ...look, colw: undefined })}>
              Reset
            </button>
          </div>
          <div className="xe-label">Rows</div>
          <div className="xe-btns">
            <button title="Make every row the same height" onClick={withTable((t) => evenRows(look, t))}>
              Distribute
            </button>
            <button title="Rows as tall as their text" className={look.rowh === "auto" && !hasKeys(look.rh) ? "on" : ""} onClick={() => onChange(fitRows(look))}>
              Fit content
            </button>
            <button title="Heights from Excel" disabled={!look.rowh && !hasKeys(look.rh)} onClick={() => onChange({ ...look, rowh: undefined, rh: undefined })}>
              Reset
            </button>
          </div>
          <div className="xe-tip">Or drag a column’s right edge, or any row’s bottom edge, in the table.</div>
        </>
      )}
      {show("style") && (
        <>
          <div className="popover-sep" />
          <button className="xe-reset" disabled={!hasStyle(look)} onClick={() => onChange(viewOnly(look))}>
            Use Excel’s style
          </button>
        </>
      )}
    </div>
  );
}

/**
 * 表格文字的樣子（使用者：「Text的分頁增加調整文字的樣式」，參考 Pages 表格的 Text 檢閱器）：
 * 字型、字的大小、粗體／斜體／底線、文字顏色、對齊、自動換行；整張表格一起，只改這個位置。
 */
function TableTextControls(props: { look: TableLook; onChange: (look: TableLook) => void }) {
  const { look, onChange } = props;
  const [colors, setColors] = useState(false);
  const toggle = (k: "bold" | "italic" | "underline") => onChange({ ...look, [k]: look[k] ? undefined : true });
  return (
    <>
      <div className="xe-label">Font</div>
      <select className="xe-select" value={look.font ?? ""} onChange={(e) => onChange({ ...look, font: e.target.value || undefined })}>
        <option value="">Same as the document</option>
        {BLOCK_FONTS.map((f) => (
          <option key={f.label} value={f.label} style={{ fontFamily: f.css }}>
            {f.label}
          </option>
        ))}
      </select>
      <div className="xe-label">Size</div>
      <div className="xe-seg">
        {(["small", "normal", "large"] as const).map((s) => (
          <button key={s} className={(look.size ?? "normal") === s ? "on" : ""} onClick={() => onChange({ ...look, size: s === "normal" ? undefined : (s as (typeof TEXT_SIZES)[number]) })}>
            {SIZE_LABEL[s]}
          </button>
        ))}
      </div>
      <div className="xe-label">Style</div>
      <div className="xe-text-row">
        <div className="xe-seg xe-marks">
          <button className={look.bold ? "on" : ""} title="Bold — whole table" aria-pressed={!!look.bold} onClick={() => toggle("bold")}>
            <b>B</b>
          </button>
          <button className={look.italic ? "on" : ""} title="Italic — whole table" aria-pressed={!!look.italic} onClick={() => toggle("italic")}>
            <i style={{ fontFamily: "Georgia, serif" }}>I</i>
          </button>
          <button className={look.underline ? "on" : ""} title="Underline — whole table" aria-pressed={!!look.underline} onClick={() => toggle("underline")}>
            <u>U</u>
          </button>
        </div>
        <button className={`xe-color${colors ? " open" : ""}`} title={look.color ? `Text color: ${inkLabel(look.color)}` : "Text color"} aria-expanded={colors} onClick={() => setColors((v) => !v)}>
          <span className="xe-color-a">A</span>
          <i style={{ background: look.color ? inkCss("tc", look.color) : "var(--ed-text)" }} />
          <span className="xe-caret">⌄</span>
        </button>
      </div>
      {colors && (
        <div className="xe-colors">
          <ColorMenu
            kind="color"
            value={look.color ?? null}
            noneLabel="Same as Excel"
            onPick={(c) => {
              setColors(false);
              onChange({ ...look, color: c ?? undefined });
            }}
          />
        </div>
      )}
      <div className="xe-label">Alignment</div>
      <div className="xe-seg">
        <button className={!look.align ? "on" : ""} title="Numbers right, text left (like Excel)" onClick={() => onChange({ ...look, align: undefined })}>
          Auto
        </button>
        {TABLE_ALIGNS.map((a) => (
          <button key={a} className={look.align === a ? "on" : ""} onClick={() => onChange({ ...look, align: a })}>
            {a[0].toUpperCase() + a.slice(1)}
          </button>
        ))}
      </div>
      <label className="xe-check">
        <input type="checkbox" checked={!look.nowrap} onChange={(e) => onChange({ ...look, nowrap: e.target.checked ? undefined : true })} />
        Wrap text
      </label>
      <button
        className="xe-reset"
        disabled={!hasTextStyle(look)}
        onClick={() => onChange({ ...look, font: undefined, size: undefined, bold: undefined, italic: undefined, underline: undefined, color: undefined, align: undefined, nowrap: undefined })}
      >
        Reset text
      </button>
      {look.font && !tableFont(look.font) && <div className="xe-tip">This font is not available.</div>}
    </>
  );
}

/** 檢閱器裡表格樣子的分頁 */
export type TablePart = "style" | "text" | "layout";

const SECTION_TITLE: Record<Exclude<LookSection, "column">, string> = { filter: "Filter", sort: "Sort", props: "Properties", style: "Style", pivot: "Pivot table" };

/**
 * 嵌入表格的選單（選取表格後上方工具列的 Filter、Sort、Properties、Style，或點欄標題）：只改這個位置的選項（`TableLook`），
 * 欄名改的是 Excel。base 是 Excel 裡表格本來的主題與交錯底色（沒有選項時顯示的樣子）。
 */
export function TableLookMenu(props: {
  look: TableLook;
  /** `檔案/標題` 與表格 id：拿欄名、改標題格 */
  doc: string;
  id: string;
  base: { theme: string; banded: boolean };
  section?: LookSection;
  /** 欄選單：點的標題格 */
  cell?: { r: number; c: number };
  /** 文件裡這個嵌入的表格（平均、最適欄寬列高要量） */
  table: () => HTMLTableElement | null;
  x: number;
  y: number;
  onChange: (look: TableLook) => void;
  onClose: () => void;
}) {
  const { look, base, onChange, onClose } = props;
  const [section, setSection] = useState<LookSection>(props.section ?? "style");
  useEffect(() => setSection(props.section ?? "style"), [props.section, props.cell?.r, props.cell?.c]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 關掉之前先讓輸入框失去焦點：篩選的值、欄名在 blur 時才存
    const close = () => {
      const a = document.activeElement;
      if (a instanceof HTMLElement && ref.current?.contains(a)) a.blur();
      onClose();
    };
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [onClose]);
  const json = sheetSource(props.doc);
  const labels = json === undefined ? null : columnLabels(json, props.id);
  const left = Math.max(8, Math.min(props.x, window.innerWidth - 288));
  const top = Math.max(8, Math.min(props.y, window.innerHeight - 200));
  const view = labels ? { look, labels, onChange } : null;

  let content: ReactNode = null;
  if (section === "column" && view && props.cell && json !== undefined) {
    const t = parseWorkbook(json).sheets.flatMap((s) => s.tables).find((x) => x.id === props.id);
    content = (
      <ColumnMenu
        {...view}
        col={props.cell.c}
        cell={props.cell}
        raw={t?.cells[key(props.cell.r, props.cell.c)]?.v ?? ""}
        onRename={(text) => writeEmbedCell(props.doc, props.id, props.cell!.r, props.cell!.c, text)}
        onFilter={() => {
          onChange({ ...look, filters: [...(look.filters ?? []), { col: props.cell!.c, op: "contains", value: "" }] });
          setSection("filter");
        }}
        onClose={onClose}
        table={props.table}
      />
    );
  } else if (section === "filter" && view) {
    content = <FilterControl {...view} />;
  } else if (section === "sort" && view) {
    content = <SortControl {...view} />;
  } else if (section === "pivot" && view && json !== undefined) {
    content = (
      <PivotFields
        look={look}
        names={columnNames(json, props.id) ?? view.labels}
        fields={pivotFields(json, props.id, look)}
        start={() => defaultPivotFor(json, props.id)}
        onChange={onChange}
      />
    );
  } else if (section === "props" && view) {
    content = (
      <>
        {isPivot(look.pivot) && <p className="xe-tip">Pivot table: Show applies to the original table; Merge works on the row fields.</p>}
        <PropsControl {...view} />
        <button className="xe-reset" disabled={!look.cols?.length && !look.merge?.length} onClick={() => onChange({ ...look, cols: undefined, merge: undefined })}>
          Show all, merge none
        </button>
      </>
    );
  } else {
    content = <TableStyleControls look={look} base={base} table={props.table} onChange={onChange} />;
  }

  return createPortal(
    <div
      ref={ref}
      className={`popover xe-menu editor-ui xe-sec-${section}`}
      style={{ left, top, maxHeight: window.innerHeight - top - 8 }}
      // 輸入框、下拉選單要能拿到焦點；其他按了不搶走編輯器的焦點
      onMouseDown={(e) => !(e.target as HTMLElement).closest("input, select") && e.preventDefault()}
      role="dialog"
      aria-label={section === "column" ? "Column" : `Table ${SECTION_TITLE[section]}`}
    >
      {section !== "column" && <div className="xe-menu-title">{SECTION_TITLE[section]}</div>}
      <div className="xe-view">{content}</div>
      {section !== "column" && <div className="xe-note">Only changes this copy. The data is shared with Excel.</div>}
    </div>,
    document.body,
  );
}

/**
 * 「＋ New」：在 Excel 的表格加一列（表尾列之前），畫好之後打開新列第一個看得到的格子。
 * 像 Notion：這個位置有「等於／包含／開頭是」的篩選時，新的一列先填上那個值，才不會一加就被篩掉。
 */
export function addEmbedRow(box: HTMLElement): void {
  const doc = box.dataset.doc;
  const tid = box.dataset.object;
  if (!doc || !tid || !writer) return;
  const json = sheetSource(doc);
  const t = json === undefined ? null : parseWorkbook(json).sheets.flatMap((s) => s.tables).find((x) => x.id === tid);
  if (!t) return;
  const at = t.rows - t.fr;
  const scope = box.closest<HTMLElement>(".row") ?? box.parentElement ?? document.body;
  const index = [...scope.querySelectorAll(".sheet-embed")].indexOf(box);
  const old = box.querySelector("table");
  const look = parseLook(objectRef(box.dataset.page ?? "")?.opts ?? "");
  const fill = (look.filters ?? []).filter((f) => (f.op === "eq" || f.op === "contains" || f.op === "begins") && f.value.trim() && f.col < t.cols);
  const ok = writer(doc, (wb) => fill.reduce((w, f) => setCell(w, tid, at, f.col, f.value), insertRows(wb, tid, at, 1)));
  if (!ok) return;
  // 等畫好（新的一列出現）再打開；先打開還沒填的格子。被這個位置的篩選藏起來就不打開
  whenDrawn(() => {
    const again = scope.querySelectorAll(".sheet-embed")[index]?.querySelector("table");
    // 舊的表格（有表尾列時同一個列號是表尾）不算
    const cells = again && again !== old ? [...again.querySelectorAll<HTMLElement>(`[data-r="${at}"]`)] : [];
    return cells.find((x) => !fill.some((f) => String(f.col) === x.dataset.c)) ?? cells[0] ?? null;
  }, editEmbedCell);
}

/** 文件重畫是非同步的（App 改了活頁簿 → 重新渲染）：每一格畫面找一次，找到就做，最多等 1.5 秒 */
function whenDrawn(find: () => HTMLElement | null, run: (el: HTMLElement) => void, ms = 1500): void {
  const t0 = performance.now();
  const tick = () => {
    const el = find();
    if (el) run(el);
    else if (performance.now() - t0 < ms) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
