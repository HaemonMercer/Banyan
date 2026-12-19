// 白板上的 Office 檔：名稱、打開中與打不開的樣子，裡面交給 Word 或 PowerPoint（設計圖 93、93d、93g）。
// 這個檔案和底下的引擎第一次用到時才下載。
import { flushSync } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mediaHub } from "../media/hub";
import { mediaRevs, officeKind, renameMedia, setCites, setContent } from "../store/media";
import type { ImageItem, Media } from "../store/model";
import { usePeers, useSync } from "../sync/ctx";
import type { Sync } from "../sync/session";
import { formatTime, useApp, useSnapshot } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { Tip } from "../ui/Menu";
import { SlideFile } from "./slides/file";
import SlidesView, { type Play } from "./slides/SlidesView";
import { offer, officeHandle } from "./ui";
import { useOffice } from "./use";
import { countCites } from "./word/cite";
import { WordFile } from "./word/file";
import WordView from "./word/WordView";

interface Props {
  item: ImageItem;
  editing: boolean;
  width: number;
  at: { x: number; y: number } | null;
  setEditing(id: string | null): void;
  onMeasure(id: string, h: number, w?: number): void;
}

export default function OfficeItem(p: Props) {
  const { store } = useApp();
  const media = useSnapshot(store).media[p.item.media];
  const kind = officeKind(media);
  if (!media || !kind) return <div className="of-state">檔案已刪除</div>;
  return kind === "word" ? <Word {...p} media={media} /> : <Slides {...p} media={media} />;
}

export const openWord = (b: Blob) => WordFile.open(b);
export const openSlides = (b: Blob) => SlideFile.open(b);

/** 別人正在改這一份的話，他的名字（Design/office-spec.md「一次一個人編輯」） */
function useOther(id: string): string {
  const sync = useSync();
  return usePeers(sync, useCallback((s: Sync) => s.peers.find((x) => x.edit === id)?.user?.name ?? "", [id]));
}

export function useGate(p: { media: Media; editing: boolean; setEditing(id: null): void }, locked: boolean) {
  const { store, toast } = useApp();
  const sync = useSync();
  const other = useOther(p.media.id);
  const ok = p.editing && !other && !locked && !store.readOnly;
  // 進去之後才出現的人不會把自己擠掉：先開始的人優先
  const mine = useRef(false);
  const on = p.editing && (mine.current || ok);
  useEffect(() => {
    mine.current = on;
    if (p.editing && !on) {
      if (!store.readOnly) toast(other ? `${other}正在編輯` : "這份檔案設成唯讀，可以存成另一份再改");
      p.setEditing(null);
    }
    if (!on) return;
    sync?.setPresence({ edit: p.media.id });
    return () => sync?.setPresence({ edit: null });
  }, [on, p.editing]);
  return { on, other };
}

function Word(p: Props & { media: Media }) {
  const { store } = useApp();
  const doc = useOffice(p.media, openWord, p.editing);
  useCites(p.media.id, doc.file);
  const { on, other } = useGate(p, !!doc.file?.locked);
  const [stale, setStale] = useState(false);
  const { onMeasure, item, setEditing } = p;
  const size = useCallback((w: number, h: number) => onMeasure(item.id, h, w), [onMeasure, item.id]);
  useEffect(() => {
    if (!doc.file) size(794, 1123);
  }, [doc.file, size]);
  return (
    <>
      <Name {...p} icon="W" other={other} unsaved={doc.unsaved} stale={stale} />
      {doc.file ? (
        <WordView key={keyOf(doc.file)} itemId={item.id} doc={doc} file={doc.file} editing={on} at={p.at} onExit={() => setEditing(null)} onEdit={() => setEditing(item.id)} onSize={size} free={!other && !doc.file.locked && !store.readOnly} onStale={setStale} />
      ) : (
        <State problem={doc.problem} media={p.media} />
      )}
      <Asks {...p} />
    </>
  );
}

function Slides(p: Props & { media: Media }) {
  const { store } = useApp();
  const doc = useOffice(p.media, openSlides, p.editing);
  const { on, other } = useGate(p, false);
  const [stale, setStale] = useState(false);
  const [play, setPlay] = useState<Play | null>(null);
  const { onMeasure, item, setEditing } = p;
  const size = useCallback((_: number, h: number) => onMeasure(item.id, h), [onMeasure, item.id]);
  useEffect(() => {
    if (!doc.file) size(0, 260);
  }, [doc.file, size]);
  return (
    <>
      <Name {...p} icon="P" other={other} unsaved={doc.unsaved} stale={stale} />
      {doc.file ? (
        <SlidesView key={keyOf(doc.file)} itemId={item.id} doc={doc} file={doc.file} editing={on} at={p.at} width={p.width} onExit={() => setEditing(null)} onEdit={() => setEditing(item.id)} onSize={size} play={play} onPlay={() => setPlay({})} onPlayed={() => setPlay(null)} free={!other && !store.readOnly} onStale={setStale} />
      ) : (
        <State problem={doc.problem} media={p.media} />
      )}
      <Asks {...p} onPlay={() => setPlay({})} />
    </>
  );
}

/** 打開檔案後補記它引用了哪些文獻（存檔時會記，別處加進來、還原的沒有） */
export function useCites(id: string, file: WordFile | null) {
  const { store } = useApp();
  useEffect(() => {
    if (file) setCites(store, id, countCites(file.doc));
  }, [store, id, file]);
}

