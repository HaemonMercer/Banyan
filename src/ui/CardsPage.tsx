// 卡片庫頁（設計圖 11、11b、11c、11d）與白板右欄的卡片庫（設計圖 27、27b）共用：Notion 式的檢視工具列、清單／圖示兩種檢視、篩選、排序、搜尋。
// 關係圖頁（spec「關係圖頁」）也用這一份：graphPage 時只畫關係圖，加上文獻的附件和媒體面板。
import { aiMenu, useRemote } from "../ai/activity";
import { AnnoLine, isAnnoCard } from "../media/AnnoSource";
import { DateField } from "./database/DatePicker";
import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from "react";
import { RichView } from "../editor/RichEditor";
import { byline } from "../refs/csl";
import * as A from "../store/actions";
import { isLoose, own } from "../store/doc";
import type { Card, Color } from "../store/model";
import { formatTime, loadLocal, saveLocal, useApp, useSnapshot } from "./app-state";
import { ContextMenu, type CtxItem } from "./ContextMenu";
import { CARD_DRAG, CARDS_DRAG } from "./Canvas";
import { confirmDeleteCard, confirmDeleteCards } from "./CardPanel";
import {
  applyCards,
  DATE_OPS,
  cardHas,
  FIELD_NAMES,
  filterLabel,
  isActive,
  KIND_NAMES,
  type Kind,
  newFilter,
  SORT_NAMES,
  TEXT_OPS,
  type DateFilter,
  type DateOp,
  type Filter,
  type FilterField,
  type Sort,
  type TextOp,
} from "./cardFilter";
import { Aka } from "./Aka";
import { Icon } from "./Icon";
import { MoreMenu, Popover, Tip } from "./Menu";
import { FromTemplateButton, fromTemplate } from "./Templates";
import { GraphView } from "./GraphView";
import { attachGraph, isMediaNode, mediaNode } from "../store/graph";
import { mediaUses } from "../store/media";
import { MediaPanel, mediaMenu, openMedia } from "./MediaPage";
import { applyCard } from "../store/templates";

const IS_MAC = /Mac/.test(navigator.platform);

/** 檢視、篩選、排序：卡片庫頁和白板右欄各自記住 */
const VIEW = "banyan.cardsView";
const COLUMN_VIEW = "banyan.libraryView";
/** 關係圖頁的篩選，和卡片庫分開記 */
const GRAPH_VIEW = "banyan.graphPageView";

interface ViewState {
  /** graph 只在關係圖頁（以前卡片庫頁也有，記著的當成清單） */
  view: "list" | "grid" | "graph";
  sort: Sort;
  filters: Filter[];
}

const DEFAULT_VIEW: ViewState = { view: "list", sort: { field: "updatedAt", dir: "desc" }, filters: [] };

export function CardsPage() {
  const [query, setQuery] = useState("");
  return <CardLibrary query={query} setQuery={setQuery} />;
}

/** 關係圖頁（spec「關係圖頁」，設計圖 106） */
export function GraphPage() {
  const [query, setQuery] = useState("");
  return <CardLibrary graphPage query={query} setQuery={setQuery} />;
}

interface LibraryProps {
  query: string;
  setQuery(q: string): void;
  /** 放在白板右欄：一欄寬，卡片可以拖進畫布 */
  column?: boolean;
  /** 關係圖頁：只有關係圖，沒有排序、新卡片 */
  graphPage?: boolean;
}

