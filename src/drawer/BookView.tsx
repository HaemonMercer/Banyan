import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import "./book.css";
import { PURIFY } from "../editor/media";
import type { Book } from "./ebook";
import { quoteRanges } from "./annotate";
import {
  BOOK_LOOK_KEY,
  BOOK_POS_PREFIX,
  bookProgress,
  chapterWeights,
  FONT_SIZES,
  FONT_STACKS,
  FONTS,
  formatPos,
  fractionOfPage,
  LINE_HEIGHTS,
  MEASURES,
  pageCount,
  pageOfFraction,
  parseLook,
  parsePos,
  seekBook,
  spreadLayout,
  stepSize,
  THEMES,
  type BookPos,
  type ReaderLook,
} from "./bookLook";

/**
 * 電子書的閱讀畫面（參考 Apple Books、Kindle）：
 * - 上方：目錄、書名與這一章、「Aa」外觀設定；下方：這一章、整本書的進度條（可以拖）、這一章還剩幾頁。
 *   滑鼠一陣子不動就淡出，只留下書頁。
 * - 翻頁（預設）：用 CSS 多欄把一章排成一頁一頁，夠寬就兩頁並排；←／→、PageUp／PageDown、空白鍵、
 *   滾輪、點兩邊翻頁，翻到頭接上一章／下一章。捲動：一章一長頁。
 * - 外觀（`bookLook.ts` 的 `ReaderLook`）：主題、字型、字級、行距、邊界、左右對齊，所有書共用；
 *   每本書讀到哪裡記成 `{ ch, at }`（章節＋比例），字級或視窗改了也回到同一個地方。
 * - 書裡的連結（`data-ch`、`data-anchor`）在書裡跳，外部網址交給 `onLink`。
 */

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* 記不住也沒關係 */
  }
};

/** 舊版只記字級（`banyan.bookFont`） */
function loadLook(): ReaderLook {
  const look = parseLook(read(BOOK_LOOK_KEY));
  const old = Number(read("banyan.bookFont"));
  return read(BOOK_LOOK_KEY) === null && FONT_SIZES.includes(old) ? { ...look, size: old } : look;
}

/** 兩邊的留白（px），依邊界設定 */
const SIDE = [24, 56, 96] as const;
/** 上下的留白（px） */
const TOP = 40;
const BOTTOM = 44;
/** 滑鼠不動多久淡出工具列 */
const IDLE_MS = 2500;

