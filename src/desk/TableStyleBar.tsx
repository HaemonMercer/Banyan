import { usePopup } from "./MindMapStyle";
import { THEMES, type Align, type Style, type Table, type Theme } from "../sheet/model";

/**
 * 白板上表格的樣式列（和卡片、心智圖的樣式列同一個樣子：固定在畫面下方中央，按下時不搶焦點，選單往上打開）。
 * `TableStyleBar`：選取表格卡片時，改整張表格（配色主題、交錯列、標題列、標題欄、表尾列、名稱）；
 * `CellStyleBar`：在表格裡選了格子時，改選取的格子（粗斜體、底線、刪除線、對齊、文字顏色、填色、換行、合併）。
 */

const THEME_LABEL: Record<Theme, string> = { gray: "Gray", blue: "Blue", green: "Green", orange: "Orange", red: "Red", purple: "Purple" };
const THEME_COLOR: Record<Theme, string> = { gray: "#7a8088", blue: "#2f7fd8", green: "#2e9e65", orange: "#e08a1e", red: "#d9534f", purple: "#7d5bc9" };

/** 表格樣式列要改的東西 */
export type TablePatch = Partial<Pick<Table, "theme" | "banded" | "hr" | "hc" | "fr" | "showName">>;

export function TableStyleBar(props: {
  /** 第一張表格（顯示目前的樣式） */
  table: Table;
  /** 選了幾張表格卡片 */
  count: number;
  onPatch: (patch: TablePatch) => void;
}) {
  const [open, setOpen] = usePopup<"theme">();
  const t = props.table;
  const toggle = (label: string, on: boolean, patch: TablePatch, icon: React.ReactNode) => (
    <button className={`mmb-btn${on ? " on" : ""}`} title={label} aria-label={label} aria-pressed={on} onClick={() => props.onPatch(patch)}>
      {icon}
    </button>
  );
  return (
    <div className="mm-bar table-bar board-ui" onPointerDown={(e) => e.preventDefault()} role="toolbar" aria-label="Table style">
      {props.count > 1 && <span className="mmb-count">{props.count} tables</span>}
      <div className="mmb-group rel">
        <button className={`mmb-btn mmb-open wide${open === "theme" ? " on" : ""}`} onClick={() => setOpen(open ? null : "theme")} title="Table style">
          <ThemeThumb theme={t.theme} />
          <span className="mmb-text">{THEME_LABEL[t.theme]}</span>
          <span className="mmb-caret">▴</span>
        </button>
        {open === "theme" && (
          <div className="popover mmb-pop tables">
            <div className="popover-title">Table style</div>
            <div className="mmb-tables">
              {THEMES.map((th) => (
                <button
                  key={th}
                  className={`mmb-btn${t.theme === th ? " on" : ""}`}
                  title={THEME_LABEL[th]}
                  onClick={() => {
                    props.onPatch({ theme: th });
                    setOpen(null);
                  }}
                >
                  <ThemeThumb theme={th} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <span className="mmb-sep" />
      <div className="mmb-group">
        {toggle("Header row", t.hr > 0, { hr: t.hr > 0 ? 0 : 1 }, <GridThumb part="row" />)}
        {toggle("Header column", t.hc > 0, { hc: t.hc > 0 ? 0 : 1 }, <GridThumb part="col" />)}
        {toggle("Footer row", t.fr > 0, { fr: t.fr > 0 ? 0 : 1 }, <GridThumb part="foot" />)}
        {toggle("Alternating row color", t.banded, { banded: !t.banded }, <GridThumb part="band" />)}
      </div>
      <span className="mmb-sep" />
      {toggle("Show title", t.showName, { showName: !t.showName }, <span className="mmb-text">Title</span>)}
    </div>
  );
}

const TEXT_COLORS = ["#e03e3e", "#d9730d", "#c29100", "#0f7b6c", "#0b6e99", "#6940a5", "#ad1a72", "#787774"];
const FILL_COLORS = ["#fbe4e4", "#fbecdd", "#fbf3db", "#ddedea", "#ddebf1", "#eae4f2", "#f4dfeb", "#ebeced"];

/** 樣式列上往上打開的選單裡的一項（null 是分隔線） */
export interface BarItem {
  label: string;
  hint?: string;
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/** 樣式列上的選單按鈕（Insert、Formula、Chart、資料格式、框線、字級…，內容由 `SheetView` 給） */
export interface BarMenu {
  id: string;
  icon: React.ReactNode;
  title: string;
  disabled?: boolean;
  items: (BarItem | null)[];
}

/** Excel 的檢閱器：在白板上浮在右邊 */
export type BoardPanel = "format" | "organize";

/**
 * 白板上表格的 Excel 樣式列：選了格子時是格子的樣式（前面是 Insert、Formula、Chart 選單，後面是資料格式、框線、字級），
 * 選了圖表時只有圖表的選單；最後是 Format、Organize（打開浮在白板右邊的 Excel 檢閱器）。
 */
export function CellStyleBar(props: {
  /** 選取範圍左上角那一格的樣式（沒有：選的是圖表，不畫格子的樣式） */
  style?: Style;
  onStyle: (patch: Partial<Record<keyof Style, unknown>>) => void;
  /** 合併格子：選取範圍碰到合併的格子是 "unmerge"，選了不只一格是 "merge"，只選一格是 null（按鈕停用） */
  merge: "merge" | "unmerge" | null;
  onMerge: () => void;
  /** 最前面的選單（Insert、Formula、Chart） */
  menus: BarMenu[];
  /** 顏色後面的選單（資料格式、框線、字級） */
  formats: BarMenu[];
  panel: BoardPanel | null;
  onPanel: (p: BoardPanel | null) => void;
}) {
  const [open, setOpen] = usePopup<string>();
  const s = props.style;
  const menu = (m: BarMenu) => (
    <div className="mmb-group rel" key={m.id}>
      <button
        className={`mmb-btn mmb-open${open === m.id ? " on" : ""}`}
        disabled={m.disabled}
        onClick={() => setOpen(open === m.id ? null : m.id)}
        title={m.title}
        aria-label={m.title}
      >
        {m.icon}
        <span className="mmb-caret">▴</span>
      </button>
      {open === m.id && (
        <div className="popover mmb-pop mmb-list">
          <div className="popover-title">{m.title}</div>
          {m.items.map((it, i) =>
            it ? (
              <button
                key={i}
                className={it.on ? "active" : undefined}
                disabled={it.disabled}
                onClick={() => {
                  setOpen(null);
                  it.onClick();
                }}
              >
                <span className="mmb-check">{it.on ? "✓" : ""}</span>
                <span className="label">{it.label}</span>
                {it.hint && <span className="hint">{it.hint}</span>}
              </button>
            ) : (
              <div key={i} className="popover-sep" />
            ),
          )}
        </div>
      )}
    </div>
  );
  const panelBtn = (p: BoardPanel, label: string, title: string) => (
    <button className={`mmb-btn${props.panel === p ? " on" : ""}`} title={title} aria-pressed={props.panel === p} onClick={() => props.onPanel(props.panel === p ? null : p)}>
      <span className="mmb-text">{label}</span>
    </button>
  );
  const mark = (k: "b" | "i" | "u" | "st", label: string, text: React.ReactNode) => (
    <button className={`mmb-btn mark-${k}${s?.[k] ? " on" : ""}`} title={label} aria-label={label} aria-pressed={!!s?.[k]} onClick={() => props.onStyle({ [k]: !s?.[k] })}>
      {text}
    </button>
  );
  const swatches = (which: "color" | "fill", colors: string[], title: string) => (
    <div className="popover mmb-pop colors">
      <div className="popover-title">{title}</div>
      <div className="mmb-colors">
        <button
          className={`mmb-swatch none${!s?.[which] ? " on" : ""}`}
          title="None"
          onClick={() => {
            props.onStyle({ [which]: undefined });
            setOpen(null);
          }}
        />
        {colors.map((c) => (
          <button
            key={c}
            className={`mmb-swatch${s?.[which] === c ? " on" : ""}`}
            style={{ background: c }}
            title={c}
            onClick={() => {
              props.onStyle({ [which]: c });
              setOpen(null);
            }}
          />
        ))}
      </div>
    </div>
  );
  return (
    <div className="mm-bar cell-bar board-ui sv-cellbar" onPointerDown={(e) => e.preventDefault()} role="toolbar" aria-label={s ? "Cell style" : "Chart"}>
      {props.menus.map(menu)}
      {s && (
        <>
          <span className="mmb-sep" />
          <div className="mmb-group">
            {mark("b", "Bold", <b>B</b>)}
            {mark("i", "Italic", <i>I</i>)}
            {mark("u", "Underline", <u>U</u>)}
            {mark("st", "Strikethrough", <s>S</s>)}
          </div>
          <span className="mmb-sep" />
          <div className="mmb-group">
            {(["left", "center", "right"] as const).map((a) => (
              <button
                key={a}
                className={`mmb-btn${s.align === a ? " on" : ""}`}
                title={`Align ${a}`}
                aria-label={`Align ${a}`}
                onClick={() => props.onStyle({ align: s.align === a ? undefined : a })}
              >
                <AlignThumb align={a} />
              </button>
            ))}
          </div>
          <button
            className={`mmb-btn${props.merge === "unmerge" ? " on" : ""}`}
            title={props.merge === "unmerge" ? "Unmerge cells" : props.merge ? "Merge cells" : "Merge cells (select more than one cell)"}
            aria-label={props.merge === "unmerge" ? "Unmerge cells" : "Merge cells"}
            aria-pressed={props.merge === "unmerge"}
            disabled={!props.merge}
            onClick={props.onMerge}
          >
            <MergeThumb />
          </button>
          <span className="mmb-sep" />
          <div className="mmb-group rel">
            <button className={`mmb-btn mmb-open${open === "color" ? " on" : ""}`} onClick={() => setOpen(open === "color" ? null : "color")} title="Text color">
              <span className="mmb-letter" style={{ borderBottomColor: s.color ?? "currentColor" }}>A</span>
              <span className="mmb-caret">▴</span>
            </button>
            {open === "color" && swatches("color", TEXT_COLORS, "Text color")}
          </div>
          <div className="mmb-group rel">
            <button className={`mmb-btn mmb-open${open === "fill" ? " on" : ""}`} onClick={() => setOpen(open === "fill" ? null : "fill")} title="Cell fill">
              <span className={`mmb-dot${s.fill ? "" : " none"}`} style={s.fill ? { background: s.fill } : undefined} />
              <span className="mmb-caret">▴</span>
            </button>
            {open === "fill" && swatches("fill", FILL_COLORS, "Cell fill")}
          </div>
          <button className={`mmb-btn${s.wrap ? " on" : ""}`} title="Wrap text" aria-label="Wrap text" aria-pressed={!!s.wrap} onClick={() => props.onStyle({ wrap: !s.wrap || undefined })}>
            <WrapThumb />
          </button>
        </>
      )}
      {props.formats.length > 0 && <span className="mmb-sep" />}
      {props.formats.map(menu)}
      <span className="mmb-sep" />
      {panelBtn("format", "Format", "Show or hide the Format inspector (number formats, highlights, table, chart)")}
      {panelBtn("organize", "Organize", "Sort and filter the table")}
    </div>
  );
}

/** 配色主題的縮圖：上面一條是標題列的顏色 */
function ThemeThumb({ theme }: { theme: Theme }) {
  const c = THEME_COLOR[theme];
  return (
    <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden>
      <rect x="1.5" y="1.5" width="21" height="13" rx="2" fill={c} fillOpacity="0.12" stroke={c} strokeOpacity="0.6" />
      <rect x="1.5" y="1.5" width="21" height="4.5" rx="2" fill={c} />
    </svg>
  );
}

/** 標題列、標題欄、表尾列、交錯列的縮圖 */
function GridThumb({ part }: { part: "row" | "col" | "foot" | "band" }) {
  const line = { stroke: "currentColor", strokeOpacity: 0.45, strokeWidth: 1 };
  return (
    <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden>
      {part === "row" && <rect x="2" y="2" width="16" height="4" fill="currentColor" />}
      {part === "col" && <rect x="2" y="2" width="5" height="12" fill="currentColor" />}
      {part === "foot" && <rect x="2" y="10" width="16" height="4" fill="currentColor" />}
      {part === "band" && (
        <>
          <rect x="2" y="6" width="16" height="2.7" fill="currentColor" opacity="0.5" />
          <rect x="2" y="11.3" width="16" height="2.7" fill="currentColor" opacity="0.5" />
        </>
      )}
      <rect x="2" y="2" width="16" height="12" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M2 6 H18 M2 10 H18 M7 2 V14 M12.5 2 V14" {...line} />
    </svg>
  );
}

function AlignThumb({ align }: { align: Align }) {
  const x = (w: number) => (align === "left" ? 3 : align === "right" ? 17 - w : 10 - w / 2);
  return (
    <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d={`M${x(14)} 3 h14 M${x(9)} 6.5 h9 M${x(14)} 10 h14 M${x(9)} 13.5 h9`} />
    </svg>
  );
}

/** 合併格子的縮圖：兩格之間往中間的箭頭 */
function MergeThumb() {
  return (
    <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1.5" y="2.5" width="17" height="11" rx="1.5" />
      <path d="M4.5 8 H8.5 M7 6.5 L8.5 8 L7 9.5 M15.5 8 H11.5 M13 6.5 L11.5 8 L13 9.5" />
    </svg>
  );
}

function WrapThumb() {
  return (
    <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3.5 H17 M3 8 H14.5 a2.25 2.25 0 0 1 0 4.5 H10 M11.5 11 L10 12.5 L11.5 14 M3 12.5 H6.5" />
    </svg>
  );
}
