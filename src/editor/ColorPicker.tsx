import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { COLOR_LABELS, COLORS, inkCss, type Ink } from "./inline";
import { useScrub } from "../ui/scrub";

/**
 * 自訂顏色（所有色盤下方共用）：最近用過的自訂顏色、色彩方塊＋色相條、十六進位輸入。
 *
 * 顏色一律存成小寫的 `#rrggbb`。拖曳色彩方塊與色相條用指標事件並 preventDefault，
 * 不會搶走編輯器的焦點；十六進位輸入框會拿到焦點，所以聚焦時記住原本的選取範圍，
 * 套用前放回去（編輯器的顏色指令是照 DOM 的選取範圍做的）。
 */

export type Hex = `#${string}`;
export const isHex = (v: unknown): v is Hex => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

/** 使用者打的色碼：#abc、abc、#AABBCC 都可以；不認得是 null */
export function parseHex(text: string): Hex | null {
  let t = text.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(t)) t = [...t].map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/.test(t) ? (`#${t}` as Hex) : null;
}

/** HSV（h 0–360、s、v 0–1）→ #rrggbb */
export function hsvToHex(h: number, s: number, v: number): Hex {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const to = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${to(f(5))}${to(f(3))}${to(f(1))}` as Hex;
}

/** #rrggbb → HSV */
export function hexToHsv(hex: Hex): { h: number; s: number; v: number } {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

// ─── 最近用過的自訂顏色（所有色盤共用，存在 localStorage） ───

const RECENT_KEY = "banyan.customColors";
const RECENT_MAX = 8;
const listeners = new Set<() => void>();

export function recentColors(): Hex[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isHex).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/** 最近用過的清單：新的放最前面，不重複 */
export const withRecent = (list: Hex[], c: Hex): Hex[] => [c, ...list.filter((x) => x !== c)].slice(0, RECENT_MAX);

export function rememberColor(c: Hex) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(withRecent(recentColors(), c.toLowerCase() as Hex)));
  } catch {
    // 存不了就算了
  }
  listeners.forEach((f) => f());
}

function useRecent(): Hex[] {
  const [list, setList] = useState(recentColors);
  useEffect(() => {
    const f = () => setList(recentColors());
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);
  return list;
}

/** 按下時不搶焦點（編輯器、試算表的輸入框都要留著焦點） */
const keep = (e: React.MouseEvent | React.PointerEvent) => e.preventDefault();

/**
 * 色盤下方的「Custom」：value 是目前的顏色（不是自訂的傳 null），onPick 套用。
 */
export function CustomColor(props: { value: string | null | undefined; onPick: (c: Hex) => void }) {
  const style = useContext(ColorStyle);
  if (style === "none") return null;
  if (style === "adobe") return <AdobeColor value={props.value} onPick={props.onPick} />;
  return <BasicCustomColor value={props.value} onPick={props.onPick} />;
}

function BasicCustomColor(props: { value: string | null | undefined; onPick: (c: Hex) => void }) {
  const recent = useRecent();
  const cur = isHex(props.value) ? (props.value.toLowerCase() as Hex) : null;
  const [open, setOpen] = useState(false);
  const pick = (c: Hex) => {
    rememberColor(c);
    props.onPick(c);
  };
  const dropper = typeof window !== "undefined" && "EyeDropper" in window;
  /** 吸管（Chromium／WebView2 的 EyeDropper）：從畫面上任何地方取色 */
  const sample = async () => {
    try {
      const Ctor = (window as unknown as { EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
      const r = await new Ctor().open();
      const c = parseHex(r.sRGBHex);
      if (c) pick(c);
    } catch {
      // 按 Esc 取消
    }
  };
  return (
    <div className="custom-color editor-ui" onMouseDown={keep}>
      <div className="cc-head">
        <span className="cc-title">Custom</span>
        <div className="cc-recent">
          {recent.map((c) => (
            <button key={c} className={`cc-swatch${cur === c ? " on" : ""}`} style={{ background: c }} title={`${c} (recent)`} aria-label={`Custom color ${c}`} onClick={() => pick(c)} />
          ))}
          <button className={`cc-add${open ? " on" : ""}`} title="Choose a custom color" aria-label="Choose a custom color" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            +
          </button>
          {dropper && (
            <button className="cc-add cc-dropper" title="Pick a color from the screen" aria-label="Pick a color from the screen" onClick={sample}>
              <DropperIcon />
            </button>
          )}
        </div>
      </div>
      {open && <Picker initial={cur ?? recent[0] ?? "#2f7fd8"} onApply={pick} />}
    </div>
  );
}

function Picker(props: { initial: Hex; onApply: (c: Hex) => void }) {
  const [hsv, setHsv] = useState(() => hexToHsv(props.initial));
  const hex = hsvToHex(hsv.h, hsv.s, hsv.v);
  const [text, setText] = useState<string | null>(null);
  const saved = useRef<{ range: Range; host: HTMLElement } | null>(null);

  /** 拖曳：按下的位置馬上算一次，之後跟著指標移動 */
  const drag = (e: React.PointerEvent<HTMLElement>, at: (x: number, y: number) => void) => {
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const run = (ev: { clientX: number; clientY: number }) =>
      at(Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)), Math.max(0, Math.min(1, (ev.clientY - box.top) / box.height)));
    run(e);
    setText(null);
    const move = (ev: PointerEvent) => run(ev);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** 輸入框拿走焦點前的選取範圍（在可編輯的元素裡才記） */
  const remember = () => {
    const sel = document.getSelection();
    if (!sel?.rangeCount) return;
    const range = sel.getRangeAt(0);
    const host = (range.startContainer.nodeType === Node.ELEMENT_NODE ? (range.startContainer as Element) : range.startContainer.parentElement)?.closest<HTMLElement>("[contenteditable='true'], [contenteditable='']");
    saved.current = host ? { range: range.cloneRange(), host } : null;
  };
  const restore = () => {
    const s = saved.current;
    saved.current = null;
    if (!s || !s.host.isConnected) return;
    s.host.focus({ preventScroll: true });
    const sel = document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(s.range);
  };

  const typed = text === null ? hex : parseHex(text);
  const apply = () => {
    if (!typed) return;
    restore();
    props.onApply(typed);
  };

  return (
    <div className="cc-picker">
      <div
        className="cc-sv"
        style={{ background: `hsl(${hsv.h} 100% 50%)` }}
        onPointerDown={(e) => drag(e, (x, y) => setHsv((p) => ({ ...p, s: x, v: 1 - y })))}
      >
        <div className="cc-sv-white" />
        <div className="cc-sv-black" />
        <span className="cc-knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hex }} />
      </div>
      <div className="cc-hue" onPointerDown={(e) => drag(e, (x) => setHsv((p) => ({ ...p, h: Math.min(359.9, x * 360) })))}>
        <span className="cc-knob" style={{ left: `${(hsv.h / 360) * 100}%`, top: "50%", background: `hsl(${hsv.h} 100% 50%)` }} />
      </div>
      <div className="cc-row">
        <span className="cc-preview" style={{ background: typed ?? "transparent" }} />
        <input
          className={`cc-hex${typed ? "" : " bad"}`}
          data-no-predict
          spellCheck={false}
          aria-label="Hex color"
          value={text ?? hex}
          onMouseDown={(e) => e.stopPropagation()}
          onFocus={remember}
          onChange={(e) => {
            setText(e.target.value);
            const h = parseHex(e.target.value);
            if (h) setHsv(hexToHsv(h));
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              apply();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setText(null);
              restore();
            }
          }}
        />
        <button className="cc-apply" disabled={!typed} onClick={apply}>
          Apply
        </button>
      </div>
    </div>
  );
}

// ─── Adobe 樣式的取色器（Dock 裡的所有色盤；參考 Photoshop／Illustrator 的 Color Picker） ───

/**
 * 色盤下方的自訂顏色用哪一種樣子：一般（「＋」打開小的色彩方塊）或 Adobe（一直顯示的 Color Picker）。
 * Dock 用 `AdobeColors` 包起來，裡面所有的 `CustomColor`（含 `ColorMenu`）都換成 Adobe 樣式。
 */
const ColorStyle = createContext<"basic" | "adobe" | "none">("basic");

export function AdobeColors(props: { children: ReactNode }) {
  return <ColorStyle.Provider value="adobe">{props.children}</ColorStyle.Provider>;
}

/** 裡面的色盤不顯示自訂顏色（DocChrome 的 `ColorPill`：色盤與取色器分成兩個按鈕） */
export function NoCustomColor(props: { children: ReactNode }) {
  return <ColorStyle.Provider value="none">{props.children}</ColorStyle.Provider>;
}

/** Adobe 樣式的取色器本身（`ColorPill` 的圓形按鈕打開的那一個） */
export function ColorPickerPanel(props: { value: string | null | undefined; onPick: (c: Hex) => void }) {
  return <AdobeColor value={props.value} onPick={props.onPick} />;
}

/** #rrggbb ↔ RGB（0–255） */
export const hexToRgb = (hex: Hex) => {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
export const rgbToHex = (r: number, g: number, b: number): Hex =>
  `#${[r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("")}` as Hex;

/** 換成另一個顏色的 HSV：灰色（沒有飽和度）或黑色時色相算不出來，留著原本的色相，色相條才不會跳回紅色 */
export function keepHue(prev: { h: number; s: number; v: number }, hex: Hex) {
  const next = hexToHsv(hex);
  if (!next.v) return { h: prev.h, s: prev.s, v: 0 };
  if (!next.s) return { ...next, h: prev.h };
  return next;
}

/** 輸入框拿走焦點前記住編輯器的選取範圍，套用前放回去（編輯器的顏色指令照 DOM 的選取範圍做） */
function useSelectionKeeper() {
  const saved = useRef<{ range: Range; host: HTMLElement } | null>(null);
  const remember = () => {
    if (saved.current) return;
    const sel = document.getSelection();
    if (!sel?.rangeCount) return;
    const range = sel.getRangeAt(0);
    const host = (range.startContainer.nodeType === Node.ELEMENT_NODE ? (range.startContainer as Element) : range.startContainer.parentElement)?.closest<HTMLElement>("[contenteditable='true'], [contenteditable='']");
    saved.current = host ? { range: range.cloneRange(), host } : null;
  };
  const restore = () => {
    const s = saved.current;
    saved.current = null;
    if (!s || !s.host.isConnected) return;
    s.host.focus({ preventScroll: true });
    const sel = document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(s.range);
  };
  return { remember, restore };
}

/** 拖曳色彩區、色相條：按下的位置馬上算一次，之後跟著指標移動（preventDefault：不搶焦點） */
function dragIn(e: React.PointerEvent<HTMLElement>, at: (x: number, y: number) => void) {
  e.preventDefault();
  const box = e.currentTarget.getBoundingClientRect();
  const run = (ev: { clientX: number; clientY: number }) =>
    at(Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)), Math.max(0, Math.min(1, (ev.clientY - box.top) / box.height)));
  run(e);
  const move = (ev: PointerEvent) => run(ev);
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/**
 * Adobe 樣式：左邊大的飽和度／亮度區、右邊直的色相條；下面是新／目前顏色的對照（點目前的換回去）、
 * H S B 與 R G B 數值、# 色碼、吸管，以及最近用過的顏色。拖曳只改預覽，按 OK（或 Enter）才套用，
 * 跟 Photoshop 一樣——不然每動一下都寫一次檔、記一次復原。
 */
