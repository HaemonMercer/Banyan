// 文獻的附件（spec「文獻的附件」，設計圖 76j、76k、76l）：附件存在媒體庫，文獻只記媒體 id。
// 面板裡的附件列、加附件的選單、從媒體庫選的視窗、拖檔案進來、表格與白板上的迴紋針。
import { useEffect, useMemo, useRef, useState } from "react";
import { addFiles, addUrl, draggingFiles, filesOf, urlOf } from "../../media/add";
import { mediaHub, openExternal, useMedia } from "../../media/hub";
import { fmtBytes, fmtDuration, hostOf } from "../../media/kinds";
import { MediaTileThumb, tileTag } from "../../media/MediaBody";
import { rememberFresh } from "../../editor/imageUi";
import { mediaUses, renameMedia } from "../../store/media";
import type { Card, Media, MediaKind } from "../../store/model";
import * as R from "../../store/refs";
import { useApp, useSnapshot, type AppState } from "../app-state";
import { MEDIA_DRAG } from "../Canvas";
import { Pop, Row, Sep, useReorder, type At } from "../database/Pop";
import { Icon } from "../Icon";
import { AddUrlDialog, openMedia } from "../MediaPage";

/** 附上，已經附過的提示一下；回傳附上的數量 */
export function attachTo(app: Pick<AppState, "store" | "toast">, cardId: string, ids: string[]): number {
  if (!ids.length) return 0;
  const n = R.addAttachments(app.store, cardId, ids);
  if (!n) app.toast(ids.length > 1 ? "都已經附在這篇文獻上" : "已經附在這篇文獻上");
  else if (n < ids.length) app.toast(`已附上 ${n} 份，其他的已經附在這篇文獻上`);
  return n;
}

/** 上傳檔案（加進媒體庫）再附上 */
export async function uploadAndAttach(app: Pick<AppState, "store" | "toast">, cardId: string, files: File[]) {
  const r = await addFiles(files, app.toast);
  if (!r) return;
  rememberFresh(r.media, r.fresh);
  attachTo(app, cardId, r.ids);
}

/** 拖進來的東西（檔案、網址、媒體庫的一份）附到這篇 */
export async function dropOnRef(app: Pick<AppState, "store" | "toast">, cardId: string, data: DataTransfer) {
  const media = data.getData(MEDIA_DRAG);
  if (media) return void attachTo(app, cardId, [media]);
  const files = filesOf(data);
  if (files.length) return uploadAndAttach(app, cardId, files);
  const url = urlOf(data);
  if (url) {
    const r = await addUrl(url, app.toast);
    if (r?.ids.length) attachTo(app, cardId, r.ids);
  }
}

/** 拖進來的是可以附上的東西 */
export const canDropAttach = (data: DataTransfer | null) => !!data && (draggingFiles(data) || data.types.includes(MEDIA_DRAG) || data.types.includes("text/uri-list"));

/** 打開主要附件（第一份還在媒體庫的） */
export function openMainAttachment(app: Pick<AppState, "store" | "toast" | "showMedia">, card: Card | undefined) {
  const snap = app.store.getSnapshot();
  const m = card?.attach?.map((id) => snap.media[id]).find(Boolean);
  if (!m) return app.toast("附件已從媒體庫刪除", undefined, { icon: "error" });
  openMedia(m, app.showMedia);
}

/** 表格的附件欄、白板書目卡右上角的迴紋針：兩份以上加數字，點了打開主要附件 */
export function AttachClip({ card, className = "" }: { card: Card | undefined; className?: string }) {
  const app = useApp();
  const n = card?.attach?.length ?? 0;
  if (!n) return null;
  return (
    <button
      className={`attach-clip ${className}`}
      title={n > 1 ? `${n} 份附件，打開主要附件` : "打開附件"}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        openMainAttachment(app, card);
      }}
    >
      <Icon name="clip" size={13} />
      {n > 1 && <span>{n}</span>}
    </button>
  );
}

