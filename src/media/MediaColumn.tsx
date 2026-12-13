// 白板右欄的「媒體」分頁（設計圖 78b）：搜尋、兩欄縮圖；已經在這個白板上的打勾；拖到畫布上放圖片。
import { useMemo, useState } from "react";
import { useApp, useSnapshot } from "../ui/app-state";
import { MEDIA_DRAG } from "../ui/Canvas";
import { Icon } from "../ui/Icon";
import { MediaImage, openLightbox } from "./MediaImage";

export function MediaColumn() {
  const { store, boardId } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const onBoard = useMemo(() => {
    const ids = new Set<string>();
    for (const it of Object.values(snap.items[boardId] ?? {})) if (it.type === "image") ids.add(it.media);
    return ids;
  }, [snap.items, boardId]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.values(snap.media)
      .filter((m) => !needle || m.name.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [snap.media, q]);

  return (
    <div className="media-col">
      <label className="lib-search">
        <Icon name="search" size={16} />
        <input placeholder="搜尋媒體" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {list.length ? (
        <div className="media-col-grid">
          {list.map((m) => (
            <div
              key={m.id}
              className="media-col-cell"
              title={m.name}
              draggable={!store.readOnly}
              onDragStart={(e) => {
                e.dataTransfer.setData(MEDIA_DRAG, m.id);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onDoubleClick={() => openLightbox(m.id)}
            >
              <MediaImage id={m.id} thumb />
              {onBoard.has(m.id) && (
                <span className="on-board" aria-label="已經在這個白板上">
                  <Icon name="check" size={12} />
                </span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="lib-empty">{Object.keys(snap.media).length ? "沒有符合的圖片" : "媒體庫還沒有圖片"}</div>
      )}
    </div>
  );
}
