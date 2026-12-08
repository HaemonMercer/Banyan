import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usePopup } from "./MindMapStyle";
import { useBarFit } from "./barFit";
import { ColorMenu } from "../editor/ColorPicker";
import { inkCss, type Ink } from "../editor/inline";
import { BLOCK_FONTS } from "../editor/blockStyle";
import type { EditorCommands, EditorStatus } from "../editor/Editor";
import type { BlockType } from "../editor/ops";
import { AlignCenterIcon, AlignLeftIcon, AlignRightIcon, BulletListIcon, FontIcon, IndentIcon, MarginIcon, NumberListIcon, OutdentIcon, SpacingIcon } from "../editor/icons";
import { FONT_SIZES, LISTS, LayoutMore, PtField, SpacingFields, TableFormat, TextMore, canFormat, paraStyleNow, pickParaStyle, textTools, type ParaStyle, type StyleLib, type TextMark } from "./DocChrome";

/**
 * Dock 文件下方的樣式列（使用者：「將 Dock 的文件、簡報等等變成 Sketch 的操作方式」「我想要下方的 Bar」）：
 * 和 Sketch／Draw、白板的樣式列同一個樣子（`.mm-bar`），浮在文件區下方中央，跟著選取的東西換內容：
 * - 文字（筆記、Word、簡報的文字）：段落樣式、字型、字級、粗斜體底線刪除線、顏色（文字、螢光、底色）、Styles 面板（段落樣式的管理、
 *   上下標、連結、字元樣式、清除格式）、對齊、清單、間距（`SpacingFields`：行距、段前段後、換行處、字距）、縮排、Layout 面板（清單各層格式、左右首行縮排、框線底色）；
 * - Word 沒在編輯：紙張與 Document 面板（WordView）；簡報：投影片（版面、Animate、Document）或物件（Style、Arrange）（SlideDeck、`SlideCanvas.tsx` 的 `BoxBar`）；
 *   Excel：格子或圖表（`CellStyleBar`，Table／Cell／Text／Chart、Organize 面板）。
 * 以前右邊的檢閱器整個拿掉了（使用者：「請你完全刪除 並將所有的功能遷移到新的形式」）：所有設定都在這條列上，
 * 一般選項是清單選單（`BarPop list`），一段一段的設定是面板（`BarPop panel`，裡面照舊用 `Section`／`Field`）。
 *
 * 這裡只有樣子與共用的小元件；改文字的規則共用 `DocChrome.tsx` 的 `textTools`、`pickParaStyle`。
 * 按下去不結束編輯、不搶焦點（`editor-ui`，mousedown／pointerdown 時 preventDefault，輸入框除外）。
 */

const keep = (e: React.SyntheticEvent) => {
  if (!(e.target as Element).closest("input, select, textarea")) e.preventDefault();
};