/** 類型的小標：PDF、IMG、MP4、ZIP；網頁用網站圖示 */
function KindChip({ m }: { m: Media | undefined }) {
  if (!m) return <span className="attach-chip gone">—</span>;
  if (m.kind === "web") return <span className="attach-chip k-web">{m.icon ? <img src={m.icon} alt="" /> : <Icon name="globe" size={12} />}</span>;
  const text = m.kind === "pdf" ? "PDF" : m.kind === "image" ? "IMG" : m.kind === "video" ? "影片" : m.kind === "embed" ? "影片" : tileTag(m);
  return <span className={`attach-chip k-${m.kind}`}>{text.slice(0, 4)}</span>;
}

/** 名字下面的灰字：頁數、大小、長度、網域 */
function metaOf(m: Media): string {
  const parts: string[] = [];
  if (m.kind === "pdf" && m.pages) parts.push(`${m.pages} 頁`);
  if (m.kind === "image" && m.w) parts.push(`${m.w}×${m.h}`);
  if (m.kind === "video" || m.kind === "audio" || m.kind === "embed") parts.push(fmtDuration(m.duration));
  if (m.kind === "web" || m.kind === "embed") parts.push(hostOf(m.url));
  else if (m.size) parts.push(fmtBytes(m.size));
  return parts.filter(Boolean).join("・");
}

// ---------- 面板裡的附件列（設計圖 76j） ----------

export function RefAttachments({ cardId }: { cardId: string }) {
  const app = useApp();
  const { store } = app;
  const snap = useSnapshot(store);
  const list = snap.cards[cardId]?.attach ?? [];
  const ro = store.readOnly;
  const [addAt, setAddAt] = useState<At | null>(null);
  const [picking, setPicking] = useState(false);
  const [addingUrl, setAddingUrl] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const reorder = useReorder("attach", (from, to) => R.moveAttachment(store, cardId, list[from], to > from ? to + 1 : to));
  return (
    <div className="ref-field ref-attach">
      <span className="ref-field-name">附件</span>
      <div className="ref-attach-list">
        {list.map((id, i) => (
          <AttachRow key={id} cardId={cardId} id={id} main={i === 0 && list.length > 1} drag={ro ? undefined : reorder(i)} />
        ))}
        {!ro && (
          <button className="ref-attach-add" onClick={(e) => setAddAt(e.currentTarget.getBoundingClientRect())}>
            <Icon name="plus" size={13} />
            加附件
          </button>
        )}
        {ro && !list.length && <span className="ref-field-value empty">沒有附件</span>}
      </div>
      {addAt && (
        <Pop at={addAt} onClose={() => setAddAt(null)}>
          <Row icon="upload" label="上傳檔案…" onClick={() => (setAddAt(null), fileRef.current?.click())} />
          <Row icon="image" label="從媒體庫選…" onClick={() => (setAddAt(null), setPicking(true))} />
          <Row icon="link" label="加網址…" onClick={() => (setAddAt(null), setAddingUrl(true))} />
        </Pop>
      )}
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void uploadAndAttach(app, cardId, files);
        }}
      />
      {picking && <AttachPicker cardId={cardId} onClose={() => setPicking(false)} />}
      {addingUrl && <AddUrlDialog onClose={(id) => (setAddingUrl(false), id && attachTo(app, cardId, [id]))} />}
    </div>
  );
}

