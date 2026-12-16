// 編輯 Word、PowerPoint 時的 Floating Bar：只放樣式（Design/office-spec.md「Floating Bar：只放樣式」，設計圖 93b、93c）。
import type { ReactNode } from "react";
import { STYLES } from "../refs/cite/engine";
import { Icon, type IconName } from "../ui/Icon";
import { PaperControls } from "../ui/FloatingBar";
import { Popover, Tip } from "../ui/Menu";
import { GAPS } from "./word/gaps";
import { BgPanel, ColorRows, Panel, ShapeTools, ThemeBar, ThemeMenu, ThemePanel } from "./slides/StyleMenus";
import { TableButtons } from "./TableMenus";
import { ColorPanel, FontPanel } from "./slides/ThemeEditor";
import { LayoutGrid } from "./slides/LayoutMenu";
import { AnimPanel, TurnPanel } from "./slides/PlayMenus";
import type { Swatch } from "./slides/paint";
import { officeHandle, useActive, type FrameTools, type TextChange, type TextState, type WordActive } from "./ui";

const FONTS = ["新細明體", "標楷體", "微軟正黑體", "思源黑體", "Arial", "Calibri", "Times New Roman"];
const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 60, 72];
const INKS = ["#000000", "#595959", "#8c8c8c", "#c00000", "#d9730d", "#cb912f", "#448361", "#337ea9", "#9065b0", "#c14c8a"];
const LINES = [1, 1.15, 1.25, 1.5, 2, 2.5, 3];
const ALIGNS: [string, string, IconName][] = [["left", "靠左", "textLeft"], ["center", "置中", "textCenter"], ["right", "靠右", "textRight"], ["justify", "左右對齊", "textJustify"]];

/** 按下去不要搶走編輯器的游標 */
const keep = (e: React.PointerEvent) => e.preventDefault();

function Pick({ label, button, children }: { label: string; button: ReactNode; children(close: () => void): ReactNode }) {
  return (
    <Popover
      align="center"
      up
      button={(open, toggle) => (
        <Tip label={label}>
          <button className={`color-btn of-btn${open ? " on" : ""}`} aria-label={label} onPointerDown={keep} onClick={toggle}>
            {button}
            <Icon name="chevD" size={12} />
          </button>
        </Tip>
      )}
    >
      {(close) => <div className="of-pop" onPointerDown={keep}>{children(close)}</div>}
    </Popover>
  );
}
const List = ({ items, close }: { items: { key: string; label: ReactNode; on: boolean; run(): void }[]; close(): void }) => (
  <div className="menu-list of-list">
    {items.map((x) => (
      <button key={x.key} className={x.on ? "on" : ""} onClick={() => (x.run(), close())}>
        {x.label}
        {x.on && <Icon name="check" size={14} />}
      </button>
    ))}
  </div>
);
const Colors = ({ list, value, onPick }: { list: string[]; value: string; onPick(c: string): void }) => (
    <div className="of-colors">
      {list.map((c) => (
        <button key={c} aria-label={c} className={c === value.toLowerCase() ? "on" : ""} style={{ background: c }} onClick={() => onPick(c)} />
      ))}
    </div>
);

/** palette：PowerPoint 的主題色 */
/** lite：編輯版面的框，只有粗體 */
function TextTools({ t, set, palette, lite }: { t: TextState; set(c: TextChange): void; palette?: Swatch[]; lite?: boolean }) {
  const flip = (k: "b" | "i" | "u", label: string, key: string) => (
    <Tip label={label} shortcut={key}>
      <button className={`icon-btn of-${k}${t[k] ? " on" : ""}`} aria-label={label} aria-pressed={t[k]} onPointerDown={keep} onClick={() => set({ [k]: !t[k] })}>
        {k.toUpperCase()}
      </button>
    </Tip>
  );
  const fonts = t.font && !FONTS.includes(t.font) ? [t.font, ...FONTS] : FONTS;
  const al = ALIGNS.find(([v]) => v === t.align) ?? ALIGNS[0];
  return (
    <>
      <div className="fbar-group">
        <Pick label="字型" button={<span className="of-font">{t.font || "字型"}</span>}>
          {(close) => <List close={close} items={fonts.map((f) => ({ key: f, label: <span style={{ fontFamily: `"${f}"` }}>{f}</span>, on: f === t.font, run: () => set({ font: f }) }))} />}
        </Pick>
        <Pick label="字級" button={<span>{Math.round(t.size * 10) / 10}</span>}>
          {(close) => <List close={close} items={SIZES.map((n) => ({ key: String(n), label: String(n), on: n === t.size, run: () => set({ size: n }) }))} />}
        </Pick>
      </div>
      <div className="fbar-group">
        {flip("b", "粗體", "⌘B")}
        {!lite && flip("i", "斜體", "⌘I")}
        {!lite && flip("u", "底線", "⌘U")}
        <Pick label="文字顏色" button={<span className="of-ink" style={{ borderColor: t.color }}>A</span>}>
          {(close) => (
            <>
              {palette && <div className="st-ink"><ColorRows palette={palette} now={null} plain={false} onPick={(color) => set({ color })} /></div>}
              <Colors list={INKS} value={t.color} onPick={(c) => (set({ color: c }), close())} />
            </>
          )}
        </Pick>
      </div>
      <div className="fbar-group">
        <Pick label="對齊" button={<Icon name={al[2]} size={16} />}>
          {(close) => <List close={close} items={ALIGNS.map(([v, label, icon]) => ({ key: v, label: <span className="of-row"><Icon name={icon} size={16} />{label}</span>, on: v === t.align, run: () => set({ align: v }) }))} />}
        </Pick>
        <Tip label="項目清單">
          <button className={`icon-btn${t.list === "bullet" ? " on" : ""}`} aria-label="項目清單" onPointerDown={keep} onClick={() => set({ list: t.list === "bullet" ? null : "bullet" })}><Icon name="listUl" size={18} /></button>
        </Tip>
        <Tip label="編號清單">
          <button className={`icon-btn${t.list === "number" ? " on" : ""}`} aria-label="編號清單" onPointerDown={keep} onClick={() => set({ list: t.list === "number" ? null : "number" })}><Icon name="listOl" size={18} /></button>
        </Tip>
      </div>
    </>
  );
}

