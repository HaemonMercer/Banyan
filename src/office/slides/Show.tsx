// 播放（Design/office-spec.md 第 7 節 D）：一張一張、一步一步演出來。全螢幕播放、觀眾視窗、講者畫面的小圖、試播都用這裡的 Show。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { animsOf, placesOf, stepsOf, turnOf, type Cue, type Dir } from "./anim";
import { isHidden, type Deck, type Slide, type SlideFile } from "./file";
import { SlideArt } from "./SlideArt";
import "./play.css";

export interface At {
  /** 第幾張（從 0 開始） */
  i: number;
  /** 這一張走到第幾步 */
  step: number;
  /** 演出這一步的動畫；往回走、跳著看的小圖不演 */
  go: boolean;
  /** 演出換頁 */
  turn?: boolean;
}
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const cues = new WeakMap<Slide["root"], Cue[][]>();
/** 這一張有哪些步驟；看不懂的動畫就只有一步，全部直接顯示 */
export function stepsIn(s: Slide): Cue[][] {
  let list = cues.get(s.root);
  if (!list) cues.set(s.root, (list = stepsOf(animsOf(s.root) ?? [])));
  return list;
}
const lastStep = (s: Slide) => stepsIn(s).length - 1;

const wiped = (d: Dir) => `inset(${["t", "r", "b", "l"].map((e) => ({ l: "r", r: "l", t: "b", b: "t" }[d] === e ? "calc(100% + 40px)" : "-40px")).join(" ")})`;
const OPEN = "inset(-40px -40px -40px -40px)";

/** 一張投影片，顯示到第幾步 */
export function Layer({ file, look, slide, no, step, go = false, wait = 0 }: { file: SlideFile; look: Deck["look"]; slide: Slide; no: number; step: number; go?: boolean; /** 等換頁演完 */ wait?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const art = ref.current;
    if (!art) return;
    const steps = stepsIn(slide);
    const places = placesOf(slide.root);
    const find = (c: Cue) => {
      const shape = art.querySelector<HTMLElement>(`[data-shape="${places.get(c.sp)}"]`);
      return c.para === undefined ? shape : shape?.querySelectorAll<HTMLElement>(".sl-text > p")[c.para];
    };
    const first = new Map<HTMLElement, number>();
    const running: Animation[] = [];
    steps.forEach((list, n) =>
      list.forEach((c) => {
        const e = find(c);
        if (!e) return;
        if (!first.has(e)) first.set(e, n);
        if (n !== step || !go || calm()) return;
        const t = { duration: Math.max(1, c.ms), delay: wait + c.at, fill: "backwards" as const, easing: c.effect === "fly" ? "ease-out" : "linear" };
        if (c.effect === "fade") running.push(e.animate([{ opacity: 0 }, { opacity: 1 }], t));
        else if (c.effect === "wipe") running.push(e.animate([{ clipPath: wiped(c.dir) }, { clipPath: OPEN }], t));
        else if (c.effect === "fly") {
          const a = art.getBoundingClientRect();
          const r = e.getBoundingClientRect();
          const k = a.width / file.w || 1;
          const [x, y] = { l: [a.left - r.right, 0], r: [a.right - r.left, 0], t: [0, a.top - r.bottom], b: [0, a.bottom - r.top] }[c.dir];
          running.push(e.animate([{ translate: `${x / k}px ${y / k}px` }, { translate: "0px 0px" }], t));
        } else if (t.delay) running.push(e.animate([{ opacity: 0 }, { opacity: 0 }], t));
      }),
    );
    first.forEach((n, e) => (e.style.visibility = n <= step ? "" : "hidden"));
    return () => {
      running.forEach((a) => a.cancel());
      first.forEach((_, e) => (e.style.visibility = ""));
    };
    // 換頁的等待時間只在剛進來時有用
  }, [file, slide, look, step, go]);
  return (
    <div ref={ref} className="sl-show-art">
      <SlideArt file={file} look={look} slide={slide} no={no} />
    </div>
  );
}

