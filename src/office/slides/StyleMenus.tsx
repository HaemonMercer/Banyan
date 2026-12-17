// PowerPoint 的外觀選單（設計圖 96d）：主題、背景、外框、陰影、圓角、箭頭、表格。都從 Floating Bar 往上彈出。
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { SlideTheme, SlideThemeData } from "../../store/model";
import { deleteSlideTheme, freshName, renameSlideTheme, saveSlideTheme, slideThemeList } from "../../store/slideThemes";
import { sameLook, THEME_NAME_MAX } from "../../store/themeData";
import { useApp, useSnapshot } from "../../ui/app-state";
import { Icon } from "../../ui/Icon";
import { MoreMenu, Popover } from "../../ui/Menu";
import { Images } from "./InsertBar";
import { SheetThumb } from "./SheetArt";
import type { Drift } from "./sheet";
import type { BgChange, BgNow, Dash, LineNow, StyleChange, StyleNow, Swatch } from "./paint";
import { TableButtons } from "../TableMenus";
import { BASE } from "./tableStyle";
import { isEdited, THEMES, type Look } from "./theme";
import "./style-menus.css";

export interface ThemeNow {
  /** 內建的或「我的主題」的 id；空的是檔案自己的 */
  id: string;
  name: string;
  /** 這份簡報改過顏色、字型或版面 */
  edited: boolean;
  /** 用了有版面的主題之後改過什麼 */
  drift: Drift | null;
  /** 換過（可以換回原本的） */
  look: Look | null;
  /** 檔案原本的樣子（hex） */
  original: { bg: string; text: string; accent: string };
  /** 現在的顏色和字型 */
  data: SlideThemeData;
  set(l: Look | null): void;
  /** 換成「我的主題」；whole：連版面一起。update：是更新，拿不到版面就不換 */
  pick(t: SlideTheme, whole: boolean, update?: boolean): Promise<unknown>;
  /** 只改這份簡報；more：接著上一步，⌘Z 一起復原 */
  change(c: Partial<SlideThemeData>, more?: boolean): void;
  /** 編輯主題和版面；沒有是現在不能編輯 */
  edit?(): void;
  /** 打開「存成我的主題」 */
  save(): void;
  /** 把改過的存回「我的主題」 */
  update(): void;
}
export interface BgTools {
  now: BgNow;
  gradients: string[];
  /** more：接著上一步，⌘Z 一起復原 */
  set(c: BgChange, more?: boolean): void;
  image(id: string | null): void;
  /** 套用到全部的投影片；編輯主題和版面時沒有 */
  all?(): void;
  /** 正在改主題的背景：沒有東西可以跟著 */
  base?: boolean;
}

/** 按下去不要搶走編輯器的游標；輸入框、滑桿要能用 */
const keep = (e: React.PointerEvent) => !(e.target as Element).closest("input, select") && e.preventDefault();

/** 按鈕加往上彈出的面板；靠近畫布邊緣時往內移 */
export function Panel({ label, dot, children }: { label: string; dot?: Swatch | null; children(close: () => void): ReactNode }) {
  return (
    <Popover
      align="center"
      up
      button={(open, toggle) => (
        <button className={`color-btn of-btn${open ? " on" : ""}`} aria-label={label} aria-expanded={open} onPointerDown={keep} onClick={toggle}>
          {dot !== undefined && <span className="of-swatch st-dot" style={dot?.css === "none" ? undefined : { background: dot?.css ?? "none" }} />}
          <span>{label}</span>
          <Icon name="chevD" size={12} />
        </button>
      )}
    >
      {(close) => <Inside>{children(close)}</Inside>}
    </Popover>
  );
}
function Inside({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current?.parentElement;
    if (!box) return;
    const r = box.getBoundingClientRect();
    const b = (box.closest(".canvas, .doc-focus") ?? document.body).getBoundingClientRect();
    const by = Math.max(0, b.left + 8 - r.left) || Math.min(0, b.right - 8 - r.right);
    if (by) box.style.marginLeft = `${by}px`;
  }, []);
  return (
    <div ref={ref} className="st-panel" onPointerDown={keep}>
      {children}
    </div>
  );
}
export const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="st-row">
    <span>{name}</span>
    {children}
  </div>
);

