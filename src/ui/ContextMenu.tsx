// 白板物件的右鍵選單（spec「Floating Bar 只放樣式」）：打開、進入、改名、對齊與平均分布、從白板移除。
import { officeKind } from "../store/media";
import { isValidElement, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import * as A from "../store/actions";
import { isBox, type BoxItem, type Item, type Rect } from "../store/model";
import type { Store } from "../store/doc";
import { Icon, type IconName } from "./Icon";

export interface CtxItem {
  label: string;
  icon?: IconName | ReactElement;
  shortcut?: string;
  danger?: boolean;
  /** 這一項前面畫一條分隔線 */
  sep?: boolean;
  disabled?: boolean;
  /** 下一層：滑過或點了打開 */
  sub?: CtxItem[];
  /** 滑過、離開 */
  onHover?(on: boolean): void;
  /** 有下一層的不用 */
  onSelect?(): void;
}

const DECK_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 5h18M5 5v10h14V5M12 15v3M8.5 20.5L12 18l3.5 2.5" />
  </svg>
);

type Align = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
export const ALIGNS: { how: Align; label: string; icon: IconName }[] = [
  { how: "left", label: "靠左對齊", icon: "alignLeft" },
  { how: "hcenter", label: "水平置中", icon: "alignHCenter" },
  { how: "right", label: "靠右對齊", icon: "alignRight" },
  { how: "top", label: "靠上對齊", icon: "alignTop" },
  { how: "vcenter", label: "垂直置中", icon: "alignVCenter" },
  { how: "bottom", label: "靠下對齊", icon: "alignBottom" },
];

type Placed = { b: BoxItem; r: Rect };

export function alignItems(store: Store, boardId: string, rs: Placed[], how: Align) {
  const x1 = Math.min(...rs.map(({ r }) => r.x));
  const y1 = Math.min(...rs.map(({ r }) => r.y));
  const x2 = Math.max(...rs.map(({ r }) => r.x + r.w));
  const y2 = Math.max(...rs.map(({ r }) => r.y + r.h));
  const at = (r: Rect): Partial<BoxItem> =>
    ({
      left: { x: x1 },
      hcenter: { x: (x1 + x2) / 2 - r.w / 2 },
      right: { x: x2 - r.w },
      top: { y: y1 },
      vcenter: { y: (y1 + y2) / 2 - r.h / 2 },
      bottom: { y: y2 - r.h },
    })[how];
  store.undo.stopCapturing();
  A.updateItems(store, boardId, Object.fromEntries(rs.map(({ b, r }) => [b.id, at(r)])));
}

export function distributeItems(store: Store, boardId: string, list: Placed[], axis: "x" | "y") {
  const size = axis === "x" ? "w" : "h";
  const rs = [...list].sort((a, b) => a.r[axis] - b.r[axis]);
  const first = rs[0].r[axis];
  const last = rs[rs.length - 1].r[axis] + rs[rs.length - 1].r[size];
  const total = rs.reduce((n, { r }) => n + r[size], 0);
  const gap = (last - first - total) / (rs.length - 1);
  let pos = first;
  const patches: Record<string, Partial<Item>> = {};
  for (const { b, r } of rs) {
    patches[b.id] = { [axis]: pos };
    pos += r[size] + gap;
  }
  store.undo.stopCapturing();
  A.updateItems(store, boardId, patches);
}

