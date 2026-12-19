// 斜線命令「圖片」「影片」「PDF」「網頁書籤」「檔案」打開的選媒體視窗（設計圖 78d、81c）：
// 只列那種類型；左邊選資料夾（有資料夾時，設計圖 82d）；搜尋媒體庫、上傳（或貼網址）、方向鍵選、↵ 放進去、Esc 關掉。
import { own } from "../store/doc";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { addFiles, addUrl } from "./add";
import { asUrl } from "./links";
import { MediaTileThumb } from "./MediaBody";
import type { MediaKind } from "../store/model";
import { rememberFresh } from "../editor/imageUi";
import { folderName, inScope, UNFILED } from "../store/mediaFolders";
import { FolderColumn } from "../ui/MediaFolders";

const COLS = 4;
const ACCEPT: Partial<Record<MediaKind, string>> = {
  image: "image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,.heic,.heif",
  video: "video/*,.mkv",
  pdf: "application/pdf,.pdf",
};
const NAME: Partial<Record<MediaKind, string>> = { image: "圖片", video: "影片", pdf: "PDF", web: "網頁", file: "檔案" };

export function MediaPicker({ place, kinds = ["image"], onPick, onClose }: { place: { left: number; top: number; bottom: number }; kinds?: MediaKind[]; onPick(ids: string[]): void; onClose(): void }) {
  const name = NAME[kinds[0]] ?? "媒體";
  // 可以貼網址的：網頁書籤、影片（嵌入）
  const linkable = kinds.includes("web") || kinds.includes("embed");
  const uploadable = !kinds.includes("web");
  const { store, toast } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [folder, setFolder] = useState<string | null>(null);
  const hasFolders = Object.keys(snap.mediaFolders).length > 0;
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
    return own(store, snap.media)
      .filter((m) => kinds.includes(m.kind))
      .filter((m) => inScope(snap.mediaFolders, m, folder, true))
      .filter((m) => !needle || m.name.toLowerCase().includes(needle) || !!m.url?.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [snap.media, snap.mediaFolders, q, folder]);
  useEffect(() => setActive(0), [q, folder]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.offsetHeight;
    const w = el.offsetWidth;
    const left = Math.max(8, Math.min(place.left, window.innerWidth - w - 8));
    const below = place.bottom + 6;
    setPos({ left, top: below + h > window.innerHeight - 8 ? Math.max(8, place.top - h - 6) : below });
  }, [place, list.length, hasFolders]);

  // 點外面關掉
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", down, true);
    return () => window.removeEventListener("pointerdown", down, true);
  }, [onClose]);

  useEffect(() => {
    ref.current?.querySelector(".picker-cell.on")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const typedUrl = linkable ? asUrl(q.trim()) : null;
  const addLink = async (url: string) => {
    const r = await addUrl(url, toast);
    if (r) rememberFresh(r.media, r.fresh);
    if (r?.ids.length) onPick(r.ids);
  };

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
    else if (e.key === "Enter" && typedUrl) {
      e.preventDefault();
      void addLink(typedUrl);
    } else if (e.key === "Enter" && list[active]) {
      e.preventDefault();
      onPick([list[active].id]);
    }
  };

  return createPortal(
    <div ref={ref} className={`float media-picker${hasFolders ? " with-folders" : ""}`} style={pos ?? { visibility: "hidden" }} onKeyDown={onKey}>
      <div className="media-picker-head">
        <label className="view-search grow">
          <Icon name="search" size={16} />
          <input ref={inputRef} placeholder={linkable ? "搜尋，或貼上網址" : folder && folder !== UNFILED && snap.mediaFolders[folder] ? `在「${folderName(snap.mediaFolders[folder])}」裡搜尋` : "搜尋媒體庫"} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {typedUrl ? (
          <button className="btn small primary" onClick={() => void addLink(typedUrl)}>
            <Icon name="plus" size={16} />
            加入
          </button>
        ) : uploadable ? (
          <button className="btn small" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={16} />
            上傳…
          </button>
        ) : null}
        <input
          ref={fileRef}
          type="file"
          accept={kinds.map((k) => ACCEPT[k]).filter(Boolean).join(",") || undefined}
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void upload(files);
          }}
        />
      </div>
      <div className={hasFolders ? "media-picker-body" : undefined}>
      {hasFolders && <FolderColumn value={folder} onChange={(v) => (setFolder(v), inputRef.current?.focus())} />}
      {list.length ? (
        <div className="media-picker-grid">
          {list.map((m, i) => (
            <button key={m.id} className={`picker-cell${i === active ? " on" : ""}`} title={m.name} onMouseEnter={() => setActive(i)} onClick={() => onPick([m.id])}>
              <MediaTileThumb m={m} />
              {m.kind !== "image" && <span className="picker-name">{m.name}</span>}
            </button>
          ))}
        </div>
      ) : (
        <div className="slash-none">{typedUrl ? "按 ↵ 加入這個網址" : own(store, snap.media).some((m) => kinds.includes(m.kind)) ? `沒有符合的${name}` : linkable ? `媒體庫還沒有${name}，可以貼上網址` : `媒體庫還沒有${name}`}</div>
      )}
      </div>
    </div>,
    document.body,
  );
}
