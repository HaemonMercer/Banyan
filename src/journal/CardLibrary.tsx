import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DeskMenu } from "../desk/DeskMenu";
import { fetchMissingMedia, mediaUrl } from "../editor/media";
import { CalendarIcon, CloseIcon, DeskIcon, HashIcon, LayersIcon, PlusIcon, SearchIcon, SortIcon, TrashIcon } from "../editor/icons";
import {
  applyLibraryFilter,
  CARD_SORTS,
  CARD_TYPES,
  DATE_RANGES,
  filterCards,
  gatherCards,
  isFiltered,
  NO_FILTER,
  sortCards,
  tagCounts,
  type CardSort,
  type CardSources,
  type DateRange,
  type GatheredCard,
  type LibraryFilter,
} from "./dayBoards";
import { dayTitle } from "./journal";
import type { Card } from "../desk/board";
import type { Docs } from "./useJournals";
import "./cardLibrary.css";

/**
 * Card Library（側邊欄的獨立頁面，參考 Heptabase 的 Card Library）：所有日子白板上的卡片排成一格一格，
 * 上方搜尋與「+ Card」、種類／日期／標籤篩選、排序，下方是張數。點卡片打開那天的白板並選取它；
 * 卡片右上角可以放到 Desk 的白板。
 *
 * 選取（參考檔案總管與 Heptabase）：卡片右上角的圓圈、Ctrl＋點一下加選／取消、Shift＋點一下選一段、
 * 在空白處拖曳框選（按著 Ctrl 或 Shift 是加選）、Ctrl＋A 選全部顯示中的、Esc 取消；有選取時點卡片就是加選／取消。
 * 下方換成選取列：Add to Desk（一次放好幾張）、Delete（可以 Undo）。
 *
 * 有 `pick` 時是挑選模式（Desk 白板按 J 的對話框 `CardsDialog` 用同一個畫面）：點卡片是勾選、可以選好幾張，
 * 下方多了 Select all、Cancel、Add；已經在那張白板上的標「On board」、不能選。
 */

/** 選了哪些：每天的卡片 id */
export type CardPicks = Map<string, string[]>;

export interface PickMode {
  /** 不列出的日子（日記的白板自己那天） */
  exclude?: string;
  /** 這張卡片已經在那張白板上了 */
  onBoard: (date: string, card: Card) => boolean;
  onAdd: (picks: CardPicks) => void;
  onClose: () => void;
}

const pickKey = (date: string, id: string) => `${date}\u0000${id}`;

/** 選取的鍵 → 每天的卡片 id */
function toPicks(keys: Iterable<string>): CardPicks {
  const out: CardPicks = new Map();
  for (const k of keys) {
    const [date, id] = k.split("\u0000");
    out.set(date, [...(out.get(date) ?? []), id]);
  }
  return out;
}

/** 框選：和這個矩形（畫面座標）相交的卡片 */
function cellsIn(root: HTMLElement, r: { x0: number; y0: number; x1: number; y1: number }): string[] {
  const out: string[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(".cl-cell[data-key]")) {
    const b = el.getBoundingClientRect();
    if (b.right >= r.x0 && b.left <= r.x1 && b.bottom >= r.y0 && b.top <= r.y1) out.push(el.dataset.key!);
  }
  return out;
}

const UI_KEY = "banyan.cardLibrary";

function loadUi(key: string): { filter: LibraryFilter; sort: CardSort } {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    const f = v?.filter ?? {};
    return {
      filter: {
        types: Array.isArray(f.types) ? f.types.filter((x: unknown) => typeof x === "string") : [],
        range: DATE_RANGES.some((r) => r.id === f.range) ? f.range : "any",
        tags: Array.isArray(f.tags) ? f.tags.filter((x: unknown) => typeof x === "string") : [],
      },
      sort: CARD_SORTS.some((s) => s.id === v?.sort) ? v.sort : "newest",
    };
  } catch {
    return { filter: NO_FILTER, sort: "newest" };
  }
}