/** 依選取的物件組出右鍵選單的項目 */
export function itemMenu(opts: {
  store: Store;
  boardId: string;
  picked: Item[];
  rectOf(id: string): Rect;
  open(cardId: string): void;
  /** 文獻：打開文獻庫並打開這一篇 */
  showInRefs?(cardId: string): void;
  enter(boardId: string): void;
  rename(id: string): void;
  remove(): void;
  /** 永久刪除選取裡的卡片 */
  deleteCards(): void;
  /** 別人的卡片複製成自己的 */
  copyCards?(ids: string[]): void;
  /** 選的東西可以寫成文件時才有 */
  writeUp?(): void;
  /** 選取裡有卡片時才有 */
  makeDeck?(): void;
  /** 用區塊包住選取的物件 */
  wrap(): void;
  /** 心智圖的下層：位置是排出來的，不能對齊 */
  isFixed(id: string): boolean;
  /** 文字節點轉成卡片 */
  toCard(id: string): void;
  /** 只選一個區塊、裡面有東西時才有 */
  removeWithContents?(): void;
  setCollapsed(ids: string[], collapsed: boolean): void;
  autoHeight(ids: string[]): void;
  /** 選的東西可以畫成圖片時才有（只選連線時沒有） */
  copyImage?(): void;
  /** 文件的章節：摺疊全部、展開全部（有可以做的才有） */
  chapters?: { fold?(): void; unfold?(): void };
  /** 文件：全螢幕打開 */
  openDoc?(itemId: string): void;
  /** 文件：歷史、存成模板（文件的 id） */
  docHistory?(docId: string): void;
  saveDoc?(docId: string): void;
  /** 圖片：在媒體庫中顯示、下載 */
  showInMedia?(mediaId: string): void;
  downloadMedia?(mediaId: string): void;
  /** 網頁書籤、嵌入影片：網址（有才顯示「用瀏覽器開啟」「複製網址」） */
  mediaUrl?(mediaId: string): string | undefined;
  /** Word、PowerPoint：播放、註解與修訂、歷史、存成另一份 */
  office?: { full(): void; play?(): void; notes?(): void; history?(): void; copy(): void };
  openUrl?(url: string): void;
}): CtxItem[] {
  const { store, boardId, picked } = opts;
  const single = picked.length === 1 ? picked[0] : null;
  const out: CtxItem[] = [];
  if (opts.office) out.push({ label: "全螢幕", icon: "expand", shortcut: "⌘↵", onSelect: opts.office.full });
  if (opts.office?.play) out.push({ label: "播放", icon: "play", onSelect: opts.office.play });
  if (opts.office?.notes) out.push({ label: "註解與修訂", icon: "comment", onSelect: opts.office.notes });
  if (opts.office?.history) out.push({ label: "歷史", icon: "clock", onSelect: opts.office.history });
  if (single?.type === "image") {
    if (opts.showInMedia) out.push({ label: "在媒體庫中顯示", icon: "image", onSelect: () => opts.showInMedia!(single.media) });
    const url = opts.mediaUrl?.(single.media);
    if (url) {
      if (opts.openUrl) out.push({ label: "用瀏覽器開啟", icon: "external", onSelect: () => opts.openUrl!(url) });
      out.push({ label: "複製網址", icon: "link", onSelect: () => void navigator.clipboard.writeText(url) });
    } else if (opts.downloadMedia) out.push({ label: "下載", icon: "download", onSelect: () => opts.downloadMedia!(single.media) });
  }
  if (opts.office) out.push({ label: "存成另一份", icon: "copy", onSelect: opts.office.copy });
  if (single?.type === "card") out.push({ label: "打開", icon: "expand", shortcut: "⌘↵", onSelect: () => opts.open(single.cardId) });
  if (single?.type === "card" && opts.showInRefs && store.getSnapshot().cards[single.cardId]?.ref)
    out.push({ label: "在文獻庫顯示", icon: "ref", onSelect: () => opts.showInRefs!(single.cardId) });
  if (single?.type === "doc" && opts.openDoc) out.push({ label: "全螢幕", icon: "expand", shortcut: "⌘↵", onSelect: () => opts.openDoc!(single.id) });
  if (single?.type === "doc" && opts.docHistory) out.push({ label: "歷史", icon: "clock", onSelect: () => opts.docHistory!(single.docId) });
  if (single?.type === "doc" && opts.saveDoc) out.push({ label: "存成模板", icon: "template", onSelect: () => opts.saveDoc!(single.docId) });
  if (single?.type === "board") out.push({ label: "進入", icon: "enter", onSelect: () => opts.enter(single.boardId) });
  if (single?.type === "section") out.push({ label: "改名", icon: "pencil", onSelect: () => opts.rename(single.id) });
  if (single?.type === "node") out.push({ label: "轉成卡片", icon: "card", onSelect: () => opts.toCard(single.id) });
  if (opts.chapters?.fold) out.push({ label: "摺疊全部章節", icon: "chevD", onSelect: opts.chapters.fold });
  if (opts.chapters?.unfold) out.push({ label: "展開全部章節", icon: "chevR", onSelect: opts.chapters.unfold });
  if (opts.writeUp) out.push({ label: "寫成文件", icon: "doc", onSelect: opts.writeUp });
  if (opts.makeDeck) out.push({ label: "做成簡報", icon: DECK_ICON, onSelect: opts.makeDeck });
  if (picked.some(isBox) && (single?.type !== "image" || opts.office)) out.push({ label: "建立區塊", icon: "section", onSelect: opts.wrap });
  const cards = picked.filter((i) => i.type === "card" || i.type === "doc" || (i.type === "image" && !!officeKind(store.getSnapshot().media[i.media])));
  if (cards.length) {
    const allCollapsed = cards.every((c) => (c.type === "image" ? c.collapsed !== false : (c.type === "card" || c.type === "doc") && c.collapsed));
    const ids = cards.map((c) => c.id);
    out.push(
      allCollapsed
        ? { label: "展開", icon: "chevR", onSelect: () => opts.setCollapsed(ids, false) }
        : { label: "摺疊", icon: "chevD", onSelect: () => opts.setCollapsed(ids, true) },
    );
  }
  // 想法標籤（spec「文獻庫與想法」）：卡片全部是想法時是「不是想法」
  // 文獻不能是想法（spec 待確認 9）
  const cardIds = [...new Set(picked.flatMap((i) => (i.type === "card" ? [i.cardId] : [])))].filter((id) => !store.getSnapshot().cards[id]?.ref);
  if (cardIds.length && !store.readOnly) {
    const all = cardIds.every((id) => store.getSnapshot().cards[id]?.idea);
    out.push({
      label: all ? "不是想法" : "標成想法",
      icon: "idea",
      onSelect: () => {
        store.undo.stopCapturing();
        A.setIdea(store, cardIds, !all);
        store.undo.stopCapturing();
      },
    });
  }
  const fixed = picked.filter((i) => (i.type === "card" && !i.collapsed && i.h !== null) || (i.type === "text" && i.h !== null));
  if (fixed.length) out.push({ label: "高度自動", icon: "height", onSelect: () => opts.autoHeight(fixed.map((i) => i.id)) });
  if (opts.copyImage) out.push({ label: "複製成圖片", icon: "image", shortcut: "⇧⌘C", onSelect: opts.copyImage });
  const boxes = picked.filter(isBox).filter((b) => !opts.isFixed(b.id));
  if (boxes.length >= 2) {
    const placed = () => boxes.map((b) => ({ b, r: opts.rectOf(b.id) }));
    ALIGNS.forEach((a, i) =>
      out.push({ label: a.label, icon: a.icon, sep: i === 0 && out.length > 0, onSelect: () => alignItems(store, boardId, placed(), a.how) }),
    );
    if (boxes.length >= 3) {
      out.push({ label: "水平平均分布", icon: "distH", sep: true, onSelect: () => distributeItems(store, boardId, placed(), "x") });
      out.push({ label: "垂直平均分布", icon: "distV", onSelect: () => distributeItems(store, boardId, placed(), "y") });
    }
  }
  // 別人的卡片（spec「權限」，設計圖 96c）：只有主人能刪除，換成「複製成自己的卡片」
  const pickedCards = [...new Set(picked.flatMap((i) => (i.type === "card" ? [i.cardId] : [])))];
  const others = pickedCards.filter((id) => store.ownerName(id));
  if (others.length && opts.copyCards) out.push({ label: others.length === 1 ? "複製成自己的卡片" : `複製 ${others.length} 張成自己的卡片`, icon: "copy", onSelect: () => opts.copyCards!(others) });
  const forever = pickedCards.length - others.length;
  if (pickedCards.length === 1 && others.length === 1) out.unshift({ label: `${store.ownerName(others[0])}的卡片`, icon: "user", disabled: true });
  // 子白板沒有「只拿掉入口」：刪除就是刪除白板（spec「刪除子白板」）
  const removeLabel =
    single?.type === "section" ? "移除區塊" : single?.type === "doc" ? "移除文件" : single?.type === "board" ? "刪除白板" : picked.some((i) => i.type === "board") ? "刪除" : "從白板移除";
  out.push({ label: removeLabel, icon: "trash", shortcut: "⌫", danger: true, sep: out.length > 0, onSelect: opts.remove });
  if (forever) out.push({ label: forever === 1 ? "永久刪除卡片" : `永久刪除 ${forever} 張卡片`, icon: "trash", shortcut: "⌘⌫", danger: true, onSelect: opts.deleteCards });
  if (opts.removeWithContents) out.push({ label: "移除區塊與內容", icon: "trash", danger: true, onSelect: opts.removeWithContents });
  return out;
}

