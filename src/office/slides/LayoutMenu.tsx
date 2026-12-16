// 版面的縮圖（設計圖 97）：背景和裝飾是真的，標題、內容的位置用色塊表示。
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../ui/Icon";
import { attr } from "../xml";
import { boxOf, placeholder, shapesOf, type Layout, type Master, type Slide, type SlideFile } from "./file";
import { SlideArt } from "./SlideArt";
import { background, ctxOf } from "./style";
import { contrast, type Look } from "./theme";

const SKIP = ["dt", "ftr", "sldNum"];
const TITLE = ["title", "ctrTitle"];

export const Thumb = memo(function Thumb({ file, layout, look, w: W = 132 }: { file: SlideFile; layout: Layout; look?: Look | null; w?: number }) {
  // 空的投影片：只看得到背景、母片和版面上的裝飾
  const blank: Slide = { ...file.blank(layout.part), key: `thumb:${layout.part}` };
  const bare = { ...blank, root: { ...blank.root, kids: [] } };
  const { theme, map } = layout.master;
  const hex = (theme.colors.accent1 ?? "448361").replace("#", "");
  // 主色和底色一樣時看不到色塊：改用文字的顏色
  const bg = background(bare, layout, ctxOf(layout.master, theme)).css.match(/\d+/g)?.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const main = `#${bg?.length === 6 && contrast(hex, bg) < 1.5 ? (theme.colors[map.tx1 ?? "dk1"] ?? "37352F") : hex}`;
  return (
    <span className="lm-art" style={{ width: W, height: Math.round((W * file.h) / file.w) }}>
      <span className="sl-scale" style={{ transform: `scale(${W / file.w})` }}>
        <SlideArt file={file} slide={bare} look={look} no={1} />
        {shapesOf(layout.root).map(({ id, e }) => {
          const ph = placeholder(e);
          const type = ph && (attr(ph, "type") ?? "body");
          if (!type || SKIP.includes(type)) return null;
          const b = boxOf(e, layout);
          return <i key={id} className={type === "pic" ? "pic" : ""} style={{ left: b.x, top: b.y, width: b.w, height: b.h, background: main, opacity: TITLE.includes(type) ? 0.42 : 0.2 }} />;
        })}
      </span>
    </span>
  );
});

/** 「主題」的縮圖：每個版面共用的東西，和六個主題色 */
export const TopThumb = memo(function TopThumb({ file, top, look, w }: { file: SlideFile; top: Master; look?: Look | null; w: number }) {
  const { colors } = top.theme;
  return (
    <span className="lm-art pl-theme" style={{ width: w, height: Math.round((w * file.h) / file.w) }}>
      <span className="sl-scale" style={{ transform: `scale(${w / file.w})` }}>
        <SlideArt file={file} slide={file.asSlide(top.part)!} layout={undefined} look={look} no={1} />
      </span>
      <span className="pl-dots">{[1, 2, 3, 4, 5, 6].map((i) => <em key={i} style={{ background: `#${colors[`accent${i}`] ?? "999"}` }} />)}</span>
    </span>
  );
});

export interface LayoutTools {
  file: SlideFile;
  look?: Look | null;
  list: Layout[];
  /** 現在的版面 */
  now?: Layout;
  pick(part: string): void;
  /** 打開編輯版面；add：從現在的版面複製一份開始 */
  edit?(add: boolean): void;
}
export const LayoutGrid = ({ t, onDone }: { t: LayoutTools; onDone(): void }) => (
  <>
  <div className="lm-grid">
    {t.list.map((l) => (
      <button key={l.part} type="button" className={l === t.now ? "on" : ""} aria-pressed={l === t.now} title={l.name} onClick={() => (t.pick(l.part), onDone())}>
        <Thumb file={t.file} layout={l} look={t.look} />
        <span>{l.name || "未命名版面"}</span>
      </button>
    ))}
  </div>
  {t.edit && t.now && (
    <div className="lm-more">
      <button onClick={() => (onDone(), t.edit!(false))}>
        <Icon name="pencil" size={16} />
        編輯這個版面
      </button>
      <button onClick={() => (onDone(), t.edit!(true))}>
        <Icon name="plus" size={16} />
        <span>
          新增版面
          <small>從「{t.now.name || "未命名版面"}」複製一份開始</small>
        </span>
      </button>
    </div>
  )}
  </>
);

/** 新增投影片旁的箭頭：選要用哪個版面 */
export function LayoutPop({ at, tools, onClose }: { at: DOMRect; tools: LayoutTools; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const d = ref.current!;
    const { offsetWidth: w, offsetHeight: h } = d;
    const right = at.right + 8 + w <= window.innerWidth - 8;
    d.style.left = `${Math.max(8, right ? at.right + 8 : at.left - 8 - w)}px`;
    d.style.top = `${Math.max(8, Math.min(window.innerHeight - 8 - h, at.top + at.height / 2 - h / 2))}px`;
    d.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return createPortal(
    <div
      ref={ref}
      className="lm-pop"
      role="dialog"
      aria-label="用哪個版面新增"
      tabIndex={-1}
      onPointerDown={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <b>新增投影片</b>
      <LayoutGrid t={tools} onDone={onClose} />
    </div>,
    document.body,
  );
}
