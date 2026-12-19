// 關係圖（spec「卡片庫：關係圖」「關係圖頁」，設計圖 105、106）。
// 用 canvas 畫：圓點是卡片、方形是文獻的附件；實線箭頭是 `@`，虛線是白板連線，淡細線是文獻 → 附件。位置不存，每次自動排列。
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { cardGraph, isMediaNode, mediaNode, type GraphLink } from "../store/graph";
import type { Card, Color, MediaKind } from "../store/model";
import type { Store } from "../store/doc";
import { loadLocal, saveLocal } from "./app-state";
import { boundsOf, COOL, placeNodes, SETTLED, step, type GEdge, type GNode } from "./graphLayout";
import { Icon } from "./Icon";
import { Popover, Tip } from "./Menu";
import { onPinch } from "./pinch";

/** 卡片顏色的線條色（和 styles.css 的 .c-* --stroke 一樣）；白色卡片用灰色 */
const DOT: Record<Color, string> = {
  default: "#a5a4a0",
  gray: "#9b9a97",
  brown: "#9f6b53",
  orange: "#d9730d",
  yellow: "#cb912f",
  green: "#448361",
  blue: "#337ea9",
  purple: "#9065b0",
  pink: "#c14c8a",
  red: "#d44c47",
};

/** 附件的方形：顏色和裡面的字照檔案種類 */
const FILE: Record<MediaKind, [string, string]> = {
  pdf: ["#d44c47", "PDF"],
  image: ["#448361", "IMG"],
  video: ["#9065b0", "▶"],
  embed: ["#9065b0", "▶"],
  web: ["#337ea9", "WEB"],
  audio: ["#d9730d", "♪"],
  file: ["#9b9a97", "FILE"],
};
const FILE_R = 8;

interface Show {
  at: boolean;
  board: boolean;
  /** 文獻的附件 */
  att: boolean;
  lonely: boolean;
}
const SHOW_KEY = "banyan.graphShow";

interface Props {
  store: Store;
  /** 篩選、只看想法之後的卡片（搜尋不拿掉點） */
  cards: Card[];
  /** 文獻的附件：媒體 id 和「卡片 → 媒體」的線（attachGraph） */
  attach: { media: string[]; links: { card: string; media: string }[] };
  /** 附件的名字與種類 */
  mediaInfo(id: string): { name: string; kind: MediaKind } | undefined;
  /** 搜尋符合的點（卡片 id 或 mediaNode）；沒有在搜尋時是 null */
  matches: string[] | null;
  /** 搜尋時 Enter 跳到的那一個 */
  current: string | null;
  colorOf(id: string): Color;
  /** 打開面板的那一個（卡片 id 或 mediaNode） */
  selected: string | null;
  /** 點一下、雙擊、右鍵：id 是卡片 id 或 mediaNode */
  onOpen(id: string): void;
  onFocus(id: string): void;
  onContext(e: ReactMouseEvent, id: string): void;
}

