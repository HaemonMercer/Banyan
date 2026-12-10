// 白板畫布：平移縮放、新增、選取、拖曳、調整大小、連線、拖放、複製貼上。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as A from "../store/actions";
import type { BoxItem, EdgeItem, Item, Rect, Side, CardItem, DatabaseItem, DbRef } from "../store/model";
import { EDGE_WIDTH, edgeDashArray, isBox } from "../store/model";
import { buildMind, inMind, kidsOf, layoutMind, mindRoot, mindTarget, mindTree, type MindPlace, type MindTarget } from "../store/mind";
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
  inSection,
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
import * as D from "../store/dbActions";
import { arrange, dbOf, groupProp, homeOf, rowsOf } from "../store/database";
import { DbHostCtx, dropAt, type DbDrop, type DbHost } from "./database/host";
import { currentView, getLocal, setFolded } from "./database/local";
import { DbPick } from "./database/menus";
import { Pop } from "./database/Pop";
import { ItemView, type Corner } from "./ItemView";
import { Tip } from "./Menu";
import { Toolbar } from "./Toolbar";
import { snapMove, snapResize, type Guide } from "./snap";
import { SnapGuides } from "./SnapGuides";

/** 拖卡片：內容是卡片 id，好幾張用逗號隔開 */
export const CARD_DRAG = "application/x-banyan-card";
/** 一起拖好幾張卡片時多帶這個（拖曳途中只讀得到種類，讀不到內容） */
export const CARDS_DRAG = "application/x-banyan-cards";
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

/** 用區塊工具拖出來的範圍，太小時撐到最小 */
function drawnSection(start: Point, now: Point): Rect {
  const w = Math.max(120, Math.abs(now.x - start.x));
  const h = Math.max(80, Math.abs(now.y - start.y));
  return { x: now.x < start.x ? start.x - w : start.x, y: now.y < start.y ? start.y - h : start.y, w, h };
}

const DEFAULT_SIZE: Record<BoxItem["type"], { w: number; h: number | null }> = {
  card: { w: 280, h: null },
  text: { w: 220, h: null },
  section: { w: 560, h: 380 },
  node: { w: 132, h: null },
  board: A.ENTRY,
  database: { w: 848, h: null },
};

