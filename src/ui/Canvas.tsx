// 白板畫布：平移縮放、新增、選取、拖曳、調整大小、連線、拖放、複製貼上。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as A from "../store/actions";
import type { BoxItem, EdgeItem, Item, Rect, Side } from "../store/model";
import { EDGE_WIDTH, edgeDashArray, isBox } from "../store/model";
import { linkAt } from "../editor/cardLinkUi";
import { useApp, useSnapshot } from "./app-state";
import {
  bounds,
  clampZoom,
  contains,
  edgeGeom,
  fitCamera,
  hits,
  nearestSide,
  intersects,
  rectFrom,
  sidePoint,
  toWorld,
  type Camera,
  type Point,
} from "./geometry";
import { ContextMenu, itemMenu } from "./ContextMenu";
import { FloatingBar } from "./FloatingBar";
import { Icon } from "./Icon";
import { ItemView, type Corner } from "./ItemView";
import { Tip } from "./Menu";
import { Toolbar } from "./Toolbar";
import { snapMove, snapResize, type Guide } from "./snap";
import { SnapGuides } from "./SnapGuides";

export const CARD_DRAG = "application/x-banyan-card";
export const BOARD_DRAG = "application/x-banyan-board";

/** 縮到比這個小，卡片只顯示標題 */
const LOD_ZOOM = 0.45;
const MIN_W = 80;
const MIN_H = 40;
/** 摺疊的卡片只剩一列的高度 */
const COLLAPSED_H = 40;
const isCollapsed = (it: BoxItem) => it.type === "card" && !!it.collapsed;
/** 高度固定，只能改寬度：摺疊的卡片、子白板 */
const fixedHeight = (it: BoxItem) => it.type === "board" || isCollapsed(it);

/** 從某個角拖曳調整大小後的範圍，對角固定不動 */
function resized(r: Rect, corner: Corner, dx: number, dy: number): Rect {
  let { x, y, w, h } = r;
  if (corner === "ne" || corner === "se") w = Math.max(MIN_W, w + dx);
  else {
    const nw = Math.max(MIN_W, w - dx);
    x += w - nw;
    w = nw;
  }
  if (corner === "sw" || corner === "se") h = Math.max(MIN_H, h + dy);
  else {
    const nh = Math.max(MIN_H, h - dy);
    y += h - nh;
    h = nh;
  }
  return { x, y, w, h };
}

const DEFAULT_SIZE: Record<BoxItem["type"], { w: number; h: number | null }> = {
  card: { w: 280, h: null },
  text: { w: 220, h: null },
  section: { w: 560, h: 380 },
  board: A.ENTRY,
};

type Drag =
  | { kind: "pan"; start: Point; cam: Camera }
  | { kind: "marquee"; start: Point; now: Point; base: Set<string> }
  | { kind: "move"; start: Point; ids: string[]; dx: number; dy: number; moved: boolean; base: Rect; others: Rect[]; guides: Guide[]; link: string | null }
  | { kind: "resize"; id: string; corner: Corner; start: Point; rect: Rect; cur: Rect; others: Rect[]; guides: Guide[] }
  | { kind: "connect"; from: string; fromSide: Side; start: Point; now: Point }
  /** 拖既有連線的一端改接；from 是另一端（不動的那端）的物件 */
  | { kind: "reconnect"; id: string; end: EdgeEnd; from: string; start: Point; now: Point };

type EdgeEnd = "from" | "to";

let clipboard: A.Clip | null = null;

function loadCam(boardId: string): Camera {
  try {
    const v = JSON.parse(localStorage.getItem(`banyan.cam.${boardId}`) ?? "");
    if (typeof v?.z === "number") return v;
  } catch {
    /* 沒存過 */
  }
  return { x: 0, y: 0, z: 1 };
}

const other = (end: EdgeEnd): EdgeEnd => (end === "from" ? "to" : "from");

/** 連接點的中心在框外多遠（和 styles.css 的 .connect 一致） */
const DOT_GAP = 9;

