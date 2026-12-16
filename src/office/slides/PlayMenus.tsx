// 「換頁」「出現」的選單（設計圖 96d、96e），從 Floating Bar 往上彈出。
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/Icon";
import { EFFECTS, WHENS, type Dir, type Effect, type Turn, type TurnKind, type When } from "./anim";
import { Row, Slider } from "./StyleMenus";
import "./play.css";

export interface TurnTools {
  now: Turn;
  set(c: { kind: TurnKind; ms: number }, more?: boolean): void;
  all(): void;
  play(): void;
}
export interface AnimTools {
  /** 選的那個物件；null 是沒有動畫 */
  now: { effect: Effect; dir: Dir; when: When; ms: number; by: boolean } | null;
  /** 這一張的順序；null 是有看不懂的動畫 */
  list: { sp: string; name: string; note: string; on: boolean }[] | null;
  /** 文字框可以一點一點出來 */
  canSplit: boolean;
  set(c: { effect?: Effect | null; dir?: Dir; when?: When; ms?: number; by?: boolean }, more?: boolean): void;
  move(from: number, to: number): void;
  pick(sp: string): void;
  clear(): void;
  play(): void;
  /** 選單打開：投影片上顯示號碼 */
  show(on: boolean): void;
}

const sec = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`;
const TURNS: [TurnKind, string, string[]][] = [["none", "無", ["w"]], ["fade", "淡入", ["f"]], ["push", "推入", ["", "g"]], ["wipe", "擦去", ["g h", "h"]]];

export function TurnPanel({ t, focus }: { t: TurnTools; focus(): void }) {
  const { now } = t;
  const ms = now.kind === "none" ? 600 : now.ms;
  return (
    <div>
      <div className="pm-turns">
        {TURNS.map(([kind, name, bits]) => (
          <button key={kind} className={kind === now.kind ? "on" : ""} aria-pressed={kind === now.kind} onClick={() => t.set({ kind, ms })}>
            <span className={`k-${kind}`}>{bits.map((c, i) => <i key={i} className={c} />)}</span>
            {name}
          </button>
        ))}
      </div>
      {now.kind === "other" ? (
        <p className="pm-note">這張用的是別的換頁效果，在 Banyan 播放時直接換。選上面任何一個就會換掉它。</p>
      ) : (
        <Slider name="時間" value={ms} min={300} max={2000} step={100} off={now.kind === "none"} show={sec} done={focus} onChange={(v, more) => t.set({ kind: now.kind as TurnKind, ms: v }, more)} />
      )}
      <hr />
      <div className="pm-foot">
        <button className="st-act" onClick={t.all}>套用到全部</button>
        <button className="pm-try" onClick={t.play}><Icon name="play" size={14} />試播</button>
      </div>
    </div>
  );
}

const DIRS: [Dir, string][] = [["b", "從下面"], ["t", "從上面"], ["l", "從左邊"], ["r", "從右邊"]];
export function AnimPanel({ a, focus }: { a: AnimTools; focus(): void }) {
  const show = useRef(a.show);
  show.current = a.show;
  useEffect(() => {
    show.current(true);
    return () => show.current(false);
  }, []);
  const { now, list } = a;
  const rows = useRef<HTMLDivElement>(null);
  const [to, setTo] = useState<number | null>(null);
  const drag = (e: React.PointerEvent, from: number) => {
    e.preventDefault();
    let at: number | null = null;
    const mv = (m: PointerEvent) => {
      const all = [...(rows.current?.children ?? [])].map((r) => r.getBoundingClientRect());
      const i = all.findIndex((r) => m.clientY < r.top + r.height / 2);
      setTo((at = i < 0 ? all.length : i));
    };
    const end = (m: PointerEvent) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setTo(null);
      if (m.type === "pointerup" && at !== null && at !== from && at !== from + 1) a.move(from, at);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  if (!list)
    return (
      <div className="pm-anim">
        <div className="pm-top">出現</div>
        <p className="pm-note">這張有 Banyan 看不懂的動畫，播放時直接顯示完整內容。檔案裡的動畫會照原樣留著。</p>
        <hr />
        <button className="st-act" onClick={a.clear}>全部清掉重做</button>
      </div>
    );
  return (
    <div className="pm-anim">
      <div className="pm-top">
        出現
        <button className="pm-try" disabled={!list.length} onClick={a.play}><Icon name="play" size={14} />試播</button>
      </div>
      <div className="pm-opts">
        <button className={now ? "" : "on"} aria-pressed={!now} onClick={() => a.set({ effect: null })}>無</button>
        {EFFECTS.map(([k, name]) => (
          <button key={k} className={now?.effect === k ? "on" : ""} aria-pressed={now?.effect === k} onClick={() => a.set({ effect: k })}>{name}</button>
        ))}
      </div>
      {now?.effect === "fly" && (
        <Row name="方向">
          <div className="pm-opts" style={{ flex: 1 }}>
            {DIRS.map(([d, name]) => <button key={d} className={now.dir === d ? "on" : ""} onClick={() => a.set({ dir: d })}>{name}</button>)}
          </div>
        </Row>
      )}
      <Row name="時機">
        <select aria-label="時機" disabled={!now} value={now?.when ?? "click"} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => (a.set({ when: e.target.value as When }), focus())}>
          {WHENS.map(([w, name]) => <option key={w} value={w}>{name}</option>)}
        </select>
      </Row>
      <Slider name="時間" value={now?.ms || 500} min={100} max={2000} step={100} off={!now || now.effect === "appear"} show={sec} done={focus} onChange={(v, more) => a.set({ ms: v }, more)} />
      {list.length > 0 && (
        <>
          <hr />
          <h5>這一張的順序</h5>
          <div className="pm-list" ref={rows}>
            {list.map((x, i) => (
              <div key={i} className={`pm-item${x.on ? " on" : ""}${to === i ? " into" : ""}${to === list.length && i === list.length - 1 ? " last" : ""}`} onClick={() => a.pick(x.sp)}>
                <span onPointerDown={(e) => drag(e, i)} style={{ cursor: "grab", touchAction: "none" }}><Icon name="grip" size={14} /></span>
                <b>{i + 1}</b>
                <span>
                  <p>{x.name}</p>
                  <p>{x.note}</p>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
      <hr />
      <button className="pm-by" role="switch" aria-checked={!!now?.by} disabled={!now || !a.canSplit} onClick={() => a.set({ by: !now?.by })}>
        <span>文字框一點一點出來</span>
        <span className={`switch${now?.by ? " on" : ""}`} />
      </button>
      <p className="pm-note">播放時按一下、→ 或空白鍵是下一步，全部出來才換下一張。</p>
    </div>
  );
}