function AdobeColor(props: { value: string | null | undefined; onPick: (c: Hex) => void }) {
  const recent = useRecent();
  const cur = isHex(props.value) ? (props.value.toLowerCase() as Hex) : null;
  const base = cur ?? recent[0] ?? "#2f7fd8";
  const [hsv, setHsv] = useState(() => hexToHsv(base));
  // 外面的顏色換了（選了別的色塊、換了選取）：跟著換
  useEffect(() => setHsv((p) => keepHue(p, base)), [base]);
  const hex = hsvToHex(hsv.h, hsv.s, hsv.v);
  const rgb = hexToRgb(hex);
  const changed = hex !== cur;
  const keeper = useSelectionKeeper();
  const pick = (c: Hex) => {
    keeper.restore();
    rememberColor(c);
    props.onPick(c);
  };
  const setHex = (c: Hex) => setHsv((p) => keepHue(p, c));
  const dropper = typeof window !== "undefined" && "EyeDropper" in window;
  const sample = async () => {
    try {
      const Ctor = (window as unknown as { EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
      const r = await new Ctor().open();
      const c = parseHex(r.sRGBHex);
      if (c) setHex(c);
    } catch {
      // 按 Esc 取消
    }
  };
  const fields: FieldKeys = {
    onFocus: keeper.remember,
    onEnter: () => pick(hex),
    onEscape: () => {
      setHex(base);
      keeper.restore();
    },
  };
  return (
    <div className="custom-color adobe-color editor-ui" onMouseDown={keep}>
      <div className="ac-head">
        <span className="ac-title">Color Picker</span>
        {dropper && (
          <button className="ac-icon" title="Pick a color from the screen" aria-label="Pick a color from the screen" onClick={sample}>
            <DropperIcon />
          </button>
        )}
      </div>
      <div className="ac-main">
        <div
          className="ac-field"
          style={{ background: `hsl(${hsv.h} 100% 50%)` }}
          role="slider"
          aria-label="Saturation and brightness"
          aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
          onPointerDown={(e) => dragIn(e, (x, y) => setHsv((p) => ({ ...p, s: x, v: 1 - y })))}
        >
          <div className="ac-white" />
          <div className="ac-black" />
          <span className="ac-ring" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
        </div>
        <div
          className="ac-hue"
          role="slider"
          aria-label="Hue"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(hsv.h)}
          onPointerDown={(e) => dragIn(e, (_x, y) => setHsv((p) => ({ ...p, h: Math.min(359.9, (1 - y) * 360) })))}
        >
          <span className="ac-arrows" style={{ top: `${(1 - hsv.h / 360) * 100}%` }} />
        </div>
      </div>
      <div className="ac-info">
        <div className="ac-compare" title="New (top) and current (bottom)">
          <span className="ac-new" style={{ background: hex }} />
          <button
            className={`ac-current${cur ? "" : " none"}`}
            style={cur ? { background: cur } : undefined}
            title={cur ? `Current ${cur} — click to go back` : "No custom color yet"}
            aria-label="Current color"
            disabled={!cur}
            onClick={() => cur && setHex(cur)}
          />
        </div>
        <div className="ac-nums">
          <NumField label="H" unit="°" value={Math.round(hsv.h)} max={360} {...fields} onSet={(h) => setHsv((p) => ({ ...p, h: Math.min(359.9, h) }))} />
          <NumField label="R" value={rgb.r} max={255} {...fields} onSet={(r) => setHex(rgbToHex(r, rgb.g, rgb.b))} />
          <NumField label="S" unit="%" value={Math.round(hsv.s * 100)} max={100} {...fields} onSet={(v) => setHsv((p) => ({ ...p, s: v / 100 }))} />
          <NumField label="G" value={rgb.g} max={255} {...fields} onSet={(g) => setHex(rgbToHex(rgb.r, g, rgb.b))} />
          <NumField label="B" unit="%" value={Math.round(hsv.v * 100)} max={100} {...fields} onSet={(v) => setHsv((p) => ({ ...p, v: v / 100 }))} />
          <NumField label="B" value={rgb.b} max={255} {...fields} onSet={(b) => setHex(rgbToHex(rgb.r, rgb.g, b))} />
        </div>
      </div>
      <div className="ac-foot">
        <HexField value={hex} {...fields} onSet={setHex} />
        <button className="ac-ok" disabled={!changed} onClick={() => pick(hex)} title={changed ? `Use ${hex}` : "This is the current color"}>
          OK
        </button>
      </div>
      {recent.length > 0 && (
        <div className="ac-recent" role="group" aria-label="Recent colors">
          {recent.map((c) => (
            <button key={c} className={`ac-swatch${cur === c ? " on" : ""}`} style={{ background: c }} title={`${c} (recent)`} aria-label={`Recent color ${c}`} onClick={() => pick(c)} />
          ))}
        </div>
      )}
    </div>
  );
}

type FieldKeys = { onFocus: () => void; onEnter: () => void; onEscape: () => void };

/** 輸入框共用的按鍵：Enter 套用、Esc 還原；按鍵不往外傳（編輯器、試算表不會收到） */
const fieldKeys = (k: FieldKeys, done: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
  e.stopPropagation();
  if (e.key === "Enter") {
    e.preventDefault();
    done();
    k.onEnter();
  } else if (e.key === "Escape") {
    e.preventDefault();
    done();
    k.onEscape();
  }
};

/**
 * 一個數值（H、S、B、R、G、B）：左邊名稱、右邊數值（跟 `ui/NumField` 一樣），左右拖改數值（`useScrub`）；
 * 打字時留著草稿，是數字就馬上更新顏色；↑↓ 加減 1（Shift 10）
 */
function NumField(props: FieldKeys & { label: string; unit?: string; value: number; max: number; onSet: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const clamp = (n: number) => Math.max(0, Math.min(props.max, n));
  const keys = fieldKeys(props, () => setDraft(null));
  const scrub = useScrub({
    input: ref,
    min: 0,
    max: props.max,
    digits: 0,
    value: () => props.value,
    onScrub: (n) => {
      setDraft(null);
      props.onSet(n);
    },
    onClick: () => {
      ref.current?.focus();
      ref.current?.select();
    },
  });
  return (
    <div className="ac-num" title={`${props.label} — drag left or right to change`} {...scrub} onMouseDown={(e) => (e.stopPropagation(), scrub.onMouseDown(e))}>
      <span className="ac-num-label">{props.label}</span>
      <input
        ref={ref}
        inputMode="numeric"
        data-no-predict
        spellCheck={false}
        aria-label={props.label}
        value={draft ?? String(props.value)}
        onFocus={props.onFocus}
        onBlur={() => setDraft(null)}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n)) props.onSet(clamp(n));
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            setDraft(null);
            props.onSet(clamp(props.value + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1)));
            return;
          }
          keys(e);
        }}
      />
      {props.unit && <span className="ac-unit">{props.unit}</span>}
    </div>
  );
}

