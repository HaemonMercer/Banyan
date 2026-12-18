// 各種媒體在白板上、卡片內文、格子裡的樣子（設計圖 81、81c、81e）：
// 影片與嵌入影片（封面、原地播放、同時只播一支）、PDF（第一頁封面）、網頁書籤卡、音訊、附件。
// 圖片還是用 MediaImage。
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Media } from "../store/model";
import { Icon, type IconName } from "../ui/Icon";
import { mediaHub, mediaNav, openExternal, useHubVersion, useMedia, type MediaView } from "./hub";
import { fileExt, fileGroup, fmtBytes, fmtDuration, hostOf, isExecutable, type FileGroup } from "./kinds";
import { embedSrc, fallbackCover, videoOf } from "./links";
import { MediaImage } from "./MediaImage";
import { openPdfReader } from "./readerNav";
import { AnnoCount } from "./Annotate";

const noop = () => () => {};
const none = () => null;

/** 媒體的資料（跟著媒體庫更新）；已刪除是 undefined */
export function useMediaMeta(id: string): Media | undefined {
  const hub = mediaHub();
  const snap = useSyncExternalStore(hub?.store.subscribe ?? noop, hub ? hub.store.getSnapshot : none);
  return snap?.media[id];
}

// ---------- 同時只播一支 ----------

let playing: string | null = null;
const playListeners = new Set<() => void>();
const setPlaying = (k: string | null) => {
  playing = k;
  playListeners.forEach((l) => l());
};
/** 停掉正在播的（切換白板、開閱讀器時） */
export const stopPlaying = () => setPlaying(null);
/** 每個播放器上次播到哪裡（回來時停在封面加上次的時間點） */
const lastTime = new Map<string, number>();

function usePlaying(key: string): [boolean, (on: boolean) => void] {
  const cur = useSyncExternalStore(
    (l) => (playListeners.add(l), () => void playListeners.delete(l)),
    () => playing,
  );
  useEffect(() => () => void (playing === key && setPlaying(null)), [key]);
  return [cur === key, (on) => setPlaying(on ? key : playing === key ? null : playing)];
}

const stop = (e: { stopPropagation(): void }) => e.stopPropagation();

// ---------- 共用的小東西 ----------

export const GROUP_ICON: Record<FileGroup, IconName> = { doc: "file", sheet: "fileSheet", slide: "fileSlide", zip: "fileZip", code: "fileCode", audio: "music", other: "file" };
export const KIND_ICON: Record<Media["kind"], IconName> = { image: "image", video: "video", embed: "video", pdf: "filePdf", web: "globe", audio: "music", file: "file" };

export function FileIcon({ m, size = 40 }: { m: Media; size?: number }) {
  const g = fileGroup(fileExt(m), m.kind);
  return (
    <span className={`file-icon fg-${g}`} style={{ width: size, height: size }}>
      <Icon name={GROUP_ICON[g]} size={Math.round(size * 0.5)} />
    </span>
  );
}

/** 網站圖示：有抓到用抓到的，沒有用地球 */
export function SiteIcon({ m, size = 16 }: { m: Media; size?: number }) {
  return m.icon ? <img className="site-icon" src={m.icon} width={size} height={size} alt="" draggable={false} /> : <Icon name="globe" size={size} className="site-icon none" />;
}

/** 上傳中、上傳失敗的小圖示（右下角） */
export function UploadBadge({ v }: { v: MediaView }) {
  if (v.uploading)
    return (
      <span className="media-badge" title={v.progress !== null ? `正在上傳 ${Math.round(v.progress * 100)}%` : "正在上傳"}>
        <span className="media-spin small" />
      </span>
    );
  if (v.failed)
    return (
      <span className="media-badge failed" title={`上傳失敗：${v.failed}\n連上後會自動再試`}>
        !
      </span>
    );
  return null;
}

