// 白板上的一個方塊物件：卡片、文字、區塊、子白板入口。
import { memo, useEffect, useLayoutEffect, useRef } from "react";
import * as A from "../store/actions";
import type { BoxItem, Rect } from "../store/model";
import { useApp, useSnapshot } from "./app-state";
import { AutoTextarea } from "./AutoTextarea";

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
  onResizeDown(e: React.PointerEvent, id: string): void;
  onConnectDown(e: React.PointerEvent, id: string): void;
  setEditing(id: string | null): void;
  onMeasure(id: string, h: number): void;
}

export const ItemView = memo(function ItemView(p: Props) {
  const { item, rect, lod } = p;
  const ref = useRef<HTMLDivElement>(null);
  const auto = p.autoHeight && !lod;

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
    lod && "lod",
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
        if (item.type !== "board") p.setEditing(item.id);
      }}
    >
      <Body {...p} />
      {!p.editing && (
        <>
          {(["top", "right", "bottom", "left"] as const).map((s) => (
            <div key={s} className={`connect connect-${s}`} title="拖到另一個物件建立連線" onPointerDown={(e) => p.onConnectDown(e, item.id)} />
          ))}
        </>
      )}
      {p.single && <div className="resize" title="調整大小" onPointerDown={(e) => p.onResizeDown(e, item.id)} />}
    </div>
  );
});

function Body(p: Props) {
  const { item } = p;
  const { store, boardId, setOpenCard, openBoard } = useApp();
  const snap = useSnapshot(store);
  const stop = (e: React.PointerEvent) => p.editing && e.stopPropagation();

  if (item.type === "card") {
    const card = snap.cards[item.cardId];
    if (!card) return <div className="card-missing">卡片已刪除</div>;
    if (p.lod) return <div className="lod-title">{card.title || "未命名卡片"}</div>;
    return (
      <>
        <button
          className="open-panel"
          title="在右側面板打開"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setOpenCard(item.cardId)}
        >
          ⤢
        </button>
        {p.editing ? (
          <div onPointerDown={stop}>
            <input
              className="card-title"
              autoFocus={!card.title}
              value={card.title}
              placeholder="標題"
              onChange={(e) => A.setCardTitle(store, item.cardId, e.target.value)}
            />
            <AutoTextarea
              className="card-body"
              autoFocus={!!card.title}
              value={card.body}
              placeholder="內容"
              onChange={(v) => A.setCardBody(store, item.cardId, v)}
            />
          </div>
        ) : (
          <div className={p.autoHeight ? "" : "scrollable"}>
            <div className={`card-title view${card.title ? "" : " empty"}`}>{card.title || "未命名卡片"}</div>
            {card.body && <div className="card-body view">{card.body}</div>}
          </div>
        )}
      </>
    );
  }

  if (item.type === "text") {
    return p.editing ? (
      <div onPointerDown={stop}>
        <AutoTextarea
          className="text-body"
          autoFocus
          value={item.text}
          placeholder="輸入文字"
          onChange={(v) => A.updateItem(store, boardId, item.id, { text: v })}
          onBlur={() => !item.text && A.removeItems(store, boardId, [item.id])}
        />
      </div>
    ) : (
      <div className={`text-body view${item.text ? "" : " empty"}`}>{item.text || "輸入文字"}</div>
    );
  }

  if (item.type === "section") {
    return (
      <div className="section-title" onPointerDown={stop}>
        {p.editing ? (
          <SectionTitle value={item.title} onDone={(v) => {
            A.updateItem(store, boardId, item.id, { title: v });
            p.setEditing(null);
          }} />
        ) : (
          item.title || "區塊"
        )}
      </div>
    );
  }

  const board = snap.boards[item.boardId];
  const count = Object.values(snap.items[item.boardId] ?? {}).filter((i) => i.type !== "edge").length;
  return (
    <div
      className="board-entry"
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (board) openBoard(item.boardId, { push: true });
      }}
    >
      <div className="board-icon">▦</div>
      <div className="board-name">{board ? board.title || "未命名白板" : "白板已刪除"}</div>
      {board && <div className="board-meta">{count} 個物件・雙擊進入</div>}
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