/** # 色碼 */
function HexField(props: FieldKeys & { value: Hex; onSet: (c: Hex) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const ok = draft === null || parseHex(draft) !== null;
  return (
    <label className={`ac-hex${ok ? "" : " bad"}`}>
      <span className="ac-num-label">#</span>
      <input
        data-no-predict
        spellCheck={false}
        aria-label="Hex color"
        value={draft ?? props.value.slice(1)}
        onMouseDown={(e) => e.stopPropagation()}
        onFocus={props.onFocus}
        onBlur={() => setDraft(null)}
        onChange={(e) => {
          setDraft(e.target.value);
          const h = parseHex(e.target.value);
          if (h) props.onSet(h);
        }}
        onKeyDown={fieldKeys(props, () => setDraft(null))}
      />
    </label>
  );
}

function DropperIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.5 2.5l3 3-1.5 1.5-3-3z" />
      <path d="M9 4l3 3-6.5 6.5H2.5v-3z" />
    </svg>
  );
}

// ─── 顏色選單（參考 Google 文件、Word：預設／主題色／標準色／自訂） ───

/** 標準色（十欄：灰階、鮮豔、淺、深；固定的色碼，不跟著深色模式） */
export const STANDARD_COLORS: Hex[] = [
  "#000000", "#434343", "#666666", "#999999", "#b7b7b7", "#cccccc", "#d9d9d9", "#efefef", "#f3f3f3", "#ffffff",
  "#980000", "#ff0000", "#ff9900", "#ffff00", "#00ff00", "#00ffff", "#4a86e8", "#0000ff", "#9900ff", "#ff00ff",
  "#f4cccc", "#fce5cd", "#fff2cc", "#d9ead3", "#d0e0e3", "#c9daf8", "#cfe2f3", "#d9d2e9", "#ead1dc", "#e6b8af",
  "#cc0000", "#e69138", "#f1c232", "#6aa84f", "#45818e", "#3c78d8", "#3d85c6", "#674ea7", "#a64d79", "#a61c00",
] as Hex[];

