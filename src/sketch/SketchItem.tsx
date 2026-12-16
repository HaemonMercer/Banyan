// 白板上的互動畫布（設計圖 95、95d）：名稱、畫面、播放鈕、出錯的樣子。程式在 box.ts 的隔離框裡執行。
import { useEffect, useRef, useState } from "react";
import { updateItem } from "../store/actions";
import type { SketchItem as Item } from "../store/model";
import { useApp } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { Tip } from "../ui/Menu";
import { Box, type SketchError } from "./box";
import { CodeError, explain, guard, literal, paramDiff, usedOnce } from "./code";
import { boot, crashed, join, loadPoster, posterOf, savePoster, setHandle, type Mode } from "./run";
import "./sketch.css";

interface Props {
  item: Item;
  /** 正在操作裡面的內容 */
  inside: boolean;
  width: number;
  height: number;
  /** 白板縮得很小，不播放 */
  small: boolean;
  setEditing(id: string | null): void;
}

type Trouble = { kind: "error"; line: number; text: string } | { kind: "slow" } | { kind: "nogl" };

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** 使用者按了暫停的；重新打開 Banyan 又會動 */
const stopped = new Map<string, boolean>();

export const backdrop = (v: string | undefined) => (v === "none" ? "transparent" : (v ?? "#ffffff"));