const AWAY: Record<Dir, [string, string]> = { l: ["-100% 0", "100% 0"], r: ["100% 0", "-100% 0"], t: ["0 -100%", "0 100%"], b: ["0 100%", "0 -100%"] };
/** 整個舞台：現在這張，換頁時下面還有上一張 */
export function Show({ file, deck, at, k }: { file: SlideFile; deck: Deck; at: At; k: number }) {
  const [now, setNow] = useState<{ at: At; from: At | null }>({ at, from: null });
  const turn = (a: At) => (a.turn && !calm() ? turnOf(deck.slides[a.i].root) : null);
  if (now.at !== at) {
    const t = turn(at);
    setNow({ at, from: t && t.kind !== "none" && t.kind !== "other" && now.at.i !== at.i ? now.at : null });
  }
  const box = useRef(new Map<number, HTMLDivElement>());
  const t = turn(at);
  const moving = !!t && t.kind !== "none" && t.kind !== "other";
  useLayoutEffect(() => {
    if (!t || !moving) return;
    const come = box.current.get(at.i);
    const leave = now.from && box.current.get(now.from.i);
    const opt = { duration: t.ms, easing: "ease-in-out" };
    const list: Animation[] = [];
    if (t.kind === "push") {
      const [x, y] = AWAY[t.dir];
      if (come) list.push(come.animate([{ translate: x }, { translate: "0 0" }], opt));
      if (leave) list.push(leave.animate([{ translate: "0 0" }, { translate: y }], opt));
    } else if (come) list.push(come.animate(t.kind === "fade" ? [{ opacity: 0 }, { opacity: 1 }] : [{ clipPath: wiped(t.dir) }, { clipPath: OPEN }], opt));
    let off = false;
    const done = () => !off && setNow((n) => (n.at === at && n.from ? { at, from: null } : n));
    if (list[0]) list[0].onfinish = done;
    return () => {
      off = true;
      list.forEach((a) => a.cancel());
    };
    // 換到新的一張時演一次；from 拿掉時不用重來
  }, [at]);
  const layers = [now.from, at].filter((a): a is At => !!a && !!deck.slides[a.i]);
  return (
    <div className="sl-show" style={{ width: file.w * k, height: file.h * k }}>
      <div className="sl-scale" style={{ transform: `scale(${k})`, width: file.w, height: file.h }}>
        {layers.map((a) => (
          <div key={a.i} className="sl-layer" ref={(d) => void (d ? box.current.set(a.i, d) : box.current.delete(a.i))}>
            <Layer file={file} look={deck.look} slide={deck.slides[a.i]} no={a.i + 1} step={a.step} go={a === at && a.go} wait={moving ? t!.ms : 0} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- 走到哪裡 ----------

const NEXT = ["ArrowRight", "ArrowDown", " ", "Enter", "PageDown"];
const BACK = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"];
/** 下一步、上一步、跳到某一張；隱藏的跳過（從它開始播放的那張除外） */
export function useWalk(deck: Deck, from: number, quit: () => void) {
  const { slides } = deck;
  const list = useMemo(() => slides.flatMap((s, i) => (!isHidden(s) || i === from ? [i] : [])), [slides, from]);
  const [at, setAt] = useState<At>({ i: from, step: 0, go: true, turn: true });
  const [black, setBlack] = useState(false);
  const typed = useRef("");
  const after = (a: At): At | null => {
    if (a.step < lastStep(slides[a.i])) return { i: a.i, step: a.step + 1, go: true };
    const i = list[list.indexOf(a.i) + 1];
    return i === undefined ? null : { i, step: 0, go: true, turn: true };
  };
  const before = (a: At): At | null => {
    if (a.step > 0) return { i: a.i, step: a.step - 1, go: false };
    const i = list[list.indexOf(a.i) - 1];
    return i === undefined ? null : { i, step: lastStep(slides[i]), go: false };
  };
  const next = () => (black ? setBlack(false) : setAt((a) => after(a) ?? a));
  const back = () => (setBlack(false), setAt((a) => before(a) ?? a));
  const jump = (i: number) => list.includes(i) && (setBlack(false), setAt((a) => (a.i === i ? a : { i, step: 0, go: true, turn: true })));
  const press = (key: string) => {
    const n = typed.current;
    typed.current = /^\d$/.test(key) ? (n + key).slice(0, 4) : "";
    if (key === "Escape") quit();
    else if (key === "Enter" && n) jump(Number(n) - 1);
    else if (NEXT.includes(key)) next();
    else if (BACK.includes(key)) back();
    else if (key.toLowerCase() === "b") setBlack((b) => !b);
  };
  return { at, black, list, next, back, jump, press, upcoming: after(at) };
}

export function useSize() {
  const [size, set] = useState({ w: innerWidth, h: innerHeight });
  useEffect(() => {
    const fit = () => set({ w: innerWidth, h: innerHeight });
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return size;
}
/** 攔下所有按鍵，不給底下的畫面 */
export function useKeys(press: (key: string) => void) {
  const run = useRef(press);
  run.current = press;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      // 按鈕上的空白鍵、Enter 留給按鈕
      if ((e.key === " " || e.key === "Enter") && (e.target as Element).closest?.("button")) return;
      e.preventDefault();
      run.current(e.key);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
}
/** 滑鼠 3 秒沒動就藏起來 */
export function useIdle() {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const wake = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), 3000);
    };
    wake();
    window.addEventListener("pointermove", wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointermove", wake);
    };
  }, []);
  return idle;
}

/** 整個螢幕播放 */
export function Player({ file, deck, from, onClose }: { file: SlideFile; deck: Deck; from: number; onClose(): void }) {
  const close = useRef(onClose);
  close.current = onClose;
  const walk = useWalk(deck, from, () => close.current());
  const size = useSize();
  const idle = useIdle();
  const ref = useRef<HTMLDivElement>(null);
  useKeys(walk.press);
  useEffect(() => {
    // 瀏覽器離開全螢幕（Esc 會先被它吃掉）就結束播放
    const left = () => !document.fullscreenElement && close.current();
    void ref.current?.requestFullscreen?.().catch(() => {});
    document.addEventListener("fullscreenchange", left);
    return () => {
      document.removeEventListener("fullscreenchange", left);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  return (
    <div ref={ref} className={`sl-play${idle ? "" : " awake"}`} onPointerDown={(e) => e.stopPropagation()} onClick={walk.next}>
      {!walk.black && <Show file={file} deck={deck} at={walk.at} k={Math.min(size.w / file.w, size.h / file.h)} />}
    </div>
  );
}

/** 試播：在編輯的投影片上演一遍就收起來 */
export function Demo({ file, deck, i, kind, k, onDone }: { file: SlideFile; deck: Deck; i: number; kind: "anim" | "turn"; k: number; onDone(): void }) {
  const last = lastStep(deck.slides[i]);
  const [at, setAt] = useState<At>(() => (kind === "anim" ? { i, step: 0, go: true } : i ? { i: i - 1, step: 99, go: false } : { i, step: last, go: false, turn: true }));
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const list = kind === "anim" ? stepsIn(deck.slides[i])[at.step] : [];
    const long = kind === "turn" ? (at.i === i ? turnOf(deck.slides[i].root).ms : 0) : Math.max(0, ...list.map((c) => c.at + c.ms));
    const next = kind === "turn" ? at.i !== i && { i, step: last, go: false, turn: true } : at.step < last && { i, step: at.step + 1, go: true };
    const t = setTimeout(() => (next ? setAt(next) : done.current()), long + 450);
    return () => clearTimeout(t);
  }, [at]);
  return (
    <div className="sl-demo" onPointerDown={(e) => (e.stopPropagation(), onDone())}>
      <Show file={file} deck={deck} at={at} k={k} />
    </div>
  );
}