/** 封面：影片的影格、PDF 第一頁、網頁的 og:image；沒有就是 children（圖示） */
function Cover({ m, className = "", children }: { m: Media; className?: string; children?: ReactNode }) {
  const v = useMedia(m.id, true, !!m.cover);
  const remote = !m.cover || v.state === "missing" ? (m.url ? fallbackCover(m.url) : null) : null;
  const src = v.url ?? remote;
  return <div className={`media-cover ${className}`}>{src ? <img src={src} alt="" draggable={false} /> : m.cover && v.state === "loading" ? <span className="media-spin" /> : children}</div>;
}

function Deleted({ small }: { small?: boolean }) {
  return (
    <div className="media-img media-empty">
      <Icon name="imageOff" size={small ? 16 : 20} />
      <span>已從媒體庫刪除</span>
    </div>
  );
}

// ---------- 影片、嵌入影片 ----------

function PlayCover({ m, onPlay, foot }: { m: Media; onPlay(): void; foot?: boolean }) {
  const p = m.url ? videoOf(m.url)?.provider : undefined;
  const d = fmtDuration(m.duration);
  return (
    <div className="play-cover">
      <Cover m={m}>
        <Icon name="video" size={28} />
      </Cover>
      {p && <span className={`provider-badge pv-${p}`}>{p === "youtube" ? "YouTube" : p === "vimeo" ? "Vimeo" : "Bilibili"}</span>}
      {d && !foot && <span className="duration-badge">{d}</span>}
      <button type="button" className="play-btn" aria-label="播放" title="播放" onPointerDown={stop} onClick={(e) => (stop(e), onPlay())}>
        <Icon name="play" size={22} />
      </button>
    </div>
  );
}

/** 影片檔：要播時才讀原檔 */
function VideoPlayer({ m, k, onEnd }: { m: Media; k: string; onEnd(): void }) {
  const v = useMedia(m.id, false);
  const ref = useRef<HTMLVideoElement>(null);
  const [broken, setBroken] = useState(false);
  if (broken)
    return (
      <div className="media-img media-empty dark">
        <Icon name="video" size={22} />
        <span>這台裝置播不了這種影片，可以下載後用其他程式看</span>
        <button type="button" className="btn small" onPointerDown={stop} onClick={() => void mediaHub()?.download(m.id)}>
          下載
        </button>
      </div>
    );
  if (!v.url)
    return (
      <div className="media-img media-empty dark">
        {v.state === "offline" ? (
          <>
            <Icon name="cloudOff" size={20} />
            <span>離線，還沒下載這支影片</span>
          </>
        ) : v.state === "missing" ? (
          <span>找不到這支影片</span>
        ) : (
          <span className="media-spin" />
        )}
      </div>
    );
  return (
    <video
      ref={ref}
      className="media-video"
      src={v.url}
      controls
      autoPlay
      playsInline
      onPointerDown={stop}
      onDoubleClick={stop}
      onLoadedMetadata={(e) => {
        const t = lastTime.get(k);
        if (t) e.currentTarget.currentTime = t;
      }}
      onTimeUpdate={(e) => lastTime.set(k, e.currentTarget.currentTime)}
      onEnded={() => {
        lastTime.delete(k);
        onEnd();
      }}
      onError={() => setBroken(true)}
    />
  );
}

function EmbedPlayer({ m }: { m: Media }) {
  const src = m.url ? embedSrc(m.url) : null;
  if (!navigator.onLine)
    return (
      <div className="media-img media-empty dark">
        <Icon name="cloudOff" size={20} />
        <span>離線，無法播放</span>
      </div>
    );
  if (!src) return null;
  return <iframe className="media-embed" src={src} title={m.name} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />;
}

