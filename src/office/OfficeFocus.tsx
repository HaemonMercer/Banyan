// Word、PowerPoint 的全螢幕（Design/office-spec.md「全螢幕」，設計圖 93f、93f2）：佔滿白板的區域，照「文件」的全螢幕。
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mediaHub } from "../media/hub";
import { officeKind } from "../store/media";
import type { Media } from "../store/model";
import { useApp, useSnapshot, type DocPageAt } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { MoreMenu, Popover, Tip } from "../ui/Menu";
import OfficeBar from "./OfficeBar";
import { History, keyOf, openSlides, openWord, State, useCites, useGate } from "./OfficeItem";
import { openCrowd } from "./slides/crowd";
import SlidesView, { type Play } from "./slides/SlidesView";
import { officeHandle, openSide } from "./ui";
import { useOffice } from "./use";
import WordView from "./word/WordView";

interface Props {
  itemId: string;
  mediaId: string;
  at?: DocPageAt;
  /** 不從白板打開：媒體庫、文獻的附件 */
  loose?: boolean;
  backLabel: string;
  /** 現在看到哪一頁、哪一張 */
  onPage(at: DocPageAt): void;
  onClose(): void;
}
const PANEL = { word: "banyan.docOutline", slides: "banyan.slideThumbs" };

export default function OfficeFocus(p: Props) {
  const { store } = useApp();
  const media = useSnapshot(store).media[p.mediaId];
  const kind = officeKind(media);
  return media && kind ? <Full key={p.mediaId} {...p} media={media} kind={kind} /> : null;
}

