// 白板上的一個方塊物件：卡片、文字、區塊、子白板入口（照設計圖 01–05）。
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import * as A from "../store/actions";
import type { BoxItem, Rect, Side } from "../store/model";
import { useApp, useSnapshot } from "./app-state";
import { RichEditor, RichView, type CaretAt } from "../editor/RichEditor";
import { Icon, type IconName } from "./Icon";
import { Tip } from "./Menu";

export type Corner = "nw" | "ne" | "sw" | "se";

interface Props {
  item: BoxItem;
  rect: Rect;
  autoHeight: boolean;
  selected: boolean;
  single: boolean;
  editing: boolean;
  flash: boolean;
  lod: boolean;
  dragging: boolean;
  onDown(e: React.PointerEvent, id: string): void;
  onResizeDown(e: React.PointerEvent, id: string, corner: Corner): void;
  onConnectDown(e: React.PointerEvent, id: string, side: Side): void;
  /** 拖曳連線時，亮起來的連接點 */
  anchor?: Side;
  setEditing(id: string | null): void;
  onMeasure(id: string, h: number): void;
  /** 卡片的 ⋮：在按鈕下方打開選單 */
  onMore(id: string, anchor: DOMRect): void;
}

export const ItemView = memo(function ItemView(p: Props) {
  const { item, rect, lod } = p;
  const { store, boardId } = useApp();
  const collapsed = item.type === "card" && !!item.collapsed;
  const ref = useRef<HTMLDivElement>(null);
  const auto = p.autoHeight && !lod;
  // 雙擊的位置：進入編輯時游標放在這裡
  const caretAt = useRef<CaretAt | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !auto) return;
    const measure = () => p.onMeasure(item.id, el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [auto, item.id, p.onMeasure]);

  const cls = [
    "item",
    `item-${item.type}`,
    `c-${item.color}`,
    p.selected && "selected",
    p.editing && "editing",
    p.flash && "flash",
    p.dragging && "dragging",
    p.anchor && "anchoring",
    lod && "lod",
    collapsed && "collapsed",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={ref}
      className={cls}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: auto ? undefined : rect.h, zIndex: item.z }}
      onPointerDown={(e) => p.onDown(e, item.id)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (p.editing) return;
        // 摺疊或縮小時看不到內文，游標放在最後
        const scrollTop = ref.current?.querySelector(".scrollable")?.scrollTop ?? 0;
        caretAt.current = collapsed || lod ? null : { x: e.clientX, y: e.clientY, scrollTop };
        // 雙擊摺疊的卡片：展開並開始編輯
        if (collapsed) A.setCollapsed(store, boardId, [item.id], false);
        if (item.type !== "board") p.setEditing(item.id);
      }}
    >
      <Body {...p} caretAt={caretAt.current} />
      {!p.editing &&
        (["top", "right", "bottom", "left"] as const).map((s) => (
          <div
            key={s}
            className={`connect connect-${s}${p.anchor === s ? " on" : ""}`}
            onPointerDown={(e) => p.onConnectDown(e, item.id, s)}
          />
        ))}
      {p.single &&
        !p.editing &&
        (["nw", "ne", "sw", "se"] as const).map((c) => (
          <div key={c} className={`handle handle-${c}`} onPointerDown={(e) => p.onResizeDown(e, item.id, c)} />
        ))}
    </div>
  );
});

