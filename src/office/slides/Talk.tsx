// 講者畫面（設計圖 96f）：目前這張、下一步、講稿、時間、快速跳到別張。觀眾看另一個視窗。
import { useEffect, useRef, useState } from "react";
import { animsOf, cueName } from "./anim";
import { channelOf, type Crowd, type FromCrowd, type ToCrowd } from "./crowd";
import { isHidden, type Deck, type SlideFile } from "./file";
import { Layer, Show, useKeys, useSize, useWalk } from "./Show";
import { SlideArt } from "./SlideArt";

const SIZE = "banyan.talkSize";
const two = (n: number) => String(n).padStart(2, "0");
const clock = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`);

/** 第一次換張才開始算 */
function useTimer(moved: boolean) {
  const [sum, setSum] = useState(0);
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  const begun = useRef(false);
  useEffect(() => {
    if (!moved || begun.current) return;
    begun.current = true;
    setSince(Date.now());
  }, [moved]);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  return {
    seconds: Math.floor((sum + (since ? Date.now() - since : 0)) / 1000),
    running: since !== null,
    toggle: () => {
      begun.current = true;
      if (since) setSum(sum + Date.now() - since);
      setSince(since ? null : Date.now());
    },
    zero: () => (setSum(0), setSince(since && Date.now())),
  };
}

export default function Talk({ file, deck, from, crowd, onClose }: { file: SlideFile; deck: Deck; from: number; crowd: Crowd; onClose(): void }) {
  const close = useRef(onClose);
  close.current = onClose;
  const walk = useWalk(deck, from, () => close.current());
  const { at, black, upcoming, list } = walk;
  const size = useSize();
  const [font, setFont] = useState(() => Number(localStorage.getItem(SIZE)) || 24);
  const bigger = (by: number) => {
    const n = Math.max(14, Math.min(56, font + by));
    setFont(n);
    localStorage.setItem(SIZE, String(n));
  };
  const start = useRef(at);
  const time = useTimer(at !== start.current);
  useKeys(walk.press);

  // 觀眾視窗
  const live = useRef({ walk, at, black });
  live.current = { walk, at, black };
  const say = useRef<(m: ToCrowd) => void>(() => {});
  const ending = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(ending.current);
    const ch = channelOf(crowd.id);
    say.current = (m) => ch.postMessage(m);
    const data = file.save(deck).then((b) => b.arrayBuffer());
    data.catch(() => close.current());
    ch.onmessage = (e: MessageEvent<FromCrowd>) => {
      const m = e.data;
      if (m.t === "hello")
        void data.then((d) => {
          say.current({ t: "deck", data: d });
          say.current({ t: "at", at: live.current.at, black: live.current.black });
        }, () => {});
      else if (m.t === "key") live.current.walk.press(m.key);
      else if (m.t === "full") crowd.full();
      else if (m.t === "bye") close.current();
    };
    const off = crowd.onGone(() => close.current());
    const end = () => ch.postMessage({ t: "end" });
    window.addEventListener("pagehide", end);
    return () => {
      window.removeEventListener("pagehide", end);
      off();
      ch.close();
      // 晚一點再關：開發模式會馬上再裝回來
      ending.current = setTimeout(() => crowd.close(), 50);
    };
  }, [crowd, file, deck]);
  useEffect(() => say.current({ t: "at", at, black }), [at, black]);

  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => void grid.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }), [at.i]);

  const wide = size.w - 96;
  const main = Math.min(wide * 0.64, (size.h * 0.54 * file.w) / file.h);
  const side = Math.min(wide - main, (size.h * 0.31 * file.w) / file.h);
  const slide = deck.slides[at.i];
  const ahead = upcoming && deck.slides[upcoming.i];
  const tell = !upcoming ? "已經是最後一步" : upcoming.i === at.i ? `同一張，${cueName(slide.root, animsOf(slide.root) ?? [], upcoming.step)}` : `第 ${upcoming.i + 1} 張`;
  const now = new Date();
  // 按完把焦點還給畫面，空白鍵才是下一步
  const act = (f: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => (e.currentTarget.blur(), f());
  return (
    <div className="sl-play sl-talk" onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      <div className="tlk-main" style={{ width: main }}>
        <div className="tlk-head">
          <span>目前這張</span>
          <span>第 {at.i + 1} 張，共 {deck.slides.length} 張</span>
        </div>
        <div className="tlk-now" onClick={walk.next}>
          <Show file={file} deck={deck} at={at} k={main / file.w} />
          {black && <span className="tlk-black">觀眾看到的是黑畫面，按 B 回來</span>}
        </div>
        <section className="tlk-notes">
          <div className="tlk-head">
            <span>講稿</span>
            <span>
              <button aria-label="字變小" onClick={act(() => bigger(-2))}>A−</button>
              <button aria-label="字變大" onClick={act(() => bigger(2))}>A＋</button>
            </span>
          </div>
          <div className="tlk-text" style={{ fontSize: font }}>
            {slide.notes?.trim() ? slide.notes.replace(/\v/g, "\n") : <em>這一張沒有講稿</em>}
          </div>
        </section>
      </div>
      <div className="tlk-side">
        <div className="tlk-head"><span>下一步</span></div>
        <div className="tlk-next" style={{ width: side, height: (side * file.h) / file.w }}>
          {upcoming && ahead && (
            <div className="sl-scale" style={{ transform: `scale(${side / file.w})` }}>
              <Layer key={ahead.key} file={file} look={deck.look} slide={ahead} no={upcoming.i + 1} step={upcoming.step} />
            </div>
          )}
        </div>
        <span className="tlk-tell">{tell}</span>
        <section className="tlk-time">
          <div>
            <b>{clock(time.seconds)}</b>
            <span>現在 {two(now.getHours())}:{two(now.getMinutes())}</span>
          </div>
          <button onClick={act(time.toggle)}>{time.running ? "暫停" : time.seconds ? "繼續" : "開始"}</button>
          <button onClick={act(time.zero)}>歸零</button>
        </section>
        <section className="tlk-jump">
          <h5>快速跳到</h5>
          <div ref={grid}>
            {list.map((i) => {
              const s = deck.slides[i];
              return (
                <button key={s.key} className={`${i === at.i ? "on" : ""}${isHidden(s) ? " off" : ""}`} aria-label={`第 ${i + 1} 張`} onClick={act(() => walk.jump(i))}>
                  <span style={{ aspectRatio: `${file.w} / ${file.h}` }}>
                    <span className="sl-scale" style={{ transform: `scale(${136 / file.w})` }}>
                      <SlideArt file={file} look={deck.look} slide={s} no={i + 1} />
                    </span>
                  </span>
                  {i + 1}
                </button>
              );
            })}
          </div>
        </section>
      </div>
      <footer>
        <button onClick={act(walk.back)}><kbd>←</kbd>上一步</button>
        <button onClick={act(walk.next)}><kbd>→</kbd>下一步</button>
        <button onClick={act(() => walk.press("b"))}><kbd>B</kbd>變黑</button>
        <span><kbd>數字＋↵</kbd>跳到那一張</span>
        <button className="tlk-end" onClick={onClose}>結束播放</button>
      </footer>
    </div>
  );
}
