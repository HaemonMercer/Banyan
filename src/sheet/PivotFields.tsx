import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "../editor/icons";
import {
  areasOf,
  isPivot,
  moveInArea,
  PIVOT_FN_LABEL,
  PIVOT_FNS,
  placeField,
  removeField,
  SHOW_AS,
  SHOW_AS_LABEL,
  valueLabel,
  type PivotArea,
  type PivotSpec,
} from "./pivot";
import type { TableLook } from "./sheetEmbed";

/**
 * 樞紐分析的欄位清單（使用者：「參考其他Pivot Table 的UI和UX」，參考 Excel 的「樞紐分析表欄位」窗格、Google 試算表的樞紐分析表編輯器、Numbers 的樞紐分析選項）：
 * - 上面是所有欄位（可以搜尋），勾一個欄位：數字放進 Values（Sum）、其他放進 Rows；取消勾選就從所有區域拿掉。
 * - 下面是四個區域：Filters、Columns、Rows、Values。欄位（清單裡的或區域裡的）用指標拖到別的區域、同一個區域裡排順序，
 *   區域裡的拖到外面就拿掉（跟 Excel 一樣）。拖曳用指標事件（Tauri 收不到 HTML5 drag）。
 * - 區域裡的欄位點「▾」：Rows／Columns 是排序與要顯示的項目，Filters 是項目勾選，Values 是彙總方式與值的顯示方式；都可以搬到別的區域或拿掉。
 * - 最下面是 Grand totals、Subtotals 與「Show the original table」。
 * 檢閱器的 Pivot 分頁（Word、簡報）、浮動選單、插入對話框共用。
 */