const Chevron = () => (
  <svg className="cl-chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
    <path d="M2.5 4l2.5 2.5L7.5 4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** 篩選列的一個按鈕＋下拉選單 */
function FilterChip(props: { icon: ReactNode; label: ReactNode; active: boolean; children: (close: () => void) => ReactNode; align?: "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    // 捕捉階段先收：Esc 只關這個選單（標成已處理，對話框就不會跟著關）
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  return (
    <div className="cl-chip-wrap" ref={ref}>
      <button className={`cl-chip${props.active ? " active" : ""}${open ? " open" : ""}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {props.icon}
        <span className="cl-chip-label">{props.label}</span>
        <Chevron />
      </button>
      {open && <div className={`popover cl-pop${props.align === "right" ? " right" : ""}`}>{props.children(() => setOpen(false))}</div>}
    </div>
  );
}

function Check(props: { on: boolean }) {
  return <span className={`cl-check${props.on ? " on" : ""}`} aria-hidden />;
}

export function CardLibrary(props: {
  boards: Docs;
  pages: Docs;
  journals: Docs;
  now: string;
  onOpenCard?: (date: string, id: string) => void;
  /** 「+ Card」：在今天的白板上貼一張便利貼（text 是搜尋框裡的字）並打開 */
  onNewCard?: (text: string) => void;
  deskFiles?: string[];
  /** 放到 Desk 檔案的白板（file 是 null＝新增一個檔案），回傳檔名 */
  onAddToDesk?: (picks: CardPicks, file: string | null) => string;
  /** 刪掉這些卡片，回傳復原用的函式 */
  onDelete?: (picks: CardPicks) => () => void;
  onOpenFile?: (name: string) => void;
  /** 挑選模式（Desk 白板的 J） */
  pick?: PickMode;
}) {
  const { boards, pages, journals, now, pick } = props;
  const exclude = pick?.exclude;
  // 挑選模式的篩選、排序另外記
  const uiKey = pick ? `${UI_KEY}.pick` : UI_KEY;
  const [query, setQuery] = useState("");
  const [ui, setUi] = useState(() => loadUi(uiKey));
  const { filter, sort } = ui;
  useEffect(() => {
    try {
      localStorage.setItem(uiKey, JSON.stringify(ui));
    } catch {
      /* 記不住篩選也沒關係 */
    }
  }, [ui, uiKey]);
  const [picked, setPicked] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (pick) searchRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setFilter = (f: Partial<LibraryFilter>) => setUi((u) => ({ ...u, filter: { ...u.filter, ...f } }));

  const src = useMemo<CardSources>(
    () => ({ page: (n) => pages.view[n], day: (d) => journals.view[d], dayTitle: (d) => dayTitle(d, now) }),
    [pages.view, journals.view, now],
  );
  const contents = useMemo(() => {
    const out: Record<string, string> = {};
    for (const d of boards.dates ?? []) if (d !== exclude && boards.view[d]) out[d] = boards.view[d];
    return out;
  }, [boards.dates, boards.view, exclude]);
  // 參照別張的卡片（daycard）不列：原本那張已經在裡面
  const all = useMemo(() => gatherCards(contents, src).filter((g) => g.kind !== "daycard"), [contents, src]);
  const searched = useMemo(() => filterCards(all, query, src), [all, query, src]);
  const shown = useMemo(() => sortCards(applyLibraryFilter(searched, filter, now), sort), [searched, filter, now, sort]);
  const tags = useMemo(() => tagCounts(all), [all]);
  // 每個種類有幾張（選單裡的數字）
  const typeCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of CARD_TYPES) m.set(t.id, all.filter((g) => t.kinds.includes(g.kind)).length);
    return m;
  }, [all]);

  const [adding, setAdding] = useState<{ keys: string[]; x: number; y: number; above?: boolean } | null>(null);
  const [toast, setToast] = useState<{ text: string; file?: string; undo?: () => void } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.undo ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // 頁面上的選取（挑選模式不用）：只留還在的卡片
  const [selRaw, setSel] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const allKeys = useMemo(() => new Set(all.map((g) => pickKey(g.date, g.card.id))), [all]);
  const sel = useMemo(() => selRaw.filter((k) => allKeys.has(k)), [selRaw, allKeys]);
  const selSet = new Set(sel);
  const shownKeys = shown.map((g) => pickKey(g.date, g.card.id));
  const allShownSel = shownKeys.length > 0 && shownKeys.every((k) => selSet.has(k));
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const clickCard = (g: GatheredCard, e: React.MouseEvent) => {
    const k = pickKey(g.date, g.card.id);
    if (e.shiftKey && anchor.current && shownKeys.includes(anchor.current)) {
      const a = shownKeys.indexOf(anchor.current);
      const b = shownKeys.indexOf(k);
      const range = shownKeys.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSel((s) => (e.ctrlKey || e.metaKey ? [...new Set([...s, ...range])] : range));
      return;
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey || sel.length) {
      anchor.current = k;
      setSel((s) => toggle(s, k));
      return;
    }
    props.onOpenCard?.(g.date, g.card.id);
  };
  const toggleSel = (g: GatheredCard) => {
    const k = pickKey(g.date, g.card.id);
    anchor.current = k;
    setSel((s) => toggle(s, k));
  };
  /** 在卡片以外的空白處按下：拖曳是框選，沒拖就是取消選取 */
  const startBox = (e: React.PointerEvent) => {
    if (pick || e.button !== 0 || (e.target as HTMLElement).closest(".cl-cell, button, input, .popover, .cl-foot")) return;
    const root = rootRef.current;
    if (!root) return;
    const keep = e.ctrlKey || e.metaKey || e.shiftKey ? sel : [];
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      if (!moved) {
        // 拖曳中不要選到卡片上的字
        root.classList.add("boxing");
        window.getSelection()?.removeAllRanges();
      }
      moved = true;
      const r = { x0: Math.min(x0, ev.clientX), y0: Math.min(y0, ev.clientY), x1: Math.max(x0, ev.clientX), y1: Math.max(y0, ev.clientY) };
      setBox(r);
      setSel([...new Set([...keep, ...cellsIn(root, r)])]);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      root.classList.remove("boxing");
      setBox(null);
      if (!moved && !keep.length) setSel([]);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const deleteSel = () => {
    if (!sel.length || !props.onDelete) return;
    const n = sel.length;
    const undo = props.onDelete(toPicks(sel));
    setSel([]);
    setToast({ text: n > 1 ? `Deleted ${n} cards` : "Deleted 1 card", undo });
  };

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  // 挑選模式
  const pickedSet = new Set(picked);
  const selectable = pick ? shown.filter((g) => !pick.onBoard(g.date, g.card)) : [];
  const allShownPicked = selectable.length > 0 && selectable.every((g) => pickedSet.has(pickKey(g.date, g.card.id)));
  const addPicked = () => {
    if (!pick || !picked.length) return;
    pick.onAdd(toPicks(picked));
  };
  const typeLabel = filter.types.length
    ? CARD_TYPES.filter((t) => filter.types.includes(t.id))
        .map((t) => t.label)
        .join(", ")
    : "Card type";
  const rangeLabel = filter.range === "any" ? "Date" : DATE_RANGES.find((r) => r.id === filter.range)!.label;

  return (
    <div
      ref={rootRef}
      className={`card-library${pick ? " picking" : ""}${sel.length ? " selecting" : ""}`}
      tabIndex={-1}
      onPointerDown={startBox}
      onKeyDown={(e) => {
        if (pick && e.key === "Enter" && (e.ctrlKey || e.metaKey || e.target === searchRef.current) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          addPicked();
        }
        if (pick || e.defaultPrevented || e.nativeEvent.isComposing) return;
        if ((e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
          e.preventDefault();
          setSel(shownKeys);
        } else if (e.key === "Escape" && sel.length && !adding) {
          // 選單開著時 Esc 只關選單（DeskMenu 自己收）
          e.preventDefault();
          setSel([]);
        } else if ((e.key === "Delete" || e.key === "Backspace") && sel.length) {
          e.preventDefault();
          deleteSel();
        }
      }}
    >
      <div className="cl-top">
        <label className="cl-search">
          <SearchIcon />
          <input ref={searchRef} value={query} placeholder="Find a card…" spellCheck={false} onChange={(e) => setQuery(e.target.value)} aria-label="Find a card" />
          {query && (
            <button className="cl-clear-q" onClick={() => setQuery("")} title="Clear" aria-label="Clear search">
              <CloseIcon />
            </button>
          )}
        </label>
        {props.onNewCard && (
          <button className="cl-btn" onClick={() => props.onNewCard?.(query.trim())} title="Add a sticky note to today's whiteboard">
            <PlusIcon /> Card
          </button>
        )}
      </div>

      <div className="cl-filters">
        <FilterChip icon={<LayersIcon />} label={typeLabel} active={filter.types.length > 0}>
          {() => (
            <>
              {CARD_TYPES.filter((t) => typeCount.get(t.id) || filter.types.includes(t.id)).map((t) => (
                <button key={t.id} className="cl-opt" onClick={() => setFilter({ types: toggle(filter.types, t.id) })}>
                  <Check on={filter.types.includes(t.id)} />
                  <span className="cl-opt-label">{t.label}</span>
                  <span className="cl-opt-n">{typeCount.get(t.id)}</span>
                </button>
              ))}
              {all.length === 0 && <div className="popover-empty">No cards yet</div>}
            </>
          )}
        </FilterChip>
        <FilterChip icon={<CalendarIcon />} label={rangeLabel} active={filter.range !== "any"}>
          {(close) =>
            DATE_RANGES.map((r) => (
              <button
                key={r.id}
                className="cl-opt"
                onClick={() => {
                  setFilter({ range: r.id as DateRange });
                  close();
                }}
              >
                <Check on={filter.range === r.id} />
                <span className="cl-opt-label">{r.label}</span>
              </button>
            ))
          }
        </FilterChip>
        <span className="cl-sep" />
        <FilterChip
          icon={<HashIcon />}
          label={
            filter.tags.length ? (
              <>
                {filter.tags.join(", ")} <span className="cl-chip-n">{shown.length}</span>
              </>
            ) : (
              "Tags"
            )
          }
          active={filter.tags.length > 0}
        >
          {() =>
            tags.length ? (
              <div className="cl-tag-list">
                {tags.map((t) => (
                  <button key={t.tag} className="cl-opt" onClick={() => setFilter({ tags: toggle(filter.tags, t.tag) })}>
                    <Check on={filter.tags.some((x) => x.toLowerCase() === t.tag.toLowerCase())} />
                    <span className="cl-opt-label">#{t.tag}</span>
                    <span className="cl-opt-n">{t.count}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="popover-empty">No tags yet — write #tag in a card</div>
            )
          }
        </FilterChip>
        {isFiltered(filter) && (
          <button className="cl-reset" onClick={() => setFilter(NO_FILTER)} title="Clear all filters" aria-label="Clear all filters">
            <CloseIcon />
          </button>
        )}
        <span className="cl-grow" />
        <FilterChip icon={<SortIcon />} label={CARD_SORTS.find((s) => s.id === sort)!.label} active={false} align="right">
          {(close) =>
            CARD_SORTS.map((s) => (
              <button
                key={s.id}
                className="cl-opt"
                onClick={() => {
                  setUi((u) => ({ ...u, sort: s.id }));
                  close();
                }}
              >
                <Check on={sort === s.id} />
                <span className="cl-opt-label">{s.label}</span>
              </button>
            ))
          }
        </FilterChip>
      </div>

      <div className="cl-body">
        {!boards.ready ? (
          <div className="cl-empty">Loading…</div>
        ) : all.length === 0 ? (
          <div className="cl-empty">No cards yet. Press “+ Card”, or add notes, pages and images to a day's Whiteboard in Journals.</div>
        ) : shown.length === 0 ? (
          <div className="cl-empty">No cards match.</div>
        ) : (
          <div className="cl-grid">
            {shown.map((g) => (
              <LibraryCard
                key={`${g.date}:${g.card.id}`}
                g={g}
                now={now}
                pick={pick ? { on: pick.onBoard(g.date, g.card), picked: pickedSet.has(pickKey(g.date, g.card.id)) } : undefined}
                selected={!pick && selSet.has(pickKey(g.date, g.card.id))}
                selecting={sel.length > 0}
                onToggle={() => toggleSel(g)}
                onOpen={(e) => {
                  if (!pick) return clickCard(g, e);
                  const k = pickKey(g.date, g.card.id);
                  setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
                }}
                onAdd={(e) => {
                  const host = e.currentTarget.closest(".card-library")!.getBoundingClientRect();
                  const r = e.currentTarget.getBoundingClientRect();
                  const k = pickKey(g.date, g.card.id);
                  // 這張在選取裡就整批放，否則只放這張
                  const keys = selSet.has(k) ? sel : [k];
                  setAdding(adding?.keys.includes(k) ? null : { keys, x: r.left - host.left, y: r.bottom - host.top + 4 });
                }}
              />
            ))}
          </div>
        )}
      </div>

      <div className="cl-foot">
        <span>Count</span>
        <span className="cl-foot-n">{shown.length}</span>
        {!pick && sel.length > 0 && (
          <>
            <span className="cl-sep" />
            <span className="cl-picked">{sel.length} selected</span>
            <button className="cl-link" onClick={() => setSel(allShownSel ? [] : shownKeys)}>
              {allShownSel ? "Unselect all" : query || isFiltered(filter) ? "Select all shown" : "Select all"}
            </button>
            <button className="cl-link" onClick={() => setSel([])} title="Clear selection (Esc)">
              Clear
            </button>
            <span className="cl-sep" />
            {props.onAddToDesk && (
              <button
                className="cl-btn cl-sel-desk"
                onClick={(e) => {
                  const host = e.currentTarget.closest(".card-library")!.getBoundingClientRect();
                  const r = e.currentTarget.getBoundingClientRect();
                  // 選單從按鈕上方往上開
                  setAdding(adding ? null : { keys: sel, x: r.left - host.left, y: r.top - host.top - 4, above: true });
                }}
              >
                <DeskIcon /> Add to Desk
              </button>
            )}
            {props.onDelete && (
              <button className="cl-btn danger" onClick={deleteSel} title="Delete from their whiteboards (Delete)">
                <TrashIcon /> Delete
              </button>
            )}
          </>
        )}
        {pick && (
          <>
            {selectable.length > 0 && (
              <button
                className="cl-link"
                onClick={() => {
                  const keys = selectable.map((g) => pickKey(g.date, g.card.id));
                  setPicked((p) => (allShownPicked ? p.filter((k) => !keys.includes(k)) : [...new Set([...p, ...keys])]));
                }}
              >
                {allShownPicked ? "Unselect all" : query || isFiltered(filter) ? "Select all shown" : "Select all"}
              </button>
            )}
            <span className="cl-grow" />
            <span className="cl-picked">{picked.length ? `${picked.length} selected` : "Click cards to select"}</span>
            <button className="cl-btn" onClick={pick.onClose}>
              Cancel
            </button>
            <button className="cl-btn primary" disabled={!picked.length} onClick={addPicked} title="Add (Ctrl+Enter)">
              {picked.length > 1 ? `Add ${picked.length} cards` : "Add card"}
            </button>
          </>
        )}
      </div>

      {adding && props.onAddToDesk && (
        <DeskMenu
          x={adding.x}
          y={adding.y}
          above={adding.above}
          files={props.deskFiles ?? []}
          onClose={() => setAdding(null)}
          onPick={(file) => {
            setAdding(null);
            const name = props.onAddToDesk?.(toPicks(adding.keys), file);
            if (!name) return;
            const n = adding.keys.length;
            setToast({ text: n > 1 ? `Added ${n} cards to “${name}”` : `Added to “${name}”`, file: name });
          }}
        />
      )}
      {box && <div className="cl-box" style={{ left: box.x0, top: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }} />}
      {toast && (
        <div className="jc-toast" role="status">
          {toast.text}
          {toast.file && (
            <button className="journal-link" onClick={() => props.onOpenFile?.(toast.file!)}>
              Open
            </button>
          )}
          {toast.undo && (
            <button
              className="journal-link"
              onClick={() => {
                toast.undo!();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const withoutTags = (s: string) => s.replace(/(^|\s)#[^\s#]+/g, "$1").replace(/\s+/g, " ").trim();

/** 一張卡片：粗體標題、一行內文、第一張圖（程式碼卡片顯示前幾行） */
function LibraryCard(props: {
  g: GatheredCard;
  now: string;
  /** 挑選模式：已經在白板上（不能選）、選了沒有 */
  pick?: { on: boolean; picked: boolean };
  /** 頁面上的選取：選了沒有、現在有沒有選取（有就一直顯示圓圈） */
  selected?: boolean;
  selecting?: boolean;
  onToggle?: () => void;
  onOpen: (e: React.MouseEvent) => void;
  onAdd: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const { pick } = props;
  const { g } = props;
  const [broken, setBroken] = useState(false);
  const kind = CARD_TYPES.find((t) => t.kinds.includes(g.kind))?.label.replace(/s$/, "") ?? "Card";
  // 標籤在篩選列裡，卡片上不重複顯示（拿掉後是空的就照原本）
  const title = withoutTags(g.title) || g.title;
  const sub = withoutTags(g.snippet);
  return (
    <div className={`cl-cell${props.selected ? " selected" : ""}`} data-key={pickKey(g.date, g.card.id)}>
      <button
        className={`cl-card${pick?.picked || props.selected ? " picked" : ""}${pick?.on ? " on-board" : ""}`}
        onClick={props.onOpen}
        disabled={pick?.on}
        aria-pressed={pick ? pick.picked : undefined}
        title={
          pick
            ? `${dayTitle(g.date, props.now)} · ${kind}${pick.on ? " — already on this whiteboard" : pick.picked ? " — click to unselect" : " — click to select"}`
            : props.selecting
              ? `${dayTitle(g.date, props.now)} · ${kind}${props.selected ? " — click to unselect" : " — click to select"}`
              : `${dayTitle(g.date, props.now)} · ${kind} — open on its whiteboard (Ctrl+click to select)`
        }
      >
        <span className="cl-title">{title}</span>
        {sub && g.kind !== "code" && <span className="cl-sub">{sub}</span>}
        {g.kind === "code" && <pre className="cl-code">{g.card.text.split("\n").slice(0, 8).join("\n")}</pre>}
        {g.image && !broken && <img className="cl-img" src={mediaUrl(g.image)} alt="" draggable={false} loading="lazy" onError={() => void fetchMissingMedia(g.image!).then((ok) => !ok && setBroken(true))} />}
      </button>
      {pick ? (
        pick.on ? (
          <span className="cl-onboard">On board</span>
        ) : (
          <span className={`cl-pick${pick.picked ? " on" : ""}`} aria-hidden />
        )
      ) : (
        <>
          <button
            className={`cl-pick cl-sel${props.selected ? " on" : ""}${props.selecting ? " shown" : ""}`}
            onClick={props.onToggle}
            aria-pressed={props.selected}
            aria-label={props.selected ? "Unselect" : "Select"}
            title={props.selected ? "Unselect" : "Select"}
          />
          <button
            className="jc-add cl-add"
            title={props.selected && props.selecting ? "Add the selected cards to a Desk whiteboard" : "Add to a Desk whiteboard"}
            aria-label="Add to Desk"
            onClick={props.onAdd}
          >
            <DeskIcon />
          </button>
        </>
      )}
    </div>
  );
}