/** 拖曳中一直改，放開才算一步 */
export function Slider({ name, value, min = 0, max, step, unit = "", show, off, onChange, done }: { name: string; value: number | null; min?: number; max: number; step?: number; unit?: string; show?(v: number): string; off?: boolean; onChange(v: number, more: boolean): void; done(): void }) {
  const moving = useRef(false);
  const end = () => {
    moving.current = false;
    done();
  };
  return (
    <label className="st-slide">
      <span>{name}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={off}
        value={value ?? 0}
        onChange={(e) => {
          onChange(Number(e.target.value), moving.current);
          moving.current = true;
        }}
        onPointerUp={end}
        onKeyUp={() => (moving.current = false)}
      />
      <output>{value === null ? "" : show ? show(value) : `${value}${unit}`}</output>
    </label>
  );
}

const FIXED = ["#ffffff", "#f1f1ef", "#37352f", "#448361", "#337ea9", "#d9730d", "#cb912f", "#9065b0", "#c14c8a", "#c00000"];
const NAMES: Record<string, string> = { bg1: "主題底色", tx1: "主題文字色", accent1: "主色", accent2: "主題色 2", accent3: "主題色 3", accent4: "主題色 4", accent5: "主題色 5" };
/** 一排顏色 */
export const Dots = ({ list, now, onPick }: { list: Swatch[]; now: string | null; onPick(key: string): void }) => (
  <div className="st-dots">
    {list.map((c) => <button key={c.key} aria-label={NAMES[c.key] ?? c.key} title={NAMES[c.key]} aria-pressed={c.key === now} className={c.key === now ? "on" : ""} style={{ background: c.css }} onClick={() => onPick(c.key)} />)}
  </div>
);
export function ColorRows({ palette, now, plain = true, onPick }: { palette: Swatch[]; now: Swatch | null; plain?: boolean; onPick(key: string, more?: boolean): void }) {
  const more = useRef(false);
  const key = now?.key;
  const known = !key || key === "none" || palette.some((p) => p.key === key) || (plain && FIXED.includes(key));
  const dot = (k: string, css: string, name: string) => <button key={k} aria-label={name} title={name} aria-pressed={k === key} className={k === key ? "on" : ""} style={{ background: css }} onClick={() => onPick(k)} />;
  const custom = (
    <label className={`st-custom${known ? "" : " on"}`} title="自訂顏色" style={known ? undefined : { background: now!.css }}>
      {known && <Icon name="plus" size={12} />}
      <input
        type="color"
        aria-label="自訂顏色"
        value={key?.startsWith("#") ? key : "#448361"}
        onChange={(e) => {
          onPick(e.target.value, more.current);
          more.current = true;
        }}
        onBlur={() => (more.current = false)}
      />
    </label>
  );
  return (
    <>
      <div className="st-dots">
        {palette.map((p) => dot(p.key, p.css, NAMES[p.key] ?? p.key))}
        {!plain && custom}
      </div>
      {plain && (
        <div className="st-dots">
          {FIXED.map((c) => dot(c, c, c))}
          {custom}
        </div>
      )}
    </>
  );
}

// ---------- 主題 ----------