/** 影片和嵌入影片：封面＋播放鍵，點了原地播放 */
export function VideoBody({ m, where }: { m: Media; where: "board" | "block" }) {
  const k = `${where}:${useId()}:${m.id}`;
  const [on, setOn] = usePlaying(k);
  const v = useMedia(m.id, true, !!m.cover);
  const embed = m.kind === "embed";
  return (
    <div className={`video-body ${embed ? "is-embed" : ""}`}>
      <div className="video-screen">
        {on ? embed ? <EmbedPlayer m={m} /> : <VideoPlayer m={m} k={k} onEnd={() => setOn(false)} /> : <PlayCover m={m} foot={embed && where === "board"} onPlay={() => setOn(true)} />}
        {/* 播放時也可以拖：上面一條可以抓著移動 */}
        {on && where === "board" && <div className="video-grip" title="拖這裡移動" />}
        {!embed && <UploadBadge v={v} />}
      </div>
      {embed && where === "board" && (
        <div className="embed-foot">
          <div className="embed-title">{m.name}</div>
          <div className="embed-sub">{[m.site, m.desc, fmtDuration(m.duration)].filter(Boolean).join("・")}</div>
        </div>
      )}
    </div>
  );
}

// ---------- PDF ----------

export function PdfBoard({ m }: { m: Media }) {
  const v = useMedia(m.id, true, !!m.cover);
  return (
    <div className="pdf-board">
      <div className="pdf-page">
        <Cover m={m}>
          <Icon name={m.pages === 0 ? "lock" : "filePdf"} size={28} />
        </Cover>
      </div>
      <div className="pdf-foot">
        <span className="pdf-tag">PDF</span>
        <div>
          <div className="pdf-name">{m.name}</div>
          <div className="pdf-sub">{m.pages ? `${m.pages} 頁` : m.pages === 0 ? "有密碼" : ""}</div>
        </div>
      </div>
      <AnnoCount media={m.id} onOpen={() => openPdfReader(m.id)} />
      <UploadBadge v={v} />
    </div>
  );
}

export function PdfBlock({ m }: { m: Media }) {
  return (
    <div className="pdf-block">
      <div className="pdf-block-cover" onDoubleClick={() => openPdfReader(m.id)}>
        <Cover m={m}>
          <Icon name={m.pages === 0 ? "lock" : "filePdf"} size={24} />
        </Cover>
      </div>
      <div className="pdf-block-info">
        <div className="pdf-block-name">
          <span className="pdf-tag">PDF</span>
          {m.name}
        </div>
        <div className="pdf-sub">{[m.pages ? `${m.pages} 頁` : m.pages === 0 ? "有密碼" : "", fmtBytes(m.size)].filter(Boolean).join("・")}</div>
        <button type="button" className="btn small" onMouseDown={(e) => e.preventDefault()} onClick={() => openPdfReader(m.id)}>
          打開
        </button>
      </div>
    </div>
  );
}

// ---------- 網頁書籤 ----------

function Refetch({ m }: { m: Media }) {
  useHubVersion();
  const hub = mediaHub();
  if (!hub || hub.store.readOnly || !m.fetchError) return null;
  const busy = hub.isFetching(m.id);
  return (
    <button type="button" className="web-refetch" title={m.fetchError} disabled={busy} onPointerDown={stop} onMouseDown={(e) => e.preventDefault()} onClick={(e) => (stop(e), void hub.refetch(m.id))}>
      <Icon name="reload" size={13} />
      {busy ? "抓取中…" : "重新抓取"}
    </button>
  );
}

/** 還在抓標題、封面 */
function useFetching(m: Media) {
  useHubVersion();
  return !m.fetchedAt && !!mediaHub()?.isFetching(m.id);
}

export function WebCard({ m }: { m: Media }) {
  const loading = useFetching(m);
  const host = hostOf(m.url);
  return (
    <div className="web-card">
      {m.cover && <Cover m={m} className="web-cover" />}
      <div className="web-text">
        <div className="web-site">
          <SiteIcon m={m} size={16} />
          <span>{host}</span>
        </div>
        {loading ? (
          <div className="web-skeleton">
            <span />
            <span />
          </div>
        ) : (
          <>
            <div className="web-title">{m.name}</div>
            {m.desc && <div className="web-desc">{m.desc}</div>}
          </>
        )}
      </div>
      <Refetch m={m} />
    </div>
  );
}