export function BookView(props: {
  book: Book;
  storeKey: string;
  onLink: (href: string) => void;
  /** 跳到某一章裡的一段原文（Drawer 的標註）；stamp 每次不同才會跳 */
  jump?: { ch: number; quote: string; stamp: number } | null;
}) {
  const { book } = props;
  const last = book.chapters.length - 1;
  const [look, setLookState] = useState(loadLook);
  const [pos, setPos] = useState<BookPos>(() => parsePos(read(BOOK_POS_PREFIX + props.storeKey), book.chapters.length));
  const [panel, setPanel] = useState<"toc" | "look" | null>(null);
  const [idle, setIdle] = useState(false);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [pages, setPages] = useState(1);
  /** 拖進度條時顯示的位置（放開才跳過去） */
  const [scrub, setScrub] = useState<number | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLSpanElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** 換章、排版之後要去的地方：id 或「最後一頁」 */
  const pending = useRef<{ anchor?: string; end?: boolean; quote?: string } | null>(null);
  /** 這次換頁要不要動畫（排版改變時不要） */
  const animate = useRef(false);
  const wheelAt = useRef(0);

  const setLook = (patch: Partial<ReaderLook>) =>
    setLookState((l) => {
      const next = { ...l, ...patch };
      write(BOOK_LOOK_KEY, JSON.stringify(next));
      return next;
    });

  const ch = pos.ch;
  const paged = look.layout === "paged";
  const html = useMemo(
    () => DOMPurify.sanitize(book.chapters[ch]?.html ?? "", { ...PURIFY, ADD_ATTR: [...PURIFY.ADD_ATTR, "data-ch", "data-anchor"] }) as string,
    [book, ch],
  );
  const weights = useMemo(() => chapterWeights(book.chapters.map((c) => c.html)), [book]);

  useEffect(() => write(BOOK_POS_PREFIX + props.storeKey, formatPos(pos)), [pos, props.storeKey]);

  // 舞台大小
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setStage({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // 翻頁的版面
  const gap = Math.round(look.size * 3);
  const layout = spreadLayout(Math.max(120, stage.w - SIDE[look.margin] * 2), MEASURES[look.margin] * look.size, gap, look.size * 17);
  const pageH = Math.max(120, stage.h - TOP - BOTTOM);
  const stride = layout.pageWidth + gap;
  const page = pageOfFraction(pos.at, pages);

  /** 量這一章有幾頁，處理要去的地方 */
  const measure = () => {
    const flow = flowRef.current;
    const end = endRef.current;
    if (!paged || !flow || !end) return;
    const x = end.getBoundingClientRect().left - flow.getBoundingClientRect().left;
    const n = Math.max(1, pageCount(x + 1, layout.pageWidth, gap));
    setPages(n);
    const want = pending.current;
    if (!want) return;
    pending.current = null;
    if (want.end) setPos((p) => ({ ...p, at: 1 }));
    else if (want.quote) {
      const r = quoteRanges(flow, [want.quote])[0];
      if (r) {
        const ax = r.getBoundingClientRect().left - flow.getBoundingClientRect().left;
        setPos((p) => ({ ...p, at: fractionOfPage(Math.floor(ax / stride), n) }));
      }
    } else if (want.anchor) {
      const el = flow.querySelector(`[id="${CSS.escape(want.anchor)}"]`);
      if (el) {
        const ax = el.getBoundingClientRect().left - flow.getBoundingClientRect().left;
        setPos((p) => ({ ...p, at: fractionOfPage(Math.floor(ax / stride), n) }));
      }
    }
  };

  useLayoutEffect(() => {
    animate.current = false;
    measure();
  });

  // 捲動模式：換章時捲到記住的比例或要去的地方
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (paged || !el) return;
    const want = pending.current;
    pending.current = null;
    const target = want?.anchor ? el.querySelector(`[id="${CSS.escape(want.anchor)}"]`) : null;
    const quoted = want?.quote ? quoteRanges(el, [want.quote])[0] : null;
    if (quoted) quoted.startContainer.parentElement?.scrollIntoView({ block: "center" });
    else if (target) target.scrollIntoView({ block: "start" });
    else el.scrollTop = (want?.end ? 1 : pos.at) * (el.scrollHeight - el.clientHeight);
    // 只在換章或換模式時（pos.at 由捲動更新，不能跟著捲）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, paged]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    const at = max > 0 ? el.scrollTop / max : 0;
    setPos((p) => (Math.abs(p.at - at) < 0.001 ? p : { ...p, at }));
  };

  const go = (chapter: number, anchor?: string) => {
    const c = Math.min(last, Math.max(0, chapter));
    if (c === ch && anchor) {
      if (paged) {
        pending.current = { anchor };
        measure();
      } else scrollRef.current?.querySelector(`[id="${CSS.escape(anchor)}"]`)?.scrollIntoView({ block: "start" });
      return;
    }
    pending.current = anchor ? { anchor } : null;
    setPos({ ch: c, at: 0 });
  };

  // 跳到標註：同一章就直接找，別章先換章（排版後在 measure／捲動模式的 effect 裡找）
  const jumpStamp = props.jump?.stamp;
  useEffect(() => {
    const j = props.jump;
    if (!j) return;
    const c = Math.min(last, Math.max(0, j.ch));
    pending.current = { quote: j.quote };
    if (c !== ch) setPos({ ch: c, at: 0 });
    else if (paged) measure();
    else {
      const el = scrollRef.current;
      pending.current = null;
      const r = el ? quoteRanges(el, [j.quote])[0] : null;
      r?.startContainer.parentElement?.scrollIntoView({ block: "center" });
    }
    // 只在每次要求跳的時候
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpStamp]);

  const turn = (dir: 1 | -1) => {
    if (!paged) {
      if (dir > 0 && ch < last) go(ch + 1);
      else if (dir < 0 && ch > 0) go(ch - 1);
      return;
    }
    const next = page + dir;
    if (next >= 0 && next < pages) {
      animate.current = true;
      setPos((p) => ({ ...p, at: fractionOfPage(next, pages) }));
    } else if (dir > 0 && ch < last) setPos({ ch: ch + 1, at: 0 });
    else if (dir < 0 && ch > 0) {
      pending.current = { end: true };
      setPos({ ch: ch - 1, at: 1 });
    }
  };

  // 按鍵：Esc 先關面板（捕捉階段，檢視器才不會一起關），翻頁
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === "Escape" && panel) setPanel(null);
      else if (e.key === "ArrowRight" || e.key === "PageDown" || (paged && e.key === " " && !e.shiftKey)) turn(1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp" || (paged && e.key === " " && e.shiftKey)) turn(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });

  // 滑鼠不動就淡出工具列（開著面板時不會）；計時器放在 ref，移動滑鼠不用重畫
  const idleTimer = useRef(0);
  const wake = () => {
    window.clearTimeout(idleTimer.current);
    if (idle) setIdle(false);
    idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_MS);
  };
  useEffect(() => {
    window.clearTimeout(idleTimer.current);
    if (panel) setIdle(false);
    else idleTimer.current = window.setTimeout(() => setIdle(true), IDLE_MS);
    return () => window.clearTimeout(idleTimer.current);
  }, [panel]);

  const onWheel = (e: React.WheelEvent) => {
    if (!paged || e.ctrlKey || Math.abs(e.deltaY) < 4) return;
    const now = Date.now();
    if (now - wheelAt.current < 350) return;
    wheelAt.current = now;
    turn(e.deltaY > 0 ? 1 : -1);
  };

  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    const anchor = a.getAttribute("data-anchor") ?? undefined;
    const target = a.getAttribute("data-ch");
    if (target !== null) go(Number(target), anchor);
    else if (anchor && anchor in book.anchors) go(book.anchors[anchor], anchor);
    else if (/^(https?:|mailto:)/i.test(href)) props.onLink(href);
  };

  // 目錄裡現在讀到的那一筆：這一章最後一筆
  const current = useMemo(() => {
    let at = -1;
    book.toc.forEach((t, i) => {
      if (t.chapter <= ch && (at < 0 || book.toc[at].chapter <= t.chapter)) at = i;
    });
    return at;
  }, [book, ch]);

  const progress = bookProgress(weights, pos);
  const shown = scrub ?? progress;
  const seekTo = seekBook(weights, shown);
  const left = pages - 1 - page;
  const chapterTitle = book.chapters[scrub !== null ? seekTo.ch : ch]?.title ?? "";

  const textStyle = {
    "--bk-font": FONT_STACKS[look.font],
    "--bk-size": `${look.size}px`,
    "--bk-lh": String(LINE_HEIGHTS[look.spacing]),
    "--bk-align": look.justify ? "justify" : "start",
    "--bk-page-h": `${pageH}px`,
  } as React.CSSProperties;

  return (
    <div
      className={`bk-reader theme-${look.theme}${idle ? " idle" : ""}${paged ? " paged" : " scroll"}`}
      style={textStyle}
      onMouseMove={wake}
      onPointerDown={wake}
    >
      <header className="bk-top">
        <button className={`bk-icon${panel === "toc" ? " on" : ""}`} title="Contents" onClick={() => setPanel((p) => (p === "toc" ? null : "toc"))}>
          <TocGlyph />
        </button>
        <div className="bk-heading" title={[book.title, book.author].filter(Boolean).join(" — ")}>
          <strong>{book.title}</strong>
          {chapterTitle && chapterTitle !== book.title && <span>{chapterTitle}</span>}
        </div>
        <button className={`bk-icon bk-aa${panel === "look" ? " on" : ""}`} title="Appearance" onClick={() => setPanel((p) => (p === "look" ? null : "look"))}>
          <span className="small">A</span>A
        </button>
      </header>

      <div className="bk-body">
        {panel === "toc" && (
          <aside className="bk-toc">
            <div className="bk-toc-head">
              {book.cover ? <img src={book.cover} alt="" /> : <div className="bk-cover-blank">{book.title.slice(0, 1)}</div>}
              <div>
                <strong>{book.title}</strong>
                {book.author && <span>{book.author}</span>}
                <em>{Math.round(progress * 100)}% read</em>
              </div>
            </div>
            <nav>
              {book.toc.map((t, i) => (
                <button key={i} className={i === current ? "on" : ""} style={{ paddingLeft: 18 + t.depth * 16 }} onClick={() => go(t.chapter, t.anchor)}>
                  {t.label}
                </button>
              ))}
            </nav>
          </aside>
        )}

        <div className="bk-stage" ref={stageRef} onWheel={onWheel} onClick={() => panel === "look" && setPanel(null)}>
          {paged ? (
            <>
              <button className="bk-turn prev" disabled={ch === 0 && page === 0} onClick={() => turn(-1)} title="Previous page (←)" style={{ width: Math.max(SIDE[look.margin], (stage.w - layout.pageWidth) / 2) }}>
                <Chevron dir={-1} />
              </button>
              <div className="bk-viewport" style={{ width: layout.pageWidth, height: pageH, marginTop: TOP }}>
                <div
                  ref={flowRef}
                  className={`bk-flow bk-text${animate.current ? " turning" : ""}`}
                  style={{ width: layout.pageWidth, height: pageH, columnCount: layout.columns, columnGap: gap, transform: `translateX(${-page * stride}px)` }}
                  onClick={onClick}
                  onLoadCapture={measure}
                  data-anno-page={book.chapters[ch]?.title || `Chapter ${ch + 1}`}
                  data-anno-ch={ch}
                >
                  <div dangerouslySetInnerHTML={{ __html: html }} />
                  <span className="bk-end" ref={endRef} />
                </div>
                {layout.columns === 2 && <div className="bk-spine" style={{ left: layout.colWidth + gap / 2 }} />}
              </div>
              <button className="bk-turn next" disabled={ch === last && page >= pages - 1} onClick={() => turn(1)} title="Next page (→)" style={{ width: Math.max(SIDE[look.margin], (stage.w - layout.pageWidth) / 2) }}>
                <Chevron dir={1} />
              </button>
            </>
          ) : (
            <div className="bk-scroll" ref={scrollRef} onScroll={onScroll}>
              <div
                className="bk-text bk-column"
                style={{ maxWidth: `${MEASURES[look.margin]}em` }}
                onClick={onClick}
                data-anno-page={book.chapters[ch]?.title || `Chapter ${ch + 1}`}
                data-anno-ch={ch} dangerouslySetInnerHTML={{ __html: html }} />
              <div className="bk-chapter-nav" style={{ maxWidth: `${MEASURES[look.margin] * look.size}px` }}>
                {ch > 0 ? <button onClick={() => go(ch - 1)}>‹ {book.chapters[ch - 1].title}</button> : <span />}
                {ch < last && <button onClick={() => go(ch + 1)}>{book.chapters[ch + 1].title} ›</button>}
              </div>
            </div>
          )}
        </div>

        {panel === "look" && <LookPanel look={look} onLook={setLook} />}
      </div>

      <footer className="bk-foot">
        <span className="bk-foot-side">{scrub !== null ? chapterTitle : paged ? `Page ${page + 1} of ${pages}` : `Chapter ${ch + 1} of ${book.chapters.length}`}</span>
        <input
          className="bk-progress"
          type="range"
          min={0}
          max={1000}
          value={Math.round(shown * 1000)}
          aria-label="Position in book"
          style={{ "--bk-fill": `${shown * 100}%` } as React.CSSProperties}
          onChange={(e) => setScrub(Number(e.target.value) / 1000)}
          onPointerUp={() => {
            if (scrub === null) return;
            const to = seekBook(weights, scrub);
            setScrub(null);
            setPos(to);
          }}
          onKeyUp={() => {
            if (scrub === null) return;
            setPos(seekBook(weights, scrub));
            setScrub(null);
          }}
        />
        <span className="bk-foot-side end">
          {scrub !== null
            ? `${Math.round(scrub * 100)}%`
            : paged && left > 0
              ? `${left} ${left === 1 ? "page" : "pages"} left in chapter · ${Math.round(progress * 100)}%`
              : `${Math.round(progress * 100)}%`}
        </span>
      </footer>
    </div>
  );
}

