// 白板右欄的「媒體」分頁（設計圖 78b、81e、82d）：搜尋、資料夾、類型、兩欄縮圖；已經在這個白板上的打勾；拖到畫布上放上去。
import { own } from "../store/doc";
import { useMemo, useState } from "react";
import { useApp, useSnapshot } from "../ui/app-state";
import { MEDIA_DRAG } from "../ui/Canvas";
import { Icon } from "../ui/Icon";
import { openLightbox } from "./MediaImage";
import { MediaTileThumb, openBoardMedia, tileTag } from "./MediaBody";
import { KIND_LABEL, KINDS } from "./kinds";
import type { MediaKind } from "../store/model";
import { inScope } from "../store/mediaFolders";
import { FolderSelect } from "../ui/MediaFolders";

export function MediaColumn() {
  const { store, boardId } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<MediaKind | "all">("all");
  const [folder, setFolder] = useState<string | null>(null);
  const kinds = KINDS.filter((k) => own(store, snap.media).some((m) => m.kind === k));
  const onBoard = useMemo(() => {
    const ids = new Set<string>();
    for (const it of Object.values(snap.items[boardId] ?? {})) if (it.type === "image") ids.add(it.media);
    return ids;
  }, [snap.items, boardId]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return own(store, snap.media)
      .filter((m) => inScope(snap.mediaFolders, m, folder, true))
      .filter((m) => kind === "all" || m.kind === kind)
      .filter((m) => !needle || m.name.toLowerCase().includes(needle) || !!m.url?.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [snap.media, snap.mediaFolders, q, kind, folder]);

  return (
    <div className="media-col">
      <label className="lib-search">
        <Icon name="search" size={16} />
        <input placeholder="搜尋媒體" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <FolderSelect value={folder && (folder === "unfiled" || snap.mediaFolders[folder]) ? folder : null} onChange={setFolder} />
      {kinds.length > 1 && (
        <div className="media-col-kinds">
          {(["all", ...kinds] as const).map((k) => (
            <button key={k} className={`chip-btn${kind === k ? " on" : ""}`} onClick={() => setKind(k)}>
              {k === "all" ? "全部" : KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}
      {list.length ? (
        <div className="media-col-grid">
          {list.map((m) => (
            <div
              key={m.id}
              className={`media-col-cell k-${m.kind}`}
              title={m.name}
              draggable={!store.readOnly}
              onDragStart={(e) => {
                e.dataTransfer.setData(MEDIA_DRAG, m.id);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onDoubleClick={() => openBoardMedia(m, openLightbox)}
            >
              <MediaTileThumb m={m} />
              {m.kind !== "image" && <span className="gif-tag">{tileTag(m)}</span>}
              {m.kind !== "image" && <span className="media-col-name">{m.name}</span>}
              {onBoard.has(m.id) && (
                <span className="on-board" aria-label="已經在這個白板上">
                  <Icon name="check" size={12} />
                </span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="lib-empty">{Object.keys(snap.media).length ? "沒有符合的項目" : "媒體庫還是空的"}</div>
      )}
    </div>
  );
}
