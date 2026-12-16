// 改這份簡報的主題（設計圖 98、98e）：顏色、字型兩個面板，和「存成我的主題」的視窗。改了直接生效。
import { useEffect, useRef, useState } from "react";
import type { Layout, SlideFile } from "./file";
import { Thumb } from "./LayoutMenu";
import type { Look } from "./theme";
import type { SlideThemeData } from "../../store/model";
import { THEME_NAME_MAX } from "../../store/themeData";
import { Icon } from "../../ui/Icon";
import { Modal } from "../../sync/Modal";
import { contrast } from "./theme";
import "./theme-editor.css";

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

/** 改一點；more：接著上一步，⌘Z 一起復原 */
type Change = (c: Partial<SlideThemeData>, more?: boolean) => void;

export function ColorPanel({ t, change, done }: { t: SlideThemeData; change: Change; /** 用完滑桿，快捷鍵還給投影片 */ done(): void }) {
  const [slot, setSlot] = useState<Slot>(0);
  const [hex, setHex] = useState<string | null>(null);
  /** 拖曳中的色相：轉成顏色再轉回來會差一點，滑桿才不會抖 */
  const [hue, setHue] = useState<number | null>(null);
  const moving = useRef(false);
  const now = typeof slot === "number" ? t.accents[slot] : t[slot];
  const paint = (c: string, more = false) => c !== now && change(typeof slot === "number" ? { accents: t.accents.map((a, i) => (i === slot ? c : a)) } : { [slot]: c }, more);
  const choose = (s: Slot) => (setSlot(s), setHex(null), setHue(null));
  const typed = (v: string) => {
    const clean = v.replace(/[^0-9a-f]/gi, "").slice(0, 6).toUpperCase();
    setHex(clean);
    setHue(null);
    if (clean.length === 6) paint(clean);
  };
  /** 拖曳中一直改，放開才算一步 */
  const drag = (c: string) => {
    if (c === now) return;
    paint(c, moving.current);
    moving.current = true;
  };
  const end = () => {
    moving.current = false;
    setHue(null);
  };
  const low = { text: contrast(t.text, t.bg) < 4.5, text2: contrast(t.text2, t.bg) < 3 };
  const warn = low.text ? "文字和底色太接近，字可能看不清楚" : low.text2 ? "次要文字和底色太接近，字可能看不清楚" : "";
  return (
    <div className="te">
      <div className="te-slots">
        <div>
          <h5>底色和文字</h5>
          <div className="te-base">
            {BASE.map(([k, label]) => (
              <button key={k} className={`${slot === k ? "on" : ""}${(k === "text" || k === "text2") && low[k] ? " low" : ""}`} aria-pressed={slot === k} onClick={() => choose(k)}>
                <i style={{ background: `#${t[k]}` }} />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h5>主題色</h5>
          <div className="te-base te-accents">
            {t.accents.map((c, i) => (
              <button key={i} className={slot === i ? "on" : ""} aria-label={i ? `主題色 ${i + 1}` : "主色"} aria-pressed={slot === i} onClick={() => choose(i)}>
                <i style={{ background: `#${c}` }} />
                {i ? i + 1 : "主色"}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="te-pick" role="group" aria-label={`${typeof slot === "number" ? (slot ? `主題色 ${slot + 1}` : "主色") : BASE.find(([k]) => k === slot)![1]}的顏色`}>
        <div>
          {FIXED.map((c) => (
            <button key={c} aria-label={`#${c}`} className={c === now ? "on" : ""} style={{ background: `#${c}` }} onClick={() => (setHex(null), setHue(null), paint(c))} />
          ))}
        </div>
        <div>
          <span>自訂</span>
          <input type="range" min={0} max={359} value={hue ?? hueOf(now) ?? 0} aria-label="色相" onChange={(e) => (setHex(null), setHue(Number(e.target.value)), drag(withHue(now, Number(e.target.value))))} onPointerUp={() => (end(), done())} onKeyUp={end} />
          <span>#</span>
          <input className="te-hex" aria-label="色碼" spellCheck={false} value={hex ?? now} onFocus={(e) => e.target.select()} onChange={(e) => typed(e.target.value)} onBlur={() => setHex(null)} />
          <span className="te-any" title="更多顏色" style={{ background: `#${now}` }}>
            <input type="color" aria-label="更多顏色" value={`#${now.toLowerCase()}`} onChange={(e) => (setHex(null), setHue(null), drag(e.target.value.slice(1).toUpperCase()))} onBlur={end} />
          </span>
        </div>
      </div>
      {warn && <p className="te-warn" role="status">{warn}</p>}
    </div>
  );
}

export function FontPanel({ t, change }: { t: SlideThemeData; change: Change }) {
  const font = (kind: "major" | "minor", i: 0 | 1, label: string) => {
    const list = i ? CJK : LATIN;
    const v = t[kind][i];
    return (
      <select aria-label={label} value={v} onChange={(e) => change({ [kind]: i ? [t[kind][0], e.target.value] : [e.target.value, t[kind][1]] })}>
        {(list.includes(v) ? list : [v, ...list]).map((f) => <option key={f}>{f}</option>)}
      </select>
    );
  };
  return (
    <div className="te-fonts">
      <span /><h5>中文</h5><h5>英文</h5>
      <span>標題</span>{font("major", 1, "標題的中文字型")}{font("major", 0, "標題的英文字型")}
      <span>內文</span>{font("minor", 1, "內文的中文字型")}{font("minor", 0, "內文的英文字型")}
    </div>
  );
}

/** 「存成我的主題」 */
export function SaveTheme({ t, file, look, layouts, images, name: first, onSave, onClose }: { t: SlideThemeData; file: SlideFile; look?: Look | null; layouts: Layout[]; /** 背景、標誌用到幾張圖片 */ images: number; name: string; /** 存好了是 true */ onSave(name: string): Promise<boolean>; onClose(): void }) {
  const [name, setName] = useState(first);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector("input")?.select(), []);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const fonts = [...new Set([t.major[1], t.major[0], t.minor[1], t.minor[0]])];
  return (
    // 按鍵和滑鼠不傳到底下的投影片
    <div ref={box} onPointerDown={stop} onDoubleClick={stop} onContextMenu={stop} onPaste={stop} onCopy={stop} onKeyDown={stop}>
      <Modal onClose={onClose}>
        <form onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            if (!(await onSave(name.trim() || first))) setBusy(false);
          }}>
          <div className="dialog-title">存成我的主題</div>
          <label className="field">
            <input autoFocus aria-label="主題的名稱" maxLength={THEME_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="te-arts">{layouts.slice(0, 5).map((l) => <Thumb key={l.part} file={file} layout={l} look={look} w={68} />)}</div>
          {(
            [
              ["circle", "顏色和字型", `10 個顏色、${fonts.join("、")}`],
              ["text", "標題和內文的樣子", "字級、粗體、清單"],
              ["image", "背景、標誌和裝飾", images ? `${images} 張圖片` : "沒有圖片"],
              ["template", `${layouts.length} 個版面`, layouts.map((l) => l.name || "未命名版面").join("、")],
            ] as const
          ).map(([icon, what, more]) => (
            <div key={icon} className="te-what">
              <Icon name={icon} size={16} />
              {what}
              <small title={more}>{more}</small>
            </div>
          ))}
          <div className="dialog-note">存在工作區，其他簡報也能用。投影片的內容不會存進去。</div>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={onClose}>取消</button>
            <button type="submit" className="btn primary" disabled={busy}>{busy ? "正在存…" : "存起來"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