/** 樣式列本身：放在文件區（position: relative）裡，固定在下方中央；太窄時精簡（`useBarFit`：字型、按鈕上的文字，再來縮排、刪除線…） */
export function DocStyleBar(props: { label: string; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  useBarFit(bar);
  return (
    <div ref={bar} className="mm-bar doc-bar editor-ui" role="toolbar" aria-label={props.label} onMouseDown={keep} onPointerDown={keep}>
      {props.children}
    </div>
  );
}

export const BarSep = () => <span className="mmb-sep" />;

/** 一個按鈕（開關的 on 是按下去的樣子） */
export function BarBtn(props: { title: string; on?: boolean; disabled?: boolean; wide?: boolean; className?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      className={`mmb-btn${props.wide ? " wide" : ""}${props.on ? " on" : ""}${props.className ? ` ${props.className}` : ""}`}
      title={props.title}
      aria-label={props.title}
      aria-pressed={props.on === undefined ? undefined : props.on}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

/** 往上打開的選單：按鈕＋選單（同一條樣式列同時只開一個，`usePopup`） */
export function BarPop<T extends string>(props: {
  id: T;
  open: T | null;
  setOpen: (v: T | null) => void;
  title: string;
  icon: ReactNode;
  disabled?: boolean;
  wide?: boolean;
  /** 清單選單（`BarItem`）：窄、可以捲 */
  list?: boolean;
  /**
   * 設定面板（以前右邊檢閱器的內容，`Section`／`Field` 一段一段排）：比較寬、可以捲，
   * 高度到文件區頂端為止；不是 `.popover`（那裡的按鈕規則會把檢閱器的控制項拉成整列）
   */
  panel?: boolean;
  /** 放不下時先藏起來的（`bar-opt1`／`bar-opt2`，見 `DocStyleBar`） */
  className?: string;
  children: ReactNode;
}) {
  const on = props.open === props.id;
  // 選單置中在按鈕上方；超出文件區（分割視窗、左右欄會裁掉）就往裡推；面板的高度不超過樣式列上方的空間
  const pop = useRef<HTMLDivElement>(null);
  const [dx, setDx] = useState(0);
  const [maxH, setMaxH] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = pop.current;
    if (!on || !el) return setDx(0);
    // 量的時候先停掉出現的動畫：pop-in 的 transform 會蓋掉置中的 translateX(-50%)，量到的位置差半個選單寬
    el.style.setProperty("--pop-dx", "0px");
    el.style.animation = "none";
    const r = el.getBoundingClientRect();
    el.style.animation = "";
    const box = (el.closest(".doc-pane") ?? document.body).getBoundingClientRect();
    const pad = 8;
    const d = Math.round(r.left < box.left + pad ? box.left + pad - r.left : r.right > box.right - pad ? Math.max(box.left + pad - r.left, box.right - pad - r.right) : 0);
    el.style.setProperty("--pop-dx", `${d}px`);
    setDx(d);
    if (props.panel) {
      const bar = el.closest<HTMLElement>(".mm-bar");
      const area = (bar?.offsetParent ?? document.body).getBoundingClientRect();
      const top = bar ? bar.getBoundingClientRect().top : r.bottom;
      setMaxH(Math.max(160, Math.round(top - 12 - Math.max(area.top, 0) - pad)));
    }
  }, [on, props.panel]);
  // 面板裡捲動不傳給白板（白板用原生的 wheel 監聽平移、縮放；Excel 的樣式列在白板上）
  useEffect(() => {
    const el = pop.current;
    if (!on || !props.panel || !el) return;
    const stop = (e: WheelEvent) => e.stopPropagation();
    el.addEventListener("wheel", stop, { passive: true });
    return () => el.removeEventListener("wheel", stop);
  }, [on, props.panel]);
  return (
    <div className={`mmb-group rel${props.className ? ` ${props.className}` : ""}`}>
      <button
        className={`mmb-btn mmb-open${props.wide ? " wide" : ""}${on ? " on" : ""}`}
        title={props.title}
        aria-label={props.title}
        aria-expanded={on}
        disabled={props.disabled}
        onClick={() => props.setOpen(on ? null : props.id)}
      >
        {props.icon}
        <span className="mmb-caret">▴</span>
      </button>
      {on && props.panel ? (
        <div
          ref={pop}
          className="mmb-pop doc-bar-pop doc-bar-panel"
          role="dialog"
          aria-label={props.title}
          style={{ ["--pop-dx" as string]: `${dx}px`, ...(maxH ? { maxHeight: maxH } : {}) }}
        >
          <div className="doc-bar-panel-title">{props.title}</div>
          <div className="doc-bar-panel-body">{props.children}</div>
        </div>
      ) : on ? (
        <div ref={pop} className={`popover mmb-pop doc-bar-pop${props.list ? " mmb-list" : ""}`} style={{ ["--pop-dx" as string]: `${dx}px` }}>
          <div className="popover-title">{props.title}</div>
          {props.children}
        </div>
      ) : null}
    </div>
  );
}

/** 清單選單的一項（目前的打勾） */
export function BarItem(props: { label: ReactNode; on?: boolean; hint?: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button className={props.on ? "active" : undefined} disabled={props.disabled} onClick={props.onClick}>
      <span className="mmb-check">{props.on ? "✓" : ""}</span>
      <span className="label">{props.label}</span>
      {props.hint && <span className="hint">{props.hint}</span>}
    </button>
  );
}

type Status = EditorStatus & { active: boolean };
type Run = (fn: (c: EditorCommands) => void) => void;
type TextPop = "para" | "font" | "size" | "color" | "styles" | "align" | "list" | "spacing" | "layout";

const MARK_BTNS: { mark: TextMark; title: string; icon: ReactNode }[] = [
  { mark: "bold", title: "Bold (Ctrl+B)", icon: <b>B</b> },
  { mark: "italic", title: "Italic (Ctrl+I)", icon: <i style={{ fontFamily: "Georgia, serif" }}>I</i> },
  { mark: "underline", title: "Underline (Ctrl+U)", icon: <u>U</u> },
  { mark: "strike", title: "Strikethrough (Ctrl+Shift+X)", icon: <s>S</s> },
];

const ALIGNS = [
  { id: "left", label: "Left", icon: <AlignLeftIcon /> },
  { id: "center", label: "Center", icon: <AlignCenterIcon /> },
  { id: "right", label: "Right", icon: <AlignRightIcon /> },
] as const;

/** 文字的樣式列要不要出現：游標在這份文件的編輯器裡，或選了區塊 */
export const showTextBar = (st: Status) => canFormat(st);

/**
 * 文字的樣式列內容（筆記、Word、簡報的文字共用）。styles 是內建的段落樣式，lib 是所有文件共用的已存樣式。
 * 粗斜體與顏色：有選取文字作用在選取的字，沒有就作用在整段（`textTools`）。
 */
export function TextBar(props: {
  st: Status;
  run: Run;
  styles: ParaStyle[];
  lib?: StyleLib;
  checklist?: boolean;
  baseSize?: number;
  /** Styles 面板裡有行內程式碼（Word） */
  code?: boolean;
  /** Layout 面板裡有段落底色 */
  shading?: boolean;
  children?: ReactNode;
}) {
  const { st, run } = props;
  const [open, setOpen] = usePopup<TextPop>();
  const [colorTab, setColorTab] = useState<"color" | "highlight" | "bg">("color");
  const { sel, rich, m, s, set, heading, toggle, on, color, setColor } = textTools(st, run);
  const para = paraStyleNow(st, props.styles, props.lib);
  const font = BLOCK_FONTS.find((f) => f.css === s.font);
  const size = s.size ?? (props.baseSize && !heading ? props.baseSize : undefined);
  const listType = (LISTS.some((l) => l.id === st.type) ? st.type : "paragraph") as BlockType;
  const align = ALIGNS.find((a) => a.id === st.align) ?? ALIGNS[0];
  const many = !st.editing && st.selected > 1;
  const close = () => setOpen(null);
  // 螢光只能用在選取的字；沒有選取時顏色選單只有文字與底色
  const tabs = sel && rich ? (["color", "highlight", "bg"] as const) : (["color", "bg"] as const);
  const tab = (tabs as readonly string[]).includes(colorTab) ? colorTab : "color";
  return (
    <>
      {many && <span className="mmb-count">{st.selected} paragraphs</span>}
      <BarPop id="para" open={open} setOpen={setOpen} title="Paragraph style" wide list icon={<span className="mmb-text mmb-para">{para.modified ? `${para.label}*` : para.label}</span>}>
        {props.styles.map((p) => (
          <BarItem key={p.type} label={<span className={`dc-style ${p.cls}`}>{p.label}</span>} on={para.value === `t:${p.type}`} onClick={() => (close(), pickParaStyle(st, run, props.lib, `t:${p.type}`))} />
        ))}
        {!!props.lib?.styles.length && <div className="popover-sep" />}
        {props.lib?.styles.map((x) => (
          <BarItem key={x.name} label={x.name} hint="Saved" on={para.value === `s:${x.name}`} onClick={() => (close(), pickParaStyle(st, run, props.lib, `s:${x.name}`))} />
        ))}
      </BarPop>
      <BarPop id="font" open={open} setOpen={setOpen} title="Font — whole paragraph" wide list className="bar-opt1" icon={<span className="mmb-text">{font?.label ?? "Default font"}</span>}>
        <BarItem label="Default" on={!s.font} onClick={() => (close(), set({ font: undefined }))} />
        {BLOCK_FONTS.map((f) => (
          <BarItem key={f.css} label={<span style={{ fontFamily: f.css }}>{f.label}</span>} on={s.font === f.css} onClick={() => (close(), set({ font: f.css }))} />
        ))}
      </BarPop>
      <BarPop id="size" open={open} setOpen={setOpen} title="Font size — whole paragraph" list icon={<span className="mmb-text">{size ? `${size} pt` : "Size"}</span>}>
        <div className="doc-bar-size">
          <PtField label="Size" value={s.size} placeholder={props.baseSize && !heading ? String(props.baseSize) : "Default"} base={props.baseSize ?? 11} min={1} max={400} onSet={(n) => set({ size: n || undefined })} />
        </div>
        <BarItem label="Default" on={!s.size} onClick={() => (close(), set({ size: undefined }))} />
        {FONT_SIZES.map((n) => (
          <BarItem key={n} label={`${n} pt`} on={s.size === n} onClick={() => (close(), set({ size: n }))} />
        ))}
      </BarPop>
      <BarSep />
      <div className="mmb-group">
        {MARK_BTNS.map((x) => (
          <BarBtn
            key={x.mark}
            className={x.mark === "underline" || x.mark === "strike" ? "bar-opt2" : undefined}
            title={sel ? x.title : `${x.title} — whole paragraph`}
            on={on(x.mark)}
            disabled={sel && !rich}
            onClick={() => toggle(x.mark)}
          >
            {x.icon}
          </BarBtn>
        ))}
      </div>
      <BarPop
        id="color"
        open={open}
        setOpen={setOpen}
        title={sel ? "Color — selected text" : "Color — whole paragraph"}
        icon={
          <span
            className="mmb-letter"
            style={{ borderBottomColor: color ? inkCss("tc", color) : "currentColor", ...(m?.highlight && sel ? { background: inkCss("hl", m.highlight) } : {}) }}
          >
            A
          </span>
        }
      >
        <div className="color-menu doc-bar-colors">
          <div className="cm-tabs" role="tablist">
            {tabs.map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} className={`cm-tab${tab === k ? " on" : ""}`} onClick={() => setColorTab(k)}>
                {k === "color" ? "Text" : k === "highlight" ? "Highlight" : "Background"}
              </button>
            ))}
          </div>
          {tab === "color" && <ColorMenu kind="color" value={color} onPick={(c) => (close(), setColor(c))} />}
          {tab === "highlight" && <ColorMenu kind="highlight" value={m?.highlight ?? null} onPick={(c) => (close(), run((x) => x.color("highlight", c)))} />}
          {tab === "bg" && <ColorMenu kind="bg" value={st.bg as Ink | null} onPick={(c) => (close(), run((x) => x.blockBg(c)))} />}
        </div>
      </BarPop>
      <BarPop id="styles" open={open} setOpen={setOpen} panel title="Styles" icon={<FontIcon />}>
        <TextMore st={st} run={run} styles={props.styles} lib={props.lib} code={props.code} />
      </BarPop>
      <BarSep />
      <BarPop id="align" open={open} setOpen={setOpen} title="Alignment" list icon={align.icon}>
        {ALIGNS.map((a) => (
          <BarItem key={a.id} label={<span className="mmb-item-icon">{a.icon} {a.label}</span>} on={st.align === a.id} onClick={() => (close(), run((c) => c.align(a.id)))} />
        ))}
      </BarPop>
      <BarPop id="list" open={open} setOpen={setOpen} title="Bullets & lists" list icon={listType === "ordered" ? <NumberListIcon /> : <BulletListIcon />}>
        {LISTS.filter((l) => props.checklist || l.id !== "todo").map((l) => (
          <BarItem key={l.id} label={l.label} on={listType === l.id} onClick={() => (close(), run((c) => c.turnInto(l.id)))} />
        ))}
      </BarPop>
      <BarPop id="spacing" open={open} setOpen={setOpen} title="Spacing" icon={<SpacingIcon />}>
        <SpacingFields st={st} run={run} />
      </BarPop>
      <BarBtn className="bar-opt2" title="Decrease indent (Shift+Tab)" onClick={() => run((c) => c.indent(true))}>
        <OutdentIcon />
      </BarBtn>
      <BarBtn className="bar-opt2" title="Increase indent (Tab)" onClick={() => run((c) => c.indent(false))}>
        <IndentIcon />
      </BarBtn>
      <BarPop id="layout" open={open} setOpen={setOpen} panel title="Layout — indents, borders, list formats" icon={<MarginIcon />}>
        <LayoutMore st={st} run={run} shading={props.shading} />
      </BarPop>
      {props.children && (
        <>
          <BarSep />
          {props.children}
        </>
      )}
    </>
  );
}

