import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { isDesktop } from "../shell/platform";
import { ClipIcon, CloseIcon, FolderIcon } from "../editor/icons";
import { mediaFilePath } from "../editor/media";
import { FilePreview } from "./FilePreview";

/** Drawer 文獻庫與檔案庫共用的小元件：浮動選單、改名輸入框、附件／檔案檢視。 */

/* ─── 框選（文獻庫的清單、檔案庫的大圖示與詳細資料共用） ─── */

/**
 * 在清單的空白處按下時呼叫：拖曳畫出框，框到的項目（`selector` 找到、`keyOf` 拿到 id）就選取；
 * 按著 Ctrl／Shift 是加選（保留原本的 `base`），沒拖就是取消選取。拖到清單上下緣會自動捲動；
 * 起點記在捲動內容的座標，捲動時框跟著內容走。
 */
export function boxSelect(
  e: React.PointerEvent,
  o: { root: HTMLElement; selector: string; keyOf: (el: HTMLElement) => string | undefined; base: string[]; onSel: (ids: string[]) => void },
) {
  if (e.button !== 0) return;
  const { root } = o;
  const add = e.ctrlKey || e.metaKey || e.shiftKey;
  const keep = add ? o.base : [];
  const r0 = root.getBoundingClientRect();
  const sx = e.clientX - r0.left + root.scrollLeft;
  const sy = e.clientY - r0.top + root.scrollTop;
  let px = e.clientX;
  let py = e.clientY;
  let box: HTMLDivElement | null = null;
  let raf = 0;
  let last = "";
  const update = () => {
    const r = root.getBoundingClientRect();
    // 起點換回畫面座標（捲動過就跟著移）
    const ax = sx - root.scrollLeft + r.left;
    const ay = sy - root.scrollTop + r.top;
    const bx = Math.max(r.left, Math.min(r.right, px));
    const by = Math.max(r.top, Math.min(r.bottom, py));
    const x0 = Math.min(ax, bx);
    const x1 = Math.max(ax, bx);
    const y0 = Math.min(ay, by);
    const y1 = Math.max(ay, by);
    if (box) {
      // 框只畫在清單看得到的範圍
      const top = Math.max(y0, r.top);
      const bottom = Math.min(y1, r.bottom);
      Object.assign(box.style, { left: `${x0}px`, top: `${top}px`, width: `${x1 - x0}px`, height: `${Math.max(0, bottom - top)}px` });
    }
    const hits: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(o.selector)) {
      const b = el.getBoundingClientRect();
      if (b.right >= x0 && b.left <= x1 && b.bottom >= y0 && b.top <= y1) {
        const k = o.keyOf(el);
        if (k) hits.push(k);
      }
    }
    const next = [...new Set([...keep, ...hits])];
    const sig = next.join("|");
    if (sig !== last) {
      last = sig;
      o.onSel(next);
    }
  };
  // 拖到上下緣：自動捲動
  const tick = () => {
    const r = root.getBoundingClientRect();
    const edge = 28;
    const dy = py < r.top + edge ? -Math.ceil((r.top + edge - py) / 4) : py > r.bottom - edge ? Math.ceil((py - r.bottom + edge) / 4) : 0;
    if (dy) {
      const before = root.scrollTop;
      root.scrollTop += dy;
      if (root.scrollTop !== before) update();
    }
    raf = requestAnimationFrame(tick);
  };
  const move = (ev: PointerEvent) => {
    px = ev.clientX;
    py = ev.clientY;
    if (!box) {
      if (Math.hypot(px - e.clientX, py - e.clientY) < 4) return;
      box = document.createElement("div");
      box.className = "dr-box";
      document.body.appendChild(box);
      root.classList.add("boxing");
      window.getSelection()?.removeAllRanges();
      raf = requestAnimationFrame(tick);
    }
    update();
  };
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("keydown", esc, true);
    cancelAnimationFrame(raf);
    box?.remove();
    root.classList.remove("boxing");
  };
  const up = () => {
    const dragged = !!box;
    stop();
    if (!dragged && !add) o.onSel([]);
  };
  // Esc：取消框選，選取回到按下之前
  const esc = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    const dragged = !!box;
    stop();
    if (dragged) o.onSel(o.base);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("keydown", esc, true);
}

/* ─── 浮動選單（沿用白板的 .popover.block-menu） ─── */

export function Menu(props: { x: number; y: number; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: props.x, top: props.y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(props.x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(props.y, window.innerHeight - r.height - 8)),
    });
  }, [props.x, props.y]);
  const { onClose } = props;
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    // 檢視器裡的東西（例如電子書的面板）先處理 Esc 時會 preventDefault
    const key = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div className={`popover block-menu dr-menu ${props.className ?? ""}`} ref={ref} style={{ position: "fixed", ...pos }}>
      {props.children}
    </div>
  );
}

export function MenuRow(props: { icon?: ReactNode; label: string; hint?: string; danger?: boolean; onClick: () => void }) {
  return (
    <button className={props.danger ? "danger" : undefined} onClick={props.onClick}>
      <span className="glyph">{props.icon}</span>
      <span className="label">{props.label}</span>
      {props.hint && <span className="hint">{props.hint}</span>}
    </button>
  );
}