/** 在游標位置彈出的選單；點外面、Esc、捲動畫布都會關掉 */
export function ContextMenu({
  x,
  y,
  items,
  onClose,
  alignRight,
}: {
  x: number;
  y: number;
  items: CtxItem[];
  onClose(): void;
  /** x 是選單右邊（從按鈕下方打開時用） */
  alignRight?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [open, setOpen] = useState<string | null>(null);
  // 靠近視窗邊緣時往內移，不要被切掉
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    const left = alignRight ? x - r.width : x;
    setPos({ x: Math.max(8, Math.min(left, innerWidth - r.width - 8)), y: Math.min(y, innerHeight - r.height - 8) });
  }, [x, y, alignRight]);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    window.addEventListener("wheel", onClose, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
      window.removeEventListener("wheel", onClose, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      className="menu ctx-menu"
      role="menu"
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {items.map((it) => (
        <div key={it.label} className="ctx-row" onPointerEnter={() => setOpen(it.sub && !it.disabled ? it.label : null)}>
          {it.sep && <div className="menu-sep" />}
          <Row it={it} onClose={onClose} onOpen={() => setOpen(it.label)} open={open === it.label} />
          {it.sub && open === it.label && (
            <div className={`menu ctx-sub${pos.x + 380 > innerWidth ? " flip" : ""}`} role="menu">
              {it.sub.map((k) => (
                <div key={k.label} className="ctx-row">
                  {k.sep && <div className="menu-sep" />}
                  <Row it={k} onClose={onClose} />
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Row({ it, onClose, onOpen, open }: { it: CtxItem; onClose(): void; onOpen?(): void; open?: boolean }) {
  return (
    <button
      role="menuitem"
      className={it.danger ? "danger" : ""}
      disabled={it.disabled}
      aria-haspopup={it.sub ? "menu" : undefined}
      aria-expanded={it.sub ? !!open : undefined}
      onPointerEnter={() => it.onHover?.(true)}
      onPointerLeave={() => it.onHover?.(false)}
      onClick={() => {
        if (it.sub) return onOpen?.();
        onClose();
        it.onSelect?.();
      }}
    >
      {it.icon && (isValidElement(it.icon) ? it.icon : <Icon name={it.icon as IconName} size={16} />)}
      <span className="ctx-label">{it.label}</span>
      {it.shortcut && <kbd>{it.shortcut}</kbd>}
      {it.sub && <Icon name="chevR" size={12} />}
    </button>
  );
}