function AttachRow({ cardId, id, main, drag }: { cardId: string; id: string; main: boolean; drag?: ReturnType<ReturnType<typeof useReorder>> }) {
  const app = useApp();
  const { store, showMedia } = app;
  const snap = useSnapshot(store);
  const m = snap.media[id];
  const view = useMedia(id, true, false);
  const [menuAt, setMenuAt] = useState<At | null>(null);
  const [renaming, setRenaming] = useState(false);
  const ro = store.readOnly;
  const meta = m ? [view.failed ? "上傳失敗" : view.uploading ? `上傳中${view.progress !== null ? ` ${Math.round(view.progress * 100)}%` : "…"}` : metaOf(m), main ? "主要附件" : ""].filter(Boolean).join("・") : "已從媒體庫刪除";
  return (
    <div className={`ref-attach-row${m ? "" : " gone"}${menuAt ? " on" : ""}`} {...drag} onClick={() => m && !renaming && openMedia(m, showMedia)}>
      <KindChip m={m} />
      <div className="ref-attach-text">
        {renaming && m ? (
          <RenameInput value={m.name} onDone={(v) => (setRenaming(false), v !== undefined && renameMedia(store, id, v))} />
        ) : (
          <span className="ref-attach-name">{m?.name || "已刪除"}</span>
        )}
        <span className={`ref-attach-meta${view.failed ? " err" : ""}`}>{meta}</span>
      </div>
      {(!ro || m) && (
        <button
          className="icon-btn ref-attach-more"
          aria-label="更多"
          onClick={(e) => {
            e.stopPropagation();
            setMenuAt(e.currentTarget.getBoundingClientRect());
          }}
        >
          <Icon name="more" size={16} />
        </button>
      )}
      {menuAt && (
        <Pop at={menuAt} alignRight onClose={() => setMenuAt(null)}>
          <div onClick={(e) => e.stopPropagation()}>
            {m && (
              <>
                <Row icon="expand" label="打開" onClick={() => (setMenuAt(null), openMedia(m, showMedia))} />
                <Row icon="image" label="在媒體庫顯示" onClick={() => (setMenuAt(null), showMedia(id))} />
                {m.url ? (
                  <Row icon="external" label="用瀏覽器開啟" onClick={() => (setMenuAt(null), void openExternal(m.url!))} />
                ) : (
                  <Row icon="download" label="下載" onClick={() => (setMenuAt(null), void mediaHub()?.download(id))} />
                )}
                {!ro && <Row icon="pencil" label="改名" onClick={() => (setMenuAt(null), setRenaming(true))} />}
              </>
            )}
            {!ro && (
              <>
                {m && <Sep />}
                <Row icon="x" label="從這篇移除" danger onClick={() => (setMenuAt(null), R.removeAttachment(store, cardId, id))} />
              </>
            )}
          </div>
        </Pop>
      )}
    </div>
  );
}

function RenameInput({ value, onDone }: { value: string; onDone(v: string | undefined): void }) {
  const [v, setV] = useState(value);
  return (
    <input
      autoFocus
      className="ref-attach-rename"
      value={v}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onDone(v.trim() && v !== value ? v : undefined)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onDone(undefined);
      }}
    />
  );
}

// ---------- 從媒體庫選附件（設計圖 76k） ----------

const CHIPS: { label: string; kinds: MediaKind[] | null }[] = [
  { label: "全部", kinds: null },
  { label: "PDF", kinds: ["pdf"] },
  { label: "圖片", kinds: ["image"] },
  { label: "影片", kinds: ["video", "embed"] },
  { label: "網頁", kinds: ["web"] },
  { label: "檔案", kinds: ["file", "audio"] },
];

