// 斜線命令「圖片」打開的選圖片視窗（設計圖 78d）：搜尋媒體庫、上傳、方向鍵選、↵ 放進去、Esc 關掉。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { addFiles } from "./add";
import { MediaImage } from "./MediaImage";
import { rememberFresh } from "../editor/imageUi";

const COLS = 4;
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,.heic,.heif";

export function MediaPicker({ place, onPick, onClose }: { place: { left: number; top: number; bottom: number }; onPick(ids: string[]): void; onClose(): void }) {
  const { store, toast } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // 斜線選單關掉時編輯器會拿回焦點：等一下再把焦點放到搜尋框
  useEffect(() => {
    const t = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(t);
  }, []);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.values(snap.media)
      .filter((m) => !needle || m.name.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [snap.media, q]);
  useEffect(() => setActive(0), [q]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    const left = Math.max(8, Math.min(place.left, window.innerWidth - w - 8));
    const below = place.bottom + 6;
    setPos({ left, top: below + h > window.innerHeight - 8 ? Math.max(8, place.top - h - 6) : below });
  }, [place, list.length]);

  // 點外面關掉
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, [onClose]);

  useEffect(() => {
    ref.current?.querySelector(".picker-cell.on")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const upload = async (files: File[]) => {
    const r = await addFiles(files, toast);
    if (r) rememberFresh(r.media, r.fresh);
    if (r?.ids.length) onPick(r.ids);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const n = list.length;
    const move = (d: number) => {
      e.preventDefault();
      if (n) setActive((a) => Math.max(0, Math.min(n - 1, a + d)));
    };
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "ArrowRight") move(1);
    else if (e.key === "ArrowLeft") move(-1);
    else if (e.key === "ArrowDown") move(COLS);
    else if (e.key === "ArrowUp") move(-COLS);
    else if (e.key === "Enter" && list[active]) {
      e.preventDefault();
      onPick([list[active].id]);
    }
  };

  return createPortal(
    <div ref={ref} className="float media-picker" style={pos ?? { visibility: "hidden" }} onKeyDown={onKey}>
      <div className="media-picker-head">
        <label className="view-search grow">
          <Icon name="search" size={16} />
          <input ref={inputRef} placeholder="搜尋媒體庫" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <button className="btn small" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={16} />
          上傳…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void upload(files);
          }}
        />
      </div>
      {list.length ? (
        <div className="media-picker-grid">
          {list.map((m, i) => (
            <button key={m.id} className={`picker-cell${i === active ? " on" : ""}`} title={m.name} onMouseEnter={() => setActive(i)} onClick={() => onPick([m.id])}>
              <MediaImage id={m.id} thumb />
            </button>
          ))}
        </div>
      ) : (
        <div className="slash-none">{Object.keys(snap.media).length ? "沒有符合的圖片" : "媒體庫還沒有圖片"}</div>
      )}
    </div>,
    document.body,
  );
}