function Full({ itemId, media, kind, at, loose, backLabel, onPage, onClose }: Props & { media: Media; kind: "word" | "slides" }) {
  const { store, canvas, showMedia, openOfficeFile, toast } = useApp();
  const word = kind === "word";
  const [hist, setHist] = useState(false);
  const [play, setPlay] = useState<Play | null>(null);
  const [info, setInfo] = useState("");
  /** 簡報正在編輯版面 */
  const [plan, setPlan] = useState<"theme" | "layout" | null>(null);
  const planned = useRef(plan);
  planned.current = plan;
  /** Esc 一次退一層：先離開編輯版面 */
  const back = useCallback(() => (planned.current ? officeHandle(`${itemId}:full`)?.plan?.(false) : onClose()), [itemId, onClose]);
  const pos = useRef(at);
  const page = useCallback((to: DocPageAt) => {
    pos.current = to;
    onPage(to);
  }, [onPage]);
  // 大綱、縮圖：打開或收起記在這台裝置；沒記過就看視窗夠不夠寬
  const [panel, setPanel] = useState(() => {
    const v = localStorage.getItem(PANEL[kind]);
    return v ? v === "1" : window.innerWidth >= (word ? 1370 : 1000);
  });
  const toggle = useCallback(() => setPanel((v) => (localStorage.setItem(PANEL[kind], v ? "0" : "1"), !v)), [kind]);
  const root = useRef<HTMLDivElement>(null);

  // 手機寬度只能看
  const [want, setWant] = useState(() => window.innerWidth >= 768);
  const gate = { media, editing: want, setEditing: () => setWant(false) };
  const wordDoc = useOffice(media, openWord, word && want, word);
  useCites(media.id, wordDoc.file);
  const slideDoc = useOffice(media, openSlides, !word && want, !word);
  const doc = word ? wordDoc : slideDoc;
  const { on, other } = useGate(gate, !!wordDoc.file?.locked);
  // 別人改完了就輪到自己
  const was = useRef(other);
  useEffect(() => {
    if (was.current && !other && window.innerWidth >= 768) setWant(true);
    was.current = other;
  }, [other]);

  // 按鍵不給底下的畫布；Esc 一層一層退出（裡面先處理，剩下的才返回）
  const menuEsc = useRef(false);
  const own = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; code: string; preventDefault(): void }) => {
    if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.code !== "KeyO") return false;
    e.preventDefault();
    toggle();
    return true;
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // 選單開著：這一下 Esc 只關選單
      if (e.key === "Escape" && document.querySelector(".menu")) {
        menuEsc.current = true;
        setTimeout(() => (menuEsc.current = false));
        return;
      }
      if (document.querySelector(".dialog-mask, .sl-play") || root.current?.contains(e.target as Node)) return;
      const t = e.target as HTMLElement;
      if (t.closest?.("input, textarea, [contenteditable=true], .menu")) return;
      e.stopPropagation();
      if (!own(e) && e.key === "Escape") back();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [back, toggle]);

  const name = word ? "文件" : "簡報";
  const copy = async () => {
    await doc.flush();
    if (!loose) return canvas.current?.copyOffice(itemId);
    const c = await mediaHub()?.duplicate(media.id);
    if (c) toast("已存成另一份，放在媒體庫", { label: "打開", run: () => openOfficeFile(c.id) });
  };
  const talk = () => {
    const crowd = openCrowd();
    if (crowd) setPlay({ crowd });
    else toast("請允許開新視窗", undefined, { icon: "error" });
  };
  const exit = () => {
    if (menuEsc.current) return;
    const el = document.activeElement as HTMLElement | null;
    // Word：先離開打字，再按一次才返回
    if (word && el && root.current?.contains(el) && el.isContentEditable) {
      root.current.focus({ preventScroll: true });
      return;
    }
    onClose();
  };
  const common = { itemId: `${itemId}:full`, editing: on, at: null, onExit: exit, onEdit: () => {}, onSize: nothing, free: on };
  return (
    <div
      ref={root}
      className="focus doc-focus of-full"
      role="dialog"
      aria-label={`全螢幕編輯${name}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (own(e)) return;
        const t = e.target as Element;
        const idle = t === root.current || (!t.closest("textarea, input") && !!t.closest(".focus-top, .doc-focus-bar, .of-talk"));
        if (!idle || e.nativeEvent.isComposing) return;
        if (e.key === "Escape" && !menuEsc.current) back();
        if ((e.metaKey || e.ctrlKey) && e.code === "KeyZ") {
          e.preventDefault();
          officeHandle(`${itemId}:full`)?.undo?.(e.shiftKey);
        }
      }}
      onContextMenu={(e) => !(e.target as Element).closest("textarea, .ProseMirror") && e.preventDefault()}
    >
      {plan ? (
      <div className="focus-top pl-top">
        <b>
          <Icon name="template" size={16} />
          正在編輯主題和版面
        </b>
        <span>{plan === "theme" ? "改了之後，整份簡報會跟著變" : "改了之後，用這個版面的投影片會跟著變"}</span>
        <span className="grow" />
        {doc.unsaved && (
          <Tip label={doc.unsaved}>
            <span className="of-warn of-warn-full">!</span>
          </Tip>
        )}
        <button className="btn primary small" onClick={back}>完成</button>
      </div>
      ) : (
      <div className="focus-top">
        <Tip label="返回" shortcut="Esc">
          <button className="focus-back" onClick={onClose}>
            <Icon name="chevL" size={16} />
            <span>返回 {backLabel}</span>
          </button>
        </Tip>
        <Tip label={word ? (panel ? "收起大綱" : "大綱") : panel ? "收起縮圖" : "縮圖"} shortcut="⌘⇧O">
          <button className={`doc-outline-btn${panel ? " on" : ""}`} aria-label={word ? "大綱" : "縮圖"} aria-pressed={panel} onClick={toggle}>
            <Icon name="list" size={18} />
          </button>
        </Tip>
        <span className="grow" />
        {other && <span className="doc-focus-words of-other">{other}正在編輯</span>}
        {doc.unsaved && (
          <Tip label={doc.unsaved}>
            <span className="of-warn of-warn-full">!</span>
          </Tip>
        )}
        <span className="doc-focus-words">{info}</span>
        {!word && (
          <span className="of-play">
            <Tip label="播放">
              <button className="icon-btn" aria-label="播放" disabled={!doc.file} onClick={() => setPlay({})}>
                <Icon name="play" size={16} />
              </button>
            </Tip>
            <Popover align="right" button={(open, flip) => <button className={`of-play-more${open ? " on" : ""}`} aria-label="播放選項" aria-expanded={open} disabled={!doc.file} onClick={flip}><Icon name="chevD" size={12} /></button>}>
              {(close) => (
                <div className="menu-list">
                  <button onClick={() => (close(), setPlay({}))}>從這張播放</button>
                  <button onClick={() => (close(), setPlay({ start: true }))}>從頭播放</button>
                  <button onClick={() => (close(), talk())}>用講者畫面播放</button>
                </div>
              )}
            </Popover>
          </span>
        )}
        <MoreMenu
          title={`${name}選項`}
          items={[
            ...(word ? [{ label: "註解與修訂", icon: "comment" as const, onSelect: () => openSide(`${itemId}:full`) }] : []),
            ...(!word && on ? [{ label: "編輯主題和版面", icon: "template" as const, onSelect: () => officeHandle(`${itemId}:full`)?.plan?.(true) }] : []),
            { label: "歷史", icon: "clock", onSelect: () => (doc.flush(), setHist(true)) },
            { label: "在媒體庫中顯示", icon: "image", onSelect: () => showMedia(media.id) },
            { label: "下載", icon: "download", onSelect: () => void doc.flush().then(() => mediaHub()?.download(media.id)) },
            ...(store.readOnly ? [] : [{ label: "存成另一份", icon: "copy" as const, onSelect: () => void copy() }]),
            ...(store.readOnly || loose ? [] : [{ label: "從白板移除", icon: "trash" as const, danger: true, sep: true, onSelect: () => canvas.current?.removeItems([itemId]) }]),
          ]}
        />
      </div>
      )}
      <div className="doc-focus-body">
        {wordDoc.file ? (
          <WordView key={keyOf(wordDoc.file)} {...common} doc={wordDoc} file={wordDoc.file} full={{ at: pos.current, outline: panel, onWords: (n) => setInfo(`${n.toLocaleString()} 字`), onPage: page }} />
        ) : slideDoc.file ? (
          <SlidesView
            key={keyOf(slideDoc.file)}
            {...common}
            doc={slideDoc}
            file={slideDoc.file}
            width={0}
            play={play}
            onPlay={() => setPlay({})}
            onPlayed={() => (setPlay(null), root.current?.querySelector<HTMLElement>(".sl-full")?.focus())}
            full={{ at: pos.current?.page, thumbs: panel, onAt: (i, n) => (setInfo(`第 ${i + 1} 張，共 ${n} 張`), page({ ch: 0, page: i })), onPlan: setPlan }}
          />
        ) : (
          <State problem={doc.problem} media={media} />
        )}
      </div>
      {on && <div className="doc-focus-bar"><OfficeBar itemId={`${itemId}:full`} /></div>}
      <span className="focus-esc">{plan ? "Esc 完成" : "Esc 返回"}</span>
      {hist && createPortal(<History media={media} onClose={() => setHist(false)} />, document.body)}
    </div>
  );
}
const nothing = () => {};