export function Canvas() {
  const app = useApp();
  const { store, boardId, selection, setSelection, tool, setTool } = app;
  const snap = useSnapshot(store);
  const items = snap.items[boardId] ?? {};
  const rootRef = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState<Camera>(() => loadCam(boardId));
  const camRef = useRef(cam);
  camRef.current = cam;
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const [editing, setEditing] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [space, setSpace] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [dropHint, setDropHint] = useState<{ p: Point; icon: "card" | "board" } | null>(null);
  const showToast = app.toast;
  const [ctx, setCtx] = useState<{ x: number; y: number; alignRight?: boolean } | null>(null);
  const closeCtx = useCallback(() => setCtx(null), []);

  // 切換白板時換成那個白板的相機位置
  useEffect(() => {
    setCam(loadCam(boardId));
    setEditing(null);
  }, [boardId]);
  useEffect(() => {
    const t = setTimeout(() => localStorage.setItem(`banyan.cam.${boardId}`, JSON.stringify(cam)), 300);
    return () => clearTimeout(t);
  }, [cam, boardId]);

  const onMeasure = useCallback((id: string, h: number) => {
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }));
  }, []);

  const boxes = useMemo(() => Object.values(items).filter(isBox).sort((a, b) => a.z - b.z), [items]);
  const edges = useMemo(() => Object.values(items).filter((i): i is EdgeItem => i.type === "edge"), [items]);

  /** 物件的實際範圍（含拖曳中的位移） */
  const rectOf = useCallback(
    (it: BoxItem): Rect => {
      let { x, y, w } = it;
      let h = it.type === "board" ? A.ENTRY.h : isCollapsed(it) ? COLLAPSED_H : (it.h ?? heights[it.id] ?? 80);
      const d = drag;
      if (d?.kind === "move" && d.ids.includes(it.id)) {
        x += d.dx;
        y += d.dy;
      }
      if (d?.kind === "resize" && d.id === it.id) return d.cur;
      return { x, y, w, h };
    },
    [heights, drag],
  );

  const capture = (e: React.PointerEvent) => {
    try {
      rootRef.current!.setPointerCapture(e.pointerId);
    } catch {
      /* 指標已經放開 */
    }
  };

  const screenPoint = (e: { clientX: number; clientY: number }): Point => {
    const r = rootRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const worldPoint = (e: { clientX: number; clientY: number }) => toWorld(camRef.current, screenPoint(e));

  const viewSize = () => {
    const r = rootRef.current?.getBoundingClientRect();
    return { w: r?.width ?? 800, h: r?.height ?? 600 };
  };

  const focusItem = useCallback(
    (id: string) => {
      const it = items[id];
      if (!it || !isBox(it)) return;
      const r = rectOf(it);
      const { w, h } = viewSize();
      const z = camRef.current.z;
      setCam({ z, x: w / 2 - (r.x + r.w / 2) * z, y: h / 2 - (r.y + r.h / 2) * z });
      setSelection(new Set([id]));
      setFlash(id);
      setTimeout(() => setFlash((f) => (f === id ? null : f)), 1200);
    },
    [items, rectOf, setSelection],
  );
  useEffect(() => {
    app.canvas.current = {
      focusItem,
      rectOf: (id) => {
        const it = items[id];
        return it && isBox(it) ? rectOf(it) : null;
      },
    };
  }, [app.canvas, focusItem, items, rectOf]);

  // ---------- 縮放 ----------
  const zoomAt = useCallback((p: Point, z: number) => {
    setCam((c) => {
      const nz = clampZoom(z);
      return { z: nz, x: p.x - ((p.x - c.x) / c.z) * nz, y: p.y - ((p.y - c.y) / c.z) * nz };
    });
  }, []);

  useEffect(() => {
    const el = rootRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // 卡片內容放不下時捲卡片。樣式是 overflow: hidden，所以要自己捲（原因見 styles.css 的 .world）
      if (!e.ctrlKey && !e.metaKey) {
        const t = e.target as Element;
        const z = camRef.current.z;
        const pre = t.closest<HTMLElement>(".item pre");
        if (pre && Math.abs(e.deltaX) > Math.abs(e.deltaY) && pre.scrollWidth > pre.clientWidth) {
          pre.scrollLeft += e.deltaX / z;
          return;
        }
        const box = t.closest<HTMLElement>(".item .scrollable");
        if (box && box.scrollHeight > box.clientHeight) {
          box.scrollTop += e.deltaY / z;
          return;
        }
      }
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, camRef.current.z * Math.exp(-e.deltaY * 0.01));
      } else {
        setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const fitAll = useCallback(() => {
    const b = bounds(boxes.map(rectOf));
    const { w, h } = viewSize();
    if (b) setCam(fitCamera(b, w, h));
    else setCam({ x: 0, y: 0, z: 1 });
  }, [boxes, rectOf]);

  const resetZoom = useCallback(() => {
    const { w, h } = viewSize();
    zoomAt({ x: w / 2, y: h / 2 }, 1);
  }, [zoomAt]);

  // ---------- 新增 ----------
  const place = (type: BoxItem["type"], at: Point) => {
    store.undo.stopCapturing();
    const size = DEFAULT_SIZE[type];
    const pos = { x: at.x - size.w / 2, y: at.y - (size.h ?? 60) / 2, ...size };
    let id: string;
    if (type === "card") {
      const cardId = A.createCard(store);
      id = A.addItem(store, boardId, { type, cardId, ...pos }).id;
    } else if (type === "text") {
      id = A.addItem(store, boardId, { type, text: "", ...pos }).id;
    } else if (type === "section") {
      id = A.addItem(store, boardId, { type, title: "區塊", ...pos }).id;
    } else {
      id = A.createBoardIn(store, "", { parent: boardId, at }).entryId!;
    }
    setSelection(new Set([id]));
    if (type !== "board") setEditing(id);
  };

  const placeAtCenter = (type: BoxItem["type"]) => {
    const { w, h } = viewSize();
    place(type, toWorld(camRef.current, { x: w / 2, y: h / 2 }));
  };

  // ---------- 指標 ----------
  const topBoxAt = (p: Point, except?: string): BoxItem | null => {
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (b.id !== except && hits(rectOf(b), p)) return b;
    }
    return null;
  };

  /** 拖曳連線時，游標所在（或旁邊連接點）的物件與最近的連接點 */
  const connectTarget = (d: { from: string; start: Point; now: Point }): { id: string; side: Side } | null => {
    if (Math.hypot(d.now.x - d.start.x, d.now.y - d.start.y) * cam.z <= 3) return null;
    const pad = 16; // 連接點在框外，靠近也算
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (b.id === d.from) continue;
      const r = rectOf(b);
      if (hits({ x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }, d.now)) return { id: b.id, side: nearestSide(r, d.now) };
    }
    return null;
  };

  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains("world")) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    setEditing(null);
    capture(e);
    if (e.button === 1 || space) {
      setDrag({ kind: "pan", start: screenPoint(e), cam });
      return;
    }
    if (e.button !== 0) return;
    if (tool !== "select") {
      place(tool, worldPoint(e));
      setTool("select");
      return;
    }
    const p = worldPoint(e);
    const base = e.shiftKey ? new Set(selection) : new Set<string>();
    setSelection(base);
    setDrag({ kind: "marquee", start: p, now: p, base });
  };

  /** 拖動區塊時，區塊範圍內的物件一起移動 */
  const withSectionContents = (ids: string[]) => {
    const out = new Set(ids);
    for (const id of ids) {
      const it = items[id];
      if (!it || it.type !== "section") continue;
      const sr = rectOf(it);
      for (const b of boxes) if (b.id !== id && contains(sr, rectOf(b))) out.add(b.id);
    }
    return [...out];
  };

  /** 可以對齊的框：畫面內看得到、不在拖曳中的物件（輔助對齊） */
  const snapTargets = (exclude: Set<string>): Rect[] => {
    const { w, h } = viewSize();
    const c = camRef.current;
    const view = { x: -c.x / c.z, y: -c.y / c.z, w: w / c.z, h: h / c.z };
    return boxes.filter((b) => !exclude.has(b.id)).map(rectOf).filter((r) => intersects(view, r));
  };

  const onItemDown = (e: React.PointerEvent, id: string) => {
    if (e.button === 1 || space) return onBackgroundDown(e);
    if (e.button !== 0 || editing === id) return;
    e.stopPropagation();
    capture(e);
    let sel = selection;
    if (e.shiftKey) {
      sel = new Set(selection);
      if (sel.has(id)) sel.delete(id);
      else sel.add(id);
      setSelection(sel);
    } else if (!selection.has(id)) {
      sel = new Set([id]);
      setSelection(sel);
    }
    if (editing && editing !== id) setEditing(null);
    const moving = [...sel].filter((i) => items[i] && isBox(items[i]));
    if (!moving.length || !sel.has(id)) return;
    store.undo.stopCapturing();
    A.bringToFront(store, boardId, moving);
    const ids = withSectionContents(moving);
    const base = bounds(ids.map((i) => rectOf(items[i] as BoxItem)))!;
    const others = snapTargets(new Set(ids));
    setDrag({ kind: "move", start: worldPoint(e), ids, dx: 0, dy: 0, moved: false, base, others, guides: [], link: e.shiftKey ? null : linkAt(e.target) });
  };

  const onResizeDown = (e: React.PointerEvent, id: string, corner: Corner) => {
    e.stopPropagation();
    const it = items[id];
    if (!it || !isBox(it)) return;
    capture(e);
    const rect = rectOf(it);
    setDrag({ kind: "resize", id, corner, start: worldPoint(e), rect, cur: rect, others: snapTargets(new Set([id])), guides: [] });
  };

  const onConnectDown = (e: React.PointerEvent, id: string, side: Side) => {
    e.stopPropagation();
    capture(e);
    const p = worldPoint(e);
    setDrag({ kind: "connect", from: id, fromSide: side, start: p, now: p });
  };

  const onEdgeEndDown = (e: React.PointerEvent, ed: EdgeItem, end: EdgeEnd) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    capture(e);
    const p = worldPoint(e);
    setDrag({ kind: "reconnect", id: ed.id, end, from: end === "from" ? ed.to : ed.from, start: p, now: p });
  };

  const onMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    if (d.kind === "pan") {
      const p = screenPoint(e);
      setCam({ ...d.cam, x: d.cam.x + p.x - d.start.x, y: d.cam.y + p.y - d.start.y });
      return;
    }
    const p = worldPoint(e);
    if (d.kind === "marquee") {
      const r = rectFrom(d.start, p);
      const sel = new Set(d.base);
      for (const b of boxes) {
        const br = rectOf(b);
        if (b.type === "section" ? contains(r, br) : intersects(r, br)) sel.add(b.id);
      }
      setSelection(sel);
      setDrag({ ...d, now: p });
    } else if (d.kind === "move") {
      let dx = p.x - d.start.x;
      let dy = p.y - d.start.y;
      const moved = d.moved || Math.hypot(dx, dy) * cam.z > 3;
      let guides: Guide[] = [];
      // 按住 ⌘／Ctrl 暫時不吸附
      if (moved && !(e.metaKey || e.ctrlKey)) {
        const s = snapMove({ ...d.base, x: d.base.x + dx, y: d.base.y + dy }, d.others, { zoom: cam.z });
        dx += s.dx;
        dy += s.dy;
        guides = s.guides;
      }
      setDrag({ ...d, dx, dy, moved, guides });
    } else if (d.kind === "resize") {
      const it = items[d.id];
      // 摺疊的卡片、子白板只能改寬度
      const flat = it && isBox(it) && fixedHeight(it);
      const raw = resized(d.rect, d.corner, p.x - d.start.x, flat ? 0 : p.y - d.start.y);
      if (e.metaKey || e.ctrlKey) setDrag({ ...d, cur: raw, guides: [] });
      else {
        const s = snapResize(raw, d.corner, d.others, { zoom: cam.z, minW: MIN_W, minH: MIN_H });
        const cur = flat ? { ...s.rect, y: d.rect.y, h: d.rect.h } : s.rect;
        setDrag({ ...d, cur, guides: flat ? s.guides.filter((g) => g.kind === "measure" || g.a.x === g.b.x) : s.guides });
      }
    } else if (d.kind === "connect" || d.kind === "reconnect") {
      setDrag({ ...d, now: p });
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    setDrag(null);
    if (!d) return;
    if (d.kind === "move" && !d.moved && d.link) app.openLink(d.link);
    else if (d.kind === "move" && d.moved) {
      const patches: Record<string, Partial<Item>> = {};
      for (const id of d.ids) {
        const it = items[id];
        if (it && isBox(it)) patches[id] = { x: it.x + d.dx, y: it.y + d.dy };
      }
      A.updateItems(store, boardId, patches);
      store.undo.stopCapturing();
    } else if (d.kind === "resize") {
      const it = items[d.id];
      const { cur, rect } = d;
      if (it && isBox(it) && (cur.x !== rect.x || cur.y !== rect.y || cur.w !== rect.w || cur.h !== rect.h)) {
        A.updateItem(store, boardId, d.id, fixedHeight(it) ? { x: cur.x, w: cur.w } : cur);
        store.undo.stopCapturing();
      }
    } else if (d.kind === "connect") {
      const target = connectTarget({ ...d, now: worldPoint(e) });
      if (target) {
        store.undo.stopCapturing();
        const { id } = A.addItem(store, boardId, {
          type: "edge",
          from: d.from,
          to: target.id,
          fromSide: d.fromSide,
          toSide: target.side,
          label: "",
          arrow: "end",
          style: "curve",
          color: "default",
        });
        setSelection(new Set([id]));
      }
    } else if (d.kind === "reconnect") {
      const ed = items[d.id];
      const target = connectTarget({ ...d, now: worldPoint(e) });
      const sideKey = d.end === "from" ? "fromSide" : "toSide";
      if (ed?.type === "edge" && target && (target.id !== ed[d.end] || target.side !== ed[sideKey])) {
        store.undo.stopCapturing();
        A.updateItem(store, boardId, d.id, { [d.end]: target.id, [sideKey]: target.side });
        store.undo.stopCapturing();
      }
    }
  };

  // ---------- 右鍵選單（spec「Floating Bar 只放樣式」） ----------
  const onContextMenu = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    // 正在輸入時保留瀏覽器自己的選單（拼字、貼上）
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
    e.preventDefault();
    if (dragRef.current) return;
    const hit = topBoxAt(worldPoint(e));
    if (!hit) return setCtx(null);
    if (!selection.has(hit.id)) setSelection(new Set([hit.id]));
    setEditing(null);
    setCtx({ x: e.clientX, y: e.clientY });
  };

  // 卡片上的 ⋮：選取這張卡片，在按鈕下方靠右打開選單
  const onMore = useCallback(
    (id: string, r: DOMRect) => {
      setSelection(selection.has(id) ? selection : new Set([id]));
      setEditing(null);
      setCtx({ x: r.right, y: r.bottom + 4, alignRight: true });
    },
    [selection, setSelection],
  );

  const removeSelected = () => {
    store.undo.stopCapturing();
    A.removeItems(store, boardId, [...selection]);
    setSelection(new Set());
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    // 按下時畫布抓住了指標，雙擊會送到畫布本身；改送給指標下面真正的元素（白板入口、卡片…）
    if (e.target === e.currentTarget) {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      if (hit && hit !== e.currentTarget && e.currentTarget.contains(hit) && !hit.classList.contains("world")) {
        hit.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
        return;
      }
    }
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains("world")) return;
    place("card", worldPoint(e));
  };

  // ---------- 拖放（卡片庫、白板列表） ----------
  const onDragOver = (e: React.DragEvent) => {
    const card = e.dataTransfer.types.includes(CARD_DRAG);
    if (card || e.dataTransfer.types.includes(BOARD_DRAG)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDropHint({ p: screenPoint(e), icon: card ? "card" : "board" });
    }
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!rootRef.current?.contains(e.relatedTarget as Node)) setDropHint(null);
  };
  const onDrop = (e: React.DragEvent) => {
    setDropHint(null);
    const p = worldPoint(e);
    const cardId = e.dataTransfer.getData(CARD_DRAG);
    const sub = e.dataTransfer.getData(BOARD_DRAG);
    store.undo.stopCapturing();
    if (cardId) {
      e.preventDefault();
      const size = DEFAULT_SIZE.card;
      const r = A.addItem(store, boardId, { type: "card", cardId, x: p.x - size.w / 2, y: p.y - 30, ...size });
      if (r.existed) {
        focusItem(r.id);
        showToast("這張卡片已經在這個白板上");
      }
      else setSelection(new Set([r.id]));
    } else if (sub) {
      e.preventDefault();
      // 把白板拖進畫布＝搬家到這個白板底下
      const r = A.moveBoard(store, sub, boardId, { at: p });
      if (!r.ok) showToast("不能把白板搬到它自己的下層");
      else if (r.entryId) setSelection(new Set([r.entryId]));
    }
  };

  // ---------- 鍵盤 ----------
  useEffect(() => {
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape" && dragRef.current?.kind === "reconnect") return setDrag(null); // 取消改接，連線維持選取
      if (mod && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) return; // 復原在 App 處理
      if (typing(e.target)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      if (e.key === " " && !e.repeat) {
        setSpace(true);
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        setSelection(new Set());
        setEditing(null);
        setTool("select");
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selection.size) {
          store.undo.stopCapturing();
          A.removeItems(store, boardId, [...selection]);
          setSelection(new Set());
        }
      } else if (mod && e.key === "Enter") {
        const only = selection.size === 1 ? items[[...selection][0]] : null;
        if (only?.type === "card") {
          e.preventDefault();
          app.openFocus(only.cardId);
        }
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelection(new Set(Object.keys(items)));
      } else if (mod && e.key.toLowerCase() === "c") {
        const picked = Object.values(items).filter((i) =>
          i.type === "edge" ? selection.has(i.from) && selection.has(i.to) : selection.has(i.id),
        );
        if (picked.length) clipboard = { sourceBoard: boardId, items: picked };
      } else if (mod && e.key.toLowerCase() === "v") {
        if (!clipboard) return;
        e.preventDefault();
        store.undo.stopCapturing();
        let dx = 24;
        let dy = 24;
        if (clipboard.sourceBoard !== boardId) {
          const b = bounds(clipboard.items.filter(isBox).map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h ?? 80 })));
          const { w, h } = viewSize();
          const c = toWorld(camRef.current, { x: w / 2, y: h / 2 });
          if (b) {
            dx = c.x - (b.x + b.w / 2);
            dy = c.y - (b.y + b.h / 2);
          }
        }
        const created = A.paste(store, boardId, clipboard, dx, dy);
        if (clipboard.sourceBoard === boardId) {
          // 再貼一次時接著往下排
          clipboard = {
            ...clipboard,
            items: clipboard.items.map((i) => (isBox(i) ? { ...i, x: i.x + 24, y: i.y + 24 } : i)),
          };
        }
        setSelection(new Set(created));
      } else if (mod && e.key === "0") {
        e.preventDefault();
        resetZoom();
      } else if (e.shiftKey && e.code === "Digit1") {
        fitAll();
      } else if (!mod && !e.altKey) {
        const t = ({ v: "select", c: "card", t: "text", s: "section", b: "board" } as const)[e.key.toLowerCase()];
        if (t) setTool(t);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") setSpace(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [store, boardId, items, selection, setSelection, setTool, fitAll, resetZoom, app]);

  // 被刪掉的物件從選取裡拿掉
  useLayoutEffect(() => {
    const alive = [...selection].filter((id) => items[id]);
    if (alive.length !== selection.size) setSelection(new Set(alive));
  }, [items, selection, setSelection]);

  // ---------- 畫面 ----------
  const byId = (id: string) => {
    const it = items[id];
    return it && isBox(it) ? it : null;
  };
  const lod = cam.z < LOD_ZOOM;
  const snapTo = drag?.kind === "connect" || drag?.kind === "reconnect" ? connectTarget(drag) : null;
  const reconnecting = drag?.kind === "reconnect" ? drag : null;
  /** 拖曳連線時，這個物件要亮起來的連接點 */
  const anchorOf = (id: string): Side | undefined =>
    drag?.kind === "connect" && drag.from === id ? drag.fromSide : snapTo?.id === id ? snapTo.side : undefined;
  /** 拖曳中的虛線：從按下的連接點到游標，或吸到對方的連接點 */
  const connectLine = (s: Point, d: { now: Point }) => {
    const target = snapTo && byId(snapTo.id);
    const t = target ? sidePoint(rectOf(target), snapTo.side, DOT_GAP) : d.now;
    return `M${s.x},${s.y} L${t.x},${t.y}`;
  };
  const geomOf = (ed: EdgeItem) => {
    const a = byId(ed.from);
    const b = byId(ed.to);
    return a && b ? edgeGeom(rectOf(a), rectOf(b), ed.style, ed.arrow, ed) : null;
  };
  const single = selection.size === 1 ? [...selection][0] : null;
  const marquee = drag?.kind === "marquee" ? rectFrom(drag.start, drag.now) : null;

  const cursor = drag?.kind === "pan" ? "grabbing" : space ? "grab" : tool !== "select" ? "crosshair" : "default";

  return (
    <div
      ref={rootRef}
      className="canvas"
      style={{ cursor, backgroundPosition: `${cam.x}px ${cam.y}px`, backgroundSize: `${24 * cam.z}px ${24 * cam.z}px` }}
      onPointerDown={onBackgroundDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})` }}>
        <svg className="edges">
          {edges.map((ed) => {
            const g = geomOf(ed);
            if (!g) return null;
            // 拖一端改接時，原本的線藏起來，只看到虛線
            if (reconnecting?.id === ed.id)
              return <path key={ed.id} className="edge-line connecting" d={connectLine(g.ends[other(reconnecting.end)], reconnecting)} />;
            const sel = selection.has(ed.id);
            const w = EDGE_WIDTH[ed.weight ?? "thin"];
            return (
              <g key={ed.id} className={`edge c-${ed.color}${sel ? " selected" : ""}`}>
                <path
                  d={g.d}
                  className="edge-hit"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setEditing(null);
                    if (e.shiftKey) {
                      const s = new Set(selection);
                      if (s.has(ed.id)) s.delete(ed.id);
                      else s.add(ed.id);
                      setSelection(s);
                    } else setSelection(new Set([ed.id]));
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditing(ed.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!selection.has(ed.id)) setSelection(new Set([ed.id]));
                    setCtx({ x: e.clientX, y: e.clientY });
                  }}
                />
                <path
                  d={g.d}
                  className="edge-line"
                  strokeWidth={w}
                  strokeDasharray={edgeDashArray(ed.dash ?? "solid", w)}
                  strokeLinecap={ed.dash === "dot" ? "round" : "butt"}
                />
                {g.heads.map((h, i) => (
                  <polygon key={i} points={h} className="edge-head" />
                ))}
              </g>
            );
          })}
          {drag?.kind === "connect" && byId(drag.from) && (
            <path className="edge-line connecting" d={connectLine(sidePoint(rectOf(byId(drag.from)!), drag.fromSide, DOT_GAP), drag)} />
          )}
        </svg>
        {edges.map((ed) => {
          const g = geomOf(ed);
          if (!g || (!ed.label && editing !== ed.id) || reconnecting?.id === ed.id) return null;
          const { mid } = g;
          return (
            <div
              key={ed.id}
              className={`edge-label${selection.has(ed.id) ? " selected" : ""}`}
              style={{ left: mid.x, top: mid.y }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSelection(new Set([ed.id]));
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditing(ed.id);
              }}
            >
              {editing === ed.id ? (
                <EdgeLabelInput
                  value={ed.label}
                  onDone={(label) => {
                    A.updateItem(store, boardId, ed.id, { label });
                    setEditing(null);
                  }}
                />
              ) : (
                ed.label
              )}
            </div>
          );
        })}
        {boxes.map((it) => (
          <ItemView
            key={it.id}
            item={it}
            rect={rectOf(it)}
            autoHeight={it.h === null && !isCollapsed(it) && !(drag?.kind === "resize" && drag.id === it.id)}
            selected={selection.has(it.id)}
            single={single === it.id}
            editing={editing === it.id}
            flash={flash === it.id}
            lod={lod}
            anchor={anchorOf(it.id)}
            dragging={drag?.kind === "move" && drag.moved && drag.ids.includes(it.id)}
            onDown={onItemDown}
            onResizeDown={onResizeDown}
            onConnectDown={onConnectDown}
            setEditing={setEditing}
            onMeasure={onMeasure}
            onMore={onMore}
          />
        ))}
      </div>
      {/* 框選的框畫在 .world 外面、用整數像素：畫在縮放過的 .world 裡，WebKit 放開後會留下沒擦掉的線 */}
      {marquee && (
        <div
          className="marquee"
          style={{
            left: Math.round(marquee.x * cam.z + cam.x),
            top: Math.round(marquee.y * cam.z + cam.y),
            width: Math.round(marquee.w * cam.z),
            height: Math.round(marquee.h * cam.z),
          }}
        />
      )}
      {(drag?.kind === "move" || drag?.kind === "resize") && (
        <SnapGuides guides={drag.guides} toScreen={(p) => ({ x: p.x * cam.z + cam.x, y: p.y * cam.z + cam.y })} />
      )}
      {edges.map((ed) => {
        // 單獨選取的連線：兩端的把手（設計圖 27）。畫在 .world 外面，縮放時大小不變
        const g = single === ed.id && editing !== ed.id ? geomOf(ed) : null;
        return (
          g &&
          (["from", "to"] as const).map((end) =>
            reconnecting?.end === end ? null : (
              <div
                key={ed.id + end}
                className="edge-end"
                style={{ left: g.ends[end].x * cam.z + cam.x, top: g.ends[end].y * cam.z + cam.y }}
                onPointerDown={(e) => onEdgeEndDown(e, ed, end)}
              />
            ),
          )
        );
      })}
      {boxes.length === 0 && !drag && (
        <EmptyState onNewCard={() => placeAtCenter("card")} onLibrary={() => app.setLibOpen(true)} />
      )}
      <div className="canvas-ui" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        {selection.size > 0 ? <FloatingBar /> : <Toolbar />}
        <div className="zoom float">
          <Tip label="縮小">
            <button className="icon-btn" onClick={() => zoomAt({ x: viewSize().w / 2, y: viewSize().h / 2 }, cam.z / 1.25)}>
              <Icon name="minus" />
            </button>
          </Tip>
          <Tip label="回到 100%" shortcut="⌘0">
            <button className="zoom-value" onClick={resetZoom}>
              {Math.round(cam.z * 100)}%
            </button>
          </Tip>
          <Tip label="放大">
            <button className="icon-btn" onClick={() => zoomAt({ x: viewSize().w / 2, y: viewSize().h / 2 }, cam.z * 1.25)}>
              <Icon name="plus" />
            </button>
          </Tip>
          <span className="sep" />
          <Tip label="縮放到全部" shortcut="⇧1">
            <button className="icon-btn" onClick={fitAll}>
              <Icon name="fit" />
            </button>
          </Tip>
        </div>
      </div>
      {ctx && selection.size > 0 && (
        <ContextMenu
          x={ctx.x}
          y={ctx.y}
          alignRight={ctx.alignRight}
          onClose={closeCtx}
          items={itemMenu({
            store,
            boardId,
            picked: [...selection].map((id) => items[id]).filter(Boolean),
            rectOf: (id) => rectOf(items[id] as BoxItem),
            open: app.openFocus,
            enter: (id) => app.openBoard(id),
            rename: (id) => setEditing(id),
            remove: removeSelected,
            setCollapsed: (ids, v) => A.setCollapsed(store, boardId, ids, v),
            autoHeight: (ids) => {
              store.undo.stopCapturing();
              A.updateItems(store, boardId, Object.fromEntries(ids.map((id) => [id, { h: null }])));
            },
          })}
        />
      )}
      {dropHint && (
        <div className="drop-hint" style={{ left: dropHint.p.x, top: dropHint.p.y - 44 }}>
          <Icon name="plus" size={14} />
          <Icon name={dropHint.icon} size={16} />
        </div>
      )}
    </div>
  );
}

/** 空白白板（設計圖 06） */
function EmptyState({ onNewCard, onLibrary }: { onNewCard(): void; onLibrary(): void }) {
  return (
    <div className="empty-state">
      <Icon name="board" size={48} />
      <div className="empty-actions" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <Tip label="新增卡片" shortcut="C">
          <button className="btn primary icon-only" onClick={onNewCard}>
            <Icon name="plus" />
          </button>
        </Tip>
        <Tip label="卡片庫" shortcut="L">
          <button className="btn icon-only" onClick={onLibrary}>
            <Icon name="cards" />
          </button>
        </Tip>
      </div>
    </div>
  );
}

/** 連線標籤的輸入框：看不見的同一段文字把框撐到剛好的寬度 */
function EdgeLabelInput({ value, onDone }: { value: string; onDone(v: string): void }) {
  const [text, setText] = useState(value);
  return (
    <span className="edge-label-edit">
      <span aria-hidden="true">{text || "標籤"}</span>
      <input
        autoFocus
        size={1}
        value={text}
        placeholder="標籤"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onDone(text)}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
      />
    </span>
  );
}