function Body(p: Props & { caretAt: CaretAt | null }) {
  const { item } = p;
  const { store, boardId, openFocus, openBoard } = useApp();
  const snap = useSnapshot(store);
  const stop = (e: React.PointerEvent) => p.editing && e.stopPropagation();

  if (item.type === "card") {
    const card = snap.cards[item.cardId];
    if (!card) return <div className="card-missing">卡片已刪除</div>;
    if (p.lod) return <div className="lod-title">{card.name || "未命名卡片"}</div>;
    const body = A.cardBody(store, item.cardId);
    return (
      <>
        <CardHead
          collapsed={!!item.collapsed}
          hidden={p.editing}
          title={card.name}
          onToggle={() => A.setCollapsed(store, boardId, [item.id], !item.collapsed)}
          onOpen={() => openFocus(item.cardId)}
          onMore={(r) => p.onMore(item.id, r)}
        />
        {item.collapsed ? null : p.editing ? (
          <div className={p.autoHeight ? "" : "scrollable"} onPointerDown={stop}>
            {body && (
              <RichEditor
                fragment={body}
                className="card-body"
                autoFocus
                caretAt={p.caretAt}
                onChange={() => A.touchCard(store, item.cardId)}
              />
            )}
          </div>
        ) : (
          <div className={p.autoHeight ? "" : "scrollable"}>
            {/* 名字就是內容的第一個標題，內容整份顯示；沒有內容時顯示淡色的「未命名卡片」 */}
            {card.body.trim() && body ? (
              <RichView fragment={body} className="card-body" />
            ) : (
              <div className="card-title view empty">未命名卡片</div>
            )}
          </div>
        )}
      </>
    );
  }

  if (item.type === "text") {
    const doc = A.textDoc(store, boardId, item.id);
    // 離開編輯時是空的就刪掉（讀最新的資料，不用畫面上可能還沒更新的值）
    const removeIfEmpty = () => {
      if (!store.getSnapshot().items[boardId]?.[item.id]) return;
      if (!(store.getSnapshot().items[boardId][item.id] as { text: string }).text.trim()) A.removeItems(store, boardId, [item.id]);
    };
    if (!doc) return <div className="text-body view empty">輸入文字</div>;
    return p.editing ? (
      <div onPointerDown={stop}>
        <RichEditor fragment={doc} className="text-body" placeholder="輸入文字" autoFocus caretAt={p.caretAt} onBlur={removeIfEmpty} handles={false} />
      </div>
    ) : item.text ? (
      <RichView fragment={doc} className="text-body" />
    ) : (
      <div className="text-body view empty">輸入文字</div>
    );
  }

  if (item.type === "section") {
    return (
      <div className="section-title" onPointerDown={stop}>
        {p.editing ? (
          <SectionTitle
            value={item.title}
            onDone={(v) => {
              A.updateItem(store, boardId, item.id, { title: v });
              p.setEditing(null);
            }}
          />
        ) : (
          item.title || "區塊"
        )}
      </div>
    );
  }

  return <BoardEntry boardId={item.boardId} lod={p.lod} onOpen={() => openBoard(item.boardId)} />;
}

/** 子白板入口（spec「子白板的簡潔樣式」，設計圖 28c 方案 D）：半透明的深色色塊，圖示＋名稱 */
function BoardEntry({ boardId, lod, onOpen }: { boardId: string; lod: boolean; onOpen(): void }) {
  const { store } = useApp();
  const board = useSnapshot(store).boards[boardId];
  return (
    <div
      className={`board-entry${board?.title ? "" : " empty"}`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (board) onOpen();
      }}
    >
      {!lod && <Icon name="board" size={18} />}
      <span>{board ? board.title || "未命名白板" : "白板已刪除"}</span>
    </div>
  );
}

function SectionTitle({ value, onDone }: { value: string; onDone(v: string): void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);
  return (
    <input
      ref={ref}
      autoFocus
      defaultValue={value}
      onBlur={(e) => onDone(e.currentTarget.value)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

/** 卡片頂端的按鈕列（spec「卡片的摺疊、全螢幕與更多選項按鈕」，設計圖 20–20c）。
 *  展開時：左邊摺疊、全螢幕，右邊 ⋮，滑過或選取才顯示；摺疊時：展開、標題、⋮ 一整列。 */
function CardHead(p: {
  collapsed: boolean;
  hidden: boolean;
  title: string;
  onToggle(): void;
  onOpen(): void;
  onMore(anchor: DOMRect): void;
}) {
  const btn = (label: string, icon: IconName, onClick: (e: React.MouseEvent<HTMLButtonElement>) => void) => (
    <Tip label={label}>
      <button
        className="card-btn"
        aria-label={label}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={onClick}
      >
        <Icon name={icon} size={16} />
      </button>
    </Tip>
  );
  const more = btn("更多選項", "moreV", (e) => p.onMore(e.currentTarget.getBoundingClientRect()));
  if (p.collapsed)
    return (
      <div className="card-row">
        {btn("展開", "chevR", p.onToggle)}
        <span className={`card-row-title${p.title ? "" : " empty"}`}>{p.title || "未命名卡片"}</span>
        {more}
      </div>
    );
  return (
    <div className={`card-head${p.hidden ? " hidden" : ""}`}>
      {btn("摺疊", "chevD", p.onToggle)}
      {btn("全螢幕", "expand", p.onOpen)}
      <span className="grow" />
      {more}
    </div>
  );
}
