// 資料庫用的浮動選單：畫在畫面最上層（不在 .world 裡，不跟著縮放）。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../Icon";

export type At = { x: number; y: number } | DOMRect;

/** 點外面、Esc、在外面捲動都會關掉 */
/** side：放在 at 的旁邊（子選單），左邊放不下時放右邊，反過來也一樣 */
export function Pop({ at, onClose, children, className, alignRight, side }: { at: At; onClose(): void; children: ReactNode; className?: string; alignRight?: boolean; side?: "left" | "right" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: at.x, y: at.y });
  useLayoutEffect(() => {
    const el = ref.current!;
    const place = () => {
      const { offsetWidth: w, offsetHeight: h } = el;
      const box = "width" in at ? at : null;
      if (box && side) {
        const left = box.left - w - 4;
        const right = box.right + 4;
        const sx = side === "left" ? (left >= 8 ? left : right) : right + w <= innerWidth - 8 ? right : left;
        const next = { x: Math.max(8, Math.min(sx, innerWidth - w - 8)), y: Math.max(8, Math.min(box.top, innerHeight - h - 8)) };
        setPos((p) => (p.x === next.x && p.y === next.y ? p : next));
        return;
      }
      const x = box ? (alignRight ? box.right - w : box.left) : at.x;
      const below = box ? box.bottom + 4 : at.y;
      const y = below + h > innerHeight - 8 && box && box.top - h - 4 > 8 ? box.top - h - 4 : below;
      const next = { x: Math.max(8, Math.min(x, innerWidth - w - 8)), y: Math.max(8, Math.min(y, innerHeight - h - 8)) };
      setPos((p) => (p.x === next.x && p.y === next.y ? p : next));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [at, alignRight, side]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // 從這個選單打開的選單（例如篩選裡的日期選單）畫在後面；點它、在它上面按 Esc 都不算外面
    const above = (el: Element | null) => !!el && el !== ref.current && !!(ref.current!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const top = () => {
      const all = document.querySelectorAll(".db-pop");
      return !above(all[all.length - 1] ?? null);
    };
    const outside = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      if (above((e.target as Element).closest?.(".db-pop") ?? null)) return;
      // 正在打的字先存起來
      const a = document.activeElement as HTMLElement | null;
      if (a && ref.current?.contains(a)) a.blur();
      close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !top()) return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", outside, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", outside, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  // React 的事件會往上傳到畫布，全部擋下來；Delete 之類的按鍵也不要讓畫布收到
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div
      ref={ref}
      className={`db-pop${className ? ` ${className}` : ""}`}
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onMouseDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      onDragOver={stop}
      onDrop={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function Row(p: { icon?: IconName; label: ReactNode; note?: string; on?: boolean; active?: boolean; danger?: boolean; disabled?: boolean; onClick(): void }) {
  return (
    <button className={`db-row${p.danger ? " danger" : ""}${p.active ? " active" : ""}`} disabled={p.disabled} onClick={p.onClick}>
      {p.icon && <Icon name={p.icon} size={16} />}
      <span className="db-row-label">{p.label}</span>
      {p.note && <span className="db-row-note">{p.note}</span>}
      {p.on && <Icon name="check" size={16} className="db-row-on" />}
    </button>
  );
}

export const Sep = () => <div className="menu-sep" />;

/** 一串可以拖曳換順序的東西；onMove 是從第幾個搬到第幾個 */
export function useReorder(kind: string, onMove: (from: number, to: number) => void) {
  const from = useRef<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  return (i: number) => ({
    draggable: true,
    "data-over": over === i && from.current !== null && from.current !== i ? (from.current < i ? "after" : "before") : undefined,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.setData(`application/x-banyan-${kind}`, String(i));
      e.dataTransfer.effectAllowed = "move";
      from.current = i;
    },
    onDragOver: (e: React.DragEvent) => {
      if (from.current === null) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(i);
    },
    onDrop: (e: React.DragEvent) => {
      if (from.current === null) return;
      e.preventDefault();
      e.stopPropagation();
      if (from.current !== i) onMove(from.current, i);
      from.current = null;
      setOver(null);
    },
    onDragEnd: () => {
      from.current = null;
      setOver(null);
    },
  });
}

export const move = <T,>(list: T[], from: number, to: number): T[] => {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
};
