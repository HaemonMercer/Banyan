/**
 * Drawer 的 Graph 頁：文獻、引用它們的文件與白板卡片畫成關聯圖（`graph.ts`）。
 * 左欄是種類（圖例兼篩選），中間是圖（拖背景平移、滾輪縮放、拖節點搬動），右欄是選取節點的資料與連線。
 * 群選：Ctrl／Shift＋點節點加選或取消、Shift（或 Ctrl）＋拖背景框選、Ctrl＋A 全選、Esc 取消；拖選取中的節點整組一起搬。
 * 拖曳用指標事件（Tauri 在 Windows 收不到 HTML5 拖曳事件）。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BoardIcon, CalendarIcon, DeskIcon, DrawerIcon, FitIcon, OpenIcon, PagesIcon, SearchIcon } from "../editor/icons";
import { type Source } from "../pages/refIndex";
import { dayTitle } from "../journal/journal";
import { citeReference } from "./citeRef";
import { type Item, type Library } from "./model";
import { buildGraph, filterGraph, graphBounds, layoutGraph, neighbors, searchGraph, type GraphKind, type GraphNode, type GraphTarget, type Point } from "./graph";

const KINDS: { kind: GraphKind; label: string; icon: ReactNode }[] = [
  { kind: "item", label: "Literature", icon: <DrawerIcon /> },
  { kind: "doc", label: "Dock Documents", icon: <DeskIcon /> },
  { kind: "page", label: "Pages", icon: <PagesIcon /> },
  { kind: "day", label: "Journals", icon: <CalendarIcon /> },
  { kind: "card", label: "Cards", icon: <BoardIcon /> },
];
const KIND_LABEL: Record<GraphKind, string> = { item: "Literature", doc: "Dock document", page: "Page", day: "Journal", card: "Card" };

const HIDDEN_KEY = "banyan.drawerGraph";
interface GraphUi {
  hidden?: GraphKind[];
  all?: boolean;
}
function loadUi(): GraphUi {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

const clip = (s: string, n = 26) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
/** 節點半徑：連線越多越大 */
const radius = (n: GraphNode, deg: number) => (n.kind === "item" ? 7 : 5) + Math.min(9, Math.sqrt(deg) * 1.6);

interface View {
  x: number;
  y: number;
  k: number;
}

type Drag =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  /** 拖節點：ids 是一起搬的節點（按下的在選取裡就是整組），orig 是它們原本的位置；add 是按著 Ctrl／Shift */
  | { kind: "node"; id: string; ids: string[]; orig: Map<string, Point>; sx: number; sy: number; moved: boolean; add: boolean }
  /** 框選（畫面座標，相對於 svg）；base 是按下前的選取 */
  | { kind: "box"; sx: number; sy: number; x: number; y: number; base: string[]; moved: boolean };