const COUNTS = ["一欄", "兩欄", "三欄"];
/** 多欄（設計圖 93k）：欄數、欄距、分隔線 */
function ColsMenu({ a, named }: { a: WordActive; named?: boolean }) {
  const { n, space, sep, fits } = a.cols;
  const icon = (k: number) => `cols${k}` as IconName;
  return (
    <Pick label="欄" button={named ? <span className="of-cols">{n === null ? "多種欄" : n === "" ? "自訂欄" : COUNTS[n - 1]}</span> : <Icon name={icon(n || 2)} size={16} />}>
      {(close) => (
        <div className="menu-list of-cols-menu">
          {COUNTS.map((name, i) => (
            <button key={name} className={n === i + 1 ? "on" : ""} disabled={!fits.includes(i + 1)} onClick={() => (a.setCols({ n: i + 1 }), close())}>
              <Icon name={icon(i + 1)} size={16} />
              <span>{name}</span>
              {n === i + 1 && <Icon name="check" size={14} />}
            </button>
          ))}
          {n !== 1 && (
            <>
              <div className="menu-sep" />
              <div className="of-cols-head">欄距</div>
              {GAPS.map((g) => {
                const on = space !== null && Math.abs(space - g.space) <= 15;
                return (
                  <button key={g.name} onClick={() => a.setCols({ space: g.space })}>
                    <span>{g.name}</span>
                    <span className="note">{g.cm} 公分</span>
                    <span className="of-tick">{on && <Icon name="check" size={14} />}</span>
                  </button>
                );
              })}
              <div className="menu-sep" />
              <button role="switch" aria-checked={!!sep} onClick={() => a.setCols({ sep: !sep })}>
                <span>分隔線</span>
                <span className={`switch${sep ? " on" : ""}`} />
              </button>
            </>
          )}
        </div>
      )}
    </Pick>
  );
}

const ANCHORS: [FrameTools["anchor"], string, IconName][] = [["t", "靠上", "alignTop"], ["ctr", "垂直置中", "alignVCenter"], ["b", "靠下", "alignBottom"]];
const Switch = ({ label, s }: { label: string; s: { on: boolean; set(on: boolean): void } }) => (
  <button className="color-btn of-btn" role="switch" aria-checked={s.on} onPointerDown={keep} onClick={() => s.set(!s.on)}>
    <span>{label}</span>
    <span className={`switch${s.on ? " on" : ""}`} />
  </button>
);
/** 編輯版面時選了一個框（設計圖 97b） */
function FrameBar({ f, t, set, palette }: { f: FrameTools; t: TextState | null; set(c: TextChange): void; palette: Swatch[] }) {
  return (
    <div className="fbar of-bar long float">
      {f.kind === "body" && (
        <div className="fbar-group">
          <Pick label="第幾層" button={<span>第 {f.level + 1} 層</span>}>
            {(close) => <List close={close} items={[0, 1, 2].map((n) => ({ key: String(n), label: `第 ${n + 1} 層`, on: n === f.level, run: () => f.setLevel(n) }))} />}
          </Pick>
        </div>
      )}
      {t && <TextTools t={t} set={set} palette={palette} lite />}
      {t && (
        <div className="fbar-group">
          <Pick label="直向對齊" button={<Icon name={(ANCHORS.find(([v]) => v === f.anchor) ?? ANCHORS[0])[2]} size={16} />}>
            {(close) => <List close={close} items={ANCHORS.map(([v, label, icon]) => ({ key: v, label: <span className="of-row"><Icon name={icon} size={16} />{label}</span>, on: v === f.anchor, run: () => f.setAnchor(v) }))} />}
          </Pick>
        </div>
      )}
      {f.remove && <div className="fbar-group">
        {f.prompt && <button className="color-btn of-btn" onPointerDown={keep} onClick={f.prompt}>提示文字</button>}
        <Tip label={f.kind === "num" ? "關掉這個版面的頁碼" : "刪除框"} shortcut="⌫">
          <button className="icon-btn" aria-label="刪除框" onPointerDown={keep} onClick={f.remove}><Icon name="trash" size={16} /></button>
        </Tip>
      </div>}
    </div>
  );
}

