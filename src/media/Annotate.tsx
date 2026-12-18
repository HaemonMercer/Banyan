// 標註的畫面（spec「標註（Annotation）」，設計圖 104～104h）：頁面上的標註層、標註工具列、標註卡片的小視窗、右欄的標註清單。
// 每一則標註就是一張卡片（spec「標註就是卡片」）：小視窗編輯的就是卡片內文。這一批只接 PDF 閱讀器；資料在 store/annotations.ts。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Store } from "../store/doc";
import { ANNO_COLORS, COLOR_NAME, annoCount, annoPlace, annotationsOf, type AnnoColor, type Annotation, type PdfAnchor, type PdfRect } from "../store/annotations";
import { Icon } from "../ui/Icon";
import { MoreMenu, type MenuItem } from "../ui/Menu";
import { formatTime } from "../ui/app-state";
import { RichEditor, RichView } from "../editor/RichEditor";
import * as A from "../store/actions";
import { mediaHub, useMedia } from "./hub";
import "./annotate.css";

// ---------- 資料 ----------

/** 這份媒體的標註，內容沒變就是同一個陣列 */
export function useAnnotations(store: Store, media: string): Annotation[] {
  const cache = useRef<{ key: string; list: Annotation[] } | null>(null);
  return useSyncExternalStore(store.subscribe, () => {
    const list = annotationsOf(store, media);
    const key = JSON.stringify(list);
    if (cache.current?.key !== key) cache.current = { key, list };
    return cache.current.list;
  });
}

/** 自己的使用者 id（本機工作區是空字串）與成員名字 */
export const me = () => mediaHub()?.sync?.userId ?? "";
export const authorName = (id: string) => (!id || id === me() ? "我" : (mediaHub()?.sync?.members.get(id)?.name ?? "以前的成員"));

const LAST_COLOR = "banyan.annoColor";
export const lastColor = (): AnnoColor => {
  const c = localStorage.getItem(LAST_COLOR) as AnnoColor | null;
  return c && (ANNO_COLORS as readonly string[]).includes(c) ? c : "yellow";
};
export const rememberColor = (c: AnnoColor) => localStorage.setItem(LAST_COLOR, c);

// ---------- 選字 → 位置 ----------

/** 選取範圍換成頁面座標（縮放 1 倍）；同一行的幾塊合成一塊。不在 PDF 的字上回傳 null */
export function selectionAnchor(root: HTMLElement, scale: number): { anchor: PdfAnchor; quote: string; box: DOMRect } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const quote = sel.toString().replace(/\s+/g, " ").trim();
  if (!quote) return null;
  const pages = [...root.querySelectorAll<HTMLElement>(".pdf-pg")].map((el) => ({ el, b: el.getBoundingClientRect(), p: Number(el.dataset.page) }));
  const raw: PdfRect[] = [];
  for (const r of range.getClientRects()) {
    if (r.width < 1 || r.height < 1 || r.height / scale > 60) continue;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const pg = pages.find(({ b }) => cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom);
    if (!pg) continue;
    raw.push({ p: pg.p, x: (r.left - pg.b.left) / scale, y: (r.top - pg.b.top) / scale, w: r.width / scale, h: r.height / scale });
  }
  const rects = mergeRects(raw);
  if (!rects.length) return null;
  // 前後文：從這一頁的文字層開頭到選取開始的最後 32 個字、選取結束到這一頁文字層結尾的前 32 個字
  const layerOf = (n: Node) => (n instanceof Element ? n : n.parentElement)?.closest(".textLayer");
  const around = (start: boolean) => {
    const layer = layerOf(start ? range.startContainer : range.endContainer);
    if (!layer) return "";
    const r = document.createRange();
    r.selectNodeContents(layer);
    if (start) r.setEnd(range.startContainer, range.startOffset);
    else r.setStart(range.endContainer, range.endOffset);
    const t = r.toString().replace(/\s+/g, " ");
    return start ? t.slice(-32) : t.slice(0, 32);
  };
  return { anchor: { page: rects[0].p, rects, text: { exact: quote, prefix: around(true), suffix: around(false) } }, quote, box: range.getBoundingClientRect() };
}

