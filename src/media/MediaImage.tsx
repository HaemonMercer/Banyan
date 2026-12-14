// 顯示媒體庫的一張圖片，包含還沒下載、離線、已刪除、上傳中、上傳失敗這些狀態（設計圖 78e）。
import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../ui/Icon";
import { mediaHub, useMedia } from "./hub";

interface Props {
  id: string;
  /** 用縮圖（縮小的白板、格子） */
  thumb?: boolean;
  /** 右下角顯示上傳中、上傳失敗 */
  badge?: boolean;
  className?: string;
  alt?: string;
  /** contain：保持比例放在框裡；fill：撐滿（白板上的圖片物件，可以變形） */
  fit?: "contain" | "fill";
}

export function MediaImage({ id, thumb = false, badge = false, className = "", alt = "", fit = "contain" }: Props) {
  const v = useMedia(id, thumb);
  const cls = `media-img ${className}`;
  if (v.state === "deleted")
    return (
      <div className={`${cls} media-empty`}>
        <Icon name="imageOff" size={20} />
        <span>已從媒體庫刪除</span>
      </div>
    );
  if (!v.url)
    return (
      <div className={`${cls} media-empty`}>
        {v.state === "offline" ? (
          <>
            <Icon name="cloudOff" size={20} />
            <span>離線，還沒下載這張圖片</span>
          </>
        ) : v.state === "missing" ? (
          <>
            <Icon name="imageOff" size={20} />
            <span>找不到這張圖片</span>
          </>
        ) : (
          <span className="media-spin" />
        )}
      </div>
    );
  return (
    <div className={cls}>
      <img src={v.url} alt={alt} draggable={false} style={fit === "fill" ? { objectFit: "fill" } : undefined} />
      {badge && v.uploading && (
        <span className="media-badge" title="正在上傳">
          <span className="media-spin small" />
        </span>
      )}
      {badge && !v.uploading && v.failed && (
        <span className="media-badge failed" title={`上傳失敗：${v.failed}\n連上後會自動再試`}>
          !
        </span>
      )}
    </div>
  );
}

// ---------- 全螢幕看大圖 ----------

let shown: string | null = null;
const listeners = new Set<() => void>();
const setShown = (id: string | null) => {
  shown = id;
  listeners.forEach((l) => l());
};
export const openLightbox = (id: string) => setShown(id);

/** 全螢幕看大圖：深色底、圖片置中、右上關閉，Esc 關閉；左下名字與尺寸 */
export function Lightbox() {
  const id = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => shown,
  );
  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setShown(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [id]);
  if (!id) return null;
  const m = mediaHub()?.store.getSnapshot().media[id];
  return createPortal(
    <div className="lightbox" onPointerDown={(e) => e.target === e.currentTarget && setShown(null)}>
      {/* SVG 是向量圖：放大到畫面大小也不會糊 */}
      <MediaImage id={id} className={`lightbox-img${m?.mime === "image/svg+xml" ? " is-svg" : ""}`} />
      <button className="lightbox-close icon-btn" aria-label="關閉" onClick={() => setShown(null)}>
        <Icon name="x" size={18} />
      </button>
      {m && (
        <div className="lightbox-info">
          {m.name}
          <span>
            {m.w} × {m.h}
          </span>
        </div>
      )}
    </div>,
    document.body,
  );
}