export function WebRow({ m, onBrowse }: { m: Media; onBrowse(): void }) {
  const loading = useFetching(m);
  return (
    <div className="web-row" onClick={() => m.url && void openExternal(m.url)} title={m.url}>
      <SiteIcon m={m} size={18} />
      <div className="web-row-text">
        <div className="web-title">{loading ? hostOf(m.url) : m.name}</div>
        <div className="web-site">{hostOf(m.url)}</div>
      </div>
      <button type="button" className="icon-btn web-expand" title="在右欄打開" aria-label="在右欄打開" onMouseDown={(e) => e.preventDefault()} onClick={(e) => (stop(e), onBrowse())}>
        <Icon name="expand" size={15} />
      </button>
      {m.cover && <Cover m={m} className="web-row-cover" />}
      <Refetch m={m} />
    </div>
  );
}

// ---------- 音訊、附件 ----------

/** 音訊：播放鍵＋進度條，在卡片上直接播 */
function AudioPlayer({ m, k }: { m: Media; k: string }) {
  const [on, setOn] = usePlaying(k);
  const v = useMedia(m.id, false, on);
  const ref = useRef<HTMLAudioElement>(null);
  const [t, setT] = useState(lastTime.get(k) ?? 0);
  const dur = m.duration ?? 0;
  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    if (on && v.url) void a.play().catch(() => {});
    else a.pause();
  }, [on, v.url]);
  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    stop(e);
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * dur;
    setT(x);
    lastTime.set(k, x);
    if (ref.current) ref.current.currentTime = x;
    if (!on) setOn(true);
  };
  return (
    <div className="audio-player" onPointerDown={stop} onDoubleClick={stop}>
      <button type="button" className="audio-play" aria-label={on ? "暫停" : "播放"} onMouseDown={(e) => e.preventDefault()} onClick={() => setOn(!on)}>
        {on && !v.url ? <span className="media-spin small light" /> : <Icon name={on ? "pause" : "play"} size={12} />}
      </button>
      <div className="audio-bar" onPointerDown={seek}>
        <span style={{ width: `${dur ? (t / dur) * 100 : 0}%` }} />
      </div>
      <span className="audio-time">{on || t ? `${fmtDuration(t) || "0:00"} / ${fmtDuration(dur)}` : fmtDuration(dur)}</span>
      {v.url && (
        <audio
          ref={ref}
          src={v.url}
          preload="auto"
          onLoadedMetadata={(e) => {
            if (t) e.currentTarget.currentTime = t;
          }}
          onTimeUpdate={(e) => {
            setT(e.currentTarget.currentTime);
            lastTime.set(k, e.currentTarget.currentTime);
          }}
          onEnded={() => {
            setOn(false);
            setT(0);
            lastTime.delete(k);
          }}
        />
      )}
    </div>
  );
}

/** 附件卡（白板）：類型圖示、名字、「XLSX・2.4 MB」；音訊多一列播放器 */
export function FileCard({ m, where }: { m: Media; where: "board" | "block" }) {
  const k = `${where}:${useId()}:${m.id}`;
  const v = useMedia(m.id, true, false);
  const ext = fileExt(m).toUpperCase();
  return (
    <div className={`file-card ${where} ${m.kind === "audio" ? "is-audio" : ""}`}>
      <div className="file-main">
        {where === "board" ? <FileIcon m={m} /> : <FileIcon m={m} size={28} />}
        <div className="file-text">
          <div className="file-name">{m.name}</div>
          <div className="file-sub">{[ext, m.kind === "audio" ? fmtDuration(m.duration) : fmtBytes(m.size)].filter(Boolean).join("・")}</div>
        </div>
        {m.kind !== "audio" && (
          <button type="button" className="icon-btn file-dl" title="下載" aria-label="下載" onPointerDown={stop} onMouseDown={(e) => e.preventDefault()} onClick={(e) => (stop(e), void mediaHub()?.download(m.id))}>
            <Icon name="download" size={16} />
          </button>
        )}
      </div>
      {m.kind === "audio" && <AudioPlayer m={m} k={k} />}
      <UploadBadge v={v} />
    </div>
  );
}

