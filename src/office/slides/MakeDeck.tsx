// 「做成簡報」的視窗（設計圖 96）：先看會有哪些投影片，按了才產生。縮圖是真的投影片，和做出來的一樣。
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mediaHub } from "../../media/hub";
import * as Docs from "../../store/docs";
import type { Media } from "../../store/model";
import { useApp } from "../../ui/app-state";
import { Icon } from "../../ui/Icon";
import { mediaPicture } from "../use";
import { blankSlides, SlideFile, type Slide } from "./file";
import { build, MAX_SLIDES, plan, type MakeEnv, type Mode } from "./make";
import type { Part } from "./parts";
import { SlideArt } from "./SlideArt";
import { MyThemes, myLook, ThemeCards } from "./StyleMenus";
import { openSheet } from "./SheetArt";
import type { Look } from "./theme";
import "./make-deck.css";

const W = 180;
interface Props {
  parts: Part[];
  skipped: string[];
  name: string;
  onClose(): void;
  onDone(m: Media): void;
}

export default function MakeDeck({ parts, skipped, name: firstName, onClose, onDone }: Props) {
  const { store, toast } = useApp();
  const [mode, setMode] = useState<Mode>("card");
  const [name, setName] = useState(firstName);
  const [look, setLook] = useState<Look | null>(null);
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [order, setOrder] = useState<string[] | null>(null);
  // 打開視窗時的內容；之後別人改了卡片也不跟著變
  const env = useMemo<MakeEnv>(() => {
    const snap = store.getSnapshot();
    return {
      card: (id) => ({ name: snap.cards[id]?.name ?? "", blocks: Docs.cardBlocks(store, id) }),
      picture: mediaPicture,
      cardName: (id) => snap.cards[id]?.name || "未命名卡片",
      mediaName: (id) => snap.media[id]?.name ?? "",
      isPicture: (id) => !snap.media[id] || snap.media[id].kind === "image",
    };
  }, [store]);
  const all = useMemo(() => plan(parts, mode, env), [parts, mode, env]);
  const byKey = useMemo(() => new Map(all.slice(0, MAX_SLIDES).map((d) => [d.key, d])), [all]);
  const list = (order ?? [...byKey.keys()]).flatMap((k) => byKey.get(k) ?? []);
  const on = list.filter((d) => !off.has(d.key));
  const sections = parts.some((p) => p.kind === "section");

  // ---------- 縮圖 ----------
  const [file, setFile] = useState<SlideFile | null>(null);
  const sheet = look?.custom?.sheet;
  const [art, setArt] = useState<Record<string, Slide>>({});
  useEffect(() => {
    let alive = true;
    let opened: SlideFile | null = null;
    void base(sheet).then((f) => {
      opened = f;
      if (alive) (setArt({}), setFile(f));
      else f.close();
    });
    return () => {
      alive = false;
      opened?.close();
    };
  }, [sheet]);
  useEffect(() => {
    if (!file) return;
    let alive = true;
    void (async () => {
      for (const d of byKey.values()) {
        const { slide } = await build(file, d, env);
        if (!alive) return;
        setArt((a) => ({ ...a, [d.key]: slide }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [file, byKey, env]);
  file?.show({ look });

  // ---------- 拖曳換順序 ----------
  const [held, setHeld] = useState<string | null>(null);
  const start = (e: React.PointerEvent, key: string) => {
    if (e.button || (e.target as Element).closest("button")) return;
    e.preventDefault();
    const from = { x: e.clientX, y: e.clientY };
    let moved = false;
    const move = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 5) return;
      moved = true;
      setHeld(key);
      const to = document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>("[data-draft]")?.dataset.draft;
      if (!to || to === key) return;
      setOrder((o) => {
        const now = o ?? [...byKey.keys()];
        const i = now.indexOf(to);
        const next = now.filter((k) => k !== key);
        next.splice(i, 0, key);
        return next;
      });
    };
    const end = () => {
      setHeld(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  // ---------- 產生 ----------
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => void (closed.current = true);
  }, []);
  const make = async () => {
    if (busy || !on.length) return;
    setBusy(true);
    let f: SlideFile | null = null;
    try {
      // 另外開一份：沒有勾的圖片才不會留在檔案裡
      f = await base(sheet);
      const slides: Slide[] = [];
      let missed = 0;
      for (const d of on) {
        const r = await build(f, d, env);
        slides.push(r.slide);
        missed += r.missed;
      }
      const blob = await f.save({ slides, look: look ?? undefined });
      if (closed.current) return;
      store.undo.stopCapturing();
      const r = await mediaHub()?.add([{ blob, name: `${name.trim() || "未命名簡報"}.pptx` }]);
      const m = r?.media[0];
      if (!m) throw new Error(r?.errors[0] ?? "");
      if (missed) toast(`有 ${missed} 張圖片還沒下載到這台裝置，沒有放進簡報`, undefined, { icon: "error" });
      onDone(m);
    } catch (e) {
      console.error(e);
      toast((e instanceof Error && e.message) || "簡報沒有做成，請再試一次", undefined, { icon: "error" });
      setBusy(false);
    } finally {
      f?.close();
    }
  };

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const kinds = [...new Set(skipped)];
  const notes = [
    skipped.length ? `略過 ${skipped.length} 個物件（${kinds.slice(0, 3).join("、")}${kinds.length > 3 ? "等" : ""}）` : "",
    all.length > MAX_SLIDES ? `最多 ${MAX_SLIDES} 張，後面的 ${all.length - MAX_SLIDES} 張沒有列出` : "",
  ].filter(Boolean);
  let no = 0;
  return createPortal(
    // 按鍵和滑鼠不傳到底下的白板
    <div
      className="dialog-mask"
      onPointerDown={(e) => (e.stopPropagation(), e.target === e.currentTarget && !busy && onClose())}
      onDoubleClick={stop}
      onContextMenu={stop}
      onPaste={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !e.nativeEvent.isComposing && !busy) onClose();
      }}
    >
      <div className="dialog mk" role="dialog" aria-modal aria-label="做成簡報" tabIndex={-1} ref={box}>
        <header>
          <b>做成簡報</b>
          <button className="icon-btn" aria-label="關閉" disabled={busy} onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="mk-body">
          <section className="mk-slides">
            <div className="mk-top">
              <span>會產生 {on.length} 張，拖曳可以換順序</span>
              <button onClick={() => setOff(on.length ? new Set(byKey.keys()) : new Set())}>{on.length ? "全部取消" : "全部選取"}</button>
            </div>
            <div className="mk-grid">
              {list.map((d) => {
                const used = !off.has(d.key);
                return (
                  <div key={d.key} data-draft={d.key} className={`mk-cell${used ? "" : " off"}${held === d.key ? " held" : ""}`} onPointerDown={(e) => start(e, d.key)}>
                    <div className="mk-art">{file && art[d.key] && <Art file={file} slide={art[d.key]} look={look} />}</div>
                    <button
                      className="mk-check"
                      role="checkbox"
                      aria-checked={used}
                      aria-label={d.title || "沒有標題"}
                      onClick={() =>
                        setOff((s) => {
                          const next = new Set(s);
                          if (!next.delete(d.key)) next.add(d.key);
                          return next;
                        })
                      }
                    >
                      {used && <Icon name="check" size={14} />}
                    </button>
                    <small>
                      <span>{used ? ++no : "不放"}</span>
                      <span>{d.tag}</span>
                    </small>
                  </div>
                );
              })}
            </div>
          </section>
          <aside>
            <label>
              <h5>名稱</h5>
              <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void make()} />
            </label>
            <h5>怎麼分</h5>
            {(["card", "section"] as const).map((m) => (
              <label key={m} className={`mk-radio${m === "section" && !sections ? " no" : ""}`}>
                <input
                  type="radio"
                  name="mk-mode"
                  checked={mode === m}
                  disabled={m === "section" && !sections}
                  onChange={() => {
                    setMode(m);
                    setOff(new Set());
                    setOrder(null);
                  }}
                />
                {m === "card" ? "一張卡片一張" : "一個區塊一張"}
              </label>
            ))}
            <h5>主題</h5>
            <ThemeCards id={look?.custom ? "" : (look?.id ?? "white")} onPick={(id) => setLook(id === "white" ? null : { id })} />
            <MyThemes id={look?.custom ? look.id : ""} onPick={async (t) => {
              const next = myLook(t);
              const { sheet: hash, layouts: _, ...custom } = next.custom!;
              const gone = hash && !(await openSheet(hash));
              if (gone) toast("版面還沒下載到這台裝置，先只用顏色和字型", undefined, { icon: "error" });
              setLook(gone ? { ...next, custom } : next);
            }} />
            <p>沒有變成重點的段落會放進講稿。</p>
          </aside>
        </div>
        <footer>
          <span>{notes.join("；")}</span>
          <button className="btn" disabled={busy} onClick={onClose}>取消</button>
          <button className="btn primary" disabled={busy || !on.length || !file} onClick={() => void make()}>{busy ? "製作中…" : "做成簡報"}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** 從主題檔的版面開始；沒有版面的主題用空白的簡報 */
async function base(hash: string | undefined): Promise<SlideFile> {
  const b = hash && (await mediaHub()?.contentBlob(hash));
  return SlideFile.open(b || (await blankSlides()));
}
/** 主題換了要重畫，所以 look 也要傳 */
const Art = memo(function Art({ file, slide, look }: { file: SlideFile; slide: Slide; look: Look | null }) {
  return (
    <div className="sl-scale" style={{ transform: `scale(${W / file.w})` }}>
      <SlideArt file={file} slide={slide} look={look} no={1} />
    </div>
  );
});
