// 文件的全螢幕（spec「文件的全螢幕」，設計圖 58b）：和卡片的專注畫面一樣佔滿白板的區域，
// 紙一頁一頁往下排。內容照一般的方式由上往下流，在每一頁的開頭（和白板上一樣的分頁位置）插一段空白，
// 把下一頁的內容推到下一張紙上；空白的高度在畫好之後量出來。
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, Selection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Hit } from "../editor/find";
import { RichEditor } from "../editor/RichEditor";
import { docBody, touchDoc, wordCount } from "../store/docs";
import { PAGE_GAP, pageBox } from "../store/paper";
import { useApp, useSnapshot, type DocFocusAt } from "./app-state";
import { pageCuts } from "./docPages";
import { PageMenus } from "./FloatingBar";
import { Icon } from "./Icon";
import { MoreMenu, Tip } from "./Menu";
import { FindBar } from "./FindBar";
import { TemplateMenu, TemplateName } from "./Templates";

/** 大綱的一列：標題 1、2、3 */
export interface Heading {
  level: number;
  text: string;
  /** 標題在編輯器裡的位置 */
  pos: number;
  /** 第幾頁（從 1 開始） */
  page: number;
  /** 收起來用的：第幾章、第幾個子章節 */
  key: string;
}

const OUTLINE = "banyan.docOutline";

const gapKey = new PluginKey<DecorationSet>("pageGaps");

/** 分頁的空白：外面給位置，這裡只負責畫上去 */
function pageGaps(holder: { view: EditorView | null }) {
  return Extension.create({
    name: "pageGaps",
    addProseMirrorPlugins: () => [
      new Plugin<DecorationSet>({
        key: gapKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set) => (tr.getMeta(gapKey) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc),
        },
        props: { decorations: (state) => gapKey.getState(state) },
        view: (view) => {
          holder.view = view;
          // 編輯器重建時，舊的會在新的建好之後才拆掉
          return { destroy: () => void (holder.view === view && (holder.view = null)) };
        },
      }),
    ],
  });
}

/** 紙上這一點最靠近的文字位置：點在邊界或空白處時，移到同一張紙上的內容區裡再找 */
function clickPos(view: EditorView, x: number, y: number, top: number, box: { w: number; h: number; m: number }) {
  const left = view.dom.getBoundingClientRect().left;
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  const at = { left: clamp(x, left + box.m + 1, left + box.w - box.m - 1), top: clamp(y, top + box.m + 4, top + box.h - box.m - 4) };
  let hit = view.posAtCoords(at);
  // 點在一頁內容下面的空白：往上找到這一頁最後的文字
  for (let t = at.top; !hit && t > top + box.m; t -= 12) hit = view.posAtCoords({ left: at.left, top: t });
  return hit?.pos ?? null;
}

const gapEl = () => {
  const el = document.createElement("span");
  el.className = "pg-gap";
  el.contentEditable = "false";
  return el;
};

