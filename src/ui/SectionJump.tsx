// 跳到區塊（設計圖 94；spec「白板：跳到區塊」）：縮放控制上的按鈕，點了往上彈出這個白板的區塊清單。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Point } from "./geometry";
import { Icon } from "./Icon";
import { Popover, Tip } from "./Menu";
import { findSections, sectionRows, sectionUnder, type SectionBox } from "./sectionList";

interface Props {
  sections(): SectionBox[];
  /** 畫面中央在白板上的位置 */
  middle(): Point;
  onPick(id: string): void;
}

export function SectionJump({ open, onOpen, ...list }: Props & { open: boolean; onOpen(v: boolean): void }) {
  // 區塊全部沒了：這個按鈕會消失，之後再有區塊時不要自己打開
  useEffect(() => () => onOpen(false), [onOpen]);
  return (
    <Popover
      className="jump-pop"
      align="right"
      up
      open={open}
      onOpenChange={onOpen}
      button={(on, toggle) => (
        <Tip label="跳到區塊" shortcut="J">
          <button className={`icon-btn${on ? " on" : ""}`} aria-label="跳到區塊" aria-expanded={on} onClick={toggle}>
            <Icon name="sectionJump" />
          </button>
        </Tip>
      )}
    >
      {(close) => (
        <JumpList
          {...list}
          onPick={(id) => {
            close();
            list.onPick(id);
          }}
        />
      )}
    </Popover>
  );
}

function JumpList({ sections, middle, onPick }: Props) {
  const all = sections();
  const here = sectionUnder(all, middle());
  const [query, setQuery] = useState("");
  const rows = findSections(sectionRows(all), query);
  /** 停在哪一列；記順序是為了那一列被移除時停到下一列 */
  const [at, setAt] = useState<{ id: string | null; index: number }>({ id: here, index: 0 });
  const found = rows.findIndex((r) => r.id === at.id);
  const active = found >= 0 ? found : Math.min(at.index, rows.length - 1);
  const activeId = rows[active]?.id ?? null;
  useEffect(() => {
    if (activeId) setAt((a) => (a.id === activeId && a.index === active ? a : { id: activeId, index: active }));
  }, [activeId, active]);

  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus({ preventScroll: true }), []);

  // 自己算捲動位置：scrollIntoView 會連畫布一起捲
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const row = el?.querySelector<HTMLElement>(".jump-row.on");
    if (!el || !row) return;
    const top = row.offsetTop - 4;
    const bottom = row.offsetTop + row.offsetHeight + 4;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  }, [activeId]);

  const searching = !!query.trim();
  const go = (i: number) => rows[i] && setAt({ id: rows[i].id, index: i });
  return (
    <div className="jump">
      <label className="jump-search">
        <Icon name="search" size={16} />
        <input
          ref={input}
          value={query}
          placeholder="搜尋"
          aria-label="搜尋區塊"
          onChange={(e) => {
            setQuery(e.target.value);
            setAt({ id: null, index: 0 });
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              go(active + (e.key === "ArrowDown" ? 1 : -1));
            } else if (e.key === "Enter" && activeId) {
              e.preventDefault();
              onPick(activeId);
            }
          }}
        />
      </label>
      <div className="jump-list" ref={box}>
        {rows.map((r, i) => (
          <button
            key={r.id}
            className={`jump-row${i === active ? " on" : ""}`}
            style={searching ? undefined : { paddingLeft: 12 + r.depth * 18 }}
            aria-current={r.id === here || undefined}
            onMouseMove={() => i !== active && go(i)}
            onClick={() => onPick(r.id)}
          >
            <span className={`jump-dot c-${r.color}`} />
            <span className={`jump-title${r.title ? "" : " empty"}`}>{r.title || "未命名區塊"}</span>
            {searching && r.parent && <span className="jump-parent">{r.parent.title || "未命名區塊"}</span>}
            {r.id === here && <Icon name="check" size={16} />}
          </button>
        ))}
        {!rows.length && <div className="jump-none">沒有符合的區塊</div>}
      </div>
    </div>
  );
}