const Mini = ({ bg, text, accent }: { bg: string; text: string; accent: string }) => (
  <span className="st-mini" style={{ background: `#${bg}`, color: `#${text}` }}>
    <b>標題</b>
    <i />
    <i />
    <em style={{ background: `#${accent}` }} />
  </span>
);
export const ThemeCards = ({ id, wide, onPick }: { id: string; wide?: boolean; onPick(id: string): void }) => (
  <div className={`st-cards${wide ? " six" : ""}`}>
    {THEMES.map((k) => (
      <button key={k.id} type="button" className={k.id === id ? "on" : ""} aria-pressed={k.id === id} onClick={() => onPick(k.id)}>
        <Mini bg={k.bg} text={k.text} accent={k.accents[0]} />
        {k.name}
      </button>
    ))}
  </div>
);
/** 「我的主題」；edit：可以再製、改名、刪除 */
export function MyThemes({ id, onPick, edit }: { id: string; onPick(t: SlideTheme): void; edit?: boolean }) {
  const { store, toast } = useApp();
  const snap = useSnapshot(store);
  const list = slideThemeList(snap);
  const [naming, setNaming] = useState<string | null>(null);
  const can = !!edit && !store.readOnly;
  if (!list.length) return null;
  return (
    <>
      <h5>我的主題</h5>
      <div className="st-cards st-mine">
        {list.map((t, i) => (
          <div key={t.id} className={`st-own${t.id === id ? " on" : ""}`}>
            <button type="button" className={t.id === id ? "on" : ""} aria-pressed={t.id === id} aria-label={t.name} title={t.name} onClick={() => onPick(t)}>
              {t.sheet ? <SheetThumb hash={t.sheet} w={114} fallback={<Mini bg={t.bg} text={t.text} accent={t.accents[0]} />} /> : <Mini bg={t.bg} text={t.text} accent={t.accents[0]} />}
            </button>
            {naming === t.id ? (
              <input
                autoFocus
                aria-label="主題的名稱"
                defaultValue={t.name}
                maxLength={THEME_NAME_MAX}
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") e.currentTarget.value = t.name;
                  if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                }}
                onBlur={(e) => (renameSlideTheme(store, t.id, e.target.value), setNaming(null))}
              />
            ) : (
              <span>{t.name}</span>
            )}
            <small>{t.sheet ? `${t.layouts} 個版面` : "只有顏色和字型"}</small>
            {can && (
              <div className="st-tools">
                <MoreMenu
                  align={i % 4 === 3 ? "right" : "left"}
                  items={[
                    { label: "再製", icon: "copy", onSelect: () => void saveSlideTheme(store, { ...t, name: freshName(snap, t.name) }) },
                    { label: "改名", icon: "pencil", onSelect: () => setNaming(t.id) },
                    { label: "刪除", icon: "trash", danger: true, sep: true, onSelect: () => dropTheme(store, toast, t) },
                  ]}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
export function dropTheme(store: ReturnType<typeof useApp>["store"], toast: ReturnType<typeof useApp>["toast"], t: { id: string; name: string }) {
  deleteSlideTheme(store, t.id);
  toast(`已刪除主題「${t.name}」，用過的簡報不會變`, { label: "復原", run: () => void store.undo.undo() });
}
export const myLook = ({ id, createdAt: _, ...custom }: SlideTheme): Look => ({ id, custom });

/** 「連版面一起換」；重新打開 Banyan 又是開著 */
let whole = true;
function Mine({ t, edit }: { t: ThemeNow; edit?: boolean }) {
  const { store } = useApp();
  const any = slideThemeList(useSnapshot(store)).some((x) => x.sheet);
  const [on, setOn] = useState(whole);
  return (
    <>
      <MyThemes id={t.id} onPick={(x) => void t.pick(x, on)} edit={edit} />
      {any && (
        <button className="st-act st-go st-whole" role="switch" aria-checked={on} onClick={() => setOn((whole = !on))}>
          連版面一起換
          <em>關掉就只換顏色和字型</em>
          <span className={`switch${on ? " on" : ""}`} />
        </button>
      )}
    </>
  );
}

/** 用的「我的主題」在別的地方改過：按了才換 */
function Newer({ t }: { t: ThemeNow }) {
  const { store } = useApp();
  const latest = useSnapshot(store).slideThemes[t.look?.id ?? ""];
  const now = t.look?.custom;
  if (!latest || !now || isEdited(t.look) || (sameLook(latest, now) && (!now.sheet || !latest.sheet || now.sheet === latest.sheet))) return null;
  const lose = now.sheet && latest.sheet ? (t.drift?.changed ?? 0) : 0;
  return (
    <div className="st-old">
      <span>「{latest.name}」改過了，這份簡報還是舊的樣子{lose > 0 && <small>會換掉這份簡報改過的 {lose} 個版面</small>}</span>
      <button onClick={() => void t.pick(latest, !!now.sheet, true)}>更新</button>
    </div>
  );
}
/** 投影片上的主題選單（設計圖 98d）：只用來換 */
export function ThemePanel({ t, close }: { t: ThemeNow; close(): void }) {
  return (
    <div className="st-theme">
      <h5>內建</h5>
      <ThemeCards wide id={t.id} onPick={(id) => t.set({ id })} />
      <Mine t={t} />
      <Newer t={t} />
      {t.edit && (
        <>
          <hr />
          <button className="st-act st-go" onClick={() => (close(), t.edit!())}>
            <Icon name="template" size={16} />
            編輯主題和版面
            <small>顏色、字型、標誌、版面</small>
          </button>
        </>
      )}
    </div>
  );
}
/** 編輯主題和版面時的主題選單（設計圖 98b）：換主題，把改過的存起來 */
export function ThemeMenu({ t, close }: { t: ThemeNow; close(): void }) {
  const { store } = useApp();
  const mine = useSnapshot(store).slideThemes[t.look?.id ?? ""];
  const d = t.drift;
  const n = d ? d.changed + d.added + d.gone : 0;
  const what = [isEdited(t.look) && "顏色或字型", d?.top && "共用的東西", n > 0 && `${n} 個版面`].filter(Boolean);
  return (
    <div className="st-theme">
      <h5>內建</h5>
      <ThemeCards wide id={t.id} onPick={(id) => t.set({ id })} />
      <Mine t={t} edit />
      <Newer t={t} />
      <hr />
      {t.edited && <h5>這份簡報改過{/^\d/.test(String(what[0])) && " "}{what.join("、")}</h5>}
      {mine && (t.edited || !mine.sheet) && (
        <button className="st-act st-go" onClick={() => (close(), t.update())}>
          <Icon name="check" size={16} />
          更新「{mine.name}」
          <small>{mine.sheet ? "用過它的其他簡報不會自己變" : "把版面也存進去"}</small>
        </button>
      )}
      <button className="st-act st-go" onClick={() => (close(), t.save())}>
        <Icon name="plus" size={16} />
        存成我的主題⋯
        <small>其他簡報也能用</small>
      </button>
      <hr />
      <button className="st-act st-back" disabled={!t.look} onClick={() => t.set(null)}><Mini {...t.original} />換回原本的主題<small>只換回顏色和字型</small></button>
    </div>
  );
}

// ---------- 背景 ----------

export function BgPanel({ bg, palette, focus }: { bg: BgTools; palette: Swatch[]; focus(): void }) {
  const [media, setMedia] = useState(false);
  const { now } = bg;
  return (
    <div className="st-bg">
      <h5>主題色</h5>
      <ColorRows palette={palette} now={now.own && now.grad < 0 && now.fade === null ? now.color : null} plain={false} onPick={(key, more) => bg.set({ color: key }, more)} />
      <h5>漸層</h5>
      <div className="st-grads">
        {bg.gradients.map((css, i) => (
          <button key={i} aria-label={`漸層 ${i + 1}`} className={now.grad === i ? "on" : ""} style={{ background: css }} onClick={() => bg.set({ grad: i })} />
        ))}
      </div>
      <h5>圖片</h5>
      <div className="st-pair">
        <button onClick={() => bg.image(null)}>上傳圖片</button>
        <button className={media ? "on" : ""} aria-expanded={media} onClick={() => setMedia(!media)}>從媒體庫選</button>
      </div>
      {media && <Images pick={(id) => (setMedia(false), bg.image(id))} />}
      {now.fade !== null && <Slider name="變淡" value={now.fade} max={100} unit="%" done={focus} onChange={(v, more) => bg.set({ fade: v }, more)} />}
      {!bg.base && <hr />}
      {!bg.base && <button className="st-act" disabled={!now.own} onClick={() => bg.set(null)}>{bg.all ? "跟著版面" : "跟著主題"}</button>}
      {bg.all && <button className="st-act" onClick={bg.all}>套用到全部</button>}
    </div>
  );
}

// ---------- 圖形、線條、圖片、表格 ----------

const WIDTHS = [0.5, 1, 2, 3, 6];
const DASHES: [Dash, string, string | undefined][] = [["solid", "實線", undefined], ["dash", "虛線", "6 4"], ["sysDot", "點線", "1.5 3.5"]];
/** 線的顏色、粗細、線型 */
export function LineOptions({ now, palette, set }: { now: LineNow; palette: Swatch[]; set(c: { color?: string; width?: number; dash?: Dash }, more?: boolean): void }) {
  const gone = now.color?.key === "none";
  const widths = gone || now.width === null || WIDTHS.includes(now.width) ? WIDTHS : [...WIDTHS, now.width].sort((a, b) => a - b);
  return (
    <div className="st-line">
      <ColorRows palette={palette} now={now.color} onPick={(color, more) => set({ color }, more)} />
      <Row name="粗細">
        <div className="st-opts">
          {widths.map((w) => (
            <button key={w} aria-label={`${w} pt`} className={!gone && w === now.width ? "on" : ""} onClick={() => set({ width: w })}>
              <i style={{ height: Math.max(1, w) }} />
              {w}
            </button>
          ))}
        </div>
      </Row>
      <Row name="線型">
        <div className="st-opts">
          {DASHES.map(([d, name, gap]) => (
            <button key={d} aria-label={name} title={name} className={!gone && d === now.dash ? "on" : ""} onClick={() => set({ dash: d })}>
              <svg width="60" height="4"><path d="M0 2H60" stroke="currentColor" strokeWidth="2" strokeDasharray={gap} /></svg>
            </button>
          ))}
        </div>
      </Row>
    </div>
  );
}
const LinePanel = ({ now, palette, none, paint }: { now: LineNow; palette: Swatch[]; none?: string; paint(c: StyleChange, more?: boolean): void }) => (
  <div>
    <LineOptions now={now} palette={palette} set={(line, more) => paint({ line }, more)} />
    {none && <button className="st-act" disabled={now.color?.key === "none"} onClick={() => paint({ line: null })}>{none}</button>}
  </div>
);

const SHADOWS = ["無", "淡", "中", "強"];
const ARROWS = ["沒有箭頭", "單箭頭", "雙箭頭"];
export function ShapeTools({ s, palette, anim, paint, focus }: { s: StyleNow; palette: Swatch[]; anim?: ReactNode; paint(c: StyleChange, more?: boolean): void; focus(): void }) {
  const table = s.only === "table";
  if (s.table)
    return (
      <>
        <div className="fbar-group">
          <TableButtons t={{ now: s.table, colors: s.table.colors, base: BASE, palette, set: (table, more) => paint({ table }, more), focus }} />
        </div>
        {anim && <div className="fbar-group">{anim}</div>}
      </>
    );
  return (
    <div className="fbar-group">
      {s.fill !== undefined && (
        <Panel label={table ? "底色" : "填滿"} dot={s.fill}>
          {() => (
            <div>
              <ColorRows palette={palette} now={s.fill!} onPick={(key, more) => paint({ fill: key }, more)} />
              <button className="st-act" disabled={s.fill?.key === "none"} onClick={() => paint({ fill: "none" })}>{table ? "沒有底色" : "沒有填滿"}</button>
            </div>
          )}
        </Panel>
      )}
      {s.line && <Panel label={table ? "框線" : s.only === "line" ? "線" : "外框"}>{() => <LinePanel now={s.line!} palette={palette} none={s.only === "line" ? undefined : table ? "沒有框線" : "沒有外框"} paint={paint} />}</Panel>}
      {s.arrows !== undefined && (
        <Panel label="箭頭">
          {(close) => (
            <div className="menu-list of-list">
              {ARROWS.map((name, i) => (
                <button key={name} className={s.arrows === i ? "on" : ""} onClick={() => (paint({ arrows: i as 0 | 1 | 2 }), close())}>
                  {name}
                  {s.arrows === i && <Icon name="check" size={14} />}
                </button>
              ))}
            </div>
          )}
        </Panel>
      )}
      {s.shadow !== undefined && (
        <Panel label="陰影">
          {() => (
            <div className="st-shadows">
              {SHADOWS.map((name, i) => (
                <button key={name} className={s.shadow === i ? "on" : ""} aria-pressed={s.shadow === i} onClick={() => paint({ shadow: i })}>
                  <span><i className={`s${i}`} /></span>
                  {name}
                </button>
              ))}
            </div>
          )}
        </Panel>
      )}
      {s.radius !== undefined && <Panel label="圓角">{() => <Slider name="圓角" value={s.radius!} max={50} done={focus} onChange={(v, more) => paint({ radius: v }, more)} />}</Panel>}
      {anim}
    </div>
  );
}

/** 白板上只選了整份：只有主題 */
export function ThemeBar({ theme }: { theme(): ThemeNow }) {
  const [, again] = useState(0);
  const t = theme();
  return (
    <div className="fbar of-bar float">
      <div className="fbar-group">
        <Panel label="主題">{(close) => <ThemePanel close={close} t={{ ...t, set: (l) => (t.set(l), again((n) => n + 1)), pick: (...a) => t.pick(...a).then(() => again((n) => n + 1)) }} />}</Panel>
      </div>
    </div>
  );
}