/** onClose 有給就是在編輯文件模板（spec「模板」），docId 是模板的 id */
export function DocFocus({ focus, backLabel, onPage, onClose }: { focus: DocFocusAt; backLabel: string; onPage?(at: { ch: number; page: number }): void; onClose?(): void }) {
  const app = useApp();
  const { store } = app;
  const closeDocFocus = onClose ?? app.closeDocFocus;
  const snap = useSnapshot(store);
  const doc = onClose ? snap.templates[focus.docId] : snap.docs[focus.docId];
  const body = docBody(store, focus.docId);
  const page = doc?.page;
  const box = page && pageBox(page);
  const holder = useMemo(() => ({ view: null as EditorView | null }), []);
  const extra = useMemo(() => [pageGaps(holder)], [holder]);
  const pagesRef = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  /** 每一頁的上緣 */
  const [tops, setTops] = useState<number[]>([0]);
  /** 每一章有幾頁 */
  const perChapter = useRef<number[]>([]);
  /** 每一頁開頭在編輯器裡的位置 */
  const starts = useRef<number[]>([]);
  const [words, setWords] = useState(() => wordCount(store, focus.docId));
  /** 大綱（spec「文件的大綱面板」）：打開或收起記在這台裝置；沒記過就看視窗夠不夠寬 */
  const [outline, setOutline] = useState(() => {
    const v = localStorage.getItem(OUTLINE);
    return v ? v === "1" : !!box && window.innerWidth - 248 - 240 >= box.w + 80;
  });
  const toggleOutline = useCallback(() => setOutline((v) => (localStorage.setItem(OUTLINE, v ? "0" : "1"), !v)), []);
  const [heads, setHeads] = useState<Heading[]>([]);
  /** 現在看到的那一段 */
  const [here, setHere] = useState(-1);
  /** 在大綱裡收起來的 */
  const [shut, setShut] = useState<Set<string>>(() => new Set());
  /** 尋找列：seed 是打開時放進去的字，n 讓再按一次也會重新全選 */
  const [find, setFindBar] = useState<{ seed: string; replace: boolean; n: number } | null>(null);

  // 按鍵：Esc 返回；先攔下，不讓底下的畫布收到（和卡片的專注畫面一樣）
  useEffect(() => {
    const editable = (t: HTMLElement) => t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // 對話框開著：交給它
      if (document.querySelector(".dialog-mask")) return;
      // ⌘F 尋找、⌘⌥F 尋找與取代：選了字就放進尋找框
      if (mod && !e.shiftKey && e.code === "KeyF") {
        e.preventDefault();
        e.stopPropagation();
        const v = holder.view;
        const sel = v && !v.state.selection.empty ? v.state.doc.textBetween(v.state.selection.from, v.state.selection.to, " ").slice(0, 200) : "";
        setFindBar((f) => ({ seed: sel, replace: e.altKey, n: (f?.n ?? 0) + 1 }));
        return;
      }
      // ⌘⇧O 大綱
      if (mod && e.shiftKey && e.code === "KeyO") {
        e.preventDefault();
        e.stopPropagation();
        toggleOutline();
        return;
      }
      if (mod && ["z", "y"].includes(e.key.toLowerCase())) return;
      if (editable(e.target as HTMLElement)) return;
      e.stopPropagation();
      if (e.key === "Escape") closeDocFocus();
    };
    const onEsc = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "Escape" && editable(t)) t.blur();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", onEsc);
    };
  }, [closeDocFocus, holder, toggleOutline]);

  // 空白要多高：從上面一個一個量，讓下一頁的內容剛好從下一張紙的邊界開始
  const fit = () => {
    const root = pagesRef.current;
    if (!root || !box) return;
    const gaps = [...root.querySelectorAll<HTMLElement>(".pg-gap")];
    const next: number[] = [0];
    let top = 0;
    for (const g of gaps) {
      g.style.height = "0px";
      // 每次重量上緣：空白縮成 0 時內容變短，捲在下面的話瀏覽器會跟著捲，紙的位置就變了
      const y = g.getBoundingClientRect().top - root.getBoundingClientRect().top;
      const want = top + box.h + PAGE_GAP + box.m - y;
      const h = Math.max(PAGE_GAP + box.m, want);
      g.style.height = `${h}px`;
      top = y + h - box.m;
      next.push(top);
    }
    setTops((prev) => (prev.length === next.length && prev.every((v, i) => Math.abs(v - next[i]) < 0.5) ? prev : next));
  };
  const fitRef = useRef(fit);
  fitRef.current = fit;

  // 分頁的位置：和白板上一樣的算法；內容改了就重算（等打字停一下）
  const key = page && `${page.size}/${page.landscape}/${page.margin}`;
  useEffect(() => {
    if (!page || !body) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const place = () => {
      const view = holder.view;
      if (!view) return void (timer = setTimeout(place, 50));
      const pm = view.state.doc;
      const list: Decoration[] = [];
      const per: number[] = [];
      const st: number[] = [];
      pm.forEach((chapter, offset, i) => {
        const cuts = pageCuts(store, focus.docId, i, page, -1);
        const end = offset + chapter.nodeSize - 1;
        per.push(cuts ? cuts.length - 1 : 1);
        (cuts?.slice(0, -1) ?? [0]).forEach((c) => st.push(Math.min(end, offset + 1 + c)));
        cuts?.slice(1, -1).forEach((c, n) => list.push(Decoration.widget(Math.min(end, offset + 1 + c), gapEl, { side: -1, key: `p${i}-${n}` })));
        // 新的一章從新的一頁開始
        if (i < pm.childCount - 1) list.push(Decoration.widget(end, gapEl, { side: 1, key: `c${i}` }));
      });
      perChapter.current = per;
      starts.current = st;
      // 大綱：標題和它在第幾頁
      const hs: Heading[] = [];
      pm.forEach((chapter, offset, i) => {
        let sub = -1;
        chapter.forEach((n, o) => {
          if (n.type.name !== "heading") return;
          const level = n.attrs.level as number;
          if (level === 2) sub++;
          const pos = offset + 1 + o;
          hs.push({ level, text: n.textContent.trim(), pos, page: Math.max(1, st.filter((x) => x <= pos + 1).length), key: level === 1 ? `c${i}` : level === 2 ? `c${i}s${sub}` : `c${i}s${sub}h${o}` });
        });
      });
      setHeads(hs);
      view.dispatch(view.state.tr.setMeta(gapKey, DecorationSet.create(pm, list)).setMeta("addToHistory", false));
      requestAnimationFrame(() => {
        fitRef.current();
        // 空白量好之後游標可能被推到畫面外（例如剛換頁）：捲過去
        const el = scroller.current;
        if (!el || !view.hasFocus()) return;
        const r = view.coordsAtPos(view.state.selection.head);
        const b = el.getBoundingClientRect();
        if (r.top < b.top || r.bottom > b.bottom - 80) el.scrollTo({ top: el.scrollTop + r.top - b.top - el.clientHeight / 3 });
      });
      setWords(wordCount(store, focus.docId));
    };
    place();
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(place, 250);
    };
    body.observeDeep(onChange);
    return () => {
      clearTimeout(timer);
      body.unobserveDeep(onChange);
    };
  }, [store, focus.docId, body, key, holder]);

  // 打字時內容高度會變：重量一次空白
  useLayoutEffect(() => {
    const root = pagesRef.current;
    if (!root) return;
    const mo = new MutationObserver(() => fitRef.current());
    mo.observe(root, { childList: true, characterData: true, subtree: true });
    const ro = new ResizeObserver(() => fitRef.current());
    ro.observe(root);
    return () => {
      mo.disconnect();
      ro.disconnect();
    };
  }, [!!box]);

  // 從某一頁打開：等空白量好（位置不再變）才捲到那一頁
  const scrolled = useRef(!focus.at);
  useEffect(() => {
    const at = focus.at;
    if (scrolled.current || !at || tops.length < 2) return;
    const n = perChapter.current.slice(0, at.ch).reduce((a, b) => a + b, 0) + at.page;
    if (n >= tops.length) return;
    const t = setTimeout(() => {
      scrolled.current = true;
      scroller.current?.scrollTo({ top: tops[n] + 20 });
      // 游標放在雙擊的位置；沒有就放在那一頁的開頭
      const view = holder.view;
      const paper = pagesRef.current?.getBoundingClientRect();
      const hit = view && paper && at.x !== undefined && at.y !== undefined ? clickPos(view, paper.left + at.x, paper.top + tops[n] + at.y, paper.top + tops[n], box) : null;
      const pos = hit ?? starts.current[n];
      if (view && pos !== undefined) {
        view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos))));
        view.dom.focus({ preventScroll: true });
      }
    }, 150);
    return () => clearTimeout(t);
  }, [tops, focus.at, holder, box]);

  // 捲動時記下現在看到哪一頁（畫面上方三分之一的地方在哪一張紙上）
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const y = el.scrollTop + el.clientHeight / 3 - 40;
    let n = 0;
    while (n + 1 < tops.length && tops[n + 1] <= y) n++;
    let ch = 0;
    const per = perChapter.current;
    while (ch < per.length - 1 && n >= per[ch]) n -= per[ch++];
    onPage?.({ ch, page: n });
    findHere();
  };

  // 現在看到的那一段：畫面上方三分之一的地方以上、最後一個標題
  const findHere = () => {
    const el = scroller.current;
    const view = holder.view;
    if (!el || !view) return;
    const line = el.getBoundingClientRect().top + el.clientHeight / 3;
    let at = -1;
    heads.forEach((h, i) => {
      const dom = view.nodeDOM(h.pos) as HTMLElement | null;
      if (dom && dom.getBoundingClientRect().top <= line) at = i;
    });
    setHere(at);
  };
  const findHereRef = useRef(findHere);
  findHereRef.current = findHere;
  useEffect(() => findHereRef.current(), [heads, tops]);

  /** 點大綱的一列：紙捲到那個標題，游標放在標題最後 */
  const jump = (h: Heading) => {
    const el = scroller.current;
    const view = holder.view;
    const dom = view?.nodeDOM(h.pos) as HTMLElement | null;
    if (!el || !view || !dom) return;
    el.scrollTo({ top: el.scrollTop + dom.getBoundingClientRect().top - el.getBoundingClientRect().top - 40 });
    const node = view.state.doc.nodeAt(h.pos);
    if (node) view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(h.pos + node.nodeSize - 1), -1)));
    view.dom.focus({ preventScroll: true });
  };

  /** 尋找：讓現在這一個出現在畫面中間 */
  const reveal = useCallback((view: EditorView, hit: Hit) => {
    const el = scroller.current;
    if (!el) return;
    const r = view.coordsAtPos(hit.from);
    const box = el.getBoundingClientRect();
    if (r.top < box.top + 60 || r.bottom > box.bottom - 100) el.scrollTo({ top: el.scrollTop + r.top - box.top - el.clientHeight / 3 });
  }, []);

  if (!doc || !body || !box) return null;
  return (
    <div className="focus doc-focus" role="dialog" aria-label="全螢幕編輯文件">
      <div className="focus-top">
        <Tip label="返回" shortcut="Esc">
          <button className="focus-back" onClick={closeDocFocus}>
            <Icon name="chevL" size={16} />
            <span>{onClose ? "返回" : `返回 ${backLabel}`}</span>
          </button>
        </Tip>
        {onClose && <TemplateName id={focus.docId} />}
        <Tip label={outline ? "收起大綱" : "大綱"} shortcut="⌘⇧O">
          <button className={`doc-outline-btn${outline ? " on" : ""}`} aria-label="大綱" aria-pressed={outline} onClick={toggleOutline}>
            <Icon name="list" size={18} />
          </button>
        </Tip>
        <span className="grow" />
        <span className="doc-focus-words">{words.toLocaleString()} 字</span>
        {onClose ? (
          <TemplateMenu id={focus.docId} after={onClose} />
        ) : (
          <MoreMenu
            title="文件選項"
            items={[
              { label: "歷史", icon: "clock", onSelect: () => app.openHistory("doc", focus.docId) },
              ...(store.readOnly
                ? []
                : [
                    { label: "存成模板", icon: "template" as const, onSelect: () => app.saveTemplate("doc", focus.docId) },
                    { label: "移除文件", icon: "trash" as const, danger: true, sep: true, onSelect: () => app.canvas.current?.removeItems([focus.itemId]) },
                  ]),
            ]}
          />
        )}
      </div>
      <div className="doc-focus-body">
      {outline && <Outline heads={heads} here={here} shut={shut} setShut={setShut} onJump={jump} />}
      {find && (
        <FindBar
          key="find"
          className="doc-find"
          target={() => holder.view}
          seed={find.seed}
          replace={find.replace}
          reveal={reveal}
          onClose={() => setFindBar(null)}
          nonce={find.n}
        />
      )}
      <div className="focus-scroll doc-focus-scroll" ref={scroller} onScroll={onScroll}>
        <div
          ref={pagesRef}
          className="doc-focus-pages"
          style={{ width: box.w, height: (tops[tops.length - 1] ?? 0) + box.h, "--m": `${box.m}px`, "--cw": `${box.cw}px` } as CSSProperties}
        >
          {tops.map((t, i) => (
            <div key={i} className="doc-focus-paper" style={{ top: t, height: box.h }}>
              <span className="doc-no">{i + 1}</span>
            </div>
          ))}
          <RichEditor doc fragment={body} docId={focus.docId} className="doc-body doc-flow" autoFocus={focus.at ? undefined : "start"} extra={extra} onChange={() => touchDoc(store, focus.docId)} />
        </div>
      </div>
      </div>
      {!store.readOnly && (
        <div className="fbar float doc-focus-bar">
          <PageMenus docIds={[focus.docId]} />
        </div>
      )}
      <span className="focus-esc">Esc 返回</span>
    </div>
  );
}