export default function SketchItem({ item, inside, width, height, small, setEditing }: Props) {
  const { boardId, preview } = useApp();
  const { id } = item;
  const root = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>("off");
  const [seen, setSeen] = useState(false);
  const [stop, setStop] = useState(() => stopped.get(id) ?? (still() || crashed(id)));
  const [bad, setBad] = useState<Trouble | null>(null);
  const [live, setLive] = useState(false);
  const [poster, setPoster] = useState(() => posterOf(id));
  const [round, setRound] = useState(0);
  const [hint, setHint] = useState(false);
  const box = useRef<Box | null>(null);
  /** 框裡正在跑的程式 */
  const ran = useRef("");
  const seat = useRef<ReturnType<typeof join> | null>(null);

  const play = (v: boolean) => {
    stopped.set(id, !v);
    setStop(!v);
    if (v) seat.current?.touch();
  };
  const again = () => {
    setBad(null);
    setRound((n) => n + 1);
    play(true);
  };

  useEffect(() => {
    let gone = false;
    void loadPoster(id).then((u) => !gone && u && setPoster((p) => p || u));
    return () => void (gone = true);
  }, [id]);

  // 看得到才動
  useEffect(() => {
    if (preview) return;
    const s = join(`${boardId}/${id}`, setMode);
    seat.current = s;
    const io = new IntersectionObserver((list) => setSeen(list[list.length - 1].isIntersecting));
    io.observe(root.current!);
    return () => {
      io.disconnect();
      s.leave();
      seat.current = null;
    };
  }, [preview, boardId, id]);
  useEffect(() => seat.current?.want(seen && !small && !stop && !bad), [seen, small, stop, bad]);
  useEffect(() => seat.current?.blank(!poster), [poster]);

  // 大小變了等 0.25 秒再重新開始，拖曳途中不重跑
  const [size, setSize] = useState(`${width}x${height}`);
  useEffect(() => {
    const next = `${width}x${height}`;
    if (next === size) return;
    const t = setTimeout(() => setSize(next), 250);
    return () => clearTimeout(t);
  }, [width, height, size]);

  const keep = async (b: Box) => {
    const url = await b.shot();
    if (url && box.current === b) {
      setPoster(url);
      void savePoster(id, url);
    }
    return url;
  };

  // 開始、關掉
  const alive = mode !== "off" && !bad;
  const latest = useRef(item.code);
  latest.current = item.code;
  useEffect(() => {
    if (!alive) return;
    const code = latest.current;
    let safe: string;
    try {
      safe = guard(code);
    } catch (e) {
      setBad({ kind: "error", line: e instanceof CodeError ? e.line : 0, text: explain(e as Error) });
      return;
    }
    const timers: ReturnType<typeof setTimeout>[] = [];
    ran.current = code;
    boot(id, true);
    const end = (t: Trouble) => {
      boot(id, false);
      setBad(t);
    };
    const b = new Box(host.current!, {
      engine: item.engine,
      code: safe,
      on: {
        drawn() {
          setLive(true);
          timers.push(setTimeout(() => void keep(b), 1500), setTimeout(() => boot(id, false), 2000));
        },
        error: (e: SketchError) => end({ kind: "error", line: e.line, text: explain(e) }),
        slow: () => end({ kind: "slow" }),
        nogl: () => end({ kind: "nogl" }),
        esc() {
          setEditing(null);
        },
      },
    });
    box.current = b;
    return () => {
      timers.forEach(clearTimeout);
      boot(id, false);
      b.destroy();
      box.current = null;
      setLive(false);
    };
    // eslint-disable-next-line
  }, [alive, item.engine, size, round, id]);

  // 停、繼續；停下來時把那一格存起來
  useEffect(() => {
    const b = box.current;
    if (!b) return;
    const hold = mode !== "run";
    // 還沒畫出第一格就先不停，不然只看得到空白
    if (hold && !live) return;
    b.pause(hold);
    if (hold) void keep(b);
  }, [mode, live, alive, size, round]);

  // 程式變了（自己、別人、復原）：只差參數的值就直接換，不然重新開始
  useEffect(() => {
    // 還沒開始的，開始時就會用新的程式
    if (item.code === ran.current || (!box.current && !bad)) return;
    const diff = box.current ? paramDiff(ran.current, item.code) : null;
    if (diff && box.current && !diff.some((p) => usedOnce(item.code, p.name))) {
      ran.current = item.code;
      box.current.set(diff.map((p) => `${p.name} = ${literal(p.value)};`).join(""));
    } else {
      setBad(null);
      setRound((n) => n + 1);
    }
  }, [item.code]);

  useEffect(() => {
    if (preview) return;
    setHandle(id, {
      restart: again,
      live: (_, code) => box.current?.set(code),
      shot: async () => (box.current && live ? (await keep(box.current)) || posterOf(id) : posterOf(id)),
    });
    return () => setHandle(id, null);
  });

  // 進去操作
  useEffect(() => {
    if (!inside) return;
    play(true);
    setHint(true);
    const t = setTimeout(() => setHint(false), 2000);
    return () => {
      clearTimeout(t);
      // 鍵盤還給白板，不然快捷鍵會被裡面收走
      if (document.activeElement?.classList.contains("sk-frame")) {
        (document.activeElement as HTMLElement).blur();
        window.focus();
      }
    };
  }, [inside]);
  useEffect(() => {
    if (inside && live) box.current?.focus();
  }, [inside, live]);

  const moving = mode === "run";
  return (
    <>
      <Name item={item} />
      <div
        ref={root}
        className={`sk-view${inside ? " inside" : ""}${live ? " live" : ""}${item.frame === false ? " bare" : ""}${small ? " small" : ""}`}
        style={{ background: bad && bad.kind !== "nogl" ? undefined : backdrop(item.background) }}
        onPointerDownCapture={() => !stop && seat.current?.touch()}
      >
        {poster && (!bad || bad.kind === "nogl") && <img className="sk-poster" src={poster} alt="" draggable={false} />}
        <div ref={host} className="sk-host" hidden={!!bad} />
        {bad?.kind === "nogl" && <div className="sk-note">這台裝置不能顯示 3D</div>}
        {bad && bad.kind !== "nogl" && (
          <div className="sk-bad">
            <Icon name={bad.kind === "slow" ? "clock" : "info"} size={18} className={bad.kind} />
            <b>{bad.kind === "slow" ? "程式跑太久，已經停下來" : bad.line ? `第 ${bad.line} 行有錯` : "程式有錯"}</b>
            <span>{bad.kind === "slow" ? "可能有停不下來的迴圈" : bad.text}</span>
            <button className="btn" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={again}>
              再跑一次
            </button>
          </div>
        )}
        {!bad && !preview && (
          <Tip label={stop ? "播放" : "暫停"}>
            <button
              className={`sk-play${stop ? " on" : ""}`}
              aria-label={stop ? "播放" : "暫停"}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={() => play(stop)}
            >
              <Icon name={stop ? "play" : "pause"} size={18} />
            </button>
          </Tip>
        )}
        {inside && hint && moving && <div className="sk-hint">正在操作內容・Esc 離開</div>}
      </div>
    </>
  );
}

/** 左上角外面的名稱：拖它移動，雙擊改名 */
function Name({ item }: { item: Item }) {
  const { store, boardId } = useApp();
  const [edit, setEdit] = useState(false);
  return (
    <div
      className={`doc-name${item.name ? "" : " empty"}`}
      data-item-name={item.id}
      onPointerDown={(e) => edit && e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!store.readOnly) setEdit(true);
      }}
    >
      <Icon name="sketch" size={16} />
      {edit ? (
        <input
          autoFocus
          defaultValue={item.name}
          placeholder="未命名畫布"
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            store.undo.stopCapturing();
            updateItem(store, boardId, item.id, { name: e.currentTarget.value.trim() });
            store.undo.stopCapturing();
            setEdit(false);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") e.currentTarget.value = item.name;
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
        />
      ) : (
        <span>{item.name || "未命名畫布"}</span>
      )}
    </div>
  );
}