export function CardLibrary({ query, setQuery, column, graphPage }: LibraryProps) {
  const app = useApp();
  const remote = useRemote();
  const { store, boardId, openCard, setOpenCard } = app;
  const snap = useSnapshot(store);
  const [vs, setVs] = useState<ViewState>(() => ({
    ...DEFAULT_VIEW,
    ...(column && { view: "grid" }),
    ...loadLocal<Partial<ViewState>>(column ? COLUMN_VIEW : graphPage ? GRAPH_VIEW : VIEW, {}),
  }));
  const view = graphPage ? "graph" : vs.view === "graph" ? (column ? "grid" : "list") : vs.view;
  const graph = view === "graph";
  // 關係圖頁：點了附件，右側打開媒體面板（和卡片面板二選一）
  const [mediaOpen, setMediaOpen] = useState<string | null>(null);
  // 關係圖搜尋時 Enter 跳到第幾個符合的
  const [hitIdx, setHitIdx] = useState(0);
  useEffect(() => setHitIdx(0), [query]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // 只看想法：臨時的，不記下來（spec「文獻庫與想法」）
  const [onlyIdeas, setOnlyIdeas] = useState(false);
  // 右鍵選單；pick 是「加到白板…」換成選白板
  const [ctx, setCtx] = useState<{ x: number; y: number; ids: string[]; pick?: boolean } | null>(null);

  const update = (patch: Partial<ViewState>) => {
    const next = { ...vs, ...patch };
    setVs(next);
    saveLocal(column ? COLUMN_VIEW : graphPage ? GRAPH_VIEW : VIEW, next);
  };
  const setFilter = (f: Filter) => update({ filters: vs.filters.map((x) => (x.id === f.id ? f : x)) });
  const addFilter = (field: FilterField) => {
    const f = newFilter(field, crypto.randomUUID());
    update({ filters: [...vs.filters, f] });
    setEditing(f.id);
  };
  const removeFilter = (id: string) => update({ filters: vs.filters.filter((x) => x.id !== id) });

  /** 每張卡片在哪些白板、用的顏色（第一個白板上的顏色） */
  const usage = useMemo(() => {
    const m: Record<string, { boards: string[]; color: Color }> = {};
    for (const [bid, items] of Object.entries(snap.items)) {
      if (isLoose(bid)) continue;
      for (const it of Object.values(items)) {
        if (it.type !== "card") continue;
        const u = (m[it.cardId] ??= { boards: [], color: "default" });
        if (!u.boards.includes(bid)) u.boards.push(bid);
        if (u.color === "default") u.color = it.color;
      }
    }
    return m;
  }, [snap.items]);

  const boardsOf = (id: string) => usage[id]?.boards ?? [];
  const boardName = (id: string) => snap.boards[id]?.title || "未命名白板";
  // 關係圖：搜尋不拿掉點，只讓不符合的變淡
  const list = useMemo(
    () => applyCards(own(store, snap.cards), (id) => usage[id]?.boards ?? [], { query: graph ? "" : query, filters: vs.filters, sort: vs.sort, onlyIdeas }),
    [snap.cards, usage, query, vs.filters, vs.sort, onlyIdeas, graph],
  );
  // 種類篩選「附件」：只留有附件的文獻（附件跟著它們畫出來）
  const attach = useMemo(
    () => (graph ? attachGraph(list, (m) => !!snap.media[m]) : { media: [], links: [] }),
    [graph, list, snap.media],
  );
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!graph || !q) return null;
    return [
      ...list.filter((c) => cardHas(c, q)).map((c) => c.id),
      ...attach.media.filter((m) => snap.media[m]?.name.toLowerCase().includes(q)).map(mediaNode),
    ];
  }, [graph, query, list, attach, snap.media]);
  const hit = hits?.length ? hits[hitIdx % hits.length] : null;
  const filtering = vs.filters.some(isActive);

  // ---------- 群選（spec「卡片庫群選」）----------
  const rootRef = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  // 只算看得到的；看不到的（篩選掉、被刪除）從選取裡拿掉
  const picked = useMemo(() => list.filter((c) => sel.has(c.id)).map((c) => c.id), [list, sel]);
  const picking = picked.length > 0;
  useEffect(() => {
    if (picked.length !== sel.size) setSel(new Set(picked));
  }, [picked, sel]);
  const clear = () => setSel(new Set());
  useEffect(clear, [boardId]);

  const toggle = (id: string) => {
    const next = new Set(sel);
    if (!next.delete(id)) next.add(id);
    anchor.current = id;
    setSel(next);
  };
  // ⇧ 點選一段、Ctrl 或 ⌘ 點加選；直接點是打開
  const onCardClick = (e: MouseEvent, id: string) => {
    if (e.shiftKey) {
      const to = list.findIndex((c) => c.id === id);
      const from = list.findIndex((c) => c.id === anchor.current);
      if (from < 0) return toggle(id);
      const range = list.slice(Math.min(from, to), Math.max(from, to) + 1);
      setSel(new Set([...sel, ...range.map((c) => c.id)]));
    } else if (e.metaKey || (e.ctrlKey && !IS_MAC)) toggle(id);
    else if (!e.ctrlKey) {
      clear();
      anchor.current = id;
      setOpenCard(id);
    }
  };
  // Mac 的 Ctrl 點擊是右鍵，收到的是 contextmenu，當加選；其他的右鍵打開選單（設計圖 77b）
  const onCardContext = (e: MouseEvent, id: string) => {
    e.preventDefault();
    if (IS_MAC && e.ctrlKey) return toggle(id);
    if (store.readOnly) return;
    setCtx({ x: e.clientX, y: e.clientY, ids: sel.has(id) ? picked : [id] });
  };

  // ⌘A 全選看得到的、Esc 取消。右欄要滑鼠在上面才接 ⌘A，否則是選白板的物件
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
      if (document.querySelector(".dialog, .focus")) return;
      if (graph) return;
      const all = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && (!column || rootRef.current?.matches(":hover"));
      if (!all && !(e.key === "Escape" && picking)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setSel(new Set(all ? list.map((c) => c.id) : []));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [column, list, picking, graph]);

  /** 卡片庫頁的空白處拖曳：框選；只點一下是取消選取 */
  const onPageDown = (e: PointerEvent) => {
    const page = rootRef.current!;
    const r = page.getBoundingClientRect();
    if (e.button !== 0 || e.clientX > r.left + page.clientWidth) return;
    if ((e.target as Element).closest(".cgrid-card, .ctable-row, .ctable-head, .view-bar, .pills, .graph-view, button, input")) return;
    const start = { x: e.clientX - r.left, y: e.clientY - r.top + page.scrollTop };
    const base = e.shiftKey || e.metaKey ? sel : new Set<string>();
    let moved = false;
    const move = (ev: globalThis.PointerEvent) => {
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top + page.scrollTop;
      if (!moved && Math.hypot(x - start.x, y - start.y) < 4) return;
      moved = true;
      const box = { x: Math.min(x, start.x), y: Math.min(y, start.y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) };
      setMarquee(box);
      const next = new Set(base);
      page.querySelectorAll<HTMLElement>("[data-card]").forEach((el) => {
        const c = el.getBoundingClientRect();
        const left = c.left - r.left;
        const top = c.top - r.top + page.scrollTop;
        if (left < box.x + box.w && left + c.width > box.x && top < box.y + box.h && top + c.height > box.y) next.add(el.dataset.card!);
      });
      setSel(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setMarquee(null);
      if (!moved) setSel(base);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const removePicked = async () => {
    if (!(await confirmDeleteCards(app, picked))) return;
    if (openCard && picked.includes(openCard)) setOpenCard(null);
    clear();
  };
  const addTo = (id: string) => {
    store.undo.stopCapturing();
    const r = A.addCards(store, id, picked);
    clear();
    const dup = r.existed ? `${r.existed} 張已經在這個白板上` : "";
    if (!r.added.length) return app.toast(dup);
    app.toast(`已加到「${boardName(id)}」${dup && `，${dup}`}`, { label: "打開", run: () => app.openBoard(id, { focusItem: r.added[0] }) });
  };
  const narrow = !!openCard && !column && app.layout !== "narrow";
  const searching = searchOpen || !!query;
  const here = (id: string) =>
    column && boardsOf(id).includes(boardId) ? (
      <span className="here" title="在這個白板上" aria-label="在這個白板上">
        <Icon name="board" size={14} />
      </span>
    ) : null;
  const drag = column
    ? (id: string) => ({
        draggable: true,
        onDragStart: (e: DragEvent) => {
          // 拖的是選取的卡片：全部一起拖
          const ids = sel.has(id) ? picked : [id];
          e.dataTransfer.setData(CARD_DRAG, ids.join(","));
          e.dataTransfer.effectAllowed = "copy";
          if (ids.length < 2) return;
          e.dataTransfer.setData(CARDS_DRAG, "1");
          const ghost = document.createElement("div");
          ghost.className = "drag-stack";
          ghost.innerHTML = "<i></i><i></i><b></b><em></em>";
          ghost.querySelector("b")!.textContent = snap.cards[id]?.name || "未命名卡片";
          ghost.querySelector("em")!.textContent = String(ids.length);
          document.body.append(ghost);
          e.dataTransfer.setDragImage(ghost, 20, 20);
          setTimeout(() => ghost.remove());
        },
        onDragEnd: (e: DragEvent) => {
          if (sel.has(id) && e.dataTransfer.dropEffect !== "none") clear();
        },
      })
    : () => ({});

  const newCard = () => {
    store.undo.stopCapturing();
    // 只看想法時新增的也是想法，不然會馬上被篩掉
    setOpenCard(A.createCard(store, undefined, { idea: onlyIdeas }));
  };
  const newFromTemplate = () =>
    fromTemplate(app, ["card"], (t) => {
      const id = applyCard(store, t, { idea: onlyIdeas });
      return () => setOpenCard(id);
    });
  // 文獻不能是想法（spec 待確認 9）：只看不是文獻的
  const allIdeas = (ids: string[]) => ids.filter((id) => !snap.cards[id]?.ref).every((id) => snap.cards[id]?.idea);
  const markIdeas = (ids: string[]) => {
    const on = !allIdeas(ids);
    store.undo.stopCapturing();
    A.setIdea(store, ids, on);
    store.undo.stopCapturing();
  };
  const ideaItem = (ids: string[]) => ({ label: allIdeas(ids) ? "不是想法" : "標成想法", icon: "idea" as const, onSelect: () => markIdeas(ids) });
  const ctxItems = (ids: string[]): CtxItem[] => {
    const one = ids.length === 1;
    const at = ctx;
    const out: CtxItem[] = [];
    if (one) out.push({ label: "打開", icon: "expand", onSelect: () => setOpenCard(ids[0]) });
    if (column) out.push({ label: "放到這個白板", icon: "board", onSelect: () => app.canvas.current?.placeCards(ids) });
    else out.push({ label: "加到白板…", icon: "board", onSelect: () => at && setCtx({ ...at, pick: true }) });
    if (ids.some((id) => !snap.cards[id]?.ref)) out.push(ideaItem(ids));
    out.push({
      label: one ? "永久刪除卡片" : `永久刪除 ${ids.length} 張卡片`,
      icon: "trash",
      danger: true,
      sep: true,
      onSelect: async () => {
        if (!(await confirmDeleteCards(app, ids))) return;
        if (openCard && ids.includes(openCard)) setOpenCard(null);
        clear();
      },
    });
    return out;
  };
  const menuFor = (c: Card) => store.readOnly ? null : (
    <MoreMenu
      className="row-more"
      title="卡片選項"
      items={[
        ...(c.ref ? [] : [ideaItem([c.id])]),
        {
          label: "永久刪除卡片",
          danger: true,
          onSelect: async () => {
            if ((await confirmDeleteCard(app, c.id)) && openCard === c.id) setOpenCard(null);
          },
        },
      ]}
    />
  );
  const sortBy = (field: Sort["field"]) =>
    update({ sort: { field, dir: vs.sort.field === field && vs.sort.dir === "desc" ? "asc" : "desc" } });
  const arrow = (field: Sort["field"]) => (vs.sort.field === field ? (vs.sort.dir === "desc" ? " ↓" : " ↑") : "");

  const searchBox = (
    <label className="view-search">
      <Icon name="search" size={16} />
      <input
        autoFocus={searchOpen}
        placeholder="搜尋"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => !query && setSearchOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hits?.length) {
            e.preventDefault();
            setHitIdx((i) => (i + (e.shiftKey ? hits.length - 1 : 1)) % hits.length);
          }
          if (e.key === "Escape") {
            setQuery("");
            setSearchOpen(false);
          }
        }}
      />
      {hits && <span className="view-search-count">{hits.length ? `${(hitIdx % hits.length) + 1} / ${hits.length}` : "0"}</span>}
      {column && query && (
        <button
          className="icon-btn"
          aria-label="清除搜尋"
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setQuery("");
            setSearchOpen(false);
          }}
        >
          <Icon name="x" size={14} />
        </button>
      )}
    </label>
  );

  const bar = picking ? (
      <div className="view-bar pick-bar">
        <Tip label="取消選取" shortcut="Esc">
          <button className="icon-btn" onClick={clear}>
            <Icon name="x" size={16} />
          </button>
        </Tip>
        <span className="pick-count">已選 {picked.length} 張</span>
        {!store.readOnly && !column && (
          <button className="view-btn" onClick={() => markIdeas(picked)}>
            <Icon name="idea" size={15} />
            {allIdeas(picked) ? "不是想法" : "標成想法"}
          </button>
        )}
        {!column && (
          <button className="view-btn" onClick={() => setSel(new Set(list.map((c) => c.id)))}>
            全選
          </button>
        )}
        <span className="grow" />
        {column ? (
          <>
            <Tip label="全選" shortcut="⌘A">
              <button className="icon-btn" onClick={() => setSel(new Set(list.map((c) => c.id)))}>
                <Icon name="check" size={16} />
              </button>
            </Tip>
            {!store.readOnly && (
              <Tip label={allIdeas(picked) ? "不是想法" : "標成想法"}>
                <button className="icon-btn" onClick={() => markIdeas(picked)}>
                  <Icon name="idea" size={16} />
                </button>
              </Tip>
            )}
            <Tip label="放到這個白板">
              <button
                className="icon-btn"
                onClick={() => {
                  app.canvas.current?.placeCards(picked);
                  clear();
                }}
              >
                <Icon name="board" size={16} />
              </button>
            </Tip>
            <Tip label="刪除">
              <button className="icon-btn danger" onClick={removePicked}>
                <Icon name="trash" size={16} />
              </button>
            </Tip>
          </>
        ) : (
          <>
            <Popover
              align="right"
              button={(_, toggleMenu) => (
                <button className="btn primary small" onClick={toggleMenu}>
                  加到白板
                </button>
              )}
            >
              {(close) => (
                <BoardPicker
                  onPick={(id) => {
                    close();
                    addTo(id);
                  }}
                />
              )}
            </Popover>
            <button className="btn small pick-delete" onClick={removePicked}>
              刪除
            </button>
          </>
        )}
      </div>
    ) : column && searching ? (
        <div className="view-bar">{searchBox}</div>
    ) : (
        <div className="view-bar">
          {(graphPage ? [] : (["list", "grid"] as const)).map((v) => (
            <Tip key={v} label={v === "list" ? "清單" : "方格"}>
              <button className={`view-tab icon-only${view === v ? " on" : ""}`} onClick={() => update({ view: v })}>
                <Icon name={v} size={16} />
              </button>
            </Tip>
          ))}
          <span className="grow" />
          <Tip label="只看想法">
            <button className={`icon-btn idea-toggle${onlyIdeas ? " on" : ""}`} aria-pressed={onlyIdeas} onClick={() => setOnlyIdeas(!onlyIdeas)}>
              <Icon name="idea" size={16} />
            </button>
          </Tip>
          <Popover
            align="right"
            button={(_, toggle) => (
              <Tip label="篩選">
                <button className={`icon-btn${filtering ? " on" : ""}`} onClick={toggle}>
                  <Icon name="filter" size={16} />
                </button>
              </Tip>
            )}
          >
            {(close) => (
              <div className="menu-list">
                <div className="menu-label">篩選欄位</div>
                {(Object.keys(FIELD_NAMES) as FilterField[]).map((f) => (
                  <button
                    key={f}
                    onClick={() => {
                      close();
                      addFilter(f);
                    }}
                  >
                    {FIELD_NAMES[f]}
                  </button>
                ))}
              </div>
            )}
          </Popover>
          {!graph && <Popover
            align="right"
            button={(_, toggle) => (
              <Tip label="排序">
                <button className="icon-btn" onClick={toggle}>
                  <Icon name="sort" size={16} />
                </button>
              </Tip>
            )}
          >
            {() => (
              <div className="menu-list">
                <div className="menu-label">排序依據</div>
                {(Object.keys(SORT_NAMES) as Sort["field"][]).map((f) => (
                  <button key={f} className={vs.sort.field === f ? "checked" : ""} onClick={() => update({ sort: { ...vs.sort, field: f } })}>
                    {SORT_NAMES[f]}
                    {vs.sort.field === f && <Icon name="check" size={16} />}
                  </button>
                ))}
                <div className="menu-sep" />
                {(["desc", "asc"] as const).map((d) => (
                  <button key={d} className={vs.sort.dir === d ? "checked" : ""} onClick={() => update({ sort: { ...vs.sort, dir: d } })}>
                    {d === "desc" ? "新到舊／Z→A" : "舊到新／A→Z"}
                    {vs.sort.dir === d && <Icon name="check" size={16} />}
                  </button>
                ))}
              </div>
            )}
          </Popover>}
          {searching ? (
            searchBox
          ) : (
            <Tip label="搜尋">
              <button className="icon-btn" onClick={() => setSearchOpen(true)}>
                <Icon name="search" />
              </button>
            </Tip>
          )}
          {!graphPage && <span className="new-group">
            <Tip label="新卡片">
              <button className="btn primary small icon-only" onClick={newCard}>
                <Icon name="plus" />
              </button>
            </Tip>
            {!store.readOnly && <FromTemplateButton small onClick={newFromTemplate} />}
          </span>}
        </div>
    );

  const pills = vs.filters.length > 0 && (
          <div className="pills">
            {vs.filters.map((f) => (
              <Popover
                key={f.id}
                open={editing === f.id}
                onOpenChange={(v) => setEditing(v ? f.id : null)}
                button={(_, toggle) => (
                  <button className={`pill${isActive(f) ? " active" : ""}`} onClick={toggle}>
                    {f.field === "board" && <Icon name="board" size={15} />}
                    {f.field === "kind" && <Icon name="idea" size={15} />}
                    {f.field === "source" && <Icon name="filePdf" size={15} />}
                    <span>{filterLabel(f, boardName, (m) => snap.media[m]?.name ?? "已刪除的檔案")}</span>
                    <Icon name="chevD" size={14} />
                  </button>
                )}
              >
                {(close) => (
                  <FilterEditor
                    attach={graphPage}
                    filter={f}
                    onChange={setFilter}
                    onRemove={() => {
                      close();
                      removeFilter(f.id);
                    }}
                  />
                )}
              </Popover>
            ))}
            <Popover
              button={(_, toggle) => (
                <Tip label="新增篩選">
                  <button className="pill-add icon-only" onClick={toggle}>
                    <Icon name="plus" size={14} />
                  </button>
                </Tip>
              )}
            >
              {(close) => (
                <div className="menu-list">
                  {(Object.keys(FIELD_NAMES) as FilterField[]).map((fl) => (
                    <button
                      key={fl}
                      onClick={() => {
                        close();
                        addFilter(fl);
                      }}
                    >
                      {FIELD_NAMES[fl]}
                    </button>
                  ))}
                </div>
              )}
            </Popover>
          </div>
  );

  const content =
        own(store, snap.cards).length === 0 ? (
          <div className="page-empty">
            <div>還沒有卡片</div>
            <Tip label="新卡片">
              <button className="btn primary icon-only" onClick={newCard}>
                <Icon name="plus" />
              </button>
            </Tip>
          </div>
        ) : list.length === 0 ? (
          <div className="page-empty">
            <div>{filtering ? "沒有符合篩選條件的卡片" : onlyIdeas && !query ? "還沒有想法" : "沒有符合的卡片"}</div>
            {(filtering || onlyIdeas) && (
              <button
                className="btn"
                onClick={() => {
                  update({ filters: [] });
                  setOnlyIdeas(false);
                }}
              >
                清除篩選
              </button>
            )}
          </div>
        ) : graph ? (
          <GraphView
            store={store}
            cards={list}
            attach={attach}
            mediaInfo={(m) => snap.media[m]}
            matches={hits}
            current={hit}
            colorOf={(id) => usage[id]?.color ?? "default"}
            selected={mediaOpen && !openCard ? mediaNode(mediaOpen) : openCard}
            onOpen={(id) => {
              if (isMediaNode(id)) {
                setOpenCard(null);
                setMediaOpen(id.slice(2));
              } else {
                setMediaOpen(null);
                setOpenCard(id);
              }
            }}
            onFocus={(id) => {
              const m = isMediaNode(id) ? snap.media[id.slice(2)] : null;
              if (m) openMedia(m, app);
              else if (!isMediaNode(id)) app.openFocus(id);
            }}
            onContext={(e, id) => {
              e.preventDefault();
              if (isMediaNode(id)) {
                const m = snap.media[id.slice(2)];
                if (m) setMediaCtx({ x: e.clientX, y: e.clientY, id: m.id });
                return;
              }
              if (store.readOnly) return;
              setCtx({ x: e.clientX, y: e.clientY, ids: [id] });
            }}
          />
        ) : view === "list" ? (
          <div className="ctable">
            <div className="ctable-head">
              <button className="col-title" onClick={() => sortBy("title")}>
                名字{arrow("title")}
              </button>
              {!narrow && !column && <span className="col-body">內容</span>}
              {column ? <span /> : <span className="col-boards">所在白板</span>}
              <button className="col-time" onClick={() => sortBy("updatedAt")}>
                最後修改{arrow("updatedAt")}
              </button>
            </div>
            {list.map((c) => {
              const u = usage[c.id];
              return (
                <div key={c.id} data-card={c.id} className={`ctable-row${openCard === c.id ? " on" : ""}${sel.has(c.id) ? " picked" : ""}`} {...drag(c.id)} onClick={(e) => onCardClick(e, c.id)} onContextMenu={(e) => onCardContext(e, c.id)}>
                  <span className="col-title">
                    {u && u.color !== "default" && <span className={`bar c-${u.color}`} />}
                    {c.ref ? <RefMark /> : c.idea && <IdeaMark />}
                    <span className={c.name ? "" : "empty"}>
                      {c.name || "未命名卡片"}
                      <Aka card={c} query={query} />
                    </span>
                  </span>
                  {!narrow && !column && <span className="col-body">{c.rest.split("\n")[0]}</span>}
                  {column ? (
                    <span>{here(c.id)}</span>
                  ) : (
                    <span className="col-boards">
                      <BoardChips ids={boardsOf(c.id)} max={narrow ? 1 : 2} cardId={c.id} />
                    </span>
                  )}
                  <span className="col-time">{formatTime(c.updatedAt)}</span>
                  {menuFor(c)}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cgrid">
            {list.map((c) => {
              const u = usage[c.id];
              const bs = boardsOf(c.id);
              const body = A.cardBody(store, c.id);
              return (
                <div
                  key={c.id}
                  data-card={c.id}
                  className={`cgrid-card c-${u?.color ?? "default"}${openCard === c.id ? " on" : ""}${sel.has(c.id) ? " picked" : ""}`}
                  {...drag(c.id)}
                  onClick={(e) => onCardClick(e, c.id)} onContextMenu={(e) => onCardContext(e, c.id)}
                >
                  {/* 和白板卡片一樣顯示整份內容，標題照級別放大；標註卡片的名字是原文，下面一行來源，內文是附註。
                      文獻和白板上的書目卡一樣先寫書目與標題（標題不在內文裡），筆記接在下面 */}
                  {c.ref ? (
                    <div className="cgrid-body">
                      <div className="ref-card">
                        {byline(c.ref) && (
                          <div className="ref-card-by">
                            <span>{byline(c.ref)}</span>
                          </div>
                        )}
                        <div className={`ref-card-title${c.name ? "" : " empty"}`}>{c.name || "未命名文獻"}</div>
                        <Aka card={c} query={query} />
                      </div>
                      {body && c.rest.trim() && <RichView fragment={body} className="card-body" />}
                    </div>
                  ) : isAnnoCard(c) ? (
                    <div className="cgrid-body">
                      <AnnoLine card={c} withName />
                      {body && (c.rest.trim() || c.anno.named) && <RichView fragment={body} className="card-body" />}
                    </div>
                  ) : c.name && body ? (
                    <div className="cgrid-body">
                      <RichView fragment={body} className="card-body" />
                    </div>
                  ) : (
                    <div className="cgrid-title empty">未命名卡片</div>
                  )}
                  <div className="cgrid-meta">
                    {c.ref ? <RefMark /> : c.idea && <IdeaMark />}
                    {here(c.id)}
                    {bs.length ? `${boardName(bs[0])}${bs.length > 1 ? ` +${bs.length - 1}` : ""}` : "不在白板上"}・{formatTime(c.updatedAt)}
                  </div>
                  {menuFor(c)}
                </div>
              );
            })}
          </div>
        );

  // 附件的右鍵選單：和媒體庫一樣，但沒有刪除
  const [mediaCtx, setMediaCtx] = useState<{ x: number; y: number; id: string } | null>(null);
  const uses = useMemo(() => (graphPage ? mediaUses(store) : new Map()), [graphPage, store, snap]); // eslint-disable-line react-hooks/exhaustive-deps
  const mediaMenuEl = mediaCtx && snap.media[mediaCtx.id] && (
    <ContextMenu
      x={mediaCtx.x}
      y={mediaCtx.y}
      items={mediaMenu(snap.media[mediaCtx.id], app, uses).filter((i) => !i.danger)}
      onClose={() => setMediaCtx(null)}
    />
  );
  // 卡片面板打開了就關掉媒體面板
  useEffect(() => {
    if (openCard) setMediaOpen(null);
  }, [openCard]);
  const panelMedia = graphPage && mediaOpen && !openCard && snap.media[mediaOpen] ? mediaOpen : null;

  const menu = ctx && (
    ctx.pick ? (
      <FloatingPicker
        x={ctx.x}
        y={ctx.y}
        onClose={() => setCtx(null)}
        onPick={(id) => {
          const ids = ctx.ids;
          setCtx(null);
          store.undo.stopCapturing();
          const r = A.addCards(store, id, ids);
          clear();
          const dup = r.existed ? `${r.existed} 張已經在這個白板上` : "";
          if (!r.added.length) return app.toast(dup);
          app.toast(`已加到「${boardName(id)}」${dup && `，${dup}`}`, { label: "打開", run: () => app.openBoard(id, { focusItem: r.added[0] }) });
        }}
      />
    ) : (
      <ContextMenu x={ctx.x} y={ctx.y} items={ctxItems(ctx.ids)} onClose={() => setCtx(null)} />
    )
  );

  if (column)
    return (
      <div className="lib-view" ref={rootRef}>
        {bar}
        {pills}
        <div className="lib-scroll">{content}</div>
        {menu}
      </div>
    );
  if (graphPage)
    return (
      <div className="graph-page">
        <div className={`page cards-page graph-mode${narrow ? " narrow" : ""}`} ref={rootRef}>
          <div className="page-inner">
            <div className="page-head">
              <h1 className="page-title">關係圖</h1>
            </div>
            {bar}
            {pills}
            {content}
          </div>
          {menu}
          {mediaMenuEl}
        </div>
        {panelMedia && <MediaPanel key={panelMedia} id={panelMedia} uses={uses.get(panelMedia) ?? []} allUses={uses} onClose={() => setMediaOpen(null)} />}
      </div>
    );
  return (
    <div className={`page cards-page${narrow ? " narrow" : ""}`} ref={rootRef} onPointerDown={onPageDown}>
      {marquee && <div className="page-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
      <div className="page-inner">
        <div className="page-head">
          <h1 className="page-title">卡片庫</h1>
          {(!store.readOnly || remote) && (
            <MoreMenu title="更多" items={[...(store.readOnly ? [] : [{ label: "最近刪除", icon: "trash" as const, onSelect: app.openDeleted }]), ...aiMenu(remote)]} />
          )}
        </div>
        {bar}
        {pills}
        {content}
      </div>
      {menu}
    </div>
  );
}

/** 文獻的小圖示（名字前面的 ❡） */
function RefMark() {
  return (
    <span className="ref-mark" title="文獻" aria-label="文獻">
      <Icon name="ref" size={14} />
    </span>
  );
}

/** 想法標籤的小圖示（名字前面的綠色 ✦） */
function IdeaMark() {
  return (
    <span className="idea-mark" title="想法" aria-label="想法">
      <Icon name="idea" size={14} />
    </span>
  );
}

/** 右鍵選單的「加到白板…」：在原處換成選白板；點外面、Esc 關掉 */
function FloatingPicker({ x, y, onPick, onClose }: { x: number; y: number; onPick(id: string): void; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="menu ctx-menu" style={{ left: Math.min(x, innerWidth - 280), top: Math.min(y, innerHeight - 340) }} onPointerDown={(e) => e.stopPropagation()}>
      <BoardPicker onPick={onPick} />
    </div>
  );
}

/** 選一個白板（「加到白板」的選單） */
function BoardPicker({ onPick }: { onPick(id: string): void }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");
  const name = (t: string) => t || "未命名白板";
  const boards = Object.values(snap.boards)
    .filter((b) => name(b.title).toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div className="filter-editor">
      <label className="fe-search">
        <Icon name="search" size={16} />
        <input autoFocus placeholder="搜尋白板" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="fe-list board-pick">
        {boards.map((b) => (
          <button key={b.id} onClick={() => onPick(b.id)}>
            <Icon name="board" size={16} />
            <span>{name(b.title)}</span>
          </button>
        ))}
        {!boards.length && <div className="menu-label">{q ? "沒有符合的白板" : "還沒有白板"}</div>}
      </div>
    </div>
  );
}

function BoardChips({ ids, max, cardId }: { ids: string[]; max: number; cardId: string }) {
  const { store, openBoard } = useApp();
  const snap = useSnapshot(store);
  if (!ids.length) return <span className="muted">不在白板上</span>;
  return (
    <>
      {ids.slice(0, max).map((id) => (
        <button
          key={id}
          className="chip"
          title="打開白板並移到這張卡片"
          onClick={(e) => {
            e.stopPropagation();
            openBoard(id, { focusCard: cardId });
          }}
        >
          <Icon name="board" size={15} />
          {snap.boards[id]?.title || "未命名白板"}
        </button>
      ))}
      {ids.length > max && <span className="chip-more">+{ids.length - max}</span>}
    </>
  );
}

/** 膠囊打開的選單：依欄位修改條件，最下面是「刪除篩選」 */
function FilterEditor({ filter: f, onChange, onRemove, attach }: { filter: Filter; onChange(f: Filter): void; onRemove(): void; attach?: boolean }) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [q, setQ] = useState("");

  let body: React.ReactNode = null;
  let op: React.ReactNode = null;
  if (f.field === "board") {
    const boards = Object.values(snap.boards)
      .filter((b) => (b.title || "未命名白板").toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const toggle = (id: string) =>
      onChange({ ...f, mode: "any", boards: f.boards.includes(id) ? f.boards.filter((x) => x !== id) : [...f.boards, id] });
    op = <span className="fe-op">包含任一</span>;
    body = (
      <>
        <label className="fe-search">
          <Icon name="search" size={16} />
          <input autoFocus placeholder="搜尋" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="fe-list">
          {boards.map((b) => (
            <label key={b.id} className="fe-check">
              <input type="checkbox" checked={f.mode === "any" && f.boards.includes(b.id)} onChange={() => toggle(b.id)} />
              <Icon name="board" size={16} />
              <span>{b.title || "未命名白板"}</span>
            </label>
          ))}
        </div>
        <div className="menu-sep" />
        <label className="fe-check">
          <input
            type="checkbox"
            checked={f.mode === "none"}
            onChange={() => onChange({ ...f, mode: f.mode === "none" ? "any" : "none", boards: [] })}
          />
          <span>不在任何白板上</span>
        </label>
      </>
    );
  } else if (f.field === "kind") {
    body = (
      <div className="fe-list">
        {(Object.keys(KIND_NAMES) as Kind[]).filter((k) => attach || k !== "attach").map((k) => (
          <label key={k} className="fe-check">
            <input type="radio" name={`k-${f.id}`} checked={f.is === k} onChange={() => onChange({ ...f, is: k })} />
            {k === "idea" && <Icon name="idea" size={16} />}
            {k === "ref" && <Icon name="ref" size={16} />}
            {k === "anno" && <Icon name="pencil" size={16} />}
            {k === "attach" && <Icon name="filePdf" size={16} />}
            <span>{KIND_NAMES[k]}</span>
          </label>
        ))}
      </div>
    );
  } else if (f.field === "source") {
    // 有標註卡片的檔案
    const files = [...new Set(Object.values(snap.cards).flatMap((c) => (c.anno ? [c.anno.media] : [])))]
      .map((id) => ({ id, name: snap.media[id]?.name ?? "已刪除的檔案" }))
      .filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
    const toggle = (id: string) => onChange({ ...f, media: f.media.includes(id) ? f.media.filter((x) => x !== id) : [...f.media, id] });
    op = <span className="fe-op">包含任一</span>;
    body = (
      <>
        <label className="fe-search">
          <Icon name="search" size={16} />
          <input autoFocus placeholder="搜尋檔案" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="fe-list">
          {files.map((m) => (
            <label key={m.id} className="fe-check">
              <input type="checkbox" checked={f.media.includes(m.id)} onChange={() => toggle(m.id)} />
              <Icon name="filePdf" size={16} />
              <span>{m.name}</span>
            </label>
          ))}
          {!files.length && <div className="menu-label">還沒有標註過的檔案</div>}
        </div>
      </>
    );
  } else if (f.field === "title" || f.field === "body") {
    op = (
      <select className="fe-select" value={f.op} onChange={(e) => onChange({ ...f, op: e.target.value as TextOp })}>
        {(Object.keys(TEXT_OPS) as TextOp[]).map((o) => (
          <option key={o} value={o}>
            {TEXT_OPS[o]}
          </option>
        ))}
      </select>
    );
    body = (
      <label className="fe-search">
        <input autoFocus placeholder="輸入文字" value={f.text} onChange={(e) => onChange({ ...f, text: e.target.value })} />
      </label>
    );
  } else {
    const df = f as DateFilter;
    body = (
      <div className="fe-list">
        {(Object.keys(DATE_OPS) as DateOp[]).map((o) => (
          <label key={o} className="fe-check">
            <input type="radio" name={`d-${df.id}`} checked={df.op === o} onChange={() => onChange({ ...df, op: o })} />
            <span>{DATE_OPS[o]}</span>
          </label>
        ))}
        {(df.op === "after" || df.op === "before") && (
          <DateField className="fe-date" value={df.date || undefined} onSet={(date) => onChange({ ...df, date: date ?? "" })} />
        )}
      </div>
    );
  }

  return (
    <div className="filter-editor">
      <div className="fe-head">
        <span className="fe-field">{FIELD_NAMES[f.field]}</span>
        {op}
      </div>
      {body}
      <div className="menu-sep" />
      <button className="fe-remove" onClick={onRemove}>
        <Icon name="trash" size={16} />
        刪除篩選
      </button>
    </div>
  );
}
