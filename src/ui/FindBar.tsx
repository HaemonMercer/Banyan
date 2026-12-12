// 尋找列（spec「尋找與取代」，設計圖 62、62b）：尋找框、第幾個／共幾個、大小寫、上一個／下一個、取代。
// 找哪一個編輯器由外面給（全螢幕的、白板上那份文件的）；編輯器換了（例如開始打字）就把要找的字再送過去。
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { EditorView } from "@tiptap/pm/view";
import { endFind, findState, undoDoc, findVersion, hitAfter, onFindChange, replaceAll, replaceOne, setFind, type Hit } from "../editor/find";
import { useApp } from "./app-state";
import { Icon } from "./Icon";
import { Tip } from "./Menu";

interface Props {
  /** 要找的編輯器；可能還沒建好 */
  target(): EditorView | null;
  /** 打開時放進尋找框的字（選了字再按 ⌘F） */
  seed: string;
  /** 打開時就展開取代 */
  replace: boolean;
  /** 每按一次 ⌘F 就換一個數字：重新全選尋找框 */
  nonce?: number;
  /** 讓現在這一個出現在畫面上 */
  reveal(view: EditorView, hit: Hit): void;
  onClose(): void;
  className?: string;
}

export function FindBar({ target, seed, replace, nonce, reveal, onClose, className }: Props) {
  const { store, toast } = useApp();
  const [text, setText] = useState(seed);
  const [cs, setCs] = useState(false);
  const [open, setOpen] = useState(replace && !store.readOnly);
  const [repl, setRepl] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  useSyncExternalStore(onFindChange, findVersion);
  const view = target();
  const s = view ? findState(view) : undefined;
  const hits = s && s.text === text && s.cs === cs ? s.hits : [];
  const current = hits.length ? s!.current : -1;

  // 再按一次 ⌘F：換成新選的字，全選尋找框
  useLayoutEffect(() => {
    if (seed) setText(seed);
    if (replace && !store.readOnly) setOpen(true);
    input.current?.focus();
    input.current?.select();
  }, [seed, replace, nonce]);

  // 要找的字送到編輯器；從游標後面的第一個開始
  const sent = useRef<{ view: EditorView | null; text: string; cs: boolean }>({ view: null, text: "", cs: false });
  useEffect(() => {
    if (!view || composing.current) return;
    const st = findState(view);
    if (sent.current.view === view && st?.text === text && st.cs === cs) return;
    const fresh = sent.current.text !== text || sent.current.cs !== cs;
    sent.current = { view, text, cs };
    setFind(view, { text, cs, current: st?.current ?? 0 });
    if (fresh) {
      const all = findState(view)?.hits ?? [];
      const i = hitAfter(all, view.state.selection.from);
      setFind(view, { current: i });
      if (all[i]) reveal(view, all[i]);
    }
  });

  // 關掉時拿掉標記
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => () => void (viewRef.current && endFind(viewRef.current, false)), []);

  const go = (d: number) => {
    if (!view || !hits.length) return;
    const i = (current + d + hits.length) % hits.length;
    setFind(view, { current: i });
    reveal(view, hits[i]);
  };
  const close = () => {
    if (view) endFind(view, true);
    onClose();
  };
  const doReplace = (all: boolean) => {
    if (!view || store.readOnly || !hits.length) return;
    store.undo.stopCapturing();
    if (all) {
      const n = replaceAll(view, repl);
      toast(`已取代 ${n} 個`);
    } else {
      replaceOne(view, repl);
      const st = findState(view);
      const hit = st?.hits[st.current];
      if (hit) reveal(view, hit);
    }
    store.undo.stopCapturing();
  };
  const keys = (e: React.KeyboardEvent, onEnter: () => void) => {
    e.stopPropagation();
    // 注音選字的 Enter 不算；WebKit 選完字才送出的那個 Enter 是 229
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") return void (e.preventDefault(), close());
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) go(-1);
      else onEnter();
    }
    const mod = e.metaKey || e.ctrlKey;
    // ⌘Z 復原文件（例如剛才的全部取代）
    if (mod && (e.code === "KeyZ" || e.code === "KeyY") && view && !store.readOnly) {
      e.preventDefault();
      undoDoc(view, e.shiftKey || e.code === "KeyY");
      return;
    }
    if (mod && e.code === "KeyF") {
      e.preventDefault();
      if (e.altKey && !store.readOnly) setOpen(true);
      input.current?.select();
    }
  };
  const none = !!text && !hits.length;
  return (
    <div className={`find-bar float ${className ?? ""}`} role="search" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="find-row">
        {!store.readOnly ? (
          <button className="find-toggle" aria-label={open ? "收起取代" : "取代"} title={open ? "收起取代" : "取代（⌘⌥F）"} onClick={() => setOpen(!open)}>
            <Icon name={open ? "chevD" : "chevR"} size={14} />
          </button>
        ) : (
          <span className="find-toggle" />
        )}
        <label className={`find-input${none ? " none" : ""}`}>
          <input
            ref={input}
            value={text}
            placeholder="尋找"
            aria-label="尋找"
            onChange={(e) => setText(e.target.value)}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={(e) => {
              composing.current = false;
              setText((e.target as HTMLInputElement).value);
            }}
            onKeyDown={(e) => keys(e, () => go(1))}
          />
          {text && <span className="find-count">{hits.length ? `${current + 1} / ${hits.length}` : "0 / 0"}</span>}
        </label>
        <Tip label="大小寫相同">
          <button className={`find-btn find-case${cs ? " on" : ""}`} aria-label="大小寫相同" aria-pressed={cs} onClick={() => setCs(!cs)}>
            Aa
          </button>
        </Tip>
        <Tip label="上一個" shortcut="⇧↵">
          <button className="find-btn" aria-label="上一個" disabled={!hits.length} onClick={() => go(-1)}>
            <Icon name="chevD" size={16} className="flip" />
          </button>
        </Tip>
        <Tip label="下一個" shortcut="↵">
          <button className="find-btn" aria-label="下一個" disabled={!hits.length} onClick={() => go(1)}>
            <Icon name="chevD" size={16} />
          </button>
        </Tip>
        <span className="grow" />
        <Tip label="關閉" shortcut="Esc">
          <button className="find-btn" aria-label="關閉尋找" onClick={close}>
            <Icon name="x" size={14} />
          </button>
        </Tip>
      </div>
      {open && !store.readOnly && (
        <div className="find-row">
          <span className="find-toggle" />
          <label className="find-input">
            <input value={repl} placeholder="取代為" aria-label="取代為" onChange={(e) => setRepl(e.target.value)} onKeyDown={(e) => keys(e, () => doReplace(false))} />
          </label>
          <button className="find-text-btn" disabled={!hits.length} onClick={() => doReplace(false)}>
            取代
          </button>
          <button className="find-text-btn" disabled={!hits.length} onClick={() => doReplace(true)}>
            全部取代
          </button>
        </div>
      )}
    </div>
  );
}