/** 雙擊附件：用系統的程式打開；可以執行的先問 */
export async function openAttachment(m: Media) {
  if (isExecutable(fileExt(m)) && !(await mediaNav.confirm("這是可以執行的程式，確定要打開嗎？", `「${m.name}」打開後會在這台電腦上執行。只打開你信任的檔案。`))) return;
  await mediaHub()?.openFile(m.id);
}

// ---------- 白板上的媒體物件 ----------

/** 白板上的媒體物件：依類型顯示（設計圖 81） */
export function BoardMedia({ id, thumb }: { id: string; thumb: boolean }) {
  const m = useMediaMeta(id);
  if (!m) return <Deleted />;
  switch (m.kind) {
    case "video":
    case "embed":
      return <VideoBody m={m} where="board" />;
    case "pdf":
      return <PdfBoard m={m} />;
    case "web":
      return <WebCard m={m} />;
    case "audio":
    case "file":
      return <FileCard m={m} where="board" />;
    default:
      return <MediaImage id={id} thumb={thumb} badge fit="fill" className="image-body" />;
  }
}

/** 白板上雙擊媒體物件 */
export function openBoardMedia(m: Media | undefined, lightbox: (id: string) => void) {
  if (!m) return;
  if (m.kind === "image") lightbox(m.id);
  else if (m.kind === "pdf") openPdfReader(m.id);
  else if (m.kind === "web") mediaNav.browse(m.id);
  else if (m.kind === "file") void openAttachment(m);
}

// ---------- 格子裡的縮圖（媒體庫頁、右欄、挑選視窗） ----------

export function MediaTileThumb({ m }: { m: Media }) {
  if (m.kind === "image") return <MediaImage id={m.id} thumb />;
  if (m.kind === "video" || m.kind === "embed")
    return (
      <div className="tile-cover">
        <Cover m={m}>
          <Icon name="video" size={26} />
        </Cover>
        <span className="tile-play">
          <Icon name="play" size={14} />
        </span>
      </div>
    );
  if (m.kind === "pdf")
    return (
      <div className="tile-cover tile-pdf">
        <Cover m={m}>
          <Icon name="filePdf" size={26} />
        </Cover>
      </div>
    );
  if (m.kind === "web")
    return m.cover ? (
      <div className="tile-cover">
        <Cover m={m} />
      </div>
    ) : (
      <div className="tile-icon">
        <span className="tile-site">
          <SiteIcon m={m} size={22} />
        </span>
      </div>
    );
  return (
    <div className="tile-icon">
      <FileIcon m={m} size={48} />
    </div>
  );
}

/** 格子右下角的類型小標 */
export function tileTag(m: Media): string {
  if (m.kind === "embed") return (m.url && videoOf(m.url)?.provider === "youtube" ? "YouTube" : m.site) || "影片";
  if (m.kind === "file" || m.kind === "audio") return fileExt(m).toUpperCase() || (m.kind === "audio" ? "音訊" : "檔案");
  return { image: "圖片", video: "影片", pdf: "PDF", web: "網頁" }[m.kind as "image" | "video" | "pdf" | "web"];
}

// ---------- 卡片內文的媒體區塊（設計圖 81c） ----------

/** 卡片內文裡、不是圖片的媒體區塊；編輯器的 NodeView 用 createRoot 掛上來 */
export function BlockMedia({ id, view }: { id: string; view: "row" | null }) {
  const m = useMediaMeta(id);
  if (!m) return <Deleted small />;
  switch (m.kind) {
    case "video":
    case "embed":
      return <VideoBody m={m} where="block" />;
    case "pdf":
      return <PdfBlock m={m} />;
    case "web":
      return view === "row" ? <WebRow m={m} onBrowse={() => mediaNav.browse(m.id)} /> : <WebCard m={m} />;
    default:
      return <FileCard m={m} where="block" />;
  }
}