export async function openLink(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  if (isDesktop()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else window.open(url, "_blank", "noopener");
}


export function RenameInput(props: { value: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(props.value);
  const done = useRef(false);
  const finish = (x: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(x);
  };
  return (
    <input
      className="dr-rename"
      value={v}
      autoFocus
      onFocus={(e) => e.target.select()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(v)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish(v);
        if (e.key === "Escape") finish(null);
      }}
    />
  );
}


export async function reveal(src: string) {
  const p = mediaFilePath(src);
  if (!p) return;
  try {
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(p);
  } catch {
    /* 打不開檔案總管就算了 */
  }
}

/* ─── 附件檢視（內容依種類由 FilePreview 顯示） ─── */

export function AttachmentViewer(props: {
  att: { name: string; src: string };
  onClose: () => void;
  /** 右邊的面板（標註，`Annotations.tsx`） */
  side?: ReactNode;
  /** 工具列右邊多的按鈕 */
  tools?: ReactNode;
  bodyRef?: Ref<HTMLDivElement>;
  bodyProps?: HTMLAttributes<HTMLDivElement>;
  jump?: { ch: number; quote: string; stamp: number } | null;
}) {
  const { att, onClose } = props;
  useEffect(() => {
    // 檢視器裡的東西（例如電子書的面板）先處理 Esc 時會 preventDefault
    const key = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="dr-viewer">
      <div className="dr-viewer-bar">
        <ClipIcon />
        <span className="dr-viewer-name">{att.name}</span>
        {mediaFilePath(att.src) && (
          <button className="dr-btn" onClick={() => void reveal(att.src)}>
            <FolderIcon /> Show in folder
          </button>
        )}
        {props.tools}
        <button className="icon-btn" onClick={onClose} title="Close (Esc)">
          <CloseIcon />
        </button>
      </div>
      <div className="dr-viewer-main">
        <div className="dr-viewer-body" ref={props.bodyRef} {...props.bodyProps}>
          <FilePreview name={att.name} src={att.src} onLink={(href) => void openLink(href)} jump={props.jump} />
        </div>
        {props.side}
      </div>
    </div>
  );
}

/* ─── 標籤 ─── */

/** 標籤編輯（條目與檔案共用）：Enter 或逗號加入、Backspace 拿掉最後一個 */
export function TagsEditor(props: { tags: string[]; all: string[]; onChange: (t: string[]) => void }) {
  const [v, setV] = useState("");
  const add = () => {
    const t = v.trim();
    if (t && !props.tags.includes(t)) props.onChange([...props.tags, t]);
    setV("");
  };
  return (
    <div className="dr-tag-edit">
      {props.tags.map((t) => (
        <span className="dr-tag on" key={t}>
          {t}
          <button title="Remove tag" onClick={() => props.onChange(props.tags.filter((x) => x !== t))}>
            <CloseIcon />
          </button>
        </span>
      ))}
      <input
        value={v}
        list="dr-tag-options"
        placeholder={props.tags.length ? "Add…" : "Add a tag…"}
        onChange={(e) => setV(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add();
          } else if (e.key === "Backspace" && !v && props.tags.length) props.onChange(props.tags.slice(0, -1));
        }}
      />
      <datalist id="dr-tag-options">
        {props.all
          .filter((t) => !props.tags.includes(t))
          .map((t) => (
            <option key={t} value={t} />
          ))}
      </datalist>
    </div>
  );
}

/* ─── 選一筆的對話框（條目附加檔案庫的檔案、檔案附加到條目） ─── */

export interface PickOption {
  id: string;
  label: string;
  sub?: string;
  icon?: ReactNode;
}

/** 搜尋＋清單，點一下就選（對話框不關，可以連續選好幾筆）；Enter 選第一筆、Esc 關掉 */
export function PickDialog(props: {
  title: string;
  icon: ReactNode;
  placeholder: string;
  options: PickOption[];
  /** 已經選過的（打勾、不能再選） */
  done?: Set<string>;
  empty: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = props.options.filter((o) => words.every((w) => `${o.label}\n${o.sub ?? ""}`.toLowerCase().includes(w))).slice(0, 200);
  const pick = (o: PickOption) => {
    if (!props.done?.has(o.id)) props.onPick(o.id);
  };
  return (
    <div className="dr-dialog-back" onPointerDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="dr-dialog" role="dialog" aria-label={props.title}>
        <div className="dr-dialog-head">
          {props.icon}
          <strong>{props.title}</strong>
          <button className="icon-btn" onClick={props.onClose} title="Close (Esc)">
            <CloseIcon />
          </button>
        </div>
        <div className="dr-pick-search">
          <input
            autoFocus
            value={q}
            placeholder={props.placeholder}
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") props.onClose();
              else if (e.key === "Enter" && !e.nativeEvent.isComposing && shown[0]) pick(shown[0]);
            }}
          />
        </div>
        <div className="dr-dialog-list">
          {shown.map((o) => {
            const done = !!props.done?.has(o.id);
            return (
              <button key={o.id} className={`dr-pick-row${done ? " done" : ""}`} disabled={done} onClick={() => pick(o)}>
                {o.icon}
                <span className="dr-place-text">
                  <span className="dr-place-name">{o.label}</span>
                  {o.sub && <span className="dr-place-where">{o.sub}</span>}
                </span>
                {done && <span className="dr-pick-done">Attached</span>}
              </button>
            );
          })}
          {!shown.length && <div className="dr-empty">{props.options.length ? "Nothing matches" : props.empty}</div>}
        </div>
        <div className="dr-dialog-foot">
          <button className="dr-btn primary" onClick={props.onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
