// 白板上的一個方塊物件：卡片、文字、區塊、子白板入口（照設計圖 01–05）。
import { useAiGlow } from "../ai/activity";
import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as A from "../store/actions";
import type { BoxItem, Color, NodeItem, Rect, Side } from "../store/model";
import { useApp, useSnapshot } from "./app-state";
import type { ChapterAt } from "../editor/chapters";
import { RichEditor, RichView, type CaretAt } from "../editor/RichEditor";
import { AnnoLine, isAnnoCard } from "../media/AnnoSource";
import { byline } from "../refs/csl";
import { DocView } from "./DocView";
import { DatabaseView } from "./database/DatabaseView";
import { Icon, type IconName } from "./Icon";
import { Tip } from "./Menu";
import { TableView } from "./TableView";
import { openLightbox } from "../media/MediaImage";
import { BoardMedia, openBoardMedia } from "../media/MediaBody";
import { officeKind } from "../store/media";
import { AttachClip } from "./refs/Attachments";

const OfficeItem = lazy(() => import("../office/OfficeItem"));

export type Corner = "nw" | "ne" | "sw" | "se";

export interface MindInfo {
  /** 0 是中心主題 */
  depth: number;
  side: "left" | "right";
  color: Color;
  /** 跟著配色時的線條顏色 */
  stroke?: string;
  /** 中心主題，下層分在左右兩邊 */
  both: boolean;
  kids: number;
  /** 收合時藏了幾個節點；0 是展開 */
  folded: number;
}

interface Props {
  item: BoxItem;
  rect: Rect;
  /** 堆疊順序 */
  z: number;
  /** 區塊：正有東西拖進來 */
  into: boolean;
  autoHeight: boolean;
  selected: boolean;
  single: boolean;
  editing: boolean;
  /** 別人正在編輯它的內文 */
  watched?: boolean;
  /** 別人正在編輯表格的哪幾格 */
  watchedCells?: string;
  flash: boolean;
  /** 文件：只選了這一頁（第幾章/第幾頁） */
  page?: string;
  /** 文件：滑過刪除時會被刪掉的頁 */
  doomed?: string;
  /** 文件：剛新增的地方，游標放這裡 */
  startAt?: ChapterAt | null;
  /** 文件：開始編輯，游標放在這一章或這一段 */
  onStartAt(id: string, at: ChapterAt): void;
  /** 文件：打字的游標在哪一頁 */
  onPage(id: string, chapter: number, page: number): void;
  /** 文件：雙擊時看要不要打開全螢幕；打開了回傳 true */
  onDocDouble(e: React.MouseEvent, id: string): boolean;
  lod: boolean;
  dragging: boolean;
  onDown(e: React.PointerEvent, id: string): void;
  onResizeDown(e: React.PointerEvent, id: string, corner: Corner): void;
  onConnectDown(e: React.PointerEvent, id: string, side: Side): void;
  /** 拖曳連線時，亮起來的連接點 */
  anchor?: Side;
  setEditing(id: string | null): void;
  onMeasure(id: string, h: number, w?: number): void;
  /** 心智圖的節點；不在心智圖裡就沒有 */
  mind?: MindInfo;
  /** 拖曳中，放開會成為它的下層 */
  mindInto: boolean;
  onMindAdd(id: string, side?: "left" | "right"): void;
  onMindToggle(id: string): void;
  /** 文字節點離開編輯；Tab 離開時 next 是 child */
  onNodeDone(id: string, next?: "child"): void;
  /** 卡片的 ⋮：在按鈕下方打開選單 */
  onMore(id: string, anchor: DOMRect): void;
}