export function AttachPicker({ cardId, onClose }: { cardId: string; onClose(): void }) {
  const app = useApp();
  const { store } = app;
  const snap = useSnapshot(store);
  const card = snap.cards[cardId];
  const has = useMemo(() => new Set(card?.attach ?? []), [card]);
  const [q, setQ] = useState("");
  const [chip, setChip] = useState(0);
  const [unused, setUnused] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const uses = useMemo(() => (unused ? mediaUses(store) : null), [store, snap, unused]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const kinds = CHIPS[chip].kinds;
    return Object.values(snap.media)
      .filter((m) => !kinds || kinds.includes(m.kind))
      .filter((m) => !needle || m.name.toLowerCase().includes(needle) || !!m.url?.toLowerCase().includes(needle))
      .filter((m) => !uses || !uses.get(m.id)?.length)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [snap.media, q, chip, uses]);
  const done = () => {
    if (sel.length) attachTo(app, cardId, sel);
    onClose();
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  return (
    <div className="dialog-mask" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`dialog attach-picker${over ? " over" : ""}`}
        onDragOver={(e) => draggingFiles(e.dataTransfer) && (e.preventDefault(), setOver(true))}
        onDragLeave={(e) => e.currentTarget === e.target && setOver(false)}
        onDrop={(e) => {
          const files = filesOf(e.dataTransfer);
          if (!files.length) return;
          e.preventDefault();
          setOver(false);
          void uploadAndAttach(app, cardId, files).then(onClose);
        }}
      >
        <div className="attach-picker-head">
          <div>
            <h2 className="dialog-title">從媒體庫選附件</h2>
            <p className="attach-picker-sub">附到「{card?.name || "未命名文獻"}」</p>
          </div>
          <button className="icon-btn" aria-label="關閉" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="attach-picker-tools">
          <label className="view-search">
            <Icon name="search" size={16} />
            <input autoFocus placeholder="搜尋檔名" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {CHIPS.map((c, i) => (
            <button key={c.label} className={`attach-kind${chip === i ? " on" : ""}`} onClick={() => setChip(i)}>
              {c.label}
            </button>
          ))}
          <span className="grow" />
          <label className="attach-unused">
            <input type="checkbox" checked={unused} onChange={(e) => setUnused(e.target.checked)} />
            只看沒有用到的
          </label>
        </div>
        {list.length ? (
          <div className="attach-grid">
            {list.map((m) => {
              const already = has.has(m.id);
              const on = sel.includes(m.id);
              return (
                <button
                  key={m.id}
                  className={`attach-tile${on ? " on" : ""}${already ? " done" : ""}`}
                  disabled={already}
                  title={m.name}
                  onClick={() => setSel((s) => (on ? s.filter((x) => x !== m.id) : [...s, m.id]))}
                  onDoubleClick={() => !already && (attachTo(app, cardId, [...new Set([...sel, m.id])]), onClose())}
                >
                  <span className="attach-tile-pic">
                    <MediaTileThumb m={m} />
                  </span>
                  <span className="attach-tile-name">{m.name}</span>
                  <span className="attach-tile-meta">{already ? "已附在這篇" : metaOf(m) || tileTag(m)}</span>
                  {!already && <span className={`attach-tile-check${on ? " on" : ""}`}>{on && <Icon name="check" size={11} />}</span>}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="attach-empty">{Object.keys(snap.media).length ? "沒有符合的媒體" : "媒體庫還是空的，可以把檔案拖進來上傳"}</div>
        )}
        <div className="attach-picker-foot">
          <span className="muted">已選 {sel.length} 份</span>
          <span className="attach-picker-hint">也可以把檔案拖進來上傳</span>
          <span className="grow" />
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" disabled={!sel.length} onClick={done}>
            {sel.length ? `附上 ${sel.length} 份` : "附上"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 文獻面板的書目區：檔案、網址、媒體庫的一份拖進來就附上 */
export function useAttachDrop(cardId: string) {
  const app = useApp();
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  if (app.store.readOnly) return { over: false, handlers: {} };
  return {
    over,
    handlers: {
      onDragEnter: (e: React.DragEvent) => {
        if (!canDropAttach(e.dataTransfer)) return;
        depth.current++;
        setOver(true);
      },
      onDragOver: (e: React.DragEvent) => {
        if (!canDropAttach(e.dataTransfer)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      },
      onDragLeave: () => {
        depth.current = Math.max(0, depth.current - 1);
        if (!depth.current) setOver(false);
      },
      onDrop: (e: React.DragEvent) => {
        depth.current = 0;
        setOver(false);
        if (!canDropAttach(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        void dropOnRef(app, cardId, e.dataTransfer);
      },
    },
  };
}
