// 表格的三個選單（設計圖 100、100b、100c）：表格樣式、底色、框線。Word 和 PowerPoint 共用。
import { useRef, useState } from "react";
import { ColorRows, Dots, LineOptions, Panel, Row } from "./slides/StyleMenus";
import type { Swatch } from "./slides/paint";
import { cellLook, GRID_KINDS, partsOf, SIDES, TABLE_STYLES, baseColor, type Step, type Base, type GridKind, type Ink, type TableChange, type TableNow, type TableStyleId } from "./tables";

export interface TableTools {
  now: TableNow;
  /** 文字色和五個主題色 */
  colors: Swatch[];
  base: Base;
  /** 底色、框線選單的第一排 */
  palette: Swatch[];
  /** more：接著上一步，⌘Z 一起復原 */
  set(c: TableChange, more?: boolean): void;
  /** 輸入完數字，游標回到內容 */
  focus(): void;
}

const FLAGS = [["head", "標題列"], ["col", "標題欄"], ["foot", "合計列"], ["band", "交替底色"]] as const;

const Flip = ({ name, on, set }: { name: string; on: boolean; set(on: boolean): void }) => (
  <button className="tb-flip" role="switch" aria-checked={on} onClick={() => set(!on)}>
    <span>{name}</span>
    <span className={`switch${on ? " on" : ""}`} />
  </button>
);