/** 同一頁、同一行（上下重疊一半以上）、左右相接的幾塊合成一塊 */
export function mergeRects(rects: PdfRect[]): PdfRect[] {
  const list = [...rects].sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x);
  const out: PdfRect[] = [];
  for (const r of list) {
    const last = out.find((o) => {
      if (o.p !== r.p) return false;
      const overlap = Math.min(o.y + o.h, r.y + r.h) - Math.max(o.y, r.y);
      return overlap > Math.min(o.h, r.h) * 0.5 && r.x <= o.x + o.w + 4 && r.x + r.w >= o.x - 4;
    });
    if (!last) {
      out.push({ ...r });
      continue;
    }
    const x = Math.min(last.x, r.x);
    const y = Math.min(last.y, r.y);
    last.w = Math.max(last.x + last.w, r.x + r.w) - x;
    last.h = Math.max(last.y + last.h, r.y + r.h) - y;
    last.x = x;
    last.y = y;
  }
  return out.sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x);
}

/** 點的位置（頁面座標）在不在這則標註上 */
export function hitAnno(a: Annotation, page: number, x: number, y: number): boolean {
  return a.anchor.rects.some((r) => r.p === page && x >= r.x - 2 && x <= r.x + Math.max(r.w, 18) + 2 && y >= r.y - 2 && y <= r.y + Math.max(r.h, 18) + 2);
}

/** 把頁面畫布上的一塊裁成 PNG（區域的截圖） */
export async function cropPage(canvas: HTMLCanvasElement, cssW: number, r: PdfRect, scale: number): Promise<Blob | null> {
  const k = (canvas.width / cssW) * scale;
  const w = Math.max(1, Math.round(r.w * k));
  const h = Math.max(1, Math.round(r.h * k));
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(canvas, Math.round(r.x * k), Math.round(r.y * k), w, h, 0, 0, w, h);
  return new Promise((res) => out.toBlob((b) => res(b), "image/png"));
}

// ---------- 頁面上的標註層 ----------

export function AnnoLayer({ list, page, scale, selected, flash, onPick }: { list: Annotation[]; page: number; scale: number; selected: string | null; flash: string | null; onPick(a: Annotation, el: HTMLElement): void }) {
  const here = list.filter((a) => a.anchor.rects.some((r) => r.p === page));
  if (!here.length) return null;
  return (
    <>
      <div className="anno-layer">
        {here.map((a) =>
          a.anchor.rects
            .filter((r) => r.p === page && a.kind !== "note")
            .map((r, i) => (
              <div
                key={`${a.id}-${i}`}
                data-anno={a.id}
                className={`anno-mark ${a.kind} c-${a.color}${a.id === selected ? " sel" : ""}${a.id === flash ? " flash" : ""}`}
                style={{ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale }}
              />
            )),
        )}
      </div>
      <div className="anno-pins">
        {here.map((a) => {
          const rs = a.anchor.rects.filter((r) => r.p === page);
          if (a.kind === "note") {
            const r = rs[0];
            return (
              <button
                key={a.id}
                data-anno={a.id}
                className={`anno-pin c-${a.color}${a.id === selected ? " sel" : ""}${a.id === flash ? " flash" : ""}`}
                style={{ left: r.x * scale, top: r.y * scale }}
                title={a.note || "附註"}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => onPick(a, e.currentTarget)}
              >
                <Icon name="pencil" size={12} />
              </button>
            );
          }
          // 有附註的螢光：結尾一個小對話泡泡
          if (!a.note || a.kind === "area") return null;
          const last = rs[rs.length - 1];
          if (!last || last.p !== a.anchor.rects[a.anchor.rects.length - 1].p) return null;
          return (
            <button
              key={a.id}
              data-anno={a.id}
              className={`anno-bubble c-${a.color}`}
              style={{ left: (last.x + last.w) * scale + 2, top: last.y * scale - 4 }}
              title={a.note}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => onPick(a, e.currentTarget)}
            >
              <Icon name="comment" size={11} />
            </button>
          );
        })}
      </div>
    </>
  );
}