export function GraphView({ store, cards, attach, mediaInfo, matches, current, colorOf, selected: openCard, onOpen, onFocus, onContext }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [show, setShow] = useState<Show>(() => ({ at: true, board: true, att: true, lonely: true, ...loadLocal<Partial<Show>>(SHOW_KEY, {}) }));
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<string | null>(null);
  // 點空白處：拿掉選取的外框，面板留著
  const [ringOff, setRingOff] = useState(false);
  useEffect(() => setRingOff(false), [openCard]);

  const toggleShow = (k: keyof Show) => {
    const next = { ...show, [k]: !show[k] };
    setShow(next);
    saveLocal(SHOW_KEY, next);
  };

  // ---------- 資料 ----------
  const cardIds = useMemo(() => cards.map((c) => c.id), [cards]);
  const ids = useMemo(() => (show.att ? [...cardIds, ...attach.media.map(mediaNode)] : cardIds), [cardIds, attach, show.att]);
  const names = useMemo(
    () => new Map([...cards.map((c) => [c.id, c.name || "未命名卡片"] as const), ...attach.media.map((m) => [mediaNode(m), mediaInfo(m)?.name || "未命名檔案"] as const)]),
    [cards, attach, mediaInfo],
  );
  const snap = store.getSnapshot();
  const links: GraphLink[] = useMemo(
    () => [
      ...cardGraph(store, cardIds),
      ...attach.links.map((l) => ({ a: l.card, b: mediaNode(l.media), atAB: false, atBA: false, board: false, att: true })),
    ],
    [store, cardIds, attach, snap.items, snap.cards], // eslint-disable-line react-hooks/exhaustive-deps
  );
  /** 照「顯示」選單留下來的線 */
  const shown = useMemo(
    () => links.filter((l) => (show.at && (l.atAB || l.atBA)) || (show.board && l.board) || (show.att && l.att)),
    [links, show.at, show.board, show.att],
  );
  const visibleIds = useMemo(() => {
    if (show.lonely) return ids;
    const has = new Set(shown.flatMap((l) => [l.a, l.b]));
    return ids.filter((id) => has.has(id));
  }, [ids, shown, show.lonely]);

  // ---------- 排列（位置記在 ref，資料變了也不重排舊的點）----------
  const sim = useRef({ nodes: [] as GNode[], byId: new Map<string, GNode>(), edges: [] as GEdge[], alpha: 0, pinned: false });
  const view = useRef({ x: 0, y: 0, k: 1, auto: true });
  const [, setTick] = useState(0);
  const draw = useRef<() => void>(() => {});
  const kick = useRef<() => void>(() => {});

  useEffect(() => {
    const s = sim.current;
    const degree = new Map<string, number>();
    for (const l of links) for (const id of [l.a, l.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const prev = new Map(s.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    const edges = shown.map((l) => ({ a: l.a, b: l.b }));
    const nodes = placeNodes(visibleIds, edges, degree, prev);
    for (const n of nodes) if (isMediaNode(n.id)) n.r = FILE_R;
    const added = nodes.some((n) => !prev.has(n.id));
    if (!prev.size) s.alpha = 1;
    else if (added) {
      // 新的點從相連的點旁邊長出來，其他點不動
      for (const n of nodes) n.fixed = prev.has(n.id);
      s.pinned = true;
      s.alpha = Math.max(s.alpha, 0.4);
    }
    s.nodes = nodes;
    s.byId = new Map(nodes.map((n) => [n.id, n]));
    s.edges = edges;
    kick.current();
  }, [visibleIds, shown, links]);

  const fit = () => {
    const c = canvasRef.current;
    const b = boundsOf(sim.current.nodes);
    if (!c || !b) return;
    const w = c.clientWidth;
    const h = c.clientHeight;
    const k = Math.min(2, Math.max(0.1, Math.min((w - 80) / Math.max(b.w, 1), (h - 80) / Math.max(b.h, 1))));
    view.current = { x: w / 2 - (b.x + b.w / 2) * k, y: h / 2 - (b.y + b.h / 2) * k, k, auto: view.current.auto };
    setZoom(k);
  };
  const centerOn = (id: string) => {
    const n = sim.current.byId.get(id);
    const c = canvasRef.current;
    if (!n || !c) return;
    const v = view.current;
    v.auto = false;
    v.x = c.clientWidth / 2 - n.x * v.k;
    v.y = c.clientHeight / 2 - n.y * v.k;
    draw.current();
  };

  // ---------- 畫 ----------
  // 搜尋時看符合的，不看打開的卡片；滑過時看滑過的
  const focus = hover ?? (openCard && !ringOff && !matches ? openCard : null);
  const near = useMemo(() => {
    if (!focus) return null;
    const s = new Set([focus]);
    for (const l of shown) {
      if (l.a === focus) s.add(l.b);
      if (l.b === focus) s.add(l.a);
    }
    return s;
  }, [focus, shown]);
  const matchSet = useMemo(() => (matches ? new Set(matches) : null), [matches]);

  draw.current = () => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const g = c.getContext("2d");
    if (!g) return;
    const css = getComputedStyle(c);
    const text = css.getPropertyValue("--text").trim() || "#37352f";
    const muted = css.getPropertyValue("--muted").trim() || "#9b9a97";
    const accent = css.getPropertyValue("--accent").trim() || "#448361";
    const panel = css.getPropertyValue("--panel").trim() || "#ffffff";
    const { x: vx, y: vy, k } = view.current;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const s = sim.current;
    const sx = (n: GNode) => n.x * k + vx;
    const sy = (n: GNode) => n.y * k + vy;
    // 變淡：滑過或打開時看相連的；搜尋時看符合的
    const dim = (id: string) => (near ? !near.has(id) : matchSet ? !matchSet.has(id) : false);
    const lit = (l: GraphLink) => !!focus && (l.a === focus || l.b === focus);
    // 線
    for (const l of shown) {
      const a = s.byId.get(l.a);
      const b = s.byId.get(l.b);
      if (!a || !b) continue;
      const on = lit(l);
      const faded = !on && (dim(l.a) || dim(l.b));
      const at = show.at && (l.atAB || l.atBA);
      const att = !!l.att;
      const x1 = sx(a);
      const y1 = sy(a);
      const x2 = sx(b);
      const y2 = sy(b);
      const d = Math.hypot(x2 - x1, y2 - y1);
      if (d < 1) continue;
      const ux = (x2 - x1) / d;
      const uy = (y2 - y1) / d;
      const ra = a.r * k + 2;
      const rb = b.r * k + 2;
      const color = on ? "#787774" : att ? "#dcdbd7" : "#c7c6c2";
      g.globalAlpha = faded ? 0.25 : 1;
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = att ? (on ? 1.5 : 1) : on ? 2 : 1.5;
      g.setLineDash(at || att ? [] : [5, 4]);
      g.beginPath();
      g.moveTo(x1 + ux * ra, y1 + uy * ra);
      g.lineTo(x2 - ux * rb, y2 - uy * rb);
      g.stroke();
      g.setLineDash([]);
      // 箭頭指向被 @ 的那張
      const arrow = (tx: number, ty: number, dx: number, dy: number) => {
        const s7 = 7;
        g.beginPath();
        g.moveTo(tx, ty);
        g.lineTo(tx - dx * s7 - dy * s7 * 0.5, ty - dy * s7 + dx * s7 * 0.5);
        g.lineTo(tx - dx * s7 + dy * s7 * 0.5, ty - dy * s7 - dx * s7 * 0.5);
        g.closePath();
        g.fill();
      };
      if (show.at && l.atAB) arrow(x2 - ux * rb, y2 - uy * rb, ux, uy);
      if (show.at && l.atBA) arrow(x1 + ux * ra, y1 + uy * ra, -ux, -uy);
    }
    g.globalAlpha = 1;
    // 點
    for (const n of s.nodes) {
      g.globalAlpha = dim(n.id) ? 0.25 : 1;
      const r = Math.max(2, n.r * k);
      if (isMediaNode(n.id)) {
        const [fill, tag] = FILE[mediaInfo(n.id.slice(2))?.kind ?? "file"];
        g.fillStyle = fill;
        g.beginPath();
        g.roundRect(sx(n) - r, sy(n) - r, r * 2, r * 2, Math.min(4, r / 2));
        g.fill();
        if (r >= 7) {
          g.fillStyle = "#fff";
          g.font = `700 ${Math.round(r * (tag.length > 3 ? 0.62 : 0.8))}px -apple-system, Helvetica, Arial, sans-serif`;
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillText(tag, sx(n), sy(n) + 0.5);
        }
        continue;
      }
      g.fillStyle = DOT[colorOf(n.id)] ?? DOT.default;
      g.beginPath();
      g.arc(sx(n), sy(n), r, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    // 外框：打開的卡片、搜尋目前的那一個
    for (const id of [openCard && !ringOff ? openCard : null, current]) {
      const n = id ? s.byId.get(id) : undefined;
      if (!n) continue;
      g.strokeStyle = accent;
      g.lineWidth = 2;
      g.beginPath();
      const r = Math.max(2, n.r * k) + 4;
      if (isMediaNode(n.id)) g.roundRect(sx(n) - r, sy(n) - r, r * 2, r * 2, 6);
      else g.arc(sx(n), sy(n), r, 0, Math.PI * 2);
      g.stroke();
    }
    // 名字：縮小到看不清時只畫亮起來的
    g.font = "12px -apple-system, BlinkMacSystemFont, 'Noto Sans TC', 'PingFang TC', sans-serif";
    g.textAlign = "center";
    g.textBaseline = "top";
    g.lineJoin = "round";
    for (const n of s.nodes) {
      const hot = n.id === focus || (near?.has(n.id) ?? false) || (matchSet?.has(n.id) ?? false);
      if (k < 0.55 && !hot) continue;
      const full = names.get(n.id) ?? "";
      const label = n.id === hover || full.length <= 16 ? full : `${full.slice(0, 15)}…`;
      const x = sx(n);
      const y = sy(n) + Math.max(2, n.r * k) + 4;
      g.globalAlpha = dim(n.id) ? 0.3 : 1;
      g.font = `${hot && (near || matchSet) ? 500 : 400} 12px -apple-system, BlinkMacSystemFont, 'Noto Sans TC', 'PingFang TC', sans-serif`;
      g.strokeStyle = panel;
      g.lineWidth = 4;
      g.strokeText(label, x, y);
      g.fillStyle = (degreeOf(n.id) ? text : muted);
      g.fillText(label, x, y);
    }
    g.globalAlpha = 1;
  };
  const degreeOf = (id: string) => shown.some((l) => l.a === id || l.b === id);

  // 一直跑到排好；每一幀最多花 10ms 排列，點很多時也不卡
  useEffect(() => {
    let raf = 0;
    let running = false;
    const frame = () => {
      const s = sim.current;
      const t = performance.now();
      while (s.alpha > SETTLED && performance.now() - t < 10) {
        step(s.nodes, s.edges, s.alpha);
        s.alpha *= COOL;
      }
      if (s.alpha <= SETTLED && s.pinned) {
        for (const n of s.nodes) if (!drag.current || drag.current.node !== n) n.fixed = false;
        s.pinned = false;
      }
      if (view.current.auto) fit();
      draw.current();
      if (s.alpha > SETTLED || drag.current) raf = requestAnimationFrame(frame);
      else running = false;
    };
    kick.current = () => {
      if (running) return;
      running = true;
      raf = requestAnimationFrame(frame);
    };
    kick.current();
    return () => cancelAnimationFrame(raf);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 狀態變了重畫
  useEffect(() => draw.current());

  // 大小變了重畫
  useEffect(() => {
    const ro = new ResizeObserver(() => {
      if (view.current.auto) fit();
      draw.current();
    });
    if (canvasRef.current) ro.observe(canvasRef.current);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 打開卡片、搜尋跳到下一個：畫面移到那個點
  useEffect(() => {
    if (openCard) requestAnimationFrame(() => centerOn(openCard));
  }, [openCard]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (current) centerOn(current);
  }, [current]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- 操作 ----------
  const hit = (cx: number, cy: number): GNode | null => {
    const r = canvasRef.current!.getBoundingClientRect();
    const { x, y, k } = view.current;
    const wx = (cx - r.left - x) / k;
    const wy = (cy - r.top - y) / k;
    let best: GNode | null = null;
    let bd = Infinity;
    for (const n of sim.current.nodes) {
      const d = Math.hypot(n.x - wx, n.y - wy);
      if (d < Math.max(n.r, 6 / k) + 3 / k && d < bd) {
        best = n;
        bd = d;
      }
    }
    return best;
  };

  const zoomAt = (factor: number, px?: number, py?: number) => {
    const c = canvasRef.current!;
    const v = view.current;
    const cx = px ?? c.clientWidth / 2;
    const cy = py ?? c.clientHeight / 2;
    const k = Math.min(4, Math.max(0.1, v.k * factor));
    v.x = cx - ((cx - v.x) * k) / v.k;
    v.y = cy - ((cy - v.y) * k) / v.k;
    v.k = k;
    v.auto = false;
    setZoom(k);
    draw.current();
  };

  // 滾輪移動、⌘ 滾輪或捏合縮放（要 passive: false 才能擋掉捲動頁面）
  useEffect(() => {
    const c = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else {
        const v = view.current;
        v.x -= e.deltaX;
        v.y -= e.deltaY;
        v.auto = false;
        draw.current();
      }
    };
    c.addEventListener("wheel", onWheel, { passive: false });
    // macOS 桌面版的觸控板捏合不是 wheel 事件，見 pinch.ts
    const offPinch = onPinch(c, (f, cx, cy) => {
      const r = c.getBoundingClientRect();
      zoomAt(f, cx - r.left, cy - r.top);
    });
    return () => {
      c.removeEventListener("wheel", onWheel);
      offPinch();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const drag = useRef<{ node: GNode | null; sx: number; sy: number; moved: boolean } | null>(null);
  const onDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const node = hit(e.clientX, e.clientY);
    drag.current = { node, sx: e.clientX, sy: e.clientY, moved: false };
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) {
      const n = hit(e.clientX, e.clientY);
      setHover(n?.id ?? null);
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    const v = view.current;
    if (!d.moved) {
      d.moved = true;
      if (d.node) {
        // 拖一個點：其他點不再固定，相連的會被拉動
        const s = sim.current;
        for (const n of s.nodes) n.fixed = false;
        s.pinned = false;
        d.node.fixed = true;
        s.alpha = Math.max(s.alpha, 0.3);
        kick.current();
      }
    }
    if (d.node) {
      d.node.x += (e.clientX - d.sx) / v.k;
      d.node.y += (e.clientY - d.sy) / v.k;
      const s = sim.current;
      s.alpha = Math.max(s.alpha, 0.1);
      kick.current();
    } else {
      v.x += e.clientX - d.sx;
      v.y += e.clientY - d.sy;
      v.auto = false;
      draw.current();
    }
    d.sx = e.clientX;
    d.sy = e.clientY;
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.node) d.node.fixed = false;
    if (d.moved) return;
    if (d.node) onOpen(d.node.id);
    else setRingOff(true);
    setTick((t) => t + 1);
  };

  return (
    <div className="graph-view" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className={`graph-canvas${hover ? " on-node" : ""}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (drag.current = null)}
        onPointerLeave={() => !drag.current && setHover(null)}
        onDoubleClick={(e) => {
          const n = hit(e.clientX, e.clientY);
          if (n) onFocus(n.id);
        }}
        onContextMenu={(e) => {
          const n = hit(e.clientX, e.clientY);
          if (n) onContext(e, n.id);
          else e.preventDefault();
        }}
      />
      {visibleIds.length === 0 && <div className="graph-empty">卡片之間還沒有連結</div>}
      <div className="graph-show">
        <Popover
          align="right"
          button={(_, toggle) => (
            <button className="btn small" onClick={toggle}>
              顯示
              <Icon name="chevD" size={14} />
            </button>
          )}
        >
          {() => (
            <div className="menu-list graph-show-menu">
              {(
                [
                  ["at", "@ 連結", "at"],
                  ["board", "白板連線", "board"],
                  ["att", "文獻的附件", "att"],
                  ["lonely", "沒有連結的卡片", "lonely"],
                ] as const
              ).map(([k, label, legend]) => (
                <button key={k} className={show[k] ? "checked" : ""} role="menuitemcheckbox" aria-checked={show[k]} onClick={() => toggleShow(k)}>
                  <span className={`graph-check${show[k] ? " on" : ""}`}>{show[k] && <Icon name="check" size={12} />}</span>
                  <span className="grow">{label}</span>
                  <svg className="graph-legend" width="24" height="10" viewBox="0 0 24 10" aria-hidden>
                    {legend === "at" ? (
                      <>
                        <line x1="1" y1="5" x2="16" y2="5" stroke="currentColor" strokeWidth="1.5" />
                        <path d="M23 5 L16 1.5 L16 8.5 Z" fill="currentColor" />
                      </>
                    ) : legend === "att" ? (
                      <>
                        <line x1="1" y1="5" x2="15" y2="5" stroke="currentColor" strokeOpacity="0.6" strokeWidth="1" />
                        <rect x="15" y="1" width="8" height="8" rx="2" fill="#d44c47" />
                      </>
                    ) : legend === "board" ? (
                      <line x1="1" y1="5" x2="23" y2="5" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3" />
                    ) : (
                      <circle cx="12" cy="5" r="3.5" fill="currentColor" />
                    )}
                  </svg>
                </button>
              ))}
            </div>
          )}
        </Popover>
      </div>
      <div className="graph-zoom">
        <Tip label="縮小">
          <button className="icon-btn" onClick={() => zoomAt(1 / 1.25)}>
            <Icon name="minus" size={16} />
          </button>
        </Tip>
        <span className="graph-zoom-pct">{Math.round(zoom * 100)}%</span>
        <Tip label="放大">
          <button className="icon-btn" onClick={() => zoomAt(1.25)}>
            <Icon name="plus" size={16} />
          </button>
        </Tip>
        <span className="graph-zoom-sep" />
        <Tip label="全部放進畫面">
          <button
            className="icon-btn"
            onClick={() => {
              fit();
              view.current.auto = false;
              draw.current();
            }}
          >
            <Icon name="fit" size={16} />
          </button>
        </Tip>
      </div>
    </div>
  );
}