/** 嵌入表格的樣式列的選單（Word、簡報；文件畫面拿著狀態：浮動工具列的 Pivot 要從外面打開 Pivot） */
export type TablePop = "tstyle" | "ttext" | "tlayout" | "pivot";

/**
 * 選了嵌入的 Excel 表格（Word、簡報）：表格的 Style、Text、Layout 面板（`TableFormat`，只改這個位置），
 * 樞紐分析表另有 Pivot（欄位清單）。
 */
export function EmbedTableBar(props: { st: Status; run: Run; open: TablePop | null; setOpen: (v: TablePop | null) => void }) {
  const { st, run, open, setOpen } = props;
  const pivot = /\b(prow|pval):/.test(st.table ?? "");
  const label = (t: string) => <span className="mmb-text">{t}</span>;
  return (
    <>
      <span className="mmb-count">Table</span>
      <BarSep />
      <BarPop id="tstyle" open={open} setOpen={setOpen} panel wide title="Table style" icon={label("Style")}>
        <TableFormat st={st} run={run} part="style" />
      </BarPop>
      <BarPop id="ttext" open={open} setOpen={setOpen} panel wide title="Table text" icon={label("Text")}>
        <TableFormat st={st} run={run} part="text" />
      </BarPop>
      <BarPop id="tlayout" open={open} setOpen={setOpen} panel wide title="Table layout" icon={label("Layout")}>
        <TableFormat st={st} run={run} part="layout" />
      </BarPop>
      {pivot && (
        <BarPop id="pivot" open={open} setOpen={setOpen} panel wide title="Pivot table fields" icon={label("Pivot")}>
          <TableFormat st={st} run={run} part="pivot" />
        </BarPop>
      )}
    </>
  );
}