// ---------- 標註工具列 ----------

export interface ToolbarActions {
  color?(c: AnnoColor): void;
  underline?(): void;
  note?(): void;
  /** ✦ 想法：把這張卡片加上或拿掉想法標籤 */
  idea?: { on: boolean; toggle(): void };
  copy?(): void;
  /** 已經有的標註才有 */
  lock?: { on: boolean; toggle(): void };
  remove?(): void;
}

export function AnnoToolbar({ at, current, kind, acts }: { at: { x: number; y: number }; current?: AnnoColor; kind?: Annotation["kind"]; acts: ToolbarActions }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(at.x);
  // 不超出左右邊
  useEffect(() => {
    const el = ref.current;
    const box = el?.offsetParent as HTMLElement | null;
    if (!el || !box) return;
    setLeft(Math.max(8, Math.min(at.x - el.offsetWidth / 2, box.clientWidth - el.offsetWidth - 8)));
  }, [at.x]);
  return (
    <div className="anno-tools" ref={ref} style={{ left, top: at.y }} onPointerDown={(e) => (e.preventDefault(), e.stopPropagation())} role="toolbar" aria-label="標註">
      {acts.color && (
        <>
          {ANNO_COLORS.map((c) => (
            <button key={c} className={`anno-dot c-${c}${current === c && kind !== "underline" ? " on" : ""}`} title={`${COLOR_NAME[c]}色螢光`} aria-label={`${COLOR_NAME[c]}色螢光`} onClick={() => acts.color!(c)} />
          ))}
          <span className="anno-sep" />
        </>
      )}
      {acts.underline && (
        <button className={`anno-tool u${kind === "underline" ? " on" : ""}`} title="底線" aria-label="底線" onClick={acts.underline}>
          U
        </button>
      )}
      {acts.note && (
        <button className="anno-tool" title="附註（N）" aria-label="附註" onClick={acts.note}>
          <Icon name="comment" size={15} />
        </button>
      )}
      {acts.idea && (
        <button className={`anno-tool idea${acts.idea.on ? " on" : ""}`} title={acts.idea.on ? "拿掉想法標籤" : "標成想法"} aria-label="想法" aria-pressed={acts.idea.on} onClick={acts.idea.toggle}>
          <Icon name="idea" size={14} />
          想法
        </button>
      )}
      {acts.copy && (
        <button className="anno-tool" title="複製" aria-label="複製" onClick={acts.copy}>
          <Icon name="copy" size={15} />
        </button>
      )}
      {(acts.lock || acts.remove) && <span className="anno-sep" />}
      {acts.lock && (
        <button className={`anno-tool lock${acts.lock.on ? " on" : ""}`} title={acts.lock.on ? "只有我看得到（按了改成公開）" : "改成只有我看得到"} aria-label="只有我" aria-pressed={acts.lock.on} onClick={acts.lock.toggle}>
          <Icon name="lock" size={14} />
        </button>
      )}
      {acts.remove && (
        <button className="anno-tool" title="刪除標註（⌫）" aria-label="刪除標註" onClick={acts.remove}>
          <Icon name="trash" size={15} />
        </button>
      )}
    </div>
  );
}

// ---------- 標註卡片的小視窗（附註框） ----------

