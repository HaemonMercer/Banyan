// 互動畫布的 Floating Bar（設計圖 95）：參數、背景、外框。
import { useEffect, useRef, useState } from "react";
import { updateItems } from "../store/actions";
import type { SketchItem } from "../store/model";
import { editSketch } from "../store/sketch";
import { useApp } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Menu";
import { editParam, literal, paramsOf, usedOnce, type Param, type ParamValue } from "./code";
import { sketchHandle } from "./run";
import { backdrop } from "./SketchItem";
import { SKETCHES } from "./templates";
import "./sketch.css";

const COLORS: [string, string][] = [["#448361", "綠"], ["#337ea9", "藍"], ["#d9730d", "橙"], ["#9065b0", "紫"], ["#37352f", "黑"]];
const BACKS: [string, string][] = [["none", "透明"], ["#ffffff", "白"], ["#f1f1ef", "淺灰"], ["#1f1f1f", "黑"]];

export default function SketchBar({ items }: { items: SketchItem[] }) {
  const { store, boardId } = useApp();
  const one = items.length === 1 ? items[0] : null;
  const params = one ? paramsOf(one.code) : [];
  const patch = (p: Partial<SketchItem>) => {
    store.undo.stopCapturing();
    updateItems(store, boardId, Object.fromEntries(items.map((i) => [i.id, p])));
    store.undo.stopCapturing();
  };
  const bg = items[0].background ?? "#ffffff";
  const bare = items[0].frame === false;
  const custom = !BACKS.some(([v]) => v === bg);
  return (
    <div className="fbar float">
      {one && params.length > 0 && (
        <div className="fbar-group">
          <Popover
            className="sk-pop"
            align="center"
            up
            button={(open, toggle) => (
              <button className={`color-btn text-btn sk-param-btn${open ? " on" : ""}`} onClick={toggle}>
                <Icon name="filter" size={18} />
                參數
              </button>
            )}
          >
            {() => <Params item={one} params={params} />}
          </Popover>
        </div>
      )}
      <div className="fbar-group">
        <Popover
          className="edge-pop"
          align="center"
          up
          button={(open, toggle) => (
            <button className={`color-btn text-btn${open ? " on" : ""}`} onClick={toggle}>
              <span className={`sk-dot${bg === "none" ? " none" : ""}`} style={{ background: backdrop(bg) }} />
              背景
              <Icon name="chevD" size={12} />
            </button>
          )}
        >
          {(close) => (
            <div className="edge-opts sk-opts">
              {BACKS.map(([v, name]) => (
                <button key={v} className={`edge-opt${v === bg ? " on" : ""}`} onClick={() => (patch({ background: v }), close())}>
                  <span className={`sk-dot${v === "none" ? " none" : ""}`} style={{ background: backdrop(v) }} />
                  {name}
                </button>
              ))}
              <Custom value={custom ? bg : "#e7f0ea"} on={custom} label="其他顏色" onDone={(v) => patch({ background: v })} />
            </div>
          )}
        </Popover>
      </div>
      <div className="fbar-group">
        <Popover
          className="edge-pop"
          align="center"
          up
          button={(open, toggle) => (
            <button className={`color-btn text-btn${open ? " on" : ""}`} onClick={toggle}>
              外框
              <Icon name="chevD" size={12} />
            </button>
          )}
        >
          {(close) => (
            <div className="edge-opts sk-opts">
              {([[true, "有"], [false, "沒有"]] as const).map(([v, name]) => (
                <button key={name} className={`edge-opt${v !== bare ? " on" : ""}`} onClick={() => (patch({ frame: v }), close())}>
                  {name}
                </button>
              ))}
            </div>
          )}
        </Popover>
      </div>
    </div>
  );
}

/** 系統的選色視窗；選的途中先不存，關掉才算一步 */
function Custom({ value, on, label, onLive, onDone }: { value: string; on: boolean; label: string; onLive?(v: string): void; onDone(v: string): void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const el = ref.current!;
    const f = () => done.current(el.value);
    el.addEventListener("change", f);
    return () => el.removeEventListener("change", f);
  }, []);
  return (
    <label className={`edge-opt sk-custom${on ? " on" : ""}`}>
      <span className="sk-dot" style={{ background: on ? value : "conic-gradient(#c14c8a, #d9730d, #cb912f, #448361, #337ea9, #9065b0, #c14c8a)" }} />
      <span>{label}</span>
      <input ref={ref} type="color" defaultValue={value} aria-label={label} onInput={(e) => onLive?.(e.currentTarget.value)} />
    </label>
  );
}