/* ─── 外觀設定（Aa） ─── */

function LookPanel(props: { look: ReaderLook; onLook: (p: Partial<ReaderLook>) => void }) {
  const { look, onLook } = props;
  return (
    <div className="bk-look" onPointerDown={(e) => e.stopPropagation()}>
      <div className="bk-sizes">
        <button disabled={look.size === FONT_SIZES[0]} onClick={() => onLook({ size: stepSize(look.size, -1) })} title="Smaller text">
          <span className="small">A</span>
        </button>
        <span>{look.size}</span>
        <button disabled={look.size === FONT_SIZES[FONT_SIZES.length - 1]} onClick={() => onLook({ size: stepSize(look.size, 1) })} title="Larger text">
          A
        </button>
      </div>
      <div className="bk-themes">
        {THEMES.map((t) => (
          <button key={t.id} className={`bk-swatch theme-${t.id}${look.theme === t.id ? " on" : ""}`} onClick={() => onLook({ theme: t.id })} title={t.label}>
            <span>Aa</span>
            <em>{t.label}</em>
          </button>
        ))}
      </div>
      <div className="bk-fonts">
        {FONTS.map((f) => (
          <button key={f.id} className={look.font === f.id ? "on" : ""} style={{ fontFamily: FONT_STACKS[f.id] }} onClick={() => onLook({ font: f.id })}>
            <span>{f.label}</span>
            <small>{f.sample}</small>
            {look.font === f.id && <Check />}
          </button>
        ))}
      </div>
      <Segmented label="Layout" value={look.layout} options={[["paged", "Pages"], ["scroll", "Scroll"]]} onPick={(layout) => onLook({ layout })} />
      <Segmented label="Line spacing" value={look.spacing} options={[[0, "Tight"], [1, "Normal"], [2, "Loose"]]} onPick={(spacing) => onLook({ spacing })} />
      <Segmented label="Margins" value={look.margin} options={[[0, "Narrow"], [1, "Normal"], [2, "Wide"]]} onPick={(margin) => onLook({ margin })} />
      <label className="bk-toggle">
        <span>Justify text</span>
        <input type="checkbox" checked={look.justify} onChange={(e) => onLook({ justify: e.target.checked })} />
      </label>
    </div>
  );
}

function Segmented<T extends string | number>(props: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="bk-seg-row">
      <span>{props.label}</span>
      <div className="bk-seg">
        {props.options.map(([v, l]) => (
          <button key={String(v)} className={props.value === v ? "on" : ""} onClick={() => props.onPick(v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

const TocGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <path d="M5.5 4h8M5.5 8h8M5.5 12h8" />
    <circle cx="2.5" cy="4" r=".6" fill="currentColor" />
    <circle cx="2.5" cy="8" r=".6" fill="currentColor" />
    <circle cx="2.5" cy="12" r=".6" fill="currentColor" />
  </svg>
);

const Chevron = (props: { dir: 1 | -1 }) => (
  <svg width="22" height="22" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
    <path d={props.dir > 0 ? "M6 3l5 5-5 5" : "M10 3L5 8l5 5"} />
  </svg>
);

const Check = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 8.5l3.2 3L13 4.5" />
  </svg>
);