/** 大綱面板（設計圖 61）：章粗體，子章節縮一格，標題 3 再縮一格；右邊是頁碼 */
export function Outline({ heads, here, shut, setShut, onJump }: { heads: Heading[]; here: number; shut: Set<string>; setShut(s: Set<string>): void; onJump(h: Heading): void }) {
  const ref = useRef<HTMLDivElement>(null);
  // 現在的位置跑出大綱的畫面時，捲過去
  useEffect(() => {
    ref.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [here]);
  /** 底下有沒有東西可以收起來 */
  const kids = (i: number) => {
    const h = heads[i];
    const next = heads[i + 1];
    return h.level < 3 && !!next && next.level > h.level;
  };
  let hideBelow = 0;
  return (
    <nav className="doc-outline" ref={ref} aria-label="大綱">
      {!heads.length && <div className="doc-outline-none">沒有標題</div>}
      {heads.map((h, i) => {
        if (hideBelow && h.level > hideBelow) return null;
        hideBelow = 0;
        const closed = shut.has(h.key) && kids(i);
        if (closed) hideBelow = h.level;
        return (
          <div key={h.key} className={`doc-outline-row l${h.level}${i === here ? " on" : ""}${h.text ? "" : " empty"}`} onClick={() => onJump(h)}>
            {kids(i) && (
              <button
                className="doc-outline-fold"
                aria-label={closed ? "展開" : "收起"}
                onClick={(e) => {
                  e.stopPropagation();
                  const next = new Set(shut);
                  if (closed) next.delete(h.key);
                  else next.add(h.key);
                  setShut(next);
                }}
              >
                <Icon name={closed ? "chevR" : "chevD"} size={14} />
              </button>
            )}
            <span className="doc-outline-text">{h.text || (h.level === 1 ? "未命名章節" : h.level === 2 ? "未命名子章節" : "未命名標題")}</span>
            <span className="doc-outline-page">{h.page}</span>
          </div>
        );
      })}
    </nav>
  );
}