export function RelationGraph(props: {
  lib: Library;
  sources: Source[];
  /** Desk 檔案的 JSON（鍵是檔名） */
  files: Record<string, string>;
  /** 每天的白板 JSON（鍵是日期） */
  dayBoards: Record<string, string>;
  now: string;
  onOpen: (t: GraphTarget) => void;
  /** 在文獻庫打開條目 */
  onShowItem: (it: Item) => void;
}) {
  const ui = useMemo(loadUi, []);
  const [hidden, setHidden] = useState<Set<GraphKind>>(() => new Set(ui.hidden ?? []));
  const [allItems, setAllItems] = useState(!!ui.all);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  /** 使用者拖過的節點位置（換了圖仍然留著，同一個節點就放回去） */
  const [moved, setMoved] = useState<Map<string, Point>>(() => new Map());
  const drag = useRef<Drag | null>(null);
  /** 最後按下的節點（連按兩下打開它） */
  const pressed = useRef<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify({ hidden: [...hidden], all: allItems }));
    } catch {
      /* 存不了就算了 */
    }
  }, [hidden, allItems]);

  const { lib, sources, files, dayBoards, now } = props;
  const full = useMemo(() => {
    const journals: Record<string, string> = {};
    const pages: Record<string, string> = {};
    for (const s of sources) (s.kind === "day" ? journals : pages)[s.key] = s.content;
    return buildGraph({ items: lib.items, journals, pages, files, dayBoards, dayTitle: (d) => dayTitle(d, now), allItems });
  }, [lib.items, sources, files, dayBoards, now, allItems]);
  const counts = useMemo(() => {
    const m = new Map<GraphKind, number>();
    for (const n of full.nodes) m.set(n.kind, (m.get(n.kind) ?? 0) + 1);
    return m;
  }, [full]);
  const graph = useMemo(() => filterGraph(full, new Set(KINDS.map((k) => k.kind).filter((k) => !hidden.has(k)))), [full, hidden]);

  // 版面只在圖的結構改變時重排（打字改了內容、沒改引用就不動）
  const shape = useMemo(() => graph.nodes.map((n) => n.id).join("\n") + "\n\n" + graph.edges.map((e) => `${e.from}|${e.to}`).join("\n"), [graph]);
  const layout = useMemo(
    () => layoutGraph(graph),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shape],
  );
  const posOf = (id: string): Point => moved.get(id) ?? layout.get(id) ?? { x: 0, y: 0 };
  const near = useMemo(() => neighbors(graph), [graph]);
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const found = useMemo(() => searchGraph(graph, query), [graph, query]);

  // 選取的節點不在圖上了就拿掉
  useEffect(() => {
    if (!sel.every((id) => byId.has(id))) setSel((s) => s.filter((id) => byId.has(id)));
  }, [sel, byId]);
  const selSet = useMemo(() => new Set(sel), [sel]);

  /** 整張圖放進畫面 */
  const fit = () => {
    const el = svgRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const b = graphBounds(graph.nodes.map((n) => posOf(n.id)));
    const pad = 80;
    const k = Math.min(2, Math.max(0.15, Math.min((r.width - pad * 2) / (b.w || 1), (r.height - pad * 2) / (b.h || 1))));
    setView({ k, x: r.width / 2 - (b.x + b.w / 2) * k, y: r.height / 2 - (b.y + b.h / 2) * k });
  };
  // 第一次畫、圖的結構改變時重新放進畫面
  useEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout]);

  // 滾輪縮放（要 passive: false 才能 preventDefault）
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      setView((v) => {
        const k = Math.min(4, Math.max(0.1, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  /** 框裡的節點（框是相對於 svg 的畫面座標） */
  const nodesIn = (x0: number, y0: number, x1: number, y1: number) =>
    graph.nodes
      .filter((n) => {
        const p = posOf(n.id);
        const x = p.x * view.k + view.x;
        const y = p.y * view.k + view.y;
        return x >= x0 && x <= x1 && y >= y0 && y <= y1;
      })
      .map((n) => n.id);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const id = (e.target as Element).closest("[data-node]")?.getAttribute("data-node");
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    pressed.current = id ?? null;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    (e.currentTarget as SVGSVGElement).focus({ preventScroll: true });
    if (id) {
      // 按在選取中的節點上：整組一起搬
      const ids = selSet.has(id) && !add ? sel : [id];
      drag.current = { kind: "node", id, ids, orig: new Map(ids.map((x) => [x, posOf(x)])), sx: e.clientX, sy: e.clientY, moved: false, add };
    } else if (add) {
      const r = e.currentTarget.getBoundingClientRect();
      drag.current = { kind: "box", sx: e.clientX - r.left, sy: e.clientY - r.top, x: e.clientX - r.left, y: e.clientY - r.top, base: sel, moved: false };
    } else drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === "box") {
      const r = e.currentTarget.getBoundingClientRect();
      d.x = e.clientX - r.left;
      d.y = e.clientY - r.top;
      if (!d.moved && Math.hypot(d.x - d.sx, d.y - d.sy) < 3) return;
      d.moved = true;
      const b = { x0: Math.min(d.sx, d.x), y0: Math.min(d.sy, d.y), x1: Math.max(d.sx, d.x), y1: Math.max(d.sy, d.y) };
      setBox(b);
      setSel([...new Set([...d.base, ...nodesIn(b.x0, b.y0, b.x1, b.y1)])]);
      return;
    }
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.kind === "pan") setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
    else
      setMoved((m) => {
        const next = new Map(m);
        for (const [id, p] of d.orig) next.set(id, { x: p.x + dx / view.k, y: p.y + dy / view.k });
        return next;
      });
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    setBox(null);
    if (!d || d.moved) return;
    // 沒拖動：點節點選它（Ctrl／Shift 是加選或取消），點背景取消選取（框選沒拖就保留）
    if (d.kind === "node") setSel(d.add ? (selSet.has(d.id) ? sel.filter((x) => x !== d.id) : [...sel, d.id]) : [d.id]);
    else if (d.kind === "pan") setSel([]);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyA") {
      e.preventDefault();
      setSel(graph.nodes.map((n) => n.id));
    } else if (e.key === "Escape") {
      const d = drag.current;
      if (d?.kind === "box") {
        // 框選中：取消框選，回到按下之前
        drag.current = null;
        setBox(null);
        setSel(d.base);
      } else if (sel.length) setSel([]);
      else return;
      e.preventDefault();
    } else if (e.key === "Enter" && sel.length === 1) {
      const n = byId.get(sel[0]);
      if (n) open(n);
    }
  };

  const open = (n: GraphNode) => {
    if (n.target.kind === "item") {
      const it = lib.items.find((i) => i.id === (n.target as { id: string }).id);
      if (it) props.onShowItem(it);
    } else props.onOpen(n.target);
  };

  // 強調：滑過的節點、或選取的節點（好幾個就是全部）與它們的鄰居；搜尋時是找到的節點
  const focusIds = useMemo(() => (hover ? [hover] : sel), [hover, sel]);
  const focusSet = useMemo(() => new Set(focusIds), [focusIds]);
  const lit = useMemo(() => {
    if (query.trim()) return found;
    if (!focusIds.length) return null;
    const out = new Set(focusIds);
    for (const id of focusIds) for (const x of near.get(id) ?? []) out.add(x);
    return out;
  }, [focusIds, near, query, found]);

  const current = sel.length === 1 ? byId.get(sel[0]) : undefined;
  const selNodes = sel.length > 1 ? sel.map((id) => byId.get(id)).filter((n): n is GraphNode => !!n) : [];
  // 選取的節點彼此之間有幾條連線
  const innerLinks = selNodes.length ? graph.edges.filter((e) => selSet.has(e.from) && selSet.has(e.to)).length : 0;
  const currentItem = current?.target.kind === "item" ? lib.items.find((i) => i.id === (current.target as { id: string }).id) : undefined;
  const linked = current
    ? [...(near.get(current.id) ?? [])]
        .map((id) => byId.get(id)!)
        .sort((a, b) => KINDS.findIndex((k) => k.kind === a.kind) - KINDS.findIndex((k) => k.kind === b.kind) || a.label.localeCompare(b.label))
    : [];
  const kindIcon = (k: GraphKind) => KINDS.find((x) => x.kind === k)!.icon;

  return (
    <div className="drawer">
      <aside className="dr-side">
        <div className="dr-side-head">
          <span>Graph</span>
        </div>
        <div className="dr-fixed">
          {KINDS.map(({ kind, label }) => (
            <button
              key={kind}
              className={`dr-scope gr-kind${hidden.has(kind) ? " off" : ""}`}
              title={hidden.has(kind) ? `Show ${label.toLowerCase()}` : `Hide ${label.toLowerCase()}`}
              aria-pressed={!hidden.has(kind)}
              onClick={() =>
                setHidden((h) => {
                  const next = new Set(h);
                  if (next.has(kind)) next.delete(kind);
                  else next.add(kind);
                  return next;
                })
              }
            >
              <span className={`gr-dot gr-${kind}`} />
              <span className="dr-scope-name">{label}</span>
              {(counts.get(kind) ?? 0) > 0 && <span className="dr-count">{counts.get(kind)}</span>}
            </button>
          ))}
        </div>
        <div className="dr-side-head dr-coll-head">
          <span>Options</span>
        </div>
        <div className="dr-fixed">
          <label className="gr-check">
            <input type="checkbox" checked={allItems} onChange={(e) => setAllItems(e.target.checked)} />
            Show uncited literature
          </label>
        </div>
      </aside>

      <section className="dr-main">
        <div className="dr-toolbar">
          <button className="dr-btn" onClick={fit} title="Fit the graph to the window">
            <FitIcon /> Fit
          </button>
          <button className="dr-btn" disabled={!moved.size} onClick={() => setMoved(new Map())} title="Put dragged nodes back">
            Re-layout
          </button>
          <label className="dr-search">
            <SearchIcon />
            <input value={query} placeholder="Search the graph" spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQuery("")} />
          </label>
        </div>
        <div className="gr-canvas">
          {graph.nodes.length ? (
            <svg
              ref={svgRef}
              className="gr-svg"
              tabIndex={0}
              onKeyDown={onKeyDown}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => {
                drag.current = null;
                setBox(null);
              }}
              onDoubleClick={() => {
                // 指標被 svg 捕捉，dblclick 的 target 是 svg：用按下時的節點
                const n = pressed.current && byId.get(pressed.current);
                if (n) open(n);
              }}
            >
              <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
                {graph.edges.map((e) => {
                  const a = posOf(e.from);
                  const b = posOf(e.to);
                  const on = lit ? lit.has(e.from) && lit.has(e.to) && (!focusIds.length || query.trim() || focusSet.has(e.from) || focusSet.has(e.to)) : false;
                  return (
                    <line
                      key={`${e.from}|${e.to}`}
                      className={`gr-edge gr-${e.kind}${on ? " on" : lit ? " dim" : ""}`}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      strokeWidth={1.2 / view.k}
                    />
                  );
                })}
                {graph.nodes.map((n) => {
                  const p = posOf(n.id);
                  const deg = near.get(n.id)?.size ?? 0;
                  const r = radius(n, deg);
                  const on = lit?.has(n.id);
                  // 文字：文獻一律顯示；其他放大、強調時才顯示（太多字會糊成一片）
                  const label = n.kind === "item" || on || selSet.has(n.id) || view.k >= 1.1;
                  return (
                    <g
                      key={n.id}
                      data-node={n.id}
                      className={`gr-node gr-${n.kind}${selSet.has(n.id) ? " sel" : ""}${lit && !on ? " dim" : ""}`}
                      transform={`translate(${p.x} ${p.y})`}
                      onPointerEnter={() => setHover(n.id)}
                      onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
                    >
                      <title>{`${n.label}\n${KIND_LABEL[n.kind]}${n.detail ? ` · ${n.detail}` : ""}`}</title>
                      <circle r={r} />
                      {label && (
                        <text x={r + 4} y={4} fontSize={12 / Math.max(0.6, Math.min(view.k, 1.6))}>
                          {clip(n.label)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
              {box && <rect className="gr-box" x={box.x0} y={box.y0} width={box.x1 - box.x0} height={box.y1 - box.y0} />}
            </svg>
          ) : (
            <div className="dr-empty gr-empty">
              <p>Nothing cites your literature yet.</p>
              <p>Write [[@citation-key]] in a journal, page or Dock document, or cite an item on a whiteboard card, and it shows up here.</p>
            </div>
          )}
        </div>
        <div className="dr-status">
          {graph.nodes.length} {graph.nodes.length === 1 ? "node" : "nodes"} · {graph.edges.length} {graph.edges.length === 1 ? "link" : "links"}
          {query.trim() && ` · ${found.size} found`}
          {sel.length > 1 && ` · ${sel.length} selected`}
        </div>
      </section>

      <aside className="dr-detail">
        {current ? (
          <div className="gr-pane">
            <div className="gr-pane-head">
              <span className="gr-pane-kind">
                <span className={`gr-dot gr-${current.kind}`} />
                {KIND_LABEL[current.kind]}
              </span>
              <h2 className="gr-pane-title">{current.label}</h2>
              {current.detail && <div className="gr-pane-detail">{current.detail}</div>}
              {currentItem && <div className="gr-pane-ref">{citeReference(currentItem)}</div>}
              <div className="dr-actions">
                <button className="dr-btn primary" onClick={() => open(current)}>
                  <OpenIcon /> {current.kind === "item" ? "Show in Library" : "Open"}
                </button>
              </div>
            </div>
            <div className="gr-section">
              <div className="gr-section-head">
                {linked.length} {linked.length === 1 ? "connection" : "connections"}
              </div>
              <div className="dr-cited">
                {linked.map((n) => (
                  <button key={n.id} className="dr-cited-row" title={`${n.label}${n.detail ? `\n${n.detail}` : ""}\nDouble-click to open`} onClick={() => setSel([n.id])} onDoubleClick={() => open(n)}>
                    {kindIcon(n.kind)}
                    <span>{n.label}</span>
                    <span className="gr-row-detail">{n.detail}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : selNodes.length ? (
          <div className="gr-pane">
            <div className="gr-pane-head">
              <h2 className="gr-pane-title">{selNodes.length} nodes selected</h2>
              <div className="gr-pane-detail">
                {KINDS.map(({ kind }) => [kind, selNodes.filter((n) => n.kind === kind).length] as const)
                  .filter(([, c]) => c)
                  .map(([kind, c]) => `${c} ${KIND_LABEL[kind].toLowerCase()}${c === 1 || kind === "item" ? "" : "s"}`)
                  .join(" · ")}
                {` · ${innerLinks} ${innerLinks === 1 ? "link" : "links"} between them`}
              </div>
              <div className="dr-actions">
                <button className="dr-btn" onClick={() => setSel([])}>
                  Clear selection
                </button>
              </div>
            </div>
            <div className="gr-section">
              <div className="gr-section-head">Selected</div>
              <div className="dr-cited">
                {[...selNodes]
                  .sort((a, b) => KINDS.findIndex((k) => k.kind === a.kind) - KINDS.findIndex((k) => k.kind === b.kind) || a.label.localeCompare(b.label))
                  .map((n) => (
                    <button
                      key={n.id}
                      className="dr-cited-row"
                      title={`${n.label}${n.detail ? `\n${n.detail}` : ""}\nClick to select only this · double-click to open`}
                      onClick={() => setSel([n.id])}
                      onDoubleClick={() => open(n)}
                    >
                      {kindIcon(n.kind)}
                      <span>{n.label}</span>
                      <span className="gr-row-detail">{n.detail}</span>
                    </button>
                  ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="dr-detail-empty">
            {graph.nodes.length ? "Click a node to see its connections · double-click to open it · Shift+drag to select several" : ""}
          </div>
        )}
      </aside>
    </div>
  );
}