export const ItemView = memo(function ItemView(p: Props) {
  const { item, rect, lod } = p;
  const { store, boardId, openFocus, setOpenCard } = useApp();
  const collapsed = (item.type === "card" || item.type === "doc") && !!item.collapsed;
  const ref = useRef<HTMLDivElement>(null);
  // 文字節點的大小一律跟著文字（縮小時也要量，排列才不會跑掉）
  const node = item.type === "node";
  // 寬高都跟著內容：文字節點、資料庫
  const fit = node || item.type === "database";
  const table = item.type === "table";
  // 文件的大小由頁數決定，縮小時照樣顯示頁面
  const paper = item.type === "doc" && !collapsed;
  // 攤開的 Word、PowerPoint：自己量大小（Design/office-spec.md）
  const office = item.type === "image" ? officeKind(store.getSnapshot().media[item.media]) : null;
  const open = office && item.type === "image" && item.collapsed === false;
  const auto = p.autoHeight && !paper && !open && (!lod || node || table);
  // 雙擊的位置：進入編輯時游標放在這裡
  const caretAt = useRef<CaretAt | null>(null);

  // 離開編輯後忘掉雙擊的位置；下次可能是按 Enter 進來的
  useEffect(() => {
    if (!p.editing) caretAt.current = null;
  }, [p.editing]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !auto) return;
    const measure = () => p.onMeasure(item.id, el.offsetHeight, fit ? el.offsetWidth : undefined);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [auto, fit, item.id, p.onMeasure]);

  // AI 剛改到的卡片亮起紫色外框（spec「伺服器的 MCP 第二批」設計圖 98e）
  const glowing = useAiGlow(item.type === "card" ? item.cardId : undefined, item.id);
  const cls = [
    "item",
    open ? "item-office" : `item-${item.type}`,
    office && !open && "of-folded",
    `c-${item.color}`,
    p.selected && "selected",
    p.editing && "editing",
    p.flash && "flash",
    glowing && "ai-glow",
    p.dragging && "dragging",
    (p.into || p.mindInto) && "into",
    node && `node-d${Math.min(p.mind?.depth ?? 0, 2)}`,
    p.mind && (p.mind.both || p.mind.side === "right") && "out-right",
    p.mind && (p.mind.both || p.mind.side === "left") && "out-left",
    p.anchor && "anchoring",
    lod && !paper && !open && "lod",
    collapsed && "collapsed",
    paper && "paper",
    p.page && "one-page",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={ref}
      data-id={item.id}
      className={cls}
      style={{ left: rect.x, top: rect.y, width: table || (fit && auto) ? undefined : rect.w, height: auto ? undefined : rect.h, zIndex: p.z }}
      onPointerDown={(e) => p.onDown(e, item.id)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (p.editing) return;
        // 媒體：圖片看大圖、PDF 打開閱讀器、網頁在右欄瀏覽、附件用系統的程式打開
        if (item.type === "image" && office) {
          if (open && p.onDocDouble(e, item.id)) return;
          caretAt.current = open ? { x: e.clientX, y: e.clientY, scrollTop: 0 } : null;
          if (!open && !store.readOnly) A.setCollapsed(store, boardId, [item.id], false);
          if (!store.readOnly) p.setEditing(item.id);
          return;
        }
        if (item.type === "image") return openBoardMedia(store.getSnapshot().media[item.media], openLightbox);
        if (item.type === "doc" && p.onDocDouble(e, item.id)) return;
        // 文獻：白板上是書目卡，雙擊打開文獻面板（spec「白板上的文獻卡片」）
        if (item.type === "card" && store.getSnapshot().cards[item.cardId]?.ref) return setOpenCard(item.cardId);
        // 檢視者：雙擊卡片打開來看
        if (store.readOnly) return item.type === "card" ? openFocus(item.cardId) : undefined;
        // 摺疊或縮小時看不到內文，游標放在最後
        const scrollTop = ref.current?.querySelector(".scrollable")?.scrollTop ?? 0;
        caretAt.current = collapsed || (lod && !paper) ? null : { x: e.clientX, y: e.clientY, scrollTop };
        // 雙擊摺疊的卡片：展開並開始編輯
        if (collapsed) A.setCollapsed(store, boardId, [item.id], false);
        if (item.type !== "board" && item.type !== "database") p.setEditing(item.id);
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
      {p.mind && !p.editing && !lod && (p.mind.both ? (["left", "right"] as const) : [p.mind.side]).map((s) => <MindOut key={s} {...p} mind={p.mind!} side={s} />)}
      {p.single &&
        !p.editing &&
        !fit &&
        !paper &&
        !(open && office === "word") &&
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
    if (card.ref) {
      // 文獻：只有書目（一行灰字＋標題），筆記在文獻面板（spec「白板上的文獻卡片」，設計圖 76i）
      const title = card.ref.title?.trim() ?? "";
      if (p.lod) return <div className="lod-title">{title || "未命名文獻"}</div>;
      const by = byline(card.ref);
      return (
        <>
          <CardHead
            collapsed={!!item.collapsed}
            hidden={false}
            title={title}
            icon="ref"
            empty="未命名文獻"
            onToggle={() => A.setCollapsed(store, boardId, [item.id], !item.collapsed)}
            onOpen={() => openFocus(item.cardId)}
            onMore={(r) => p.onMore(item.id, r)}
          />
          {!item.collapsed && (
            <div className="ref-card">
              <div className="ref-card-by">
                <Icon name="ref" size={12} />
                <span>{by || "沒有作者"}</span>
                <AttachClip card={card} className="on-card" />
              </div>
              <div className={`ref-card-title${title ? "" : " empty"}`}>{title || "未命名文獻"}</div>
            </div>
          )}
        </>
      );
    }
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
            {isAnnoCard(card) && <AnnoLine card={card} withName />}
            {body && (
              <RichEditor
                fragment={body}
                docId={item.cardId}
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
            {/* 標註卡片：名字（原文）與來源在上面，內文是附註 */}
            {isAnnoCard(card) && <AnnoLine card={card} withName />}
            {isAnnoCard(card) && !card.rest.trim() && !card.anno.named ? null : p.watched && body ? (
              <RichEditor key="watch" watch fragment={body} className="card-body" handles={false} />
            ) : card.body.trim() && body ? (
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
        <RichEditor fragment={doc} docId={item.id} className="text-body" placeholder="輸入文字" autoFocus caretAt={p.caretAt} onBlur={removeIfEmpty} handles={false} />
      </div>
    ) : p.watched ? (
      <RichEditor key="watch" watch fragment={doc} className="text-body" handles={false} />
    ) : item.text ? (
      <RichView fragment={doc} className="text-body" />
    ) : (
      <div className="text-body view empty">輸入文字</div>
    );
  }

  if (item.type === "section") {
    return (
      <div className={`section-title${p.editing ? " editing" : item.title ? "" : " empty"}`} onPointerDown={stop}>
        {p.editing ? (
          <SectionTitle
            value={item.title}
            onDone={(v) => {
              A.updateItem(store, boardId, item.id, { title: v });
              p.setEditing(null);
            }}
          />
        ) : (
          item.title || "未命名區塊"
        )}
      </div>
    );
  }

  if (item.type === "node") return <NodeBody {...p} item={item} />;

  if (item.type === "table")
    return <TableView item={item} w={p.rect.w} selected={p.single} editing={p.editing} lod={p.lod} caretAt={p.caretAt} watched={p.watchedCells ?? ""} setEditing={(v) => p.setEditing(v && item.id)} />;

  if (item.type === "doc") {
    const name = snap.docs[item.docId]?.name ?? "";
    if (!item.collapsed) return <DocView item={item} editing={p.editing} watched={p.watched} caretAt={p.caretAt} onMeasure={p.onMeasure} picked={p.page} doomed={p.doomed} startAt={p.startAt ?? null} onStartAt={p.onStartAt} onPage={p.onPage} />;
    if (p.lod) return <div className="lod-title">{name || "未命名文件"}</div>;
    return (
        <CardHead
          collapsed
          hidden={p.editing}
          icon="doc"
          title={name}
          empty="未命名文件"
          onToggle={() => A.setCollapsed(store, boardId, [item.id], false)}
          onMore={(r) => p.onMore(item.id, r)}
        />
    );
  }

  if (item.type === "database") return <DatabaseView item={item} lod={p.lod} editing={p.editing} onEdit={(v) => p.setEditing(v ? item.id : null)} />;

  if (item.type === "image") {
    const m = snap.media[item.media];
    const office = officeKind(m);
    if (office && item.collapsed === false)
      return (
        <Suspense fallback={null}>
          <OfficeItem item={item} editing={p.editing} width={p.rect.w} at={p.caretAt} setEditing={p.setEditing} onMeasure={p.onMeasure} />
        </Suspense>
      );
    if (office)
      return (
        <div className="of-row-card">
          <button className="card-btn" aria-label="展開" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={() => A.setCollapsed(store, boardId, [item.id], false)}>
            <Icon name="chevR" size={16} />
          </button>
          <span className={`of-mark ${office === "word" ? "W" : "P"}`}>{office === "word" ? "W" : "P"}</span>
          <span>{m.name}</span>
        </div>
      );
  }

  // 縮小時用縮圖
  if (item.type === "image") return <BoardMedia id={item.media} thumb={p.lod || p.rect.w * p.rect.h < 200 * 200} />;

  return <BoardEntry boardId={item.boardId} lod={p.lod} onOpen={() => openBoard(item.boardId)} />;
}

/** 心智圖的文字節點（設計圖 30）。編輯時看不見的同一段文字撐出大小，輸入框蓋在上面 */
function NodeBody(p: Props & { item: NodeItem }) {
  const { item } = p;
  const { store, boardId } = useApp();
  const depth = p.mind?.depth ?? 0;
  const hint = depth ? "" : "中心主題";
  if (p.editing) return <NodeInput {...p} hint={hint} onText={(text) => A.updateItem(store, boardId, item.id, { text })} />;
  const text = item.text || (depth ? "未命名" : "中心主題");
  return (
    <>
      <div className={`mind-text${item.text ? "" : " empty"}`}>{text}</div>
      {p.lod && depth < 2 && <div className="mind-lod">{text}</div>}
    </>
  );
}

function NodeInput(p: Props & { item: NodeItem; hint: string; onText(v: string): void }) {
  const { item } = p;
  const [text, setText] = useState(item.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className="mind-text editing">
      {/* 最後補一個看不見的字，換行才撐得出高度 */}
      <span aria-hidden="true">{(text || p.hint) + "\u200b"}</span>
      <textarea
        ref={ref}
        rows={1}
        value={text}
        placeholder={p.hint}
        onPointerDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          setText(e.target.value);
          p.onText(e.target.value);
        }}
        onBlur={() => p.onNodeDone(item.id)}
        onKeyDown={(e) => {
          // 注音選字的 Enter 不算；WebKit 選完字才送出的那個 Enter 是 229
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Tab") {
            e.preventDefault();
            p.onNodeDone(item.id, "child");
          } else if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/** 節點外側的收合圓鈕與「＋」（設計圖 30b） */
function MindOut(p: Props & { mind: MindInfo; side: "left" | "right" }) {
  const { item, mind } = p;
  const stop = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onDoubleClick: (e: React.MouseEvent) => e.stopPropagation() };
  const id = item.id;
  return (
    <div className={`mind-out mind-out-${p.side}`}>
      {mind.depth > 0 && mind.kids > 0 && (
        <button
          className={`mind-fold c-${mind.color}${mind.folded ? " folded" : ""}`}
          aria-label={mind.folded ? "展開" : "收合"}
          style={{ borderColor: mind.stroke }}
          {...stop}
          onClick={() => p.onMindToggle(id)}
        >
          {mind.folded || <Icon name="minus" size={12} />}
        </button>
      )}
      <button className="mind-plus" aria-label="新增下層" {...stop} onClick={() => p.onMindAdd(id, mind.depth ? undefined : p.side)}>
        <Icon name="plus" size={12} />
      </button>
    </div>
  );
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
      placeholder="未命名區塊"
      onBlur={(e) => onDone(e.currentTarget.value)}
      onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
    />
  );
}

/** 卡片頂端的按鈕列（spec「卡片的摺疊、全螢幕與更多選項按鈕」，設計圖 20–20c）。
 *  展開時：左邊摺疊、全螢幕，右邊 ⋮，滑過或選取才顯示；摺疊時：展開、標題、⋮ 一整列。 */
function CardHead(p: {
  collapsed: boolean;
  hidden: boolean;
  title: string;
  /** 摺疊時放在名稱前面，分辨文件和卡片 */
  icon?: IconName;
  empty?: string;
  onToggle(): void;
  onOpen?(): void;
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
        {p.icon && <Icon name={p.icon} size={16} />}
        <span className={`card-row-title${p.title ? "" : " empty"}`}>{p.title || p.empty || "未命名卡片"}</span>
        {more}
      </div>
    );
  return (
    <div className={`card-head${p.hidden ? " hidden" : ""}`}>
      {btn("摺疊", "chevD", p.onToggle)}
      {p.onOpen && btn("全螢幕", "expand", p.onOpen)}
      <span className="grow" />
      {more}
    </div>
  );
}