const keys = new WeakMap<object, number>();
let seq = 0;
export const keyOf = (o: object) => keys.get(o) ?? (keys.set(o, ++seq), seq);

/** 接右鍵選單的「播放」「歷史」 */
function Asks({ item, media, onPlay }: Props & { media: Media; onPlay?(): void }) {
  const [open, setOpen] = useState(false);
  const play = useRef(onPlay);
  play.current = onPlay;
  useEffect(() => {
    return offer(item.id, { play: () => play.current?.(), history: () => setOpen(true) });
  }, [item.id]);
  return open ? createPortal(<History media={media} onClose={() => setOpen(false)} />, document.body) : null;
}

export function State({ problem, media }: { problem: string | null; media: Media }) {
  if (problem === "loading") return <div className="of-state"><span className="media-spin" /></div>;
  const text = problem === "password" ? "這個檔案有密碼，Banyan 還不能打開" : problem === "missing" ? (navigator.onLine ? "找不到這份檔案" : "這份檔案還沒下載到這台裝置") : "這個檔案打不開";
  return (
    <div className="of-state">
      <span>{text}</span>
      {problem !== "missing" && (
        <button className="btn small" onPointerDown={(e) => e.stopPropagation()} onClick={() => void mediaHub()?.download(media.id)}>
          下載
        </button>
      )}
    </div>
  );
}

/** 左上角外面的名稱：拖它移動整份，雙擊改名 */
function Name({ item, media, icon, other, unsaved, setEditing, stale }: Props & { media: Media; icon: "W" | "P"; other: string; unsaved: string | null; stale?: boolean }) {
  const { store, openOffice } = useApp();
  const [edit, setEdit] = useState(false);
  const empty = icon === "W" ? "未命名文件" : "未命名簡報";
  // 新增的空白檔沒有名字，媒體庫裡給的是預設名
  const name = media.name === empty ? "" : media.name;
  return (
    <div
      className={`doc-name${name ? "" : " empty"}`}
      data-item-name={item.id}
      onPointerDown={(e) => edit && e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!store.readOnly) setEdit(true);
      }}
    >
      <span className={`of-mark ${icon}`}>{icon}</span>
      {edit ? (
        <input
          autoFocus
          defaultValue={name}
          placeholder={empty}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            store.undo.stopCapturing();
            renameMedia(store, media.id, e.currentTarget.value);
            store.undo.stopCapturing();
            setEdit(false);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Escape") e.currentTarget.value = name;
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
        />
      ) : (
        <span>{name || empty}</span>
      )}
      {other && <em className="of-other">{other}正在編輯</em>}
      {/* 同步的表格比資料庫舊（Design/office-spec.md「同步的表格」，設計圖 103c） */}
      {stale && !edit && (
        <Tip label={store.readOnly ? "有權限編輯的人打開時會更新" : "雙擊編輯時更新"}>
          <span className="of-stale">
            <Icon name="reload" size={12} />
            資料庫有更新
          </span>
        </Tip>
      )}
      {unsaved && (
        <Tip label={unsaved}>
          <span className="of-warn">!</span>
        </Tip>
      )}
      {!edit && (
        <Tip label="全螢幕" shortcut="⌘↵">
          <button
            className="doc-full"
            aria-label="全螢幕"
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const at = officeHandle(item.id)?.where?.();
              // 先結束編輯、存好，全螢幕才讀得到最後的內容
              flushSync(() => setEditing(null));
              openOffice(item.id, at);
            }}
          >
            <Icon name="expand" size={14} />
          </button>
        </Tip>
      )}
    </div>
  );
}

/** 版本：還原、下載 */
export function History({ media, onClose }: { media: Media; onClose(): void }) {
  const { store, toast } = useApp();
  useSnapshot(store);
  const now = media.content ?? media.id;
  const list = [...mediaRevs(store, media.id).map((r) => ({ key: r.id, content: r.content, size: r.size, at: r.at, base: r.base, by: r.by })), { key: "first", content: media.id, size: 0, at: media.createdAt, base: "", by: "" }];
  const hub = mediaHub();
  const back = async (c: string, size: number) => {
    const blob = await hub?.contentBlob(c);
    if (!blob) return toast("這一版還沒下載到這台裝置", undefined, { icon: "error" });
    store.undo.stopCapturing();
    setContent(store, media.id, c, size || blob.size, "");
    store.undo.stopCapturing();
    onClose();
    toast("已還原", { label: "復原", run: () => store.undo.undo() });
  };
  const get = async (c: string) => {
    const blob = await hub?.contentBlob(c);
    if (!blob) return toast("這一版還沒下載到這台裝置", undefined, { icon: "error" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${media.name}.${media.ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  return (
    <div className="dialog-mask" onPointerDown={(e) => (e.stopPropagation(), e.target === e.currentTarget && onClose())} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="dialog of-hist" role="dialog" aria-label="歷史">
        <div className="of-hist-head">
          <b>歷史</b>
          <span>{media.name}</span>
          <button className="icon-btn" aria-label="關閉" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        {list.map((r) => (
          <div key={r.key} className="of-hist-row">
            <span>
              {r.key === "first" ? "原檔" : formatTime(r.at)}
              {r.content === now && <em>目前</em>}
              {r.by.startsWith("ai:") && <em>{r.by.slice(3)} 修改</em>}
            </span>
            <button onClick={() => void get(r.content)}>下載</button>
            {r.content !== now && !store.readOnly && <button onClick={() => void back(r.content, r.size)}>還原</button>}
          </div>
        ))}
      </div>
    </div>
  );
}