/** 引用格式（設計圖 99c） */
function CiteStyleMenu({ a }: { a: WordActive }) {
  const now = a.cite || "apa";
  return (
    <Pick label="引用格式" button={<span className="of-cols">{STYLES.find((s) => s.id === now)?.name ?? "檔案的格式"}</span>}>
      {(close) => <List close={close} items={STYLES.map((s) => ({ key: s.id, label: <span className="of-cite"><span>{s.name}</span><small>{s.sample}</small></span>, on: s.id === now, run: () => a.setCite(s.id) }))} />}
    </Pick>
  );
}

export default function OfficeBar({ itemId, fallback = null }: { itemId: string; fallback?: ReactNode }) {
  const a = useActive();
  if (!a || a.itemId !== itemId) {
    const theme = fallback ? officeHandle(itemId)?.theme : undefined;
    return theme ? <ThemeBar key={itemId} theme={theme} /> : fallback;
  }
  if (a.kind === "word" && !a.typing) return <div className="fbar float"><PaperControls {...a.paper} set={a.setPaper} /><div className="fbar-group"><ColsMenu a={a} named /></div><div className="fbar-group"><CiteStyleMenu a={a} /></div></div>;
  if (a.kind === "word")
    return (
      <div className={`fbar of-bar long float${a.table ? " tabled" : ""}`}>
        <div className="fbar-group">
          <Pick label="段落樣式" button={<span className="of-style">{a.styles.find((s) => s.id === a.style)?.name ?? "內文"}</span>}>
            {(close) => <List close={close} items={a.styles.map((s) => ({ key: s.id, label: s.name, on: s.id === a.style, run: () => a.set({ style: s.id }) }))} />}
          </Pick>
        </div>
        <TextTools t={a.text} set={a.set} />
        <div className="fbar-group">
          <Pick label="行距" button={<Icon name="lineHeight" size={16} />}>
            {(close) => <List close={close} items={LINES.map((n) => ({ key: String(n), label: String(n), on: Math.abs(n - a.line) < 0.01, run: () => a.set({ line: n }) }))} />}
          </Pick>
        </div>
        <div className="fbar-group">
          <ColsMenu a={a} />
        </div>
        {a.table && <div className="fbar-group"><TableButtons t={a.table} /></div>}
      </div>
    );
  if (a.frame) return <FrameBar f={a.frame} t={a.text} set={a.set} palette={a.palette} />;
  if (a.text) return <div className="fbar of-bar float"><TextTools t={a.text} set={a.set} palette={a.palette} /></div>;
  if (a.style) return a.style.fill !== undefined || a.style.line || a.anim ? <div className="fbar of-bar float"><ShapeTools s={a.style} palette={a.palette} paint={a.paint} focus={a.focus} anim={a.anim && <Panel label="出現">{() => <AnimPanel a={a.anim!} focus={a.focus} />}</Panel>} /></div> : null;
  const t = a.theme;
  if (a.top && t)
    return (
      <div className="fbar of-bar float">
        <div className="fbar-group">
          <Panel label={t.edited ? `${t.name}（改過了）` : t.name}>{(close) => <ThemeMenu t={t} close={close} />}</Panel>
        </div>
        <div className="fbar-group">
          <Panel label="顏色">{() => <ColorPanel t={t.data} change={t.change} done={a.focus} />}</Panel>
          <Panel label="字型">{() => <FontPanel t={t.data} change={t.change} />}</Panel>
          {a.bg && <Panel label="背景">{() => <BgPanel bg={a.bg!} palette={a.palette} focus={a.focus} />}</Panel>}
          {a.num && <Switch label="頁碼" s={a.num} />}
        </div>
      </div>
    );
  if (a.layouts || a.shared)
    return (
      <div className="fbar of-bar float">
        <div className="fbar-group">
          {a.layouts && a.layouts.list.length > 0 && <Panel label="版面">{(close) => <LayoutGrid t={a.layouts!} onDone={close} />}</Panel>}
          {a.bg && <Panel label="背景">{() => <BgPanel bg={a.bg!} palette={a.palette} focus={a.focus} />}</Panel>}
          {a.shared && <Switch label="顯示共用的東西" s={a.shared} />}
          {a.num && <Switch label="頁碼" s={a.num} />}
          {a.turn && <Panel label="換頁">{() => <TurnPanel t={a.turn!} focus={a.focus} />}</Panel>}
          {a.theme && <Panel label="主題">{(close) => <ThemePanel t={a.theme!} close={close} />}</Panel>}
        </div>
      </div>
    );
  return null;
}