/** 這則標註的卡片：直接編輯卡片內文（spec「附註框」，設計圖 104h） */
export function CardPop({ at, anno, store, editable, lock, onOpen, onClose }: { at: { x: number; y: number }; anno: Annotation; store: Store; editable: boolean; lock?: { on: boolean; toggle(): void }; onOpen(): void; onClose(): void }) {
  const body = A.cardBody(store, anno.id);
  return (
    <div className="anno-note-pop" style={{ left: at.x, top: at.y }} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
      <div className="anno-note-head">
        <span className="anno-avatar">{authorName(anno.author).slice(0, 1)}</span>
        <span className="anno-note-who">
          {authorName(anno.author)}・{formatTime(anno.updated || anno.created)}
        </span>
        <span className="grow" />
        {lock && (
          <button className={`anno-lock-chip${lock.on ? " on" : ""}`} onClick={lock.toggle} aria-pressed={lock.on}>
            <Icon name="lock" size={12} />
            只有我
            <span className="anno-switch" />
          </button>
        )}
        <button className="anno-open" onClick={onOpen} title="在右欄打開這張卡片">
          ↗ 打開卡片
        </button>
        <button className="icon-btn anno-close" aria-label="關閉" title="關閉（Esc）" onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
      {body &&
        (editable ? (
          <RichEditor key={anno.id} docId={anno.id} fragment={body} className="anno-note-editor panel-text" autoFocus placeholder="寫下附註…" onChange={() => A.touchCard(store, anno.id)} />
        ) : (
          <div className="anno-note-read">{anno.note ? <RichView fragment={body} className="card-body" /> : "（沒有附註）"}</div>
        ))}
      <div className="anno-note-foot">{editable ? "卡片內文・隨打隨存・Esc 關掉" : "別人的標註，只能看"}</div>
    </div>
  );
}

// ---------- 標註清單（右欄） ----------

type Filter = "all" | "mine" | "noted" | "idea" | AnnoColor;