type Drag =
  | { kind: "pan"; start: Point; cam: Camera }
  | { kind: "marquee"; start: Point; now: Point; base: Set<string> }
  | {
      kind: "move";
      start: Point;
      ids: string[];
      dx: number;
      dy: number;
      moved: boolean;
      base: Rect;
      others: Rect[];
      guides: Guide[];
      link: string | null;
      /** 游標按住的那個物件原本的範圍，用來判斷拖進哪個區塊 */
      held: { id: string; rect: Rect };
      /** 原本所在的區塊；離開過一次之後是 null */
      home: string | null;
      /** 拖進了哪個區塊（要亮起來） */
      into: string | null;
      /** 正在拖的心智圖下層節點（整個分支跟著走）；不是就是 null */
      detach: string | null;
      /** 只拖一個節點或卡片時，可以接到心智圖上 */
      canAttach: boolean;
      target: MindTarget | null;
      /** 拖的全是卡片時，可以放進資料庫 */
      /** 可以放進資料庫的卡片；選的有別的東西就不行 */
      cards: string[];
      drop: DbDrop | null;
    }
  /** 拖資料庫裡面的卡片；start、now 是視窗座標 */
  | { kind: "inner"; dbId: string; ids: string[]; start: Point; now: Point; moved: boolean; click?: () => void; drop: DbDrop | null; target: MindTarget | null }
  /** 用區塊工具拖出範圍 */
  | { kind: "draw"; start: Point; now: Point }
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
  const placed = useRef(false);
  const [space, setSpace] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [dropHint, setDropHint] = useState<{ p: Point; icon: "card" | "board"; many: boolean; drop: DbDrop | null } | null>(null);
  /** 資料庫裡有連線的卡片，相對於資料庫左上角的位置 */
  const [innerRects, setInnerRects] = useState<Record<string, Record<string, Rect>>>({});
  const showToast = app.toast;
  const [ctx, setCtx] = useState<{ x: number; y: number; alignRight?: boolean } | null>(null);
  /** 正在選要放哪個資料庫；白板上的位置 */
  const [dbPick, setDbPick] = useState<{ at: Point; x: number; y: number } | null>(null);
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

  const onMeasure = useCallback((id: string, h: number, w?: number) => {
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }));
    if (w !== undefined) setWidths((prev) => (prev[id] === w ? prev : { ...prev, [id]: w }));
  }, []);

  // 心智圖：樹的結構、每個看得到的節點的位置（收合起來的不在 spots 裡）
  const mind = useMemo(() => buildMind(items), [items]);
  const sizeOf = useCallback(
    (it: BoxItem) => ({
      w: it.type === "node" ? (widths[it.id] ?? 60) : it.type === "database" ? (widths[it.id] ?? it.w) : it.w,
      h: it.type === "board" ? A.ENTRY.h : isCollapsed(it) ? COLLAPSED_H : (it.h ?? heights[it.id] ?? (it.type === "node" ? 30 : it.type === "database" ? 320 : 80)),
    }),
    [heights, widths],
  );
  const spots = useMemo(() => layoutMind(items, mind, sizeOf), [items, mind, sizeOf]);
  const isHidden = useCallback((it: Item) => inMind(mind, it) && !spots.has(it.id), [mind, spots]);
  /** 位置由心智圖決定的下層節點 */
  const isMindChild = (id: string) => mind.parent.has(id);
  const visibleTree = (id: string) => mindTree(mind, id).filter((k) => k === id || spots.has(k));

  // 由下往上：區塊都在最下面，大的在小的下面（疊在一起時才點得到裡面那個），再來是其他物件
  const boxes = useMemo(() => {
    const area = (b: BoxItem) => b.w * (b.h ?? 0);
    const all = Object.values(items).filter(isBox).filter((b) => !isHidden(b) && !dbOf(items, b));
    const sections = all.filter((b) => b.type === "section").sort((a, b) => area(b) - area(a) || a.z - b.z);
    return [...sections, ...all.filter((b) => b.type !== "section").sort((a, b) => a.z - b.z)];
  }, [items, isHidden]);
  const sectionCount = boxes.filter((b) => b.type === "section").length;
  const edges = useMemo(() => Object.values(items).filter((i): i is EdgeItem => i.type === "edge"), [items]);

  /** 物件的實際範圍（含拖曳中的位移） */
  const rectOf = useCallback(
    (it: BoxItem): Rect => {
      const db = dbOf(items, it);
      if (db) {
        // 資料庫裡的卡片：看得到的那一張；看不到就是資料庫的外框
        const o = rectOf(db);
        const r = innerRects[db.id]?.[it.id];
        return r ? { x: o.x + r.x, y: o.y + r.y, w: r.w, h: r.h } : o;
      }
      let { x, y } = mind.parent.has(it.id) ? (spots.get(it.id)?.rect ?? it) : it;
      const { w, h } = sizeOf(it);
      const d = drag;
      if (d?.kind === "move" && d.ids.includes(it.id)) {
        x += d.dx;
        y += d.dy;
      }
      if (d?.kind === "resize" && d.id === it.id) return d.cur;
      return { x, y, w, h };
    },
    [sizeOf, mind, spots, drag, items, innerRects],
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

  // 視窗改變大小：畫面正中央的內容留在正中央。開關左右欄也會改變畫布大小，那時內容不動
  useEffect(() => {
    let last: { w: number; h: number; win: string } | null = null;
    const ro = new ResizeObserver(() => {
      const { w, h } = viewSize();
      const win = `${window.innerWidth}x${window.innerHeight}`;
      if (!w || !h) return;
      const was = last;
      last = { w, h, win };
      if (was && was.win !== win) setCam((c) => ({ ...c, x: c.x + (w - was.w) / 2, y: c.y + (h - was.h) / 2 }));
    });
    ro.observe(rootRef.current!);
    return () => ro.disconnect();
  }, []);

  const focusItem = useCallback(
    (id: string) => {
      const it = items[id];
      if (!it || !isBox(it)) return;
      if (isHidden(it)) {
        // 收合在心智圖裡：先展開上層
        const patches: Record<string, Partial<Item>> = {};
        for (let p = mind.parent.get(id); p; p = mind.parent.get(p)) patches[p] = { mindCollapsed: false };
        A.updateItems(store, boardId, patches);
        setTimeout(() => app.canvas.current?.focusItem(id), 60);
        return;
      }
      let r = rectOf(it);
      let shown = id;
      const db = dbOf(items, it);
      if (db) {
        const el = rootRef.current?.querySelector(`[data-db="${db.id}"] [data-item="${id}"]`);
        if (el) {
          const b = el.getBoundingClientRect();
          const a = worldPoint({ clientX: b.left, clientY: b.top });
          r = { ...a, w: b.width / camRef.current.z, h: b.height / camRef.current.z };
        } else {
          const view = currentView(db.id, db.views);
          const lane = arrange(db, view, rowsOf(items, db.id), snap.cards).find((l) => l.rows.some((x) => x.id === id));
          if (lane && groupProp(db, view) && getLocal(db.id).folded?.[view.id]?.includes(lane.key)) {
            setFolded(db.id, view.id, lane.key, false);
            setTimeout(() => app.canvas.current?.focusItem(id), 60);
            return;
          }
          if (!lane) app.toast("這張卡片被篩選隱藏");
          r = rectOf(db);
          shown = db.id;
        }
      }
      const { w, h } = viewSize();
      const z = camRef.current.z;
      setCam({ z, x: w / 2 - (r.x + r.w / 2) * z, y: h / 2 - (r.y + r.h / 2) * z });
      setSelection(new Set([shown]));
      setFlash(shown);
      setTimeout(() => setFlash((f) => (f === shown ? null : f)), 1200);
    },
    [items, snap.cards, rectOf, setSelection, isHidden, mind, store, boardId, app],
  );
  useEffect(() => {
    app.canvas.current = {
      focusItem,
      rectOf: (id) => {
        const it = items[id];
        return it && isBox(it) ? rectOf(it) : null;
      },
      placeCards: (ids) => placeCardsRef.current(ids),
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
  const place = (type: BoxItem["type"], at: Point, source?: DbRef | "new") => {
    // 已經有資料庫：先選要新的，還是連結現有的
    if (type === "database" && !source && D.allDatabases(store).length) {
      const r = rootRef.current!.getBoundingClientRect();
      return setDbPick({ at, x: r.left + cam.x + at.x * cam.z, y: r.top + cam.y + at.y * cam.z });
    }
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
      id = A.addItem(store, boardId, { type, title: "", ...pos }).id;
    } else if (type === "database" && source && source !== "new") {
      id = D.createLink(store, boardId, { x: at.x - size.w / 2, y: at.y - 60 }, source);
      store.undo.stopCapturing();
      return setSelection(new Set([id]));
    } else if (type === "database") {
      id = D.createDatabase(store, boardId, { x: at.x - size.w / 2, y: at.y - 60 });
    } else if (type === "node") {
      id = A.addItem(store, boardId, { type, text: "", ...pos }).id;
    } else {
      id = A.createBoardIn(store, "", { parent: boardId, at }).entryId!;
    }
    setSelection(new Set([id]));
    if (type !== "board") setEditing(id);
  };

  /** 放一個區塊並開始打標題 */
  const addSection = (r: Rect) => {
    store.undo.stopCapturing();
    const { id } = A.addItem(store, boardId, { type: "section", title: "", ...r });
    setSelection(new Set([id]));
    setEditing(id);
  };

  /** 用區塊包住選取的物件：四周留 24，上面留 56 放標題 */
  const wrapSelected = () => {
    const all = new Set([...selection].flatMap(visibleTree));
    const b = bounds(boxes.filter((i) => all.has(i.id)).map(rectOf));
    if (b) addSection({ x: b.x - 24, y: b.y - 56, w: b.w + 48, h: b.h + 80 });
  };

  // ---------- 心智圖 ----------
  /** 新增節點並開始打字 */
  const addMind = (place: MindPlace) => {
    store.undo.stopCapturing();
    const id = A.addMindNode(store, boardId, place);
    setSelection(new Set([id]));
    setEditing(id);
  };
  const addMindChild = (parent: string, side?: "left" | "right") => addMind({ parent, side });

  /** 文字節點離開編輯：空的就拿掉（有下層的留著）；Tab 離開時接著新增下層 */
  const onNodeDone = (id: string, next?: "child") => {
    setEditing((cur) => (cur === id ? null : cur));
    const it = store.getSnapshot().items[boardId]?.[id];
    if (it?.type !== "node") return;
    if (!it.text.trim() && !kidsOf(mind, id).length) {
      const parent = mind.parent.get(id);
      if (parent && selection.has(id)) setSelection(new Set([parent]));
      A.removeItems(store, boardId, [id]);
    } else if (next === "child") addMindChild(id);
  };

  const onToggleMind = (id: string) => {
    store.undo.stopCapturing();
    A.updateItem(store, boardId, id, { mindCollapsed: !(items[id] as BoxItem).mindCollapsed });
  };

  // 編輯中的節點跑到畫面外時，把畫面移過去
  const editedSpot = editing ? spots.get(editing)?.rect : undefined;
  useEffect(() => {
    if (!editedSpot) return;
    const { w, h } = viewSize();
    setCam((c) => {
      const x = editedSpot.x * c.z + c.x;
      const y = editedSpot.y * c.z + c.y;
      const r = x + editedSpot.w * c.z - (w - 60);
      const b = y + editedSpot.h * c.z - (h - 100);
      const dx = r > 0 ? -r : x < 40 ? 40 - x : 0;
      const dy = b > 0 ? -b : y < 60 ? 60 - y : 0;
      return dx || dy ? { ...c, x: c.x + dx, y: c.y + dy } : c;
    });
  }, [editedSpot]);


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

  // ---------- 資料庫 ----------
  /** 連結顯示的、放在別的白板的卡片 */
  const foreign = useMemo(() => {
    const out = new Map<string, CardItem>();
    for (const it of Object.values(items))
      if (it.type === "database" && it.source && it.source.boardId !== boardId) rowsOf(snap.items[it.source.boardId] ?? {}, it.source.dbId).forEach((r) => out.set(r.id, r));
    return out;
  }, [items, snap.items, boardId]);
  /** 最後按的裡面的卡片是在哪個框裡：來源和連結可能同時在這個白板上 */
  const innerBox = useRef<string | null>(null);
  const boxOf = (id: string): string | undefined => {
    const b = innerBox.current;
    return b && shownIn(b).includes(id) ? b : dbOf(items, items[id])?.id;
  };
  const isInner = (id: string) => !!dbOf(items, items[id]) || foreign.has(id);
  /** 選的都是資料庫裡面的卡片 */
  const innerPicked = selection.size > 0 && [...selection].every(isInner);
  const outerOf = (s: Iterable<string>) => [...s].filter((id) => !isInner(id));
  const dbEl = (dbId: string) => rootRef.current?.querySelector<HTMLElement>(`[data-db="${dbId}"]`) ?? null;
  /** 資料庫裡畫出來的卡片，照畫面的順序 */
  const shownIn = (dbId: string) => [...(dbEl(dbId)?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].map((el) => el.dataset.item!);
  /** 資料庫裡全部的卡片，照目前檢視的順序；被篩選掉的在最後 */
  const orderIn = (dbId: string): string[] => {
    const db = items[dbId];
    if (db?.type !== "database") return [];
    const home = homeOf(boardId, db);
    const rows = rowsOf(snap.items[home.boardId] ?? {}, home.dbId);
    const shown = arrange(db, currentView(dbId, db.views), rows, snap.cards).flatMap((l) => l.rows.map((r) => r.id));
    return [...shown, ...rows.map((r) => r.id).filter((id) => !shown.includes(id))];
  };
  const cardIdOf = (id: string) => ((items[id] ?? foreign.get(id)) as CardItem).cardId;

  /** 游標下最上面的是資料庫時，放開會放在它的哪裡 */
  const dbUnder = (e: { clientX: number; clientY: number }, skip: string[]): DbDrop | null => {
    const p = worldPoint(e);
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (skip.includes(b.id) || !hits(rectOf(b), p)) continue;
      const el = b.type === "database" ? dbEl(b.id) : null;
      return el && dropAt(el, e.clientX, e.clientY, new Set(skip));
    }
    return null;
  };

  const putIn = (cardIds: string[], drop: DbDrop, from?: string[]) => {
    store.undo.stopCapturing();
    const r = D.putInDb(store, boardId, cardIds, drop, from);
    store.undo.stopCapturing();
    innerBox.current = drop.dbId;
    setSelection(new Set(r.ids));
    if (r.hidden)
      showToast(`${r.hidden} 張被篩選隱藏`, {
        label: "清除篩選",
        run: () => D.updateView(store, boardId, drop.dbId, drop.viewId, { filters: [] }),
      });
  };

  const anchorRow = useRef<string | null>(null);
  const onInnerDown: DbHost["innerDown"] = (e, dbId, id, click) => {
    if (e.button !== 0 || space || tool === "section") return; // 交給畫布
    e.stopPropagation();
    capture(e);
    (document.activeElement as HTMLElement | null)?.blur?.();
    setEditing(null);
    innerBox.current = dbId;
    const order = shownIn(dbId);
    let sel = new Set([...selection].filter((k) => order.includes(k)));
    const mod = e.metaKey || e.ctrlKey;
    if (e.shiftKey && anchorRow.current && order.includes(anchorRow.current)) {
      const [a, b] = [order.indexOf(anchorRow.current), order.indexOf(id)].sort((x, y) => x - y);
      sel = new Set(order.slice(a, b + 1));
      setSelection(sel);
    } else {
      anchorRow.current = id;
      if (mod || e.shiftKey) {
        if (!sel.delete(id)) sel.add(id);
        setSelection(sel);
      } else if (!click && !sel.has(id)) {
        sel = new Set([id]);
        setSelection(sel);
      }
    }
    const extend = mod || e.shiftKey;
    const now = { x: e.clientX, y: e.clientY };
    setDrag({
      kind: "inner",
      dbId,
      ids: sel.has(id) ? order.filter((k) => sel.has(k)) : [id],
      start: now,
      now,
      moved: false,
      click: extend ? undefined : (click ?? (() => setSelection(new Set([id])))),
      drop: null,
      target: null,
    });
  };

  /** 指標在畫布上（不是在工具列或旁邊的面板上） */
  const onCanvasAt = (e: { clientX: number; clientY: number }) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    return !!el && !!rootRef.current?.contains(el) && !el.closest(".canvas-ui");
  };

  /** 從資料庫拖出來會接到哪個心智圖節點。畫布上已經有那張時，接的是那一張，不能接到它自己底下 */
  const innerTarget = (ids: string[], p: Point) =>
    ids.length === 1 ? mindTarget(mind, spots, p, [...ids, A.findOnCanvas(store, boardId, cardIdOf(ids[0])) ?? ids[0]].flatMap((k) => mindTree(mind, k))) : null;

  const dropInner = (e: React.PointerEvent, d: Drag & { kind: "inner" }) => {
    if (!d.moved) return d.click?.();
    if (!onCanvasAt(e)) return;
    const drop = dbUnder(e, d.ids);
    if (drop) return putIn(d.ids.map(cardIdOf), drop, d.ids);
    const p = worldPoint(e);
    const target = innerTarget(d.ids, p);
    const w = (items[d.ids[0]] as BoxItem | undefined)?.w ?? DEFAULT_SIZE.card.w;
    store.undo.stopCapturing();
    let out: string[] = [];
    store.transact(() => {
      out = D.takeOut(store, boardId, d.ids, { x: p.x - w / 2, y: p.y - 30 }, true);
      if (target) A.attachMind(store, boardId, out[0], target);
    });
    store.undo.stopCapturing();
    setSelection(new Set(out));
  };

  /** 移除資料庫前，有填過值就先問 */
  const confirmDbs = async (ids: string[], withCards: boolean): Promise<boolean> => {
    // 移除連結不會動到任何東西，不用問
    const dbs = ids.map((id) => items[id]).filter((i): i is DatabaseItem => i?.type === "database" && !i.source);
    const links = dbs.flatMap((d) => D.linksTo(store, d.id)).filter((l) => !ids.includes(l.dbId)).length;
    if (!links && !D.filledCount(store, dbs)) return true;
    // 畫布上也有一張的，不會從白板消失
    const inside = new Set(dbs.flatMap((d) => rowsOf(items, d.id)).map((r) => r.cardId));
    const n = [...inside].filter((c) => !withCards || !A.findOnCanvas(store, boardId, c)).length;
    return app.confirm({
      title: dbs.length === 1 ? `移除「${dbs[0].title || "未命名資料庫"}」？` : `移除 ${dbs.length} 個資料庫？`,
      body: `${links ? `${links} 個連結會一起移除。` : ""}${n && withCards ? `${n} 張卡片會從白板移除，都還在卡片庫。` : n ? `${n} 張卡片會留在白板上。` : ""}${D.filledCount(store, dbs) ? "在這裡填的屬性會一起刪除。" : ""}`,
      confirmLabel: "移除",
      danger: true,
    });
  };

  const removeIds = async (ids: string[], withCards = false) => {
    if (!ids.length || !(await confirmDbs(ids, withCards))) return;
    store.undo.stopCapturing();
    store.transact(() => {
      ids.filter((id) => items[id]?.type === "database").forEach((id) => D.removeDatabase(store, boardId, id, orderIn(id), withCards));
      D.removeRows(store, ids.filter((id) => foreign.has(id)));
      A.removeItems(store, boardId, ids.filter((id) => items[id] && items[id].type !== "database"));
    });
    store.undo.stopCapturing();
    setSelection(new Set());
  };

  const ends = useMemo(() => new Set(edges.flatMap((e) => [e.from, e.to]).filter((id) => dbOf(items, items[id]))), [edges, items]);
  const report = useCallback<DbHost["report"]>((dbId, rects) => {
    setInnerRects((prev) => (JSON.stringify(prev[dbId] ?? {}) === JSON.stringify(rects) ? prev : { ...prev, [dbId]: rects }));
  }, []);
  const host: DbHost = {
    selection,
    dragging: new Set(drag?.kind === "inner" && drag.moved ? drag.ids : []),
    drop: drag?.kind === "inner" || drag?.kind === "move" ? drag.drop : (dropHint?.drop ?? null),
    flash,
    ends,
    innerDown: onInnerDown,
    report,
    select: (ids) => setSelection(new Set(ids)),
    takeOut: (dbId, ids) => {
      const r = rectOf(items[dbId] as BoxItem);
      store.undo.stopCapturing();
      const out = D.takeOut(store, boardId, orderIn(dbId).filter((id) => ids.includes(id)), { x: r.x + r.w + 40, y: r.y });
      store.undo.stopCapturing();
      setSelection(new Set(out));
    },
    removeCards: (ids) => void removeIds(ids),
    removeDb: (dbId, withCards) => void removeIds([dbId], withCards),
  };

  /** 方向鍵在資料庫裡換選取 */
  const moveInner = (key: string) => {
    const id = [...selection][0];
    const box = boxOf(id);
    const root = box && dbEl(box);
    if (!root) return;
    const lanes = [...root.querySelectorAll<HTMLElement>("[data-lane]")].map((l) => [...l.querySelectorAll<HTMLElement>("[data-item]")].map((r) => r.dataset.item!));
    if (!lanes.length) lanes.push(shownIn(box)); // 日曆沒有分段
    const { kind } = root.dataset;
    const board = kind === "board";
    const c = lanes.findIndex((l) => l.includes(id));
    if (c < 0) return;
    const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : -1;
    let to: string | undefined;
    const vertical = key === "ArrowUp" || key === "ArrowDown";
    if (vertical || kind === "gallery" || kind === "calendar") {
      const list = board ? lanes[c] : lanes.flat();
      to = list[list.indexOf(id) + step * (vertical && kind === "gallery" ? 3 : 1)];
    } else if (board) {
      let k = c + step;
      while (lanes[k] && !lanes[k].length) k += step;
      const list = lanes[k];
      to = list?.[Math.min(lanes[c].indexOf(id), list.length - 1)];
    }
    if (!to) return;
    anchorRow.current = to;
    setSelection(new Set([to]));
  };

  const startDraw = (e: React.PointerEvent) => {
    const p = worldPoint(e);
    setSelection(new Set());
    setDrag({ kind: "draw", start: p, now: p });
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
    if (tool === "section") return startDraw(e);
    if (tool !== "select") {
      place(tool, worldPoint(e));
      placed.current = true;
      setTool("select");
      return;
    }
    const p = worldPoint(e);
    const base = new Set(e.shiftKey ? outerOf(selection) : []);
    setSelection(base);
    setDrag({ kind: "marquee", start: p, now: p, base });
  };

  /** 在這個區塊裡的物件 */
  const contentsOf = (s: BoxItem) => {
    const sr = rectOf(s);
    return boxes.filter((b) => b.id !== s.id && !isMindChild(b.id) && inSection(sr, rectOf(b), b.type === "section"));
  };

  /** 拖動區塊時，區塊範圍內的物件一起移動 */
  const withSectionContents = (ids: string[]) => {
    const out = new Set(ids);
    for (const id of ids) {
      const it = items[id];
      if (!it || it.type !== "section") continue;
      for (const b of contentsOf(it)) out.add(b.id);
    }
    // 心智圖的中心主題帶著整棵樹
    for (const id of [...out]) visibleTree(id).forEach((k) => out.add(k));
    return [...out];
  };

  /** 範圍 r 的物件屬於哪個區塊（疊在一起時是最小的那個） */
  const sectionAt = (r: Rect, id: string, exclude: string[]): string | null => {
    for (let i = sectionCount - 1; i >= 0; i--) {
      const s = boxes[i];
      if (!exclude.includes(s.id) && inSection(rectOf(s), r, items[id]?.type === "section")) return s.id;
    }
    return null;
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
    if (tool === "section") {
      (document.activeElement as HTMLElement | null)?.blur?.();
      setEditing(null);
      return startDraw(e);
    }
    let sel = selection;
    if (e.shiftKey) {
      sel = new Set(outerOf(selection));
      if (sel.has(id)) sel.delete(id);
      else sel.add(id);
      setSelection(sel);
    } else if (!selection.has(id)) {
      sel = new Set([id]);
      setSelection(sel);
    }
    if (editing && editing !== id) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      setEditing(null);
    }
    const moving = [...sel].filter((i) => items[i] && isBox(items[i]));
    if (!moving.length || !sel.has(id)) return;
    store.undo.stopCapturing();
    A.bringToFront(store, boardId, moving);
    // 心智圖的下層不能自己擺位置：只拖一個是搬移分支，多選時跟著中心主題走
    const detach = moving.length === 1 && isMindChild(id) ? id : null;
    const free = moving.filter((i) => !isMindChild(i));
    if (!detach && !free.length) return;
    const ids = detach ? visibleTree(detach) : withSectionContents(free);
    const base = bounds(ids.map((i) => rectOf(items[i] as BoxItem)))!;
    const others = snapTargets(new Set(ids));
    const held = { id, rect: rectOf(items[id] as BoxItem) };
    setDrag({
      kind: "move",
      start: worldPoint(e),
      ids,
      dx: 0,
      dy: 0,
      moved: false,
      base,
      others,
      guides: [],
      link: e.shiftKey ? null : linkAt(e.target),
      held,
      home: sectionAt(held.rect, id, ids),
      into: null,
      detach,
      canAttach: moving.length === 1 && (items[id].type === "node" || items[id].type === "card"),
      target: null,
      cards: moving.every((i) => items[i].type === "card") ? moving : [],
      drop: null,
    });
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
    if (d.kind === "inner") {
      const now = { x: e.clientX, y: e.clientY };
      const moved = d.moved || Math.hypot(now.x - d.start.x, now.y - d.start.y) > 4;
      const ok = moved && onCanvasAt(e);
      const drop = ok ? dbUnder(e, d.ids) : null;
      setDrag({ ...d, now, moved, drop, target: ok && !drop ? innerTarget(d.ids, worldPoint(e)) : null });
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
      const drop = moved && d.cards.length ? dbUnder(e, d.ids) : null;
      const target = moved && !drop && d.canAttach ? mindTarget(mind, spots, p, d.ids) : null;
      if (moved && !d.detach && !target && !drop && !(e.metaKey || e.ctrlKey)) {
        const s = snapMove({ ...d.base, x: d.base.x + dx, y: d.base.y + dy }, d.others, { zoom: cam.z });
        dx += s.dx;
        dy += s.dy;
        guides = s.guides;
      }
      const at = moved ? sectionAt({ ...d.held.rect, x: d.held.rect.x + dx, y: d.held.rect.y + dy }, d.held.id, d.ids) : d.home;
      const home = at === d.home ? d.home : null;
      setDrag({ ...d, dx, dy, moved, guides, home, into: target || drop || d.detach || at === home ? null : at, target, drop });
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
    } else if (d.kind === "connect" || d.kind === "reconnect" || d.kind === "draw") {
      setDrag({ ...d, now: p });
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    setDrag(null);
    if (!d) return;
    if (d.kind === "draw") {
      const now = worldPoint(e);
      setTool("select");
      if (Math.hypot(now.x - d.start.x, now.y - d.start.y) * cam.z < 4) place("section", d.start);
      else addSection(drawnSection(d.start, now));
    } else if (d.kind === "move" && !d.moved && d.link) app.openLink(d.link);
    else if (d.kind === "inner") dropInner(e, d);
    else if (d.kind === "move" && d.moved && d.drop) putIn(d.cards.map(cardIdOf), d.drop);
    else if (d.kind === "move" && d.moved && d.target) {
      store.undo.stopCapturing();
      A.attachMind(store, boardId, d.held.id, d.target);
      store.undo.stopCapturing();
    } else if (d.kind === "move" && d.moved && d.detach) {
      // 只移動一點點當成沒拖；拖遠了就成為新的心智圖
      if (Math.hypot(d.dx, d.dy) * cam.z > 24) {
        store.undo.stopCapturing();
        A.detachMind(store, boardId, d.detach, { x: d.held.rect.x + d.dx, y: d.held.rect.y + d.dy });
        store.undo.stopCapturing();
      }
    } else if (d.kind === "move" && d.moved) {
      const patches: Record<string, Partial<Item>> = {};
      for (const id of d.ids) {
        const it = items[id];
        if (it && isBox(it) && !isMindChild(id)) patches[id] = { x: it.x + d.dx, y: it.y + d.dy };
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

  const removeSelected = () => void removeIds([...selection]);

  /** 移除區塊，連裡面的物件一起 */
  const removeWithContents = (id: string) => {
    void removeIds(withSectionContents([id]), true);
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
  /** 一次放好幾張卡片；at 是第一張的左上角，沒給就放在畫面正中央 */
  const placeCards = (ids: string[], at?: Point) => {
    const { w, h } = viewSize();
    const c = toWorld(camRef.current, { x: w / 2, y: h / 2 });
    const fresh = ids.filter((id) => !A.findOnCanvas(store, boardId, id));
    const grid = A.cardGrid(store, fresh);
    store.undo.stopCapturing();
    const r = A.addCards(store, boardId, ids, at ?? { x: c.x - grid.w / 2, y: c.y - grid.h / 2 });
    if (r.added.length) setSelection(new Set(r.added));
    if (r.existed) showToast(`${r.existed} 張已經在這個白板上`);
  };
  const placeCardsRef = useRef(placeCards);
  placeCardsRef.current = placeCards;

  const onDragOver = (e: React.DragEvent) => {
    const card = e.dataTransfer.types.includes(CARD_DRAG);
    if (card || e.dataTransfer.types.includes(BOARD_DRAG)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDropHint({ p: screenPoint(e), icon: card ? "card" : "board", many: e.dataTransfer.types.includes(CARDS_DRAG), drop: card ? dbUnder(e, []) : null });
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
    const into = cardId ? dbUnder(e, []) : null;
    if (into) {
      e.preventDefault();
      putIn(cardId.split(","), into);
    } else if (cardId.includes(",")) {
      e.preventDefault();
      placeCards(cardId.split(","), { x: p.x - DEFAULT_SIZE.card.w / 2, y: p.y - 30 });
    } else if (cardId) {
      e.preventDefault();
      const size = DEFAULT_SIZE.card;
      const at = mindTarget(mind, spots, p);
      const r = A.addItem(store, boardId, { type: "card", cardId, x: p.x - size.w / 2, y: p.y - 30, ...size });
      if (at && !r.existed) A.attachMind(store, boardId, r.id, at);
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
      if (e.key === "Escape" && dragRef.current?.kind === "move" && dragRef.current.detach) return setDrag(null);
      if (e.key === "Escape" && (dragRef.current?.kind === "inner" || (dragRef.current?.kind === "move" && dragRef.current.drop))) return setDrag(null);
      if (e.key === "Escape" && dragRef.current?.kind === "draw") {
        setTool("select");
        return setDrag(null);
      }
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
        if (selection.size) removeSelected();
      } else if (innerPicked && !mod && e.key.startsWith("Arrow")) {
        e.preventDefault();
        moveInner(e.key);
      } else if (mod && e.key === "Enter") {
        const only = selection.size === 1 ? (items[[...selection][0]] ?? foreign.get([...selection][0])) : null;
        if (only?.type === "card") {
          e.preventDefault();
          if (isInner(only.id)) app.setOpenCard(only.cardId);
          else app.openFocus(only.cardId);
        }
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelection(new Set(outerOf(Object.keys(items))));
      } else if (mod && e.key.toLowerCase() === "c") {
        // 心智圖的節點連同下層一起複製
        const sel = new Set([...selection].flatMap((id) => (items[id] && inMind(mind, items[id]) ? mindTree(mind, id) : [id])));
        const picked = Object.values(items)
          .filter((i) => (dbOf(items, i) && sel.has(dbOf(items, i)!.id) && sel.add(i.id), true)) // 資料庫帶著裡面的卡片
          .filter((i) => (i.type === "edge" ? sel.has(i.from) && sel.has(i.to) : sel.has(i.id)))
          .map((i) => (isBox(i) && isMindChild(i.id) && spots.has(i.id) ? { ...i, x: spots.get(i.id)!.rect.x, y: spots.get(i.id)!.rect.y } : isBox(i) && isInner(i.id) && !sel.has(dbOf(items, i)!.id) ? { ...i, x: rectOf(i).x, y: rectOf(i).y } : i));
        const box = items[innerBox.current ?? ""];
        if (box && isBox(box)) picked.push(...[...foreign.values()].filter((r) => sel.has(r.id)).map((r) => ({ ...r, x: rectOf(box).x, y: rectOf(box).y })));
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
        // 選著資料庫（或裡面的卡片）就貼進去；貼的東西裡有資料庫時不行
        const ids = [...selection];
        const first = items[ids[0]];
        const inside = innerPicked ? boxOf(ids[0]) : ids.length === 1 && first?.type === "database" ? first.id : undefined;
        const copied = clipboard.items.some((i) => i.type === "database");
        const box = inside && !copied ? items[inside] : undefined;
        const link = box?.type === "database" && box.source ? box : undefined;
        // 貼進連結：卡片放進來源，其他東西貼在這個白板
        const linked = link ? D.pasteIntoLink(store, boardId, link.id, currentView(link.id, link.views).id, clipboard) : [];
        const clip = link ? { ...clipboard, items: clipboard.items.filter((i) => i.type !== "card") } : clipboard;
        const made = [...linked, ...A.paste(store, boardId, clip, dx, dy, copied ? undefined : inside)];
        const after = store.getSnapshot().items[boardId];
        const inDb = made.filter((id) => linked.includes(id) || dbOf(after, after[id]));
        const created = inDb.length ? inDb : made;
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
        const t = ({ v: "select", c: "card", t: "text", s: "section", m: "node", b: "board", d: "database" } as const)[e.key.toLowerCase()];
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

  // 選取一個心智圖節點時的鍵盤：Tab、Enter 新增，方向鍵移動，直接打字編輯。
  // 用 capture 搶在工具快捷鍵前面
  useEffect(() => {
    const id = selection.size === 1 ? [...selection][0] : null;
    const spot = id ? spots.get(id) : undefined;
    if (!id || !spot || editing || app.focusCard) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || dragRef.current) return;
      if (t !== document.body && !rootRef.current?.contains(t)) return;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
      const handled = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      const go = (to: string | undefined) => {
        handled();
        if (to) setSelection(new Set([to]));
      };
      const parent = mind.parent.get(id);
      if (e.key === "Tab" && !e.shiftKey) {
        handled();
        addMindChild(id);
      } else if (e.key === "Enter") {
        handled();
        if (parent) addMind({ parent, ref: id, where: "after", side: spot.side });
        else addMindChild(id);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const dir = e.key === "ArrowRight" ? "right" : "left";
        if (parent && dir !== spot.side) return go(parent);
        const kids = kidsOf(mind, id);
        if (parent && kids.length && (items[id] as BoxItem).mindCollapsed) {
          handled();
          return onToggleMind(id);
        }
        const side = kids.filter((k) => spots.get(k)?.side === dir);
        go(side[Math.floor((side.length - 1) / 2)]);
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const tree = new Set(mindTree(mind, mindRoot(mind, id)));
        const row = [...spots]
          .filter(([k, s]) => tree.has(k) && s.depth === spot.depth && s.side === spot.side)
          .sort((a, b) => a[1].rect.y - b[1].rect.y)
          .map(([k]) => k);
        go(row[row.indexOf(id) + (e.key === "ArrowDown" ? 1 : -1)]);
      } else if (items[id].type === "node" && [...e.key].length === 1 && e.key !== " " && !(e.shiftKey && e.code === "Digit1")) {
        // 不擋預設動作：輸入框馬上出現並取得焦點，這個字就打進去
        e.stopPropagation();
        store.undo.stopCapturing();
        flushSync(() => setEditing(id));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // 被刪掉的物件從選取裡拿掉
  useLayoutEffect(() => {
    const alive = [...selection].filter((id) => items[id] || foreign.has(id));
    if (alive.length !== selection.size) setSelection(new Set(alive));
  }, [items, foreign, selection, setSelection]);

  // ---------- 畫面 ----------
  const byId = (id: string) => {
    const it = items[id];
    return it && isBox(it) && !isHidden(it) ? it : null;
  };
  /** 拖曳中會接到心智圖的哪裡 */
  const mindDrop =
    drag?.kind === "move" || drag?.kind === "inner"
      ? drag.target
      : dropHint?.icon === "card" && !dropHint.many && !dropHint.drop
        ? mindTarget(mind, spots, toWorld(cam, dropHint.p))
        : null;
  const mindLine = (id: string): string | null => {
    const spot = spots.get(id)!;
    const p = byId(mind.parent.get(id)!);
    const me = byId(id);
    if (!p || !me) return null;
    const a = rectOf(p);
    const b = rectOf(me);
    const right = spot.side === "right";
    const x1 = right ? a.x + a.w : a.x;
    const x2 = right ? b.x : b.x + b.w;
    const y1 = a.y + a.h / 2;
    const y2 = b.y + b.h / 2;
    const mx = (x1 + x2) / 2;
    return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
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
  const mindProps = (it: BoxItem) => {
    const spot = spots.get(it.id);
    if (!spot) return undefined;
    const kids = kidsOf(mind, it.id).length;
    return {
      depth: spot.depth,
      side: spot.side,
      color: spot.color,
      stroke: spot.stroke,
      both: !spot.depth && it.mindLayout === "both",
      kids,
      folded: spot.depth && it.mindCollapsed && kids ? mindTree(mind, it.id).length - 1 : 0,
    };
  };
  const geomOf = (ed: EdgeItem) => {
    const a = byId(ed.from);
    const b = byId(ed.to);
    // 兩端都藏在同一個資料庫裡：沒有線可以畫
    const da = a && dbOf(items, a);
    if (da && da === (b && dbOf(items, b)) && !innerRects[da.id]?.[ed.from] && !innerRects[da.id]?.[ed.to]) return null;
    return a && b ? edgeGeom(rectOf(a), rectOf(b), ed.style, ed.arrow, ed) : null;
  };
  // 接到資料庫裡面卡片的線要畫在資料庫上面，不然會被蓋住
  const overDb = (ed: EdgeItem) => [ed.from, ed.to].some((id) => innerRects[dbOf(items, items[id])?.id ?? ""]?.[id]);
  const dropLine = host.drop?.line;
  const canvasBox = dropLine || drag?.kind === "inner" ? rootRef.current?.getBoundingClientRect() : undefined;
  const single = selection.size === 1 ? [...selection][0] : null;
  const drawn = drag?.kind === "draw" ? drawnSection(drag.start, drag.now) : null;
  const marquee = drag?.kind === "marquee" ? rectFrom(drag.start, drag.now) : null;

  const drawEdge = (ed: EdgeItem) => {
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
              const s = new Set(outerOf(selection));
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
  };

  const cursor = drag?.kind === "pan" ? "grabbing" : space ? "grab" : tool !== "select" ? "crosshair" : "default";

  return (
    <div
      ref={rootRef}
      className="canvas"
      style={{ cursor, backgroundPosition: `${cam.x}px ${cam.y}px`, backgroundSize: `${24 * cam.z}px ${24 * cam.z}px` }}
      onPointerDown={onBackgroundDown}
      onMouseDown={(e) => {
        // 剛放好的物件正在等著打字，不要讓滑鼠按下把焦點搶走
        if (placed.current) e.preventDefault();
        placed.current = false;
      }}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`, "--z": cam.z } as React.CSSProperties}>
        <svg className="edges">
          {[...spots].map(([id, spot]) => {
            if (!spot.depth || (drag?.kind === "move" && drag.moved && drag.detach === id)) return null;
            const d = mindLine(id);
            return d && <path key={id} className={`mind-line c-${spot.color}`} style={{ stroke: spot.stroke }} d={d} strokeWidth={spot.depth === 1 ? 2 : 1.5} />;
          })}
          {mindDrop?.line && (
            <path className="mind-insert" d={`M${mindDrop.line.x},${mindDrop.line.y} h${mindDrop.line.w}`} />
          )}
          {edges.filter((ed) => !overDb(ed)).map(drawEdge)}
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
        <DbHostCtx.Provider value={host}>
        {boxes.map((it, i) => (
          <ItemView
            key={it.id}
            item={it}
            rect={rectOf(it)}
            z={it.type === "section" ? i - sectionCount : it.z}
            into={(drag?.kind === "move" && drag.into === it.id) || host.drop?.dbId === it.id}
            autoHeight={it.h === null && !isCollapsed(it) && !(drag?.kind === "resize" && drag.id === it.id)}
            selected={selection.has(it.id)}
            single={single === it.id}
            editing={editing === it.id}
            flash={flash === it.id}
            lod={lod}
            anchor={anchorOf(it.id)}
            mind={mindProps(it)}
            mindInto={!!mindDrop && !mindDrop.line && mindDrop.parent === it.id}
            onMindAdd={addMindChild}
            onMindToggle={onToggleMind}
            onNodeDone={onNodeDone}
            dragging={drag?.kind === "move" && drag.moved && drag.ids.includes(it.id)}
            onDown={onItemDown}
            onResizeDown={onResizeDown}
            onConnectDown={onConnectDown}
            setEditing={setEditing}
            onMeasure={onMeasure}
            onMore={onMore}
          />
        ))}
        </DbHostCtx.Provider>
        {edges.some(overDb) && (
          <svg className="edges" style={{ zIndex: 1e6 }}>
            {edges.filter(overDb).map(drawEdge)}
          </svg>
        )}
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
      {dropLine && canvasBox && (
        <div className="db-line" style={{ left: dropLine.x - canvasBox.left, top: dropLine.y - canvasBox.top, width: dropLine.w, height: dropLine.h }} />
      )}
      {drag?.kind === "inner" && drag.moved && canvasBox && (
        <div className="db-ghost" style={{ left: drag.now.x - canvasBox.left, top: drag.now.y - canvasBox.top }}>
          <span>{snap.cards[cardIdOf(drag.ids[0])]?.name || "未命名卡片"}</span>
          {drag.ids.length > 1 && <em>{drag.ids.length}</em>}
        </div>
      )}
      {drawn && (
        <div
          className="section-draw"
          style={{
            left: Math.round(drawn.x * cam.z + cam.x),
            top: Math.round(drawn.y * cam.z + cam.y),
            width: Math.round(drawn.w * cam.z),
            height: Math.round(drawn.h * cam.z),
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
      <div className="canvas-ui" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        {selection.size > 0 && !innerPicked ? <FloatingBar /> : <Toolbar />}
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
      {dbPick && (
        <Pop at={dbPick} onClose={() => setDbPick(null)}>
          <DbPick
            onNew={() => (setDbPick(null), place("database", dbPick.at, "new"))}
            onLink={(ref) => (setDbPick(null), place("database", dbPick.at, ref))}
          />
        </Pop>
      )}
      {ctx && selection.size > 0 && !innerPicked && (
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
            wrap: wrapSelected,
            isFixed: isMindChild,
            toCard: (id) => {
              store.undo.stopCapturing();
              A.nodeToCard(store, boardId, id);
            },
            removeWithContents: single && byId(single)?.type === "section" && contentsOf(byId(single)!).length ? () => removeWithContents(single) : undefined,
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