function Params({ item, params }: { item: SketchItem; params: Param[] }) {
  const { store, boardId } = useApp();
  // 拉滑桿的途中：畫面先變，放開才存
  const [draft, setDraft] = useState<{ name: string; value: ParamValue } | null>(null);
  const live = (p: Param, value: ParamValue) => {
    setDraft({ name: p.name, value });
    if (!usedOnce(item.code, p.name)) sketchHandle(item.id)?.live(p.name, `${p.name} = ${literal(value)};`);
  };
  const save = (p: Param, value: ParamValue) => {
    setDraft(null);
    const e = editParam(item.code, p.name, value);
    if (!e) return;
    store.undo.stopCapturing();
    editSketch(store, boardId, item.id, e);
    store.undo.stopCapturing();
  };
  const first = paramsOf(SKETCHES.find((t) => t.id === item.from)?.code ?? "");
  const changed = params.filter((p) => first.some((f) => f.name === p.name && f.kind === p.kind && f.value !== p.value));
  const reset = () => {
    store.undo.stopCapturing();
    // 從後面改起，前面的位置才不會跑掉
    for (const p of [...changed].reverse()) editSketch(store, boardId, item.id, { from: p.at[0], to: p.at[1], text: literal(first.find((f) => f.name === p.name)!.value) });
    store.undo.stopCapturing();
  };
  return (
    <div className="sk-params">
      <header>
        <b>參數</b>
        {first.length > 0 && (
          <button disabled={!changed.length} onClick={reset}>
            還原
          </button>
        )}
      </header>
      {params.map((p) => {
        const v = draft?.name === p.name ? draft.value : p.value;
        return <Row key={p.name} p={p} v={v} live={(x) => live(p, x)} save={(x) => save(p, x)} />;
      })}
    </div>
  );
}

function Row({ p, v, live, save }: { p: Param; v: ParamValue; live(v: ParamValue): void; save(v: ParamValue): void }) {
  if (p.kind === "num") {
    const n = v as number;
    return (
      <label className="sk-num">
        <span>{p.label}</span>
        <em>{n}</em>
        <input
          type="range"
          min={p.min}
          max={p.max}
          step={p.step}
          value={n}
          style={{ "--at": `${((n - p.min) / (p.max - p.min)) * 100}%` } as React.CSSProperties}
          onChange={(e) => live(Number(e.target.value))}
          onPointerUp={(e) => save(Number(e.currentTarget.value))}
          onKeyUp={(e) => save(Number(e.currentTarget.value))}
          onBlur={(e) => Number(e.currentTarget.value) !== p.value && save(Number(e.currentTarget.value))}
        />
      </label>
    );
  }
  if (p.kind === "color") {
    const c = String(v).toLowerCase();
    const own = !COLORS.some(([x]) => x === c);
    return (
      <div className="sk-row">
        <span>{p.label}</span>
        <div className="sk-colors">
          {COLORS.map(([x, name]) => (
            <button key={x} aria-label={name} className={x === c ? "on" : ""} style={{ background: x }} onClick={() => save(x)} />
          ))}
          <Custom value={c.length === 7 ? c : "#448361"} on={own} label="" onLive={live} onDone={save} />
        </div>
      </div>
    );
  }
  if (p.kind === "bool")
    return (
      <div className="sk-row">
        <span>{p.label}</span>
        <button role="switch" aria-checked={!!v} aria-label={p.label} className={`switch${v ? " on" : ""}`} onClick={() => save(!v)} />
      </div>
    );
  if (p.kind === "pick")
    return (
      <label className="sk-row">
        <span>{p.label}</span>
        <select value={String(v)} onChange={(e) => save(e.target.value)}>
          {p.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      </label>
    );
  return <TextRow p={p} v={String(v)} live={live} save={save} />;
}

function TextRow({ p, v, live, save }: { p: Param; v: string; live(v: string): void; save(v: string): void }) {
  const [text, setText] = useState(v);
  useEffect(() => setText(v), [v]);
  return (
    <label className="sk-row">
      <span>{p.label}</span>
      <input
        value={text}
        maxLength={60}
        onChange={(e) => {
          setText(e.target.value);
          live(e.target.value);
        }}
        onBlur={() => text !== p.value && save(text)}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && e.currentTarget.blur()}
      />
    </label>
  );
}
