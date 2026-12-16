// 自訂主題的面板（設計圖 97d）：改的時候投影片跟著變，按「完成」才存。
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SlideThemeData } from "../../store/model";
import { THEME_NAME_MAX } from "../../store/themeData";
import { Icon } from "../../ui/Icon";
import { contrast } from "./theme";

const CJK = ["微軟正黑體", "思源黑體", "新細明體", "思源宋體", "標楷體"];
const LATIN = ["Calibri", "Arial", "Verdana", "Times New Roman", "Georgia", "Cambria"];
const FIXED = ["FFFFFF", "F1F1EF", "37352F", "448361", "337EA9", "9065B0", "C14C8A", "D44C47", "D9730D", "CB912F"];

type Slot = "bg" | "text" | "bg2" | "text2" | number;
const BASE: [Exclude<Slot, number>, string][] = [["bg", "底色"], ["text", "文字"], ["bg2", "次要底色"], ["text2", "次要文字"]];

/** 0 到 360 的色相；灰色是 null */
function hueOf(hex: string): number | null {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!d) return null;
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
}
/** 換色相，深淺和鮮豔的程度照舊；灰色、黑、白給一個中等的 */
function withHue(hex: string, h: number): string {
  const v = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(...v);
  const min = Math.min(...v);
  const d = max - min;
  let l = (max + min) / 2;
  let s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  if (d < 0.02) [s, l] = [0.45, Math.min(0.94, Math.max(0.2, l))];
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

interface Props {
  from: SlideThemeData;
  /** 改原本就有的主題 */
  old: boolean;
  onChange(t: SlideThemeData): void;
  onCancel(): void;
  onDone(t: SlideThemeData): void;
  onDelete(): void;
}

export default function ThemeEditor({ from, old, onChange, onCancel, onDone, onDelete }: Props) {
  const [t, setT] = useState(from);
  const [slot, setSlot] = useState<Slot>(0);
  const [hex, setHex] = useState<string | null>(null);
  /** 拖曳中的色相：轉成顏色再轉回來會差一點，滑桿才不會抖 */
  const [hue, setHue] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  const change = (c: Partial<SlideThemeData>) => {
    const next = { ...t, ...c };
    setT(next);
    onChange(next);
  };
  const colorAt = (s: Slot) => (typeof s === "number" ? t.accents[s] : t[s]);
  const now = colorAt(slot);
  const paint = (c: string) => change(typeof slot === "number" ? { accents: t.accents.map((a, i) => (i === slot ? c : a)) } : { [slot]: c });
  const choose = (s: Slot) => (setSlot(s), setHex(null), setHue(null));
  const typed = (v: string) => {
    const clean = v.replace(/[^0-9a-f]/gi, "").slice(0, 6).toUpperCase();
    setHex(clean);
    setHue(null);
    if (clean.length === 6) paint(clean);
  };
  const low = { text: contrast(t.text, t.bg) < 4.5, text2: contrast(t.text2, t.bg) < 3 };
  const warn = low.text ? "文字和底色太接近，字可能看不清楚" : low.text2 ? "次要文字和底色太接近，字可能看不清楚" : "";
  const name = t.name.trim();
  const font = (kind: "major" | "minor", i: 0 | 1, label: string) => {
    const list = i ? CJK : LATIN;
    const v = t[kind][i];
    return (
      <select aria-label={label} value={v} onChange={(e) => change({ [kind]: i ? [t[kind][0], e.target.value] : [e.target.value, t[kind][1]] })}>
        {(list.includes(v) ? list : [v, ...list]).map((f) => <option key={f}>{f}</option>)}
      </select>
    );
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    // 按鍵和滑鼠不傳到底下的投影片、白板
    <div
      ref={box}
      className="te float"
      role="dialog"
      aria-label="自訂主題"
      tabIndex={-1}
      onPointerDown={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onPaste={stop}
      onCopy={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !e.nativeEvent.isComposing) onCancel();
      }}
    >
      <header>
        <b>自訂主題</b>
        <button className="icon-btn" aria-label="取消" title="取消" onClick={onCancel}><Icon name="x" size={16} /></button>
      </header>
      <div className="te-body">
        <label>
          <h5>名稱</h5>
          <input className="te-name" value={t.name} maxLength={THEME_NAME_MAX} placeholder="未命名主題" onChange={(e) => setT({ ...t, name: e.target.value })} />
        </label>
        <h5>底色和文字</h5>
        <div className="te-base">
          {BASE.map(([k, label]) => (
            <button key={k} className={`${slot === k ? "on" : ""}${(k === "text" || k === "text2") && low[k] ? " low" : ""}`} aria-pressed={slot === k} onClick={() => choose(k)}>
              <i style={{ background: `#${t[k]}` }} />
              <span>{label}<small>{t[k]}</small></span>
            </button>
          ))}
        </div>
        {warn && <p className="te-warn" role="status">{warn}</p>}
        <h5>主題色</h5>
        <div className="te-accents">
          {t.accents.map((c, i) => (
            <button key={i} className={slot === i ? "on" : ""} aria-label={i ? `主題色 ${i + 1}` : "主色"} aria-pressed={slot === i} onClick={() => choose(i)}>
              <i style={{ background: `#${c}` }} />
              {i ? i + 1 : "主色"}
            </button>
          ))}
        </div>
        <div className="te-pick" role="group" aria-label={`${typeof slot === "number" ? (slot ? `主題色 ${slot + 1}` : "主色") : BASE.find(([k]) => k === slot)![1]}的顏色`}>
          <div>
            {FIXED.map((c) => (
              <button key={c} aria-label={`#${c}`} className={c === now ? "on" : ""} style={{ background: `#${c}` }} onClick={() => (setHex(null), setHue(null), paint(c))} />
            ))}
          </div>
          <label>
            <span>自訂</span>
            <input type="range" min={0} max={359} value={hue ?? hueOf(now) ?? 0} aria-label="色相" onChange={(e) => (setHex(null), setHue(Number(e.target.value)), paint(withHue(now, Number(e.target.value))))} onPointerUp={() => setHue(null)} />
          </label>
          <label>
            <span>#</span>
            <input className="te-hex" aria-label="色碼" spellCheck={false} value={hex ?? now} onFocus={(e) => e.target.select()} onChange={(e) => typed(e.target.value)} onBlur={() => setHex(null)} />
            <span className="te-any" title="更多顏色" style={{ background: `#${now}` }}>
              <input type="color" aria-label="更多顏色" value={`#${now.toLowerCase()}`} onChange={(e) => (setHex(null), setHue(null), paint(e.target.value.slice(1).toUpperCase()))} />
            </span>
          </label>
        </div>
        <div className="te-fonts">
          <h5>字型</h5><h5>中文</h5><h5>英文</h5>
          <span>標題</span>{font("major", 1, "標題的中文字型")}{font("major", 0, "標題的英文字型")}
          <span>內文</span>{font("minor", 1, "內文的中文字型")}{font("minor", 0, "內文的英文字型")}
        </div>
        <p className="te-note">存在工作區，其他簡報也能用</p>
      </div>
      <footer>
        {old && <button className="te-drop" onClick={onDelete}><Icon name="trash" size={16} />刪除</button>}
        <span />
        <button className="btn" onClick={onCancel}>取消</button>
        <button className="btn primary" onClick={() => onDone({ ...t, name: name || "未命名主題" })}>完成</button>
      </footer>
    </div>,
    document.body,
  );
}