export function AnnoPanel({
  list,
  selected,
  place,
  thumbOf,
  canEdit,
  onJump,
  menuOf,
  onOpen,
  extraMenu,
  children,
}: {
  list: Annotation[];
  selected: string | null;
  place(a: Annotation): string;
  thumbOf?(a: Annotation): ReactNode;
  canEdit(a: Annotation): boolean;
  onJump(a: Annotation): void;
  menuOf(a: Annotation): MenuItem[];
  /** 在右欄打開這則的卡片 */
  onOpen(a: Annotation): void;
  extraMenu: MenuItem[];
  children?: ReactNode;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return list.filter((a) => {
      if (needle && !`${a.quote}\n${a.note}`.toLowerCase().includes(needle)) return false;
      if (filter === "mine") return a.private || a.author === me() || !a.author;
      if (filter === "noted") return !!a.note;
      if (filter === "idea") return !!a.idea;
      if (filter !== "all") return a.color === filter;
      return true;
    });
  }, [list, q, filter]);
  // 選到的那一則捲到看得到
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) box.current?.querySelector(`[data-item="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  let group = "";
  const chip = (f: Filter, label: ReactNode) => (
    <button className={`anno-chip${filter === f ? " on" : ""}`} onClick={() => setFilter(filter === f && f !== "all" ? "all" : f)}>
      {label}
    </button>
  );
  return (
    <aside className="anno-panel" aria-label="標註清單">
      <div className="anno-panel-head">
        <span className="anno-panel-title">標註</span>
        <span className="pdf-dim">{list.length}</span>
        <span className="grow" />
        <MoreMenu title="標註選項" items={extraMenu} />
      </div>
      {children}
      <div className="anno-search">
        <Icon name="search" size={13} />
        <input value={q} placeholder="搜尋原文與附註" aria-label="搜尋標註" onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="anno-chips">
        {chip("all", "全部")}
        {chip("mine", "我的")}
        {chip("noted", "有附註")}
        {chip(
          "idea",
          <>
            <Icon name="idea" size={12} />
            想法
          </>,
        )}
        <span className="anno-chip-dots">
          {ANNO_COLORS.map((c) => (
            <button key={c} className={`anno-dot small c-${c}${filter === c ? " on" : ""}`} title={`只看${COLOR_NAME[c]}色`} aria-label={`只看${COLOR_NAME[c]}色`} onClick={() => setFilter(filter === c ? "all" : c)} />
          ))}
        </span>
      </div>
      <div className="anno-list" ref={box}>
        {!list.length && <div className="anno-empty">選一段字，或按「框選」框一塊，就會出現在這裡</div>}
        {list.length > 0 && !shown.length && <div className="anno-empty">沒有符合的標註</div>}
        {shown.map((a) => {
          const g = place(a);
          const head = g !== group;
          group = g;
          return (
            <div key={a.id}>
              {head && <div className="anno-group">{g}</div>}
              <div
                className={`anno-item c-${a.color}${a.id === selected ? " sel" : ""}`}
                data-item={a.id}
                role="button"
                tabIndex={0}
                onClick={() => onJump(a)}
                onKeyDown={(e) => e.key === "Enter" && onJump(a)}
              >
                {a.kind === "area" ? (
                  <div className="anno-item-shot">
                    {thumbOf?.(a)}
                    <span className="anno-item-q dim">區域</span>
                  </div>
                ) : (
                  a.quote && (
                    <div className={`anno-item-q${a.kind === "underline" ? " u" : ""}`}>
                      {a.private && <Icon name="lock" size={11} />}
                      {a.quote}
                    </div>
                  )
                )}
                {a.note && (
                  <div className="anno-item-note">
                    {a.kind === "note" && <Icon name="pencil" size={12} />}
                    {a.private && a.kind === "note" && <Icon name="lock" size={11} />}
                    {a.note}
                  </div>
                )}
                <div className="anno-item-meta">
                  {[place(a), a.private ? "只有我" : authorName(a.author) === "我" ? null : authorName(a.author), formatTime(a.updated || a.created)].filter(Boolean).join("・")}
                </div>
                {a.idea && (
                  <span className="anno-item-idea" title="想法" aria-label="想法">
                    <Icon name="idea" size={13} />
                  </span>
                )}
                <button className="anno-item-open" title="打開卡片" aria-label="打開卡片" onClick={(e) => (e.stopPropagation(), onOpen(a))}>
                  ↗
                </button>
                <div className="anno-item-more" onClick={(e) => e.stopPropagation()}>
                  <MoreMenu title="這則標註" items={menuOf(a).filter((it) => canEdit(a) || !EDIT_ONLY.has(it.label))} />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

/** 別人的標註看不到的選單項目 */
export const EDIT_ONLY = new Set(["改成只有我", "改成公開", "標成想法", "拿掉想法標籤", "刪除", ...ANNO_COLORS.map((c) => `換成${COLOR_NAME[c]}色`)]);

/** 區域的截圖縮圖 */
export function ShotThumb({ id }: { id: string | undefined }) {
  const v = useMedia(id, true);
  return <span className="anno-shot">{v.url ? <img src={v.url} alt="" /> : null}</span>;
}

/** 標註的位置文字（之後別的檔案種類換這裡） */
export const placeOf = (a: Annotation) => annoPlace(a);

// ---------- 白板上的物件：標註數 ----------

/** 「✎ 12」：點了打開檔案並顯示標註清單；沒有標註不顯示 */
export function AnnoCount({ media, onOpen }: { media: string; onOpen(): void }) {
  const store = mediaHub()?.store;
  const n = useSyncExternalStore(
    (l) => store?.subscribe(l) ?? (() => {}),
    () => (store ? annoCount(store, media) : 0),
  );
  if (!n) return null;
  return (
    <button
      className="anno-count anno-scope"
      title={`${n} 則標註`}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        localStorage.setItem("banyan.annoPanel", "1");
        onOpen();
      }}
    >
      <Icon name="pencil" size={11} />
      {n}
    </button>
  );
}