const STANDARD_NAMES = ["black", "dark gray 4", "dark gray 3", "dark gray 2", "dark gray 1", "gray", "light gray 1", "light gray 2", "light gray 3", "white"];

export type ColorKind = "color" | "highlight" | "bg";

/**
 * 顏色選單：最上面「預設」（文字是 Automatic、螢光與背景是 None），主題色（色盤名稱，跟著淺色／深色），
 * 標準色（色碼），最下面自訂顏色。選了就呼叫 onPick（null 是預設）；目前的顏色打勾。
 */
export function ColorMenu(props: { kind: ColorKind; value: Ink | null; onPick: (c: Ink | null) => void; /** 「預設」那一列的文字（例如 No fill） */ noneLabel?: string }) {
  const v = props.value ? (props.value.startsWith("#") ? (props.value.toLowerCase() as Ink) : props.value) : null;
  const pre = props.kind === "color" ? "tc" : props.kind === "highlight" ? "hl" : "bg";
  const noneLabel = props.noneLabel ?? (props.kind === "color" ? "Automatic" : props.kind === "highlight" ? "No highlight" : "No background");
  const kindName = props.kind === "color" ? "text" : props.kind === "highlight" ? "highlight" : "background";
  return (
    <div className="color-pick editor-ui" onMouseDown={keep}>
      <button className={`cp-none${v === null ? " on" : ""}`} onClick={() => props.onPick(null)}>
        <span className={`cp-none-chip${props.kind === "color" && !props.noneLabel ? " color" : ""}`}>{props.kind === "color" && !props.noneLabel ? "A" : ""}</span>
        <span className="cp-none-label">{noneLabel}</span>
        {v === null && <span className="cp-check">✓</span>}
      </button>
      <div className="cp-label">Theme</div>
      <div className="cp-grid cp-theme" role="group" aria-label="Theme colors">
        {COLORS.map((c) => (
          <button
            key={c}
            className={`cp-swatch${v === c ? " on" : ""}`}
            style={{ background: inkCss(pre, c) }}
            title={`${COLOR_LABELS[c]} ${kindName} — follows light and dark mode`}
            aria-label={`${COLOR_LABELS[c]} ${kindName}`}
            aria-pressed={v === c}
            onClick={() => props.onPick(c)}
          />
        ))}
      </div>
      <div className="cp-label">Standard</div>
      <div className="cp-grid" role="group" aria-label="Standard colors">
        {STANDARD_COLORS.map((c, i) => (
          <button
            key={c}
            className={`cp-swatch${v === c ? " on" : ""}${c === "#ffffff" ? " light" : ""}`}
            style={{ background: c }}
            title={i < 10 ? `${STANDARD_NAMES[i]} (${c})` : c}
            aria-label={c}
            aria-pressed={v === c}
            onClick={() => props.onPick(c)}
          />
        ))}
      </div>
      <CustomColor value={v && !STANDARD_COLORS.includes(v as Hex) ? v : null} onPick={props.onPick} />
    </div>
  );
}
