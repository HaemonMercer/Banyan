// 用互動畫布工具點白板之後的選單（設計圖 95b）：內建的範本，滑過會動。
import { useEffect, useRef, useState } from "react";
import { Icon } from "../ui/Icon";
import { Box } from "./box";
import { guard } from "./code";
import { SKETCHES, type SketchTemplate } from "./templates";
import "./sketch.css";

const THUMBS = import.meta.glob<string>("./templates/*.jpg", { eager: true, query: "?url", import: "default" });
const COLS = 3;

export default function SketchPick({ onPick }: { onPick(t: SketchTemplate): void }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const q = query.trim().toLowerCase();
  const list = SKETCHES.filter((t) => `${t.name} ${t.alias}`.toLowerCase().includes(q));
  return (
    <div
      className="sk-pick"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        const step = { ArrowDown: COLS, ArrowUp: -COLS, ArrowRight: 1, ArrowLeft: -1 }[e.key];
        // 打了字之後，左右鍵是移動游標
        if (step && !(Math.abs(step) === 1 && query)) setAt((n) => (n + step >= 0 && n + step < list.length ? n + step : n));
        else if (e.key === "Enter" && list[at]) onPick(list[at]);
        else return;
        e.preventDefault();
      }}
    >
      <label className="sk-search">
        <Icon name="search" size={16} />
        <input autoFocus value={query} placeholder="搜尋範本" onChange={(e) => (setQuery(e.target.value), setAt(0))} />
      </label>
      <div className="menu-label">範本</div>
      <div className="sk-grid">
        {list.map((t, i) => (
          <button key={t.id} className={at === i ? "on" : ""} onClick={() => onPick(t)} onPointerMove={() => setAt(i)}>
            <Thumb t={t} on={at === i} />
            <span>{t.name}</span>
          </button>
        ))}
      </div>
      {!list.length && <div className="sk-none">找不到範本</div>}
      <div className="sk-keys">
        <span>方向鍵 選</span>
        <span>↵ 放</span>
        <span>Esc 取消</span>
      </div>
    </div>
  );
}

function Thumb({ t, on }: { t: SketchTemplate; on: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!on || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let box: Box | null = null;
    const timer = setTimeout(() => (box = new Box(ref.current!, { engine: t.engine, code: guard(t.code), on: { drawn: () => setLive(true) } })), 200);
    return () => {
      clearTimeout(timer);
      box?.destroy();
      setLive(false);
    };
  }, [on, t]);
  return (
    <span ref={ref} className={`sk-thumb${live ? " live" : ""}`}>
      <img src={THUMBS[`./templates/${t.id}.jpg`]} alt="" draggable={false} />
    </span>
  );
}