export function PivotFields(props: {
  look: TableLook;
  /** 每一欄的名稱 */
  names: string[];
  /** 每一欄是不是數字、所有項目 */
  fields: { numeric: boolean[]; items: (c: number) => string[] } | null;
  /** 建議的樞紐分析（第一個文字欄分組、第一個數字欄加總） */
  start: () => PivotSpec;
  onChange: (look: TableLook) => void;
}) {
  const { look, names, fields } = props;
  const spec: PivotSpec = look.pivot ?? {};
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<{ area: PivotArea; index: number } | null>(null);
  const [drag, setDrag] = useState<{ label: string; x: number; y: number; over: PivotArea | null; at: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  /** 改樞紐分析：開、關的時候清掉欄寬、列高、排序、合併（輸出的欄列跟原本的不一樣） */
  const set = (next: PivotSpec) => {
    const was = isPivot(look.pivot);
    const now = isPivot(next);
    const clean = (s: PivotSpec) => (Object.keys(s).length ? s : undefined);
    props.onChange(was === now ? { ...look, pivot: clean(next) } : { ...look, pivot: clean(next), colw: undefined, rh: undefined, sort: undefined, merge: undefined });
  };
  const numeric = (c: number) => !!fields?.numeric[c];
  const nameOf = (c: number) => names[c] ?? `Column ${c + 1}`;

  const toggleField = (c: number, on: boolean) => {
    if (!on) {
      // 從每一個區域拿掉（Values 可能有好幾個）
      let next = spec;
      for (;;) {
        const vi = (next.values ?? []).findIndex((v) => v.col === c);
        if (vi < 0) break;
        next = removeField(next, "values", vi);
      }
      const ri = (next.rows ?? []).indexOf(c);
      if (ri >= 0) next = removeField(next, "rows", ri);
      const fi = (next.filterCols ?? []).indexOf(c);
      if (fi >= 0) next = removeField(next, "filters", fi);
      if (next.col === c) next = removeField(next, "columns", 0);
      set(next);
    } else set(placeField(spec, c, numeric(c) ? "values" : "rows", Infinity, numeric(c) ? "sum" : "count"));
  };

  // ─── 拖曳（指標事件） ───
  const startDrag = (e: React.PointerEvent, label: string, from: { field: number } | { area: PivotArea; index: number }) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("input, button, select")) return;
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    let last: { over: PivotArea | null; at: number } = { over: null, at: 0 };
    const where = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-pv-area]");
      if (!el || !rootRef.current?.contains(el)) return { over: null, at: 0 };
      const area = el.dataset.pvArea as PivotArea;
      const chips = [...el.querySelectorAll<HTMLElement>("[data-pv-chip]")];
      const at = chips.filter((c) => {
        const r = c.getBoundingClientRect();
        return r.top + r.height / 2 < y;
      }).length;
      return { over: area, at };
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      last = where(ev.clientX, ev.clientY);
      setDrag({ label, x: ev.clientX, y: ev.clientY, ...last });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDrag(null);
      if (!moved) return;
      const { over, at } = last;
      if ("field" in from) {
        if (over) set(placeField(spec, from.field, over, at, numeric(from.field) ? "sum" : "count"));
        return;
      }
      // 區域裡的欄位：拖到外面拿掉；同一個區域排順序；別的區域就搬過去
      if (!over) {
        set(removeField(spec, from.area, from.index));
        return;
      }
      if (over === from.area && over !== "columns") {
        set(moveInArea(spec, over, from.index, at));
        return;
      }
      if (over === from.area) return;
      const col = colIn(spec, from.area, from.index);
      if (col === undefined) return;
      const fn = from.area === "values" ? spec.values![from.index].fn : numeric(col) ? "sum" : "count";
      set(placeField(removeField(spec, from.area, from.index), col, over, at, fn));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const chipsOf = (area: PivotArea): { label: string; col: number }[] =>
    area === "rows"
      ? (spec.rows ?? []).map((c) => ({ label: nameOf(c), col: c }))
      : area === "columns"
        ? spec.col !== undefined
          ? [{ label: nameOf(spec.col), col: spec.col }]
          : []
        : area === "filters"
          ? (spec.filterCols ?? []).map((c) => ({ label: nameOf(c), col: c }))
          : (spec.values ?? []).map((v) => ({ label: valueLabel(v, names), col: v.col }));

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = names.map((n, c) => ({ n, c })).filter(({ n }) => words.every((w) => n.toLowerCase().includes(w)));
  const pivoting = isPivot(spec);

  return (
    <div className="pv" ref={rootRef}>
      <input className="pv-search" value={query} placeholder="Search fields" data-no-predict data-no-assist onChange={(e) => setQuery(e.target.value)} />
      <div className="pv-fields" role="list" aria-label="Fields">
        {shown.map(({ n, c }) => {
          const where = areasOf(spec, c);
          return (
            <div key={c} className={`pv-field${where.length ? " on" : ""}`} role="listitem" onPointerDown={(e) => startDrag(e, n, { field: c })} title="Drag to an area below">
              <input type="checkbox" checked={where.length > 0} aria-label={`Use ${n}`} onChange={(e) => toggleField(c, e.target.checked)} />
              <span className="pv-field-name">{n}</span>
              <span className="pv-field-kind">{numeric(c) ? "123" : "Abc"}</span>
            </div>
          );
        })}
        {!shown.length && <div className="pv-none">No matching fields</div>}
      </div>
      {!pivoting && (
        <div className="pv-intro">
          Check a field, or drag it to Rows or Values, to make a pivot table.{" "}
          <button className="pv-link" onClick={() => set({ ...(look.pivot ?? {}), ...props.start() })}>
            Suggest one
          </button>
        </div>
      )}
      {(["filters", "columns", "rows", "values"] as const).map((area) => {
        const chips = chipsOf(area);
        return (
          <div key={area} className={`pv-area${drag?.over === area ? " over" : ""}`} data-pv-area={area}>
            <div className="pv-area-title">
              <AreaIcon area={area} /> {AREA_LABEL[area]}
            </div>
            {chips.map((chip, i) => (
              <div key={`${area}${i}`} className="pv-chip-wrap">
                {drag?.over === area && drag.at === i && <div className="pv-insert" />}
                <div className="pv-chip" data-pv-chip onPointerDown={(e) => startDrag(e, chip.label, { area, index: i })}>
                  <span className="pv-chip-label">{chip.label}</span>
                  {area !== "values" && spec.hide?.[chip.col]?.length ? <span className="pv-chip-filtered" title="Some items are hidden">●</span> : null}
                  <button className="pv-chip-menu" title="Options" aria-haspopup="menu" aria-expanded={menu?.area === area && menu.index === i} onClick={() => setMenu(menu?.area === area && menu.index === i ? null : { area, index: i })}>
                    ▾
                  </button>
                </div>
                {menu?.area === area && menu.index === i && (
                  <ChipMenu
                    area={area}
                    index={i}
                    col={chip.col}
                    spec={spec}
                    items={fields?.items(chip.col) ?? []}
                    onSet={set}
                    onClose={() => setMenu(null)}
                  />
                )}
              </div>
            ))}
            {drag?.over === area && drag.at >= chips.length && <div className="pv-insert" />}
            {!chips.length && <div className="pv-drop">{AREA_HINT[area]}</div>}
          </div>
        );
      })}
      <label className="xe-check">
        <input type="checkbox" checked={!spec.noTotals} disabled={!pivoting} onChange={(e) => set({ ...spec, noTotals: e.target.checked ? undefined : true })} />
        Grand totals
      </label>
      <label className="xe-check" title="A total row under each group of the first row field (needs two row fields)">
        <input type="checkbox" checked={!spec.noSub} disabled={!pivoting || (spec.rows?.length ?? 0) < 2} onChange={(e) => set({ ...spec, noSub: e.target.checked ? undefined : true })} />
        Subtotals
      </label>
      {pivoting && (
        <button className="xe-reset" onClick={() => set({})}>
          Show the original table
        </button>
      )}
      {drag &&
        createPortal(
          <div className="pv-ghost" style={{ left: drag.x + 10, top: drag.y + 6 }}>
            {drag.label}
          </div>,
          document.body,
        )}
    </div>
  );
}