/** 樣式的縮圖：三欄五列，用現在的顏色和開關畫 */
function Thumb({ id, t }: { id: TableStyleId; t: TableTools }) {
  const { style, color, flags } = t.now;
  const css = (i: Ink) => {
    const c = i.key.startsWith("#") ? i.key : i.key === t.base.paper ? (t.palette.find((p) => p.key === i.key)?.css ?? "#fff") : (t.colors.find((p) => p.key === i.key)?.css ?? i.key);
    return i.a ? `color-mix(in srgb, ${c} ${i.a}%, transparent)` : c;
  };
  const own = color && style && color !== baseColor(style, t.base) ? color : baseColor(id, t.base);
  const p = partsOf(id, own, t.base);
  const shape = { rows: 5, cols: 3, head: flags.head, col: style ? flags.col : id === "grid", foot: flags.foot, band: id === style ? flags.band : id === "band" };
  return (
    <span className="tb-thumb">
      <table style={{ background: t.palette.find((p) => p.key === t.base.paper)?.css ?? "#fff" }}>
        <tbody>
          {Array.from({ length: 5 }, (_, y) => (
            <tr key={y}>
              {Array.from({ length: 3 }, (_, x) => {
                const l = cellLook(p, shape, { y, x, rs: 1, cs: 1 });
                const line = Object.fromEntries(SIDES.map((s) => [`border${s[0].toUpperCase()}${s.slice(1)}`, l[s] ? `${l[s]!.pt >= 1.5 ? 2 : 1}px solid ${css(l[s]!.ink)}` : "none"]));
                return (
                  <td key={x} style={{ ...line, background: l.fill && css(l.fill) }}>
                    <i style={{ background: css(l.ink ?? { key: t.base.text }), opacity: l.b ? 1 : 0.35 }} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </span>
  );
}

function StylePanel({ t }: { t: TableTools }) {
  const { now, set } = t;
  /** 連按 − ＋ 是同一步 */
  const sizing = useRef(false);
  const go = (c: TableChange) => {
    set(c, !!c.size && sizing.current);
    sizing.current = !!c.size;
  };
  const flags = FLAGS.filter(([k]) => now.can[k]);
  return (
    <div className="tb-style">
      <div className="tb-cards">
        {TABLE_STYLES.map((s) => (
          <button key={s.id} className={s.id === now.style ? "on" : ""} aria-pressed={s.id === now.style} onClick={() => go({ style: s.id })}>
            <Thumb id={s.id} t={t} />
            {s.name}
          </button>
        ))}
      </div>
      <Row name="顏色">
        <Dots list={t.colors} now={now.color} onPick={(color) => go({ color })} />
      </Row>
      <hr />
      <div className="tb-flips">
        {flags.map(([k, name]) => <Flip key={k} name={name} on={now.flags[k]} set={(on) => go({ flags: { [k]: on } })} />)}
      </div>
      {now.repeat !== undefined && <Flip name="每頁重複標題列" on={now.repeat} set={(repeat) => go({ repeat })} />}
      <hr />
      <div className="tb-size">
        <span>字級</span>
        <div>
          <button aria-label="縮小" onClick={() => go({ size: -1 })}>−</button>
          <output>{now.size === null ? "多種" : Math.round(now.size * 10) / 10}</output>
          <button aria-label="放大" onClick={() => go({ size: 1 })}>＋</button>
        </div>
      </div>
      {now.own && (
        <>
          <hr />
          <button className="st-act" onClick={() => go({ clear: true })}>清除自己改的樣式</button>
        </>
      )}
    </div>
  );
}

const ICONS: Record<Exclude<GridKind, "out">, { box?: string; lines: string }> = {
  h: { lines: "M1 10H31M1 18H31" },
  v: { lines: "M11 1V27M21 1V27" },
  headV: { box: "M1 1H31V9H1Z", lines: "M11 1V9M21 1V9" },
  colH: { box: "M1 1H11V27H1Z", lines: "M1 10H11M1 18H11" },
  footV: { box: "M1 19H31V27H1Z", lines: "M11 19V27M21 19V27" },
};

function GridPanel({ t }: { t: TableTools }) {
  const { now, set } = t;
  const gone = now.line.color?.key === "none" && Object.values(now.grid).every((x) => !x);
  return (
    <div className="tb-lines">
      {now.grid.out !== undefined && <Flip name="外框" on={now.grid.out} set={(on) => set({ grid: { kind: "out", on } })} />}
      <h5>格線</h5>
      <div className="tb-grid">
        {GRID_KINDS.filter((k) => !now.part || k.id === "h" || k.id === "v").map(({ id, name }) => {
          const on = now.grid[id];
          return (
            <button key={id} disabled={on === undefined} className={on ? "on" : ""} aria-pressed={!!on} onClick={() => set({ grid: { kind: id, on: !on } })}>
              <span>
                <svg width="32" height="28" viewBox="0 0 32 28" fill="none">
                  {ICONS[id].box && <path d={ICONS[id].box} fill="currentColor" opacity="0.18" />}
                  <rect x="1" y="1" width="30" height="26" rx="1" stroke="currentColor" opacity="0.35" />
                  <path d={ICONS[id].lines} stroke="currentColor" strokeWidth="1.5" />
                </svg>
              </span>
              {now.part ? name.slice(2) : name}
            </button>
          );
        })}
      </div>
      <hr />
      <LineOptions now={now.line} palette={t.palette} set={(line, more) => set({ line }, more)} />
      <hr />
      <button className="st-act" disabled={gone} onClick={() => set({ line: null })}>沒有框線</button>
      {now.style && <button className="st-act" onClick={() => set({ line: "style" })}>換回樣式的框線</button>}
    </div>
  );
}

const CM = 96 / 2.54;
const tenth = (px: number) => Math.round((px / CM) * 10) / 10;
/** 公分：輸入，或按 − ＋ 一次 0.1 */
function Size({ name, now, go, focus }: { name: string; now: number | null; go(s: Step, more: boolean): void; focus(): void }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => {
    const n = parseFloat(text ?? "");
    if (text !== null && n >= 0 && (now === null || n !== tenth(now))) go({ to: Math.min(n, 100) * CM }, false);
    setText(null);
  };
  const by = (d: number) => {
    setText(null);
    // 好幾個不一樣：各自加減
    go(now === null ? { by: d * CM } : { to: Math.max(0, tenth(now) + d) * CM }, true);
  };
  return (
    <div className="tb-size">
      <span>{name}</span>
      <div>
        <button aria-label={`${name}減少`} onClick={() => by(-0.1)}>−</button>
        <input aria-label={name} inputMode="decimal" value={text ?? (now === null ? "多種" : tenth(now).toFixed(1))} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") (e.preventDefault(), e.stopPropagation(), focus());
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") (e.preventDefault(), by(e.key === "ArrowUp" ? 0.1 : -0.1));
        }} />
        <button aria-label={`${name}增加`} onClick={() => by(0.1)}>＋</button>
      </div>
    </div>
  );
}
function Pick<T extends string>({ name, list, now, set }: { name: string; list: readonly (readonly [T, string])[]; now: T | null; set(v: T): void }) {
  return (
    <Row name={name}>
      <div className="st-pair">
        {list.map(([k, label]) => <button key={k} className={k === now ? "on" : ""} aria-pressed={k === now} onClick={() => set(k)}>{label}</button>)}
      </div>
    </Row>
  );
}
function BoxPanel({ t }: { t: TableTools }) {
  const { box } = t.now;
  /** 連按同一個 − ＋ 是同一步 */
  const last = useRef("");
  const go = (c: TableChange, key = "") => {
    t.set(c, !!key && key === last.current);
    last.current = key;
  };
  /** 按鈕：數字框不留著游標，⌘Z 才復原得到 */
  const press = (c: TableChange, key?: string) => (t.focus(), go(c, key));
  const size = (k: "w" | "h" | "padX" | "padY", name: string) => <Size name={name} now={box[k]} focus={t.focus} go={(s, more) => go({ [k]: s }, more ? k : "")} />;
  return (
    <div className="tb-box">
      {size("w", "欄寬")}
      {size("h", "列高")}
      <button className="st-act" onClick={() => press({ even: "col" })}>平均分配欄寬</button>
      <button className="st-act" onClick={() => press({ even: "row" })}>平均分配列高</button>
      <button className="st-act" onClick={() => press({ fit: true })}>配合內容</button>
      <hr />
      <Pick name="垂直" list={[["t", "上"], ["ctr", "中"], ["b", "下"]]} now={box.anchor} set={(anchor) => press({ anchor })} />
      <h5>內距</h5>
      {size("padY", "上下")}
      {size("padX", "左右")}
      {box.wide !== undefined && (
        <>
          <hr />
          <Pick name="寬度" list={[["wide", "和內文一樣寬"], ["own", "自訂"]]} now={box.wide ? "wide" : "own"} set={(v) => press({ wide: v === "wide" })} />
          <Pick name="位置" list={[["left", "靠左"], ["center", "置中"], ["right", "靠右"]]} now={box.place ?? null} set={(place) => press({ place })} />
        </>
      )}
    </div>
  );
}

export function TableButtons({ t }: { t: TableTools }) {
  const { now, set } = t;
  return (
    <>
      <Panel label="表格樣式">{() => <StylePanel t={t} />}</Panel>
      <Panel label="底色" dot={now.fill}>
        {() => (
          <div>
            <ColorRows palette={t.palette} now={now.fill} onPick={(fill, more) => set({ fill }, more)} />
            <button className="st-act" disabled={now.fill?.key === "none"} onClick={() => set({ fill: "none" })}>沒有底色</button>
          </div>
        )}
      </Panel>
      <Panel label="框線">{() => <GridPanel t={t} />}</Panel>
      <Panel label="大小">{() => <BoxPanel t={t} />}</Panel>
    </>
  );
}