const AREA_LABEL: Record<PivotArea, string> = { filters: "Filters", columns: "Columns", rows: "Rows", values: "Values" };
const AREA_HINT: Record<PivotArea, string> = {
  filters: "Drag a field here to filter by it",
  columns: "Drag a field here to spread it across",
  rows: "Drag a field here to group by it",
  values: "Drag a field here to add it up",
};

/** 區域裡第 index 個是哪一欄 */
function colIn(spec: PivotSpec, area: PivotArea, index: number): number | undefined {
  return area === "rows" ? spec.rows?.[index] : area === "columns" ? spec.col : area === "filters" ? spec.filterCols?.[index] : spec.values?.[index]?.col;
}

function AreaIcon(props: { area: PivotArea }) {
  const paths: Record<PivotArea, ReactNode> = {
    filters: <path d="M2.5 4h11M4.5 8h7M6.5 12h3" />,
    columns: (
      <>
        <rect x="2" y="3" width="12" height="10" rx="1.5" />
        <path d="M6 3v10M10 3v10" />
      </>
    ),
    rows: (
      <>
        <rect x="2" y="3" width="12" height="10" rx="1.5" />
        <path d="M2 6.5h12M2 9.5h12" />
      </>
    ),
    values: <path d="M11.5 3.5h-7l4 4.5-4 4.5h7" />,
  };
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[props.area]}
    </svg>
  );
}

/** 區域裡欄位的選單 */
function ChipMenu(props: { area: PivotArea; index: number; col: number; spec: PivotSpec; items: string[]; onSet: (s: PivotSpec) => void; onClose: () => void }) {
  const { area, index, col, spec, onSet, onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !t.closest(".pv-chip-menu")) onClose();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [onClose]);
  const hide = new Set(spec.hide?.[col] ?? []);
  const setHide = (next: Set<string>) => onSet({ ...spec, hide: { ...spec.hide, [col]: [...next] } });
  const moveTo = (to: PivotArea) => {
    const fn = area === "values" ? spec.values![index].fn : "sum";
    onSet(placeField(removeField(spec, area, index), col, to, Infinity, fn));
    onClose();
  };
  const desc = spec.desc?.includes(col) ?? false;
  const value = area === "values" ? spec.values?.[index] : undefined;
  return (
    <div className="pv-menu" ref={ref} role="menu">
      {value && (
        <>
          <div className="xe-label">Summarize by</div>
          <div className="pv-opts">
            {PIVOT_FNS.map((fn) => (
              <button key={fn} className={value.fn === fn ? "on" : ""} onClick={() => onSet({ ...spec, values: spec.values!.map((v, i) => (i === index ? { ...v, fn } : v)) })}>
                {PIVOT_FN_LABEL[fn]}
              </button>
            ))}
          </div>
          <div className="xe-label">Show values as</div>
          <select
            className="xe-select"
            value={value.show ?? ""}
            onChange={(e) => onSet({ ...spec, values: spec.values!.map((v, i) => (i === index ? { ...v, show: (e.target.value || undefined) as typeof v.show } : v)) })}
          >
            <option value="">No calculation</option>
            {SHOW_AS.map((s) => (
              <option key={s} value={s}>
                {SHOW_AS_LABEL[s][0].toUpperCase() + SHOW_AS_LABEL[s].slice(1)}
              </option>
            ))}
          </select>
        </>
      )}
      {(area === "rows" || area === "columns") && (
        <>
          <div className="xe-label">Order</div>
          <div className="pv-opts">
            <button className={!desc ? "on" : ""} onClick={() => onSet({ ...spec, desc: (spec.desc ?? []).filter((c) => c !== col) })}>
              A → Z
            </button>
            <button className={desc ? "on" : ""} onClick={() => onSet({ ...spec, desc: [...(spec.desc ?? []).filter((c) => c !== col), col] })}>
              Z → A
            </button>
          </div>
        </>
      )}
      {area !== "values" && (
        <>
          <div className="xe-label">Show items</div>
          <div className="pv-items">
            <label className="xe-check">
              <input type="checkbox" checked={!hide.size} onChange={(e) => setHide(e.target.checked ? new Set() : new Set(props.items))} />
              <b>Select all</b>
            </label>
            {props.items.map((item) => (
              <label key={item} className="xe-check">
                <input
                  type="checkbox"
                  checked={!hide.has(item)}
                  onChange={(e) => {
                    const next = new Set(hide);
                    if (e.target.checked) next.delete(item);
                    else next.add(item);
                    setHide(next);
                  }}
                />
                <span>{item}</span>
              </label>
            ))}
          </div>
        </>
      )}
      <div className="popover-sep" />
      <div className="xe-label">Move to</div>
      <div className="pv-opts">
        {(["filters", "columns", "rows", "values"] as const)
          .filter((a) => a !== area)
          .map((a) => (
            <button key={a} onClick={() => moveTo(a)}>
              {AREA_LABEL[a]}
            </button>
          ))}
      </div>
      <button
        className="xe-reset pv-remove"
        onClick={() => {
          onSet(removeField(spec, area, index));
          onClose();
        }}
      >
        <CloseIcon /> Remove field
      </button>
    </div>
  );
}
