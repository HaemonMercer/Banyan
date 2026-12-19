// 白板畫布：平移縮放、新增、選取、拖曳、調整大小、連線、拖放、複製貼上。
import { useAiGlowing } from "../ai/activity";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as A from "../store/actions";
import type { BoardItem, BoxItem, EdgeItem, Item, Rect, Side, CardItem, DatabaseItem, DbRef, DocItem, ImageItem, ViewKind } from "../store/model";
import { EDGE_WIDTH, edgeDashArray, isBox } from "../store/model";
import { buildMind, inMind, kidsOf, layoutMind, mindRoot, mindTarget, mindTree, type MindPlace, type MindTarget } from "../store/mind";
import { linkAt } from "../editor/cardLinkUi";
import { confirmDeleteBoards, useApp, useSnapshot, type DocPageAt } from "./app-state";
import { confirmDeleteCards } from "./CardPanel";
import {
  bounds,
  clampZoom,
  contains,
  edgeGeom,
  fitCamera,
  glide,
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
import { ContextMenu, itemMenu, type CtxItem } from "./ContextMenu";
import { pageCuts } from "./docPages";
import type { ChapterAt } from "../editor/chapters";
import { unitAt, withoutPage } from "../editor/pages";
import { FloatingBar } from "./FloatingBar";
import { usePeers, useSync } from "../sync/ctx";
import type { Sync } from "../sync/session";
import { RemoteLayer } from "../sync/RemoteLayer";
import { Icon } from "./Icon";
import * as T from "../store/table";
import * as D from "../store/dbActions";
import * as Docs from "../store/docs";
import { DEFAULT_PAGE, docSize, PAGE_GAP, pageBox, ROW_GAP, toPage, type PageSetup, type Row } from "../store/paper";
import { chapterLineY, chapterSlotAtY, pageAtX, rowAtY, slotX, type Geo } from "../store/docGeo";
import { arrange, dbOf, groupProp, homeOf, rowsOf } from "../store/database";
import { DbHostCtx, dropAt, nextRow, type DbDrop, type DbHost } from "./database/host";
import { currentView, getLocal, setFolded } from "./database/local";
import { DbPick } from "./database/menus";
import { Pop } from "./database/Pop";
import { ItemView, type Corner } from "./ItemView";
import { copyPng, shootElement, shootParts } from "./snapshot";
import { Tip } from "./Menu";
import { SectionJump } from "./SectionJump";
import { Toolbar } from "./Toolbar";
import { snapMove, snapResize, type Guide } from "./snap";
import { GridBackground } from "./GridBackground";
import { FindBar } from "./FindBar";
import { viewIn, type Hit } from "../editor/find";
import type { EditorView } from "@tiptap/pm/view";
import { SnapGuides } from "./SnapGuides";
import { fromTemplate } from "./Templates";
import { applyBoard, applyCard, applyDoc } from "../store/templates";
import { addFiles, addUrl, draggingFiles, draggingUrl, filesOf, urlOf } from "../media/add";
import { mediaHub, openExternal } from "../media/hub";
import { boardSize, keepsRatio, officeKind, widthOnly } from "../store/media";
import type { Media } from "../store/model";
import OfficeBar from "../office/OfficeBar";
import { newOffice, OfficePick } from "../office/OfficePick";
import { officeHandle, openSide, type Spot } from "../office/ui";
import { copyDb, dbTable, dropDbClip, isDbMark, type ClipPart, type DbThing } from "../office/dbTable";
import { dropClip as dropSlideClip } from "../office/slides/clip";
import "../office/office.css";
import { collect, hasCards, type Part, type Picked } from "../office/slides/parts";
import { onPinch } from "./pinch";

const MakeDeck = lazy(() => import("../office/slides/MakeDeck"));

/** 拖卡片：內容是卡片 id，好幾張用逗號隔開 */
export const CARD_DRAG = "application/x-banyan-card";
/** 從媒體庫拖出來的媒體 id（逗號分開） */
export const MEDIA_DRAG = "application/x-banyan-media";
/** 一起拖好幾張卡片時多帶這個（拖曳途中只讀得到種類，讀不到內容） */
export const CARDS_DRAG = "application/x-banyan-cards";
export const BOARD_DRAG = "application/x-banyan-board";

/** 縮到比這個小，卡片只顯示標題 */
const LOD_ZOOM = 0.45;
/** 比這個小時，雙擊文件打開全螢幕；比這個大時在紙上打字 */
const FOCUS_ZOOM = 0.5;
const MIN_W = 80;
const MIN_H = 40;
/** 摺疊的卡片只剩一列的高度 */
const COLLAPSED_H = 40;
const isCollapsed = (it: BoxItem) => (it.type === "card" || it.type === "doc") && !!it.collapsed;
/** 攤開的 Word、PowerPoint（Design/office-spec.md） */
const isOffice = (it: Item | undefined): it is ImageItem => it?.type === "image" && it.collapsed === false;
/** 可以拖出範圍來新增的工具 */
const drawable = (t: string): t is "section" => t === "section";
/** 卡片拖到文件上停這麼久才算要放進去（毫秒） */
const DWELL = 300;
/** 卡片會放進文件的哪裡；line 是插入線，視窗座標 */
interface DocDrop {
  id: string;
  /** 放進 Word、PowerPoint（Design/office-spec.md「和白板上的東西結合」） */
  office?: Spot;
  /** 第幾章的第幾個區塊前面 */
  chapter: number;
  index: number;
  line?: { x: number; y: number; w: number; h?: number };
}
/** 高度固定，只能改寬度：摺疊的卡片、子白板、表格 */
const fixedHeight = (it: BoxItem) => it.type === "board" || it.type === "table" || isCollapsed(it);

/** 從某個角拖曳調整大小後的範圍，對角固定不動 */
function resized(r: Rect, corner: Corner, dx: number, dy: number, minW = MIN_W): Rect {
  let { x, y, w, h } = r;
  if (corner === "ne" || corner === "se") w = Math.max(minW, w + dx);
  else {
    const nw = Math.max(minW, w - dx);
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

/** 圖片固定比例：照拖得比較多的那一邊放大縮小，對角固定不動 */
function keepRatio(raw: Rect, r: Rect, corner: Corner): Rect {
  const s = Math.max(raw.w / r.w, raw.h / r.h, MIN_IMAGE / Math.min(r.w, r.h));
  const w = Math.round(r.w * s);
  const h = Math.round(r.h * s);
  const left = corner === "nw" || corner === "sw";
  const top = corner === "nw" || corner === "ne";
  return { x: left ? r.x + r.w - w : r.x, y: top ? r.y + r.h - h : r.y, w, h };
}
const MIN_IMAGE = 24;

/** 用區塊工具拖出來的範圍，太小時撐到最小 */
function drawnRect(start: Point, now: Point): Rect {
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
  table: { w: T.COL_W * 3, h: null },
  doc: { w: Docs.DOC_W, h: null },
  image: { w: 240, h: 160 },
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
      /** 按的是本來就選取的表格：沒拖就編輯點到的那一格 */
      cell: boolean;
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
      /** 拖的全是圖片時，可以放進 Word、PowerPoint 的媒體 */
      pics: string[];
      /** 只拖一個資料庫時，可以放進 Word、PowerPoint 變成表格 */
      db: string | null;
      /** 放開會複製進哪份文件 */
      doc: DocDrop | null;
      /** 可以送到別的白板的卡片（spec「把卡片拖到別的白板」）：選取裡的卡片，不含資料庫、心智圖裡的 */
      sendable: string[];
      /** 游標在別的白板的入口上：子白板入口（entry）、側欄或麵包屑（el） */
      send: SendTarget | null;
      /** 按住 ⌥：複製，不是移動 */
      copy: boolean;
      /** 游標在視窗上的位置，畫拖曳標籤用 */
      pt: Point;
    }
  /** 拖資料庫裡面的卡片；start、now 是視窗座標 */
  | { kind: "inner"; dbId: string; ids: string[]; start: Point; now: Point; moved: boolean; click?: () => void; drop: DbDrop | null; doc: DocDrop | null; target: MindTarget | null }
  /** 用區塊工具拖出範圍 */
  | { kind: "draw"; tool: "section"; start: Point; now: Point }
  /** 拖文件的一章換順序：放開會在第 to 章前面 */
  | { kind: "chapter"; id: string; from: number; to: number; count: number; start: Point; moved: boolean }
  /** 拖文件的子章節；to 是放開會在哪一章的第幾個子章節前面 */
  | { kind: "sub"; id: string; ch: number; sub: number; start: Point; now: Point; moved: boolean; to: { ch: number; at: number } | null }
  | { kind: "resize"; id: string; corner: Corner; start: Point; rect: Rect; cur: Rect; others: Rect[]; guides: Guide[] }
  | { kind: "connect"; from: string; fromSide: Side; start: Point; now: Point }
  /** 拖既有連線的一端改接；from 是另一端（不動的那端）的物件 */
  | { kind: "reconnect"; id: string; end: EdgeEnd; from: string; start: Point; now: Point };

type EdgeEnd = "from" | "to";

type SendTarget = { board: string; entry: string | null; el: HTMLElement | null };

interface PageAt {
  ch: number;
  page: number;
}

let clipboard: A.Clip | null = null;
/** 複製白板物件時放進系統剪貼簿的記號：貼上時還在，就是貼 Banyan 自己複製的，不是別的 App 的圖片 */
let clipMark = "";
function markClipboard() {
  clipMark = `banyan:clip:${crypto.randomUUID()}`;
  navigator.clipboard?.writeText(clipMark).catch(() => {});
}

function loadCam(boardId: string): Camera {
  try {
    const v = JSON.parse(localStorage.getItem(`banyan.cam.${boardId}`) ?? "");
    if (typeof v?.z === "number") return v;
  } catch {
    /* 沒存過 */
  }
  return { x: 0, y: 0, z: 1 };
}

/** 剛從模板新增的白板：第一次打開縮放到全部 */
export const fitOnOpen = new Set<string>();

const other = (end: EdgeEnd): EdgeEnd => (end === "from" ? "to" : "from");

/** 連接點的中心在框外多遠（和 styles.css 的 .connect 一致） */
const DOT_GAP = 9;

export function Canvas() {
  const app = useApp();
  const { store, boardId, selection, setSelection, tool, setTool } = app;
  const snap = useSnapshot(store);
  const items = snap.items[boardId] ?? {};
  const rootRef = useRef<HTMLDivElement>(null);
  const [cam, setCamState] = useState<Camera>(() => loadCam(boardId));
  // 滑動中（跳到區塊）只要有別的地方動到鏡頭，就停在當下
  const gliding = useRef(0);
  const setCam = useCallback((c: Camera | ((c: Camera) => Camera)) => {
    cancelAnimationFrame(gliding.current);
    setCamState(c);
  }, []);
  useEffect(() => () => cancelAnimationFrame(gliding.current), []);
  const camRef = useRef(cam);
  camRef.current = cam;
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const [editing, setEditing] = useState<string | null>(null);
  /** 白板上的尋找列：找哪一份文件 */
  const [find, setFind] = useState<{ itemId: string; seed: string; replace: boolean; n: number } | null>(null);
  // 開始寫文件：記到左側欄的「最近」
  const editingItem = editing ? items[editing] : undefined;
  const editingDoc = editingItem?.type === "doc" ? editingItem.docId : null;
  const { touchRecent } = app;
  useEffect(() => {
    if (editingDoc) touchRecent({ kind: "doc", id: editingDoc });
  }, [editingDoc, touchRecent]);
  const [flash, setFlash] = useState<string | null>(null);
  /** 「跳到區塊」的清單打開了 */
  const [jumping, setJumping] = useState(false);
  const placed = useRef(false);
  const [space, setSpace] = useState(false);
  // 別人正在做的事（spec「協作畫面」）：拖著的物件、正在編輯的內文
  const sync = useSync();
  const onBoard = useCallback((s: Sync) => s.peers.filter((p) => p.page?.kind === "board" && p.page.id === boardId), [boardId]);
  const remoteDrag = usePeers(sync, useCallback((s) => JSON.stringify(Object.assign({}, ...onBoard(s).map((p) => p.drag ?? {}))), [onBoard]));
  const moved = useMemo<Record<string, number[]>>(() => JSON.parse(remoteDrag || "{}"), [remoteDrag]);
  const watched = new Set(usePeers(sync, useCallback((s) => s.peers.flatMap((p) => p.edit ?? []).sort().join(","), [])).split(","));
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [dropHint, setDropHint] = useState<{ p: Point; icon: "card" | "board" | "image"; many: boolean; drop: DbDrop | null; doc: DocDrop | null } | null>(null);
  /** 資料庫裡有連線的卡片，相對於資料庫左上角的位置 */
  const [innerRects, setInnerRects] = useState<Record<string, Record<string, Rect>>>({});
  const showToast = app.toast;
  const [ctx, setCtx] = useState<{ x: number; y: number; alignRight?: boolean; items?: CtxItem[]; /** 在空白處按的 */ blank?: boolean } | null>(null);
  /** 正在選要放哪個資料庫；白板上的位置 */
  const [officePick, setOfficePick] = useState<{ at: Point; x: number; y: number } | null>(null);
  /** 正在把選取的卡片做成簡報；at 是新的簡報的左上角 */
  const [deck, setDeck] = useState<(Picked & { name: string; at: Point }) | null>(null);
  const [dbPick, setDbPick] = useState<{ at: Point; x: number; y: number } | null>(null);
  const closeCtx = useCallback(() => {
    setCtx(null);
    setDoomed(null);
  }, []);
  /** 文件只選了一頁；換了選取（就算還是同一份）就不算了 */
  const [pagePick, setPagePick] = useState<{ sel: Set<string>; id: string; ch: number; page: number } | null>(null);
  const page = pagePick?.sel === selection ? pagePick : null;
  /** 滑過刪除時會被刪掉的頁 */
  const [doomed, setDoomed] = useState<{ id: string; pages: string } | null>(null);
  /** 文件剛新增的地方，游標放這裡 */
  const [startAt, setStartAt] = useState<{ id: string; at: ChapterAt } | null>(null);
  useEffect(() => {
    if (!editing) setStartAt(null);
  }, [editing]);
  const onStartAt = useCallback(
    (id: string, at: ChapterAt) => {
      setSelection(new Set([id]));
      setEditing(id);
      setStartAt({ id, at });
    },
    [setSelection],
  );
  const selRef = useRef(selection);
  selRef.current = selection;
  const onPage = useCallback((id: string, ch: number, page: number) => {
    const sel = selRef.current;
    if (sel.size !== 1 || !sel.has(id)) return;
    setPagePick((prev) => (prev?.sel === sel && prev.id === id && prev.ch === ch && prev.page === page ? prev : { sel, id, ch, page }));
  }, []);

  // 切換白板時換成那個白板的相機位置
  useEffect(() => {
    setCam(loadCam(boardId));
    setEditing(null);
    setJumping(false);
  }, [boardId]);
  useEffect(() => {
    if (app.preview) return;
    const t = setTimeout(() => localStorage.setItem(`banyan.cam.${boardId}`, JSON.stringify(cam)), 300);
    return () => clearTimeout(t);
  }, [cam, boardId, app.preview]);
  // 本地歷史：第一次打開先記一個版本
  useEffect(() => store.history?.opened("board", boardId), [store, boardId]);

  const onMeasure = useCallback((id: string, h: number, w?: number) => {
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }));
    if (w !== undefined) setWidths((prev) => (prev[id] === w ? prev : { ...prev, [id]: w }));
  }, []);

  // 心智圖：樹的結構、每個看得到的節點的位置（收合起來的不在 spots 裡）
  const mind = useMemo(() => buildMind(items), [items]);
  const sizeOf = useCallback(
    (it: BoxItem) => {
      // 文件：紙張和頁數決定大小
      if (it.type === "doc" && !isCollapsed(it)) {
        const one = docSize(toPage(snap.docs[it.docId]?.page), [1]);
        return { w: widths[it.id] ?? one.w, h: heights[it.id] ?? one.h };
      }
      if (isOffice(it)) return { w: officeKind(snap.media[it.media]) === "word" ? (widths[it.id] ?? 794) : it.w, h: heights[it.id] ?? 320 };
      return {
      w: it.type === "node" ? (widths[it.id] ?? 60) : it.type === "database" ? (widths[it.id] ?? it.w) : it.w,
      h: it.type === "board" ? A.ENTRY.h : isCollapsed(it) ? COLLAPSED_H : (it.h ?? heights[it.id] ?? (it.type === "node" ? 30 : it.type === "database" ? 320 : 80)),
      };
    },
    [heights, widths, snap.docs, snap.media],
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
      const far = moved[it.id];
      if (far && !(d?.kind === "move" && d.ids.includes(it.id)) && !(d?.kind === "resize" && d.id === it.id)) return { x: far[0], y: far[1], w: far[2] ?? w, h: far[3] ?? h };
      if (d?.kind === "move" && d.ids.includes(it.id)) {
        x += d.dx;
        y += d.dy;
      }
      if (d?.kind === "resize" && d.id === it.id) return d.cur;
      return { x, y, w, h };
    },
    [sizeOf, mind, spots, drag, items, innerRects, moved],
  );

  // 告訴別人：選取了什麼、正在拖什麼
  useEffect(() => sync?.setPresence({ sel: [...selection].slice(0, 100) }), [sync, selection]);
  // AI 剛改到的連線（區塊、文字等在 ItemView 裡自己亮）
  const aiGlow = useAiGlowing();
  useEffect(() => {
    if (!sync) return;
    let out: Record<string, number[]> | null = null;
    if (drag?.kind === "move" && drag.moved)
      out = Object.fromEntries(drag.ids.slice(0, 300).flatMap((id) => {
        const it = items[id];
        if (!it || !isBox(it)) return [];
        const r = rectOf(it);
        return [[id, [Math.round(r.x), Math.round(r.y)]]];
      }));
    else if (drag?.kind === "resize") out = { [drag.id]: [drag.cur.x, drag.cur.y, drag.cur.w, drag.cur.h].map(Math.round) };
    sync.setPresence({ drag: out });
  }, [sync, drag, items, rectOf]);
  useEffect(() => () => sync?.setPresence({ ptr: null, sel: [], drag: null }), [sync, boardId]);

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
  /** 放得進 Word、PowerPoint 的圖片 */
  const isPicture = (it: Item | undefined) => it?.type === "image" && snap.media[it.media]?.kind === "image";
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
    (id: string, at?: { ch: number; page: number }) => {
      const it = items[id];
      // 連線（卡片面板的「在白板上看」）：移到兩端的中間並選取它
      if (it?.type === "edge") {
        const a = items[it.from];
        const b = items[it.to];
        if (!a || !b || !isBox(a) || !isBox(b)) return;
        const ra = rectOf(a);
        const rb = rectOf(b);
        const cx = (Math.min(ra.x, rb.x) + Math.max(ra.x + ra.w, rb.x + rb.w)) / 2;
        const cy = (Math.min(ra.y, rb.y) + Math.max(ra.y + ra.h, rb.y + rb.h)) / 2;
        const { w, h } = viewSize();
        const z = camRef.current.z;
        setCam({ z, x: w / 2 - cx * z, y: h / 2 - cy * z });
        setSelection(new Set([id]));
        return;
      }
      if (!it || !isBox(it)) return;
      // 文件的某一頁：移到那一頁並選取它（收起來的章、子章節就移到整份）
      const row = at && it.type === "doc" && !it.collapsed ? geoOf(id)?.rows[at.ch] : undefined;
      if (at && row && it.type === "doc" && !row.folded && !row.folds.some((f) => f.slot === row.slotOf[at.page])) {
        const setup = toPage(snap.docs[it.docId]?.page);
        const box = pageBox(setup);
        const o = rectOf(it);
        const cx = o.x + slotX(setup, row.slotOf[at.page]) + box.w / 2;
        const cy = o.y + row.top + box.h / 2;
        const { w, h } = viewSize();
        const z = camRef.current.z;
        setCam({ z, x: w / 2 - cx * z, y: h / 2 - cy * z });
        const sel = new Set([id]);
        setSelection(sel);
        setPagePick({ sel, id, ...at });
        setFlash(id);
        setTimeout(() => setFlash((f) => (f === id ? null : f)), 1200);
        return;
      }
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
      // Word、PowerPoint 的某一頁、某一張
      const paper = at && isOffice(it) ? rootRef.current?.querySelector(`[data-office="${id}"] [data-at="${at.ch}/${at.page}"]`) : null;
      if (paper) {
        const b = paper.getBoundingClientRect();
        r = { ...worldPoint({ clientX: b.left, clientY: b.top }), w: b.width / camRef.current.z, h: b.height / camRef.current.z };
      }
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
    [items, snap.cards, snap.docs, rectOf, setSelection, isHidden, mind, store, boardId, app],
  );
  useEffect(() => {
    app.canvas.current = {
      focusItem,
      rectOf: (id) => {
        const it = items[id];
        return it && isBox(it) ? rectOf(it) : null;
      },
      placeCards: (ids) => placeCardsRef.current(ids),
      goTo: (p) => {
        const { w, h } = viewSize();
        setCam((c) => ({ ...c, x: w / 2 - p.x * c.z, y: h / 2 - p.y * c.z }));
      },
      overItem: (id, x, y) => {
        const it = items[id];
        return !!it && isBox(it) && hits(rectOf(it), worldPoint({ clientX: x, clientY: y }));
      },
      reveal: (r) => {
        const box = rootRef.current?.getBoundingClientRect();
        if (!box) return;
        // 留一點邊；下面有 Floating Bar
        const shift = (a: number, b: number, min: number, max: number) => (a < min ? min - a : b > max ? Math.max(max - b, min - a) : 0);
        const dx = shift(r.left, r.right, box.left + 60, box.right - 60);
        const dy = shift(r.top, r.bottom, box.top + 60, box.bottom - 100);
        const c = camRef.current; // 以畫面上現在的鏡頭算：畫面更新前叫好幾次也只移一次
        if (dx || dy) setCam({ ...c, x: c.x + dx, y: c.y + dy });
      },
      dropBlock: (content, x, y) => {
        const at = { clientX: x, clientY: y };
        if (store.readOnly || !onCanvasAt(at)) return null;
        const p = worldPoint(at);
        store.undo.stopCapturing();
        const cardId = Docs.cardFromBlocks(store, boardId, content as [], { x: p.x - 40, y: p.y - 20, ...DEFAULT_SIZE.card });
        store.undo.stopCapturing();
        return cardId;
      },
      removeItems: (ids) => void removeRef.current(ids),
      copyOffice: (id) => officeMenuRef.current(id)?.copy(),
    };
  }, [app.canvas, focusItem, items, rectOf]);

  // ---------- 縮放 ----------
  /** z 可以是倍數，也可以是「用目前的倍數算出新倍數」：連續幾格事件在畫面更新前進來時，每格都從最新的倍數算，不會互相蓋掉 */
  const zoomAt = useCallback((p: Point, z: number | ((cur: number) => number)) => {
    setCam((c) => {
      const nz = clampZoom(typeof z === "function" ? z(c.z) : z);
      return { z: nz, x: p.x - ((p.x - c.x) / c.z) * nz, y: p.y - ((p.y - c.y) / c.z) * nz };
    });
  }, []);

  useEffect(() => {
    const el = rootRef.current!;
    const onWheel = (e: WheelEvent) => {
      // 在「跳到區塊」的清單上：捲清單，不動畫布
      if ((e.target as Element).closest(".jump")) {
        if (e.ctrlKey || e.metaKey) e.preventDefault();
        return;
      }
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
        zoomAt({ x: e.clientX - r.left, y: e.clientY - r.top }, (z) => z * Math.exp(-e.deltaY * 0.01));
      } else {
        setCam((c) => ({ ...c, x: c.x - e.deltaX, y: c.y - e.deltaY }));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    // macOS 桌面版的觸控板捏合不是 wheel 事件，見 pinch.ts
    const offPinch = onPinch(
      el,
      (f, cx, cy) => {
        const r = el.getBoundingClientRect();
        zoomAt({ x: cx - r.left, y: cy - r.top }, (z) => z * f);
      },
      (t) => !!t.closest(".jump"),
    );
    return () => {
      el.removeEventListener("wheel", onWheel);
      offPinch();
    };
  }, [zoomAt]);

  const fitAll = useCallback(() => {
    const b = bounds(boxes.map(rectOf));
    const { w, h } = viewSize();
    if (b) setCam(fitCamera(b, w, h));
    else setCam({ x: 0, y: 0, z: 1 });
  }, [boxes, rectOf]);

  /** 跳到區塊（spec「白板：跳到區塊」）：0.2 秒滑過去，縮放到剛好放得下 */
  const jumpTo = (id: string) => {
    const it = items[id];
    if (!it || !isBox(it)) return;
    const { w, h } = viewSize();
    const to = fitCamera(rectOf(it), w, h);
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? null : f)), 1200);
    if (document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return setCam(to);
    cancelAnimationFrame(gliding.current);
    const from = camRef.current;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 200));
      if (t === 1) return setCamState(to);
      setCamState(glide(from, to, 1 - (1 - t) ** 3, w, h));
      gliding.current = requestAnimationFrame(step);
    };
    gliding.current = requestAnimationFrame(step);
  };

  const jumpRef = useRef(jumpTo);
  jumpRef.current = jumpTo;

  // 歷史的預覽：量好大小之後縮放到全部，之前先不顯示
  const [fitted, setFitted] = useState(!app.preview);
  const fitRef = useRef(fitAll);
  fitRef.current = fitAll;
  useEffect(() => {
    if (!app.preview && !fitOnOpen.has(boardId)) return;
    const t = setTimeout(() => {
      fitOnOpen.delete(boardId);
      fitRef.current();
      setFitted(true);
    }, 60);
    return () => clearTimeout(t);
  }, [app.preview, boardId]);

  const resetZoom = useCallback(() => {
    const { w, h } = viewSize();
    zoomAt({ x: w / 2, y: h / 2 }, 1);
  }, [zoomAt]);

  // ---------- 新增 ----------
  const place = (type: BoxItem["type"] | "office", at: Point, source?: DbRef | ViewKind) => {
    if (store.readOnly) return;
    if (type === "office") {
      const r = rootRef.current!.getBoundingClientRect();
      return setOfficePick({ at, x: r.left + cam.x + at.x * cam.z, y: r.top + cam.y + at.y * cam.z });
    }
    // 先選新的要用哪種檢視，或連結現有的
    if (type === "database" && !source) {
      const r = rootRef.current!.getBoundingClientRect();
      return setDbPick({ at, x: r.left + cam.x + at.x * cam.z, y: r.top + cam.y + at.y * cam.z });
    }
    store.undo.stopCapturing();
    const size = DEFAULT_SIZE[type];
    // 紙很大：點的地方當成紙的上緣中間
    const paper = docSize(DEFAULT_PAGE, [1]);
    const pos = type === "doc" ? { x: at.x - paper.w / 2, y: at.y - 60, ...size } : { x: at.x - size.w / 2, y: at.y - (size.h ?? 60) / 2, ...size };
    let id: string;
    if (type === "card") {
      const cardId = A.createCard(store);
      id = A.addItem(store, boardId, { type, cardId, ...pos }).id;
    } else if (type === "text") {
      id = A.addItem(store, boardId, { type, text: "", ...pos }).id;
    } else if (type === "section") {
      id = A.addItem(store, boardId, { type, title: "", ...pos }).id;
    } else if (type === "database" && typeof source === "object") {
      id = D.createLink(store, boardId, { x: at.x - size.w / 2, y: at.y - 60 }, source);
      store.undo.stopCapturing();
      return setSelection(new Set([id]));
    } else if (type === "database") {
      id = D.createDatabase(store, boardId, { x: at.x - size.w / 2, y: at.y - 60 }, source as ViewKind | undefined);
    } else if (type === "table") {
      id = T.addTable(store, boardId, { x: at.x - size.w / 2, y: at.y - 18 });
    } else if (type === "doc") {
      id = Docs.createDoc(store, boardId, pos);
    } else if (type === "node") {
      id = A.addItem(store, boardId, { type, text: "", ...pos }).id;
    } else {
      id = A.createBoardIn(store, "", { parent: boardId, at }).entryId!;
    }
    setSelection(new Set([id]));
    if (type !== "board") setEditing(id);
  };

  /** 從模板新增，放在游標的位置（spec「模板」） */
  const placeTemplate = (at: Point) =>
    fromTemplate(app, ["card", "doc", "board"], (t) => {
      const size = DEFAULT_SIZE[t.kind];
      if (t.kind === "board") {
        const id = applyBoard(store, t, { parent: boardId, at });
        fitOnOpen.add(id);
        return () => app.openBoard(id);
      }
      if (t.kind === "doc") {
        const paper = docSize(toPage(t.page), [1]);
        const id = applyDoc(store, t, boardId, { x: at.x - paper.w / 2, y: at.y - 60, ...size });
        return () => app.openDocFocus(id);
      }
      const cardId = applyCard(store, t);
      const { id } = A.addItem(store, boardId, { type: "card", cardId, x: at.x - size.w / 2, y: at.y - 30, ...size });
      return () => {
        setSelection(new Set([id]));
        app.setOpenCard(cardId);
      };
    });

  /** 放一個區塊並開始打標題 */
  const addSection = (r: Rect) => {
    store.undo.stopCapturing();
    const { id } = A.addItem(store, boardId, { type: "section", title: "", ...r });
    setSelection(new Set([id]));
    setEditing(id);
  };

  /** 寫成文件：放在選取的東西右邊 */
  const writeUp = () => {
    const ids = [...selection];
    const content = Docs.writeUp(store, boardId, ids, {
      rectOf: (id) => rectOf(items[id] as BoxItem),
      inside: (id) => contentsOf(items[id] as BoxItem).map((b) => b.id),
    });
    if (!content.length) return showToast("沒有內容可以寫成文件");
    const r = bounds(Docs.withMind(store, boardId, ids).map((id) => items[id]).filter((i): i is BoxItem => !!i && isBox(i) && !isHidden(i)).map(rectOf))!;
    store.undo.stopCapturing();
    const id = Docs.createDoc(store, boardId, { x: r.x + r.w + 80, y: r.y, w: Docs.DOC_W, h: null }, content);
    store.undo.stopCapturing();
    setSelection(new Set([id]));
  };

  const deckParts = () =>
    collect(items, [...selection], {
      rectOf: (id) => rectOf(items[id] as BoxItem),
      // 區塊裡的心智圖整棵都算
      inside: (id) => Docs.withMind(store, boardId, contentsOf(items[id] as BoxItem).map((b) => b.id)),
      media: snap.media,
    });
  const makeDeck = () => {
    const p = deckParts();
    const r = bounds([...selection].map((id) => items[id]).filter((i): i is BoxItem => !!i && isBox(i)).map(rectOf))!;
    const only: Part | undefined = p.parts.length === 1 ? p.parts[0] : undefined;
    const name = (only?.kind === "section" ? only.title : only ? snap.cards[only.cardId]?.name : "") || snap.boards[boardId]?.title || "未命名簡報";
    setDeck({ ...p, name, at: { x: r.x + r.w + 80, y: r.y } });
  };

  /** 用區塊包住選取的物件：四周留 24，上面留 56 放標題 */
  const wrapSelected = () => {
    const all = new Set([...selection].flatMap(visibleTree));
    // 文件的名稱在頁面上面，要包進來，才不會和區塊的標題疊在一起
    const names = Math.min(13 / cam.z, 120) * 1.8 + 30 / cam.z;
    const withName = (i: BoxItem): Rect => {
      const r = rectOf(i);
      return i.type === "doc" && !isCollapsed(i) ? { ...r, y: r.y - names, h: r.h + names } : r;
    };
    const picked = boxes.filter((i) => all.has(i.id));
    const b = bounds(picked.map(withName));
    if (!b) return;
    // 文件很大，常在縮小時包：四周至少留畫面上的 16px，不然外框貼著紙看不出來
    const pad = picked.some((i) => i.type === "doc") ? Math.max(24, 16 / cam.z) : 24;
    addSection({ x: b.x - pad, y: b.y - 56, w: b.w + 2 * pad, h: b.h + 56 + pad });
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
  /** 文獻放在白板上：書目卡（spec「白板上的文獻卡片」） */
  const isRefCard = (it: Item | undefined) => it?.type === "card" && !!store.getSnapshot().cards[it.cardId]?.ref;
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

  // 卡片拖到文件上（設計圖 49c）：停一下才出現插入線，免得只是要移動卡片
  const dwell = useRef<{ id: string; since: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const clearDwell = () => {
    clearTimeout(dwell.current?.timer);
    dwell.current = null;
  };
  useEffect(() => clearDwell, []);
  /** 放在這份文件第幾章的第幾個區塊前面 */
  const dropInDoc = (id: string, x: number, y: number, what: "card" | "image" | "database"): DocDrop | null => {
    if (isOffice(items[id])) {
      const office = officeHandle(id)?.spot?.(x, y, what);
      return office ? { id, office, chapter: 0, index: 0, line: office.line } : null;
    }
    const view = rootRef.current?.querySelector<HTMLElement>(`[data-doc="${id}"]`);
    const inside = (r: DOMRect, px: number, py: number) => px >= r.left && px <= r.right && py >= r.top && py <= r.bottom;
    const paper = [...(view?.querySelectorAll<HTMLElement>(".doc-paper, [data-fold]") ?? [])].find((p) => inside(p.getBoundingClientRect(), x, y));
    const chapter = Number(paper?.dataset.chapterIndex ?? -1);
    const section = view?.querySelectorAll<HTMLElement>(".doc-body > section")[chapter];
    if (!paper || !section) return null;
    if (paper.dataset.fold !== undefined) {
      // 收起來的章、子章節：放到它的最後面，不展開
      const kids = [...section.children];
      const h2 = kids.filter((k) => k.tagName === "H2");
      const sub = paper.dataset.sub === undefined ? -1 : Number(paper.dataset.sub);
      const next = sub < 0 ? undefined : h2[sub + 1];
      const r = paper.getBoundingClientRect();
      return { id, chapter, index: next ? kids.indexOf(next) : kids.length, line: { x: r.left, w: r.width, y: sub < 0 ? r.bottom : r.bottom - 3 } };
    }
    const page = paper.getBoundingClientRect();
    // 這一頁上的段落；一段跨頁時只看在這一頁的部分
    const blocks = [...section.children].flatMap((el, i) => {
      const r = [...el.getClientRects()].find((r) => inside(page, (r.left + r.right) / 2, (r.top + r.bottom) / 2));
      return r ? [{ i, r }] : [];
    });
    if (!blocks.length) return null;
    const below = blocks.findIndex(({ r }) => y < (r.top + r.bottom) / 2);
    let k = below < 0 ? blocks.length : below;
    // 章名前面不能放：那裡是上一章的最後
    if (chapter > 0 && blocks[0].i === 0 && k === 0) k = 1;
    const above = blocks[k - 1];
    const next = blocks[k];
    const line = !above ? next.r.top - 3 : !next ? above.r.bottom + 3 : (above.r.bottom + next.r.top) / 2;
    const { left, width } = blocks[0].r;
    return { id, chapter, index: next ? next.i : above.i + 1, line: { x: left, w: width, y: line } };
  };
  /** 游標下最上面的是文件，而且停得夠久；show 在剛停夠久、游標又沒動的時候叫 */
  const docUnder = (e: { clientX: number; clientY: number }, skip: string[], show: (d: DocDrop | null) => void, what: "card" | "image" | "database" = "card"): DocDrop | null => {
    const p = worldPoint(e);
    let hit: BoxItem | null = null;
    for (let i = boxes.length - 1; i >= 0 && !hit; i--) if (!skip.includes(boxes[i].id) && hits(rectOf(boxes[i]), p)) hit = boxes[i];
    if (!hit || !((hit.type === "doc" && what === "card" && !isCollapsed(hit)) || isOffice(hit)) || !onCanvasAt(e)) {
      clearDwell();
      return null;
    }
    const id = hit.id;
    if (dwell.current?.id !== id) {
      clearDwell();
      const d = { id, since: Date.now(), x: e.clientX, y: e.clientY, timer: setTimeout(() => dwell.current === d && show(dropInDoc(id, d.x, d.y, what)), DWELL) };
      dwell.current = d;
    }
    dwell.current.x = e.clientX;
    dwell.current.y = e.clientY;
    return Date.now() - dwell.current.since >= DWELL ? dropInDoc(id, e.clientX, e.clientY, what) : null;
  };
  const putInDoc = (cardIds: string[], d: DocDrop) => {
    const doc = items[d.id];
    if (d.office) {
      const cards = [...new Set(cardIds)].map((id) => ({ name: snap.cards[id]?.name ?? "", blocks: (level: number) => Docs.cardBlocks(store, id, level) }));
      return void officeHandle(d.id)?.put?.(d.office.at, { cards });
    }
    if (doc?.type !== "doc") return;
    store.undo.stopCapturing();
    Docs.insertCards(store, doc.docId, d.chapter, d.index, [...new Set(cardIds)]);
    store.undo.stopCapturing();
  };

  /** 資料庫放進 Word、PowerPoint 的樣子：正在顯示的檢視變成表格；圖表檢視是圖片 */
  const dbThing = (id: string): DbThing | null => {
    const db = items[id];
    if (db?.type !== "database") return null;
    const view = currentView(db.id, db.views);
    if (view.kind !== "chart") return { kind: "table", table: dbTable(snap, boardId, db, view), src: { board: boardId, db: id, view: view.id, viewName: view.name } };
    const world = rootRef.current?.querySelector<HTMLElement>(".world");
    const z = camRef.current.z;
    const simple = z < LOD_ZOOM;
    if (simple) flushSync(() => setShooting(true));
    const blob = (async () => {
      try {
        if (simple) for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(() => requestAnimationFrame(r), 30));
        return world ? await shootParts({ world, zoom: z, items: new Set([id]), lines: new Set() }) : null;
      } finally {
        if (simple) setShooting(false);
      }
    })();
    return { kind: "image", title: db.title || "未命名資料庫", blob };
  };

  // ---------- 把卡片拖到別的白板（spec「把卡片拖到別的白板」） ----------

  /** 游標下的別的白板：側欄「最近」、麵包屑（data-drop-board），或畫布上的子白板入口 */
  const sendTarget = (e: { clientX: number; clientY: number }, p: Point, skip: string[]): SendTarget | null => {
    const ok = (b: string | undefined) => !!b && b !== boardId && !!snap.boards[b];
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (rootRef.current?.contains(el)) break;
      const hit = el.closest<HTMLElement>("[data-drop-board]");
      if (hit) return ok(hit.dataset.dropBoard) ? { board: hit.dataset.dropBoard!, entry: null, el: hit } : null;
    }
    let best: (BoxItem & { type: "board" }) | null = null;
    for (const it of Object.values(items)) {
      if (it.type !== "board" || skip.includes(it.id) || !ok(it.boardId)) continue;
      const r = rectOf(it);
      if (p.x < r.x || p.x > r.x + r.w || p.y < r.y || p.y > r.y + r.h) continue;
      if (!best || it.z > best.z) best = it;
    }
    return best ? { board: best.boardId, entry: best.id, el: null } : null;
  };

  const sendTo = (to: string, ids: string[], move: boolean) => {
    if (!store.getSnapshot().boards[to]) return showToast("白板已刪除");
    const name = store.getSnapshot().boards[to].title || "未命名白板";
    store.undo.stopCapturing();
    const r = A.sendCards(store, boardId, to, ids, move);
    store.undo.stopCapturing();
    if (!r.total) return;
    if (move) setSelection(new Set([...selection].filter((id) => !ids.includes(id))));
    const open = { label: "打開", run: () => app.openBoard(to, r.added[0] ? { focusItem: r.added[0] } : undefined) };
    if (!move && !r.added.length) return showToast(`已經在「${name}」上`, open);
    showToast(`${move ? "已移到" : "已加到"}「${name}」${r.existed ? `，${r.existed} 張已經在上面` : ""}`, open);
  };

  // 側欄、麵包屑的目標亮起來（它們不是畫布畫的，直接加 class）
  const sendEl = drag?.kind === "move" ? (drag.send?.el ?? null) : null;
  useEffect(() => {
    sendEl?.classList.add("drop-hot");
    return () => sendEl?.classList.remove("drop-hot");
  }, [sendEl]);
  // 拖到一半按下或放開 ⌥：移動、複製切換
  const sendingNow = drag?.kind === "move" && !!drag.send;
  useEffect(() => {
    if (!sendingNow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Alt") setDrag((x) => (x?.kind === "move" && x.send ? { ...x, copy: e.type === "keydown" } : x));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, [sendingNow]);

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
    if (e.button !== 0 || space || drawable(tool)) return; // 交給畫布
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
      doc: null,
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
    if (d.doc) return putInDoc(d.ids.map(cardIdOf), d.doc);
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

  /** 移除文件會連內容一起刪除：寫過東西就先問 */
  const confirmDocs = async (ids: string[]): Promise<boolean> => {
    const docs = ids.flatMap((id) => (items[id]?.type === "doc" ? [items[id].docId] : [])).filter((d) => Docs.wordCount(store, d));
    if (!docs.length) return true;
    const n = docs.reduce((sum, d) => sum + Docs.wordCount(store, d), 0).toLocaleString();
    return app.confirm({
      title: docs.length === 1 ? `移除「${snap.docs[docs[0]]?.name || "未命名文件"}」？` : `移除 ${docs.length} 份文件？`,
      body: `裡面的 ${n} 字會一起刪除。`,
      confirmLabel: "移除",
      danger: true,
    });
  };

  const removeIds = async (ids: string[], withCards = false) => {
    // 子白板入口：刪除整個白板（spec「刪除子白板」）
    const boards = [...new Set(ids.flatMap((id) => (items[id]?.type === "board" ? [(items[id] as BoardItem).boardId] : [])))];
    if (!ids.length || (boards.length && !(await confirmDeleteBoards(app, boards))) || !(await confirmDbs(ids, withCards)) || !(await confirmDocs(ids))) return;
    store.undo.stopCapturing();
    store.transact(() => {
      ids.filter((id) => items[id]?.type === "database").forEach((id) => D.removeDatabase(store, boardId, id, orderIn(id), withCards));
      D.removeRows(store, ids.filter((id) => foreign.has(id)));
      A.removeItems(store, boardId, ids.filter((id) => items[id] && items[id].type !== "database" && items[id].type !== "board"));
      boards.forEach((b) => A.deleteBoard(store, b));
    });
    store.undo.stopCapturing();
    setSelection(new Set());
  };
  /** 永久刪除選取裡的卡片（spec「白板上的卡片：兩種刪除」）；其他東西不動 */
  const deleteForever = async (ids: string[]) => {
    // 只有主人能刪除卡片（spec「權限」）
    const cards = [...new Set(ids.flatMap((id) => { const it = items[id] ?? foreign.get(id); return it?.type === "card" ? [it.cardId] : []; }))].filter((c) => !store.ownerName(c));
    if (!cards.length || store.readOnly) return;
    if (await confirmDeleteCards(app, cards)) {
      const now = store.getSnapshot().items[boardId] ?? {};
      setSelection(new Set([...selection].filter((id) => !!now[id])));
    }
  };
  const deleteRef = useRef(deleteForever);
  deleteRef.current = deleteForever;
  const removeRef = useRef(removeIds);
  removeRef.current = removeIds;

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
    deleteCards: (ids) => void deleteForever(ids),
    removeDb: (dbId, withCards) => void removeIds([dbId], withCards),
  };

  /** 方向鍵在資料庫裡換選取 */
  const moveInner = (key: string) => {
    const id = [...selection][0];
    const box = boxOf(id);
    const root = box && dbEl(box);
    if (!root) return;
    const to = nextRow(root, id, key);
    if (!to) return;
    anchorRow.current = to;
    setSelection(new Set([to]));
  };

  const startDraw = (e: React.PointerEvent) => {
    const p = worldPoint(e);
    setSelection(new Set());
    if (drawable(tool)) setDrag({ kind: "draw", tool, start: p, now: p });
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
    if (drawable(tool)) return startDraw(e);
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

  /** 文件每一章的頁數、子章節從第幾頁開始（畫面上量到的） */
  const layoutOf = (id: string): Row[] => JSON.parse(rootRef.current?.querySelector<HTMLElement>(`[data-doc="${id}"]`)?.dataset.layout ?? "[]");
  /** 文件畫在哪裡：收起來的章、子章節不佔位置（spec「章節和子章節摺疊」） */
  const geoOf = (id: string): Geo | null => JSON.parse(rootRef.current?.querySelector<HTMLElement>(`[data-doc="${id}"]`)?.dataset.geo ?? "null");

  /** 滑鼠在文件的哪一頁；不在紙上、名稱上是 null */
  const pageAt = (e: React.MouseEvent, id: string): PageAt | null => {
    const it = items[id];
    if (it?.type !== "doc" || it.collapsed || !(e.target instanceof Element) || !e.target.closest(".doc-view")) return null;
    if (e.target.closest(".doc-fold-slot, .doc-chapter-name.folded:not(.sub)")) return null;
    const geo = geoOf(id);
    const setup = toPage(snap.docs[it.docId]?.page);
    const p = worldPoint(e);
    const ch = geo ? rowAtY(geo, setup, p.y - rectOf(it).y) : -1;
    const g = geo?.rows[ch];
    return g && !g.folded ? { ch, page: pageAtX(g, setup, p.x - rectOf(it).x) } : null;
  };
  /** Office 檔開全螢幕：白板這邊先結束編輯、存好，不然兩邊會互相蓋掉 */
  const openOffice = (id: string, at?: DocPageAt) => {
    flushSync(() => setEditing(null));
    app.openOffice(id, at);
  };
  /** 雙擊文件（spec「雙擊頁面打開全螢幕」方案 C）：字小到不好改、按著 ⌘、檢視者時打開全螢幕，停在那一頁 */
  const docDouble = (e: React.MouseEvent, id: string): boolean => {
    const it = items[id];
    if (isOffice(it)) {
      if (!(store.readOnly || e.metaKey || e.ctrlKey || camRef.current.z < FOCUS_ZOOM)) return false;
      const paper = document.elementsFromPoint(e.clientX, e.clientY).find((el): el is HTMLElement => el instanceof HTMLElement && !!el.dataset.at);
      const [ch, page] = (paper?.dataset.at ?? "0/0").split("/").map(Number);
      const r = paper?.getBoundingClientRect();
      const k = r && paper ? paper.offsetWidth / r.width : 1;
      openOffice(id, { ch, page, ...(r && { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }) });
      return true;
    }
    if (it?.type !== "doc" || !(store.readOnly || e.metaKey || e.ctrlKey || camRef.current.z < FOCUS_ZOOM)) return false;
    if (it.collapsed) return app.openDocFocus(id), true;
    const at = pageAt(e, id);
    const paper = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.classList.contains("doc-paper"));
    const { w } = pageBox(toPage(snap.docs[it.docId]?.page));
    const r = paper?.getBoundingClientRect();
    const k = r ? w / r.width : 1;
    app.openDocFocus(id, at ? { ...at, ...(r && { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k }) } : undefined);
    return true;
  };
  const docDoubleRef = useRef(docDouble);
  docDoubleRef.current = docDouble;
  const onDocDouble = useCallback((e: React.MouseEvent, id: string) => docDoubleRef.current(e, id), []);

  /** 選一頁；整份只有一頁時就是選整份 */
  const pickPage = (sel: Set<string>, id: string, at: PageAt | null) =>
    setPagePick(at && layoutOf(id).reduce((n, r) => n + r.pages, 0) > 1 ? { sel, id, ...at } : null);

  /** 對這一頁能做的事 */
  const pageActions = (id: string, at: PageAt) => {
    const it = items[id];
    if (it?.type !== "doc" || store.readOnly) return null;
    const rows = layoutOf(id);
    const row = rows[at.ch];
    if (!row || at.page >= row.pages) return null;
    const setup = toPage(snap.docs[it.docId]?.page);
    const cuts = pageCuts(store, it.docId, at.ch, setup, row.pages);
    const chapter = Docs.chapterNode(store, it.docId, at.ch);
    if (!cuts || !chapter) return null;
    const unit = unitAt(row, at.page);
    const step = (run: () => void) => {
      store.undo.stopCapturing();
      run();
      store.undo.stopCapturing();
    };
    const gone = (run: () => void) => () => {
      step(run);
      setSelection(new Set());
      setEditing(null); // 還在打字的狀態會擋住點選
    };
    const list = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `${at.ch}/${from + i}`).join();
    return {
      add: () =>
        step(() => {
          const block = Docs.addPage(store, it.docId, at.ch, row, at.page, cuts);
          if (block !== null) onStartAt(id, { chapter: at.ch, sub: -1, block });
        }),
      remove: rows.reduce((n, r) => n + r.pages, 0) > 1 && withoutPage(chapter, row, at.page, cuts) ? { label: "刪除頁面", pages: list(at.page, at.page + 1), run: gone(() => Docs.deletePage(store, it.docId, at.ch, row, at.page, cuts)) } : null,
      /** 整章刪除；子章節不另外給刪除（用刪除頁面） */
      unit:
        unit.start > 0
          ? null
          : row.pages > 1 && rows.length > 1
            ? { label: "刪除章節", pages: list(0, row.pages), run: gone(() => Docs.deleteUnit(store, it.docId, at.ch, -1)) }
            : null,
    };
  };

  const onItemDown = (e: React.PointerEvent, id: string) => {
    if (e.button === 1 || space) return onBackgroundDown(e);
    if (e.button !== 0) return;
    if (editing === id) {
      // 編輯中抓文件、章節的名稱：先離開編輯再拖
      if (!(e.target instanceof Element && e.target.closest(".doc-name, .doc-chapter-name"))) {
        // 選取不見了（例如剛復原）：補回來
        if (!selection.has(id)) {
          const sel = new Set([id]);
          setSelection(sel);
          pickPage(sel, id, pageAt(e, id));
        }
        return;
      }
      (document.activeElement as HTMLElement | null)?.blur?.();
      setEditing(null);
    }
    e.stopPropagation();
    capture(e);
    if (drawable(tool)) {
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
    if (!e.shiftKey) pickPage(sel, id, sel.size === 1 ? pageAt(e, id) : null);
    if (editing && editing !== id) {
      (document.activeElement as HTMLElement | null)?.blur?.();
      setEditing(null);
    }
    const moving = [...sel].filter((i) => items[i] && isBox(items[i]));
    if (!moving.length || !sel.has(id) || store.readOnly) return;
    store.undo.stopCapturing();
    A.bringToFront(store, boardId, moving);
    // 文件有好幾章時，拖一章是調換順序；拖名稱才是移動整份
    const it = items[id];
    const paper = e.target instanceof Element ? e.target.closest(".doc-view") : null;
    const count = paper && it.type === "doc" && moving.length === 1 ? (Docs.docBody(store, it.docId)?.length ?? 1) : 1;
    const geo = it.type === "doc" ? geoOf(id) : null;
    const setup = it.type === "doc" ? toPage(snap.docs[it.docId]?.page) : DEFAULT_PAGE;
    const rowAt = (p: Point) => (geo ? rowAtY(geo, setup, p.y - rectOf(it as BoxItem).y) : 0);
    if (paper && it.type === "doc" && moving.length === 1) {
      // 拖子章節的頁或名稱
      const p = worldPoint(e);
      const ch = rowAt(p);
      const row = layoutOf(id)[ch];
      const g = geo?.rows[ch];
      const page = g && !g.folded ? pageAtX(g, setup, p.x - rectOf(it).x) : -1;
      const sub = row ? row.subs.filter((n) => n > 0 && n <= page).length - 1 + row.subs.filter((n) => n === 0).length : -1;
      if (row && sub >= 0 && row.subs[sub] > 0) return setDrag({ kind: "sub", id, ch, sub, start: p, now: p, moved: false, to: null });
    }
    if (count > 1 && it.type === "doc") {
      const p = worldPoint(e);
      const from = Math.max(0, Math.min(count - 1, rowAt(p)));
      return setDrag({ kind: "chapter", id, from, to: from, count, start: p, moved: false });
    }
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
      cell: !e.shiftKey && items[id].type === "table" && selection.size === 1 && selection.has(id),
      link: e.shiftKey ? null : linkAt(e.target),
      held,
      home: sectionAt(held.rect, id, ids),
      into: null,
      detach,
      canAttach: moving.length === 1 && (items[id].type === "node" || items[id].type === "card"),
      target: null,
      cards: moving.every((i) => items[i].type === "card") ? moving : [],
      pics: moving.every((i) => isPicture(items[i])) ? moving.map((i) => (items[i] as ImageItem).media) : [],
      db: moving.length === 1 && items[moving[0]]?.type === "database" ? moving[0] : null,
      drop: null,
      doc: null,
      sendable: moving.filter((i) => {
        const it = items[i];
        return it?.type === "card" && !it.dbId && !mind.parent.has(i) && !mind.kids.get(i)?.length;
      }),
      send: null,
      copy: false,
      pt: { x: e.clientX, y: e.clientY },
    });
  };

  const onResizeDown = (e: React.PointerEvent, id: string, corner: Corner) => {
    e.stopPropagation();
    const it = items[id];
    if (!it || !isBox(it) || store.readOnly) return;
    capture(e);
    const rect = rectOf(it);
    setDrag({ kind: "resize", id, corner, start: worldPoint(e), rect, cur: rect, others: snapTargets(new Set([id])), guides: [] });
  };

  const onConnectDown = (e: React.PointerEvent, id: string, side: Side) => {
    e.stopPropagation();
    if (store.readOnly) return;
    capture(e);
    const p = worldPoint(e);
    setDrag({ kind: "connect", from: id, fromSide: side, start: p, now: p });
  };

  const onEdgeEndDown = (e: React.PointerEvent, ed: EdgeItem, end: EdgeEnd) => {
    e.stopPropagation();
    if (store.readOnly) return;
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
      const doc = ok && !drop ? docUnder(e, [], (doc) => setDrag((x) => (x?.kind === "inner" ? { ...x, doc, target: null } : x))) : null;
      if (!ok) clearDwell();
      setDrag({ ...d, now, moved, drop, doc, target: ok && !drop && !doc ? innerTarget(d.ids, worldPoint(e)) : null });
      return;
    }
    const p = worldPoint(e);
    if (d.kind === "sub") {
      const it = items[d.id];
      const rows = layoutOf(d.id);
      const geo = geoOf(d.id);
      if (it?.type !== "doc" || !rows.length || !geo) return;
      const setup = toPage(snap.docs[it.docId]?.page);
      const { w } = pageBox(setup);
      const r = rectOf(it);
      const ch = rowAtY(geo, setup, p.y - r.y);
      // 可以放的地方：每個子章節前面、這一章的最後；挑最近的（收起來的章只能放最後）
      const spots = geo.rows[ch]?.folded ? [rows[ch].pages] : subSpots(rows[ch]);
      const x = (p.x - r.x + PAGE_GAP / 2) / (w + PAGE_GAP);
      const slot = (n: number) => spotSlot(geo.rows[ch], n);
      const best = spots.reduce((b, n, i) => (Math.abs(slot(n) - x) < Math.abs(slot(spots[b]) - x) ? i : b), 0);
      const at = geo.rows[ch]?.folded ? rows[ch].subs.length : best;
      // 拖到文件外面放開：不動
      const out = p.x < r.x - w / 2 || p.x > r.x + r.w + w || p.y < r.y - ROW_GAP || p.y > r.y + r.h + ROW_GAP;
      setDrag({ ...d, now: p, to: out ? null : { ch, at }, moved: d.moved || Math.hypot(p.x - d.start.x, p.y - d.start.y) * cam.z > 3 });
    } else if (d.kind === "chapter") {
      const it = items[d.id];
      if (it?.type !== "doc") return;
      const geo = geoOf(d.id);
      if (!geo) return;
      const to = Math.max(0, Math.min(d.count, chapterSlotAtY(geo, toPage(snap.docs[it.docId]?.page), p.y - rectOf(it).y)));
      setDrag({ ...d, to, moved: d.moved || Math.hypot(p.x - d.start.x, p.y - d.start.y) * cam.z > 3 });
    } else if (d.kind === "marquee") {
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
      const pt = { x: e.clientX, y: e.clientY };
      const send = moved && d.sendable.length ? sendTarget(e, p, d.ids) : null;
      if (send) {
        clearDwell();
        return setDrag({ ...d, moved, dx: 0, dy: 0, guides, home: d.home, into: null, target: null, drop: null, doc: null, send, copy: e.altKey, pt });
      }
      // 按住 ⌘／Ctrl 暫時不吸附
      const drop = moved && d.cards.length ? dbUnder(e, d.ids) : null;
      const doc = moved && !drop && (d.cards.length || d.pics.length || d.db) ? docUnder(e, d.ids, (doc) => setDrag((x) => (x?.kind === "move" ? { ...x, doc, target: null, into: null, guides: [] } : x)), d.pics.length ? "image" : d.db ? "database" : "card") : null;
      const target = moved && !drop && !doc && d.canAttach ? mindTarget(mind, spots, p, d.ids) : null;
      if (moved && !d.detach && !target && !drop && !doc && !(e.metaKey || e.ctrlKey)) {
        const s = snapMove({ ...d.base, x: d.base.x + dx, y: d.base.y + dy }, d.others, { zoom: cam.z });
        dx += s.dx;
        dy += s.dy;
        guides = s.guides;
      }
      const at = moved ? sectionAt({ ...d.held.rect, x: d.held.rect.x + dx, y: d.held.rect.y + dy }, d.held.id, d.ids) : d.home;
      const home = at === d.home ? d.home : null;
      setDrag({ ...d, dx, dy, moved, guides, home, into: target || drop || doc || d.detach || at === home ? null : at, target, drop, doc, send: null, copy: e.altKey, pt });
    } else if (d.kind === "resize") {
      const it = items[d.id];
      // 摺疊的卡片、子白板、網頁書籤、附件只能改寬度
      const kind = it?.type === "image" ? store.getSnapshot().media[it.media]?.kind : undefined;
      // 文獻的書目卡：高度跟著內容，只能改寬度（spec「白板上的文獻卡片」）
      const flat = it && isBox(it) && (fixedHeight(it) || widthOnly(kind) || isRefCard(it));
      const minW = it?.type === "table" ? it.cols.length * T.MIN_COL : MIN_W;
      const raw = resized(d.rect, d.corner, p.x - d.start.x, flat ? 0 : p.y - d.start.y, minW);
      // 圖片、影片、PDF 固定比例；按住 ⇧ 才可以變形
      if (it?.type === "image" && keepsRatio(kind) && !e.shiftKey) setDrag({ ...d, cur: keepRatio(raw, d.rect, d.corner), guides: [] });
      else if (e.metaKey || e.ctrlKey) setDrag({ ...d, cur: raw, guides: [] });
      else {
        const s = snapResize(raw, d.corner, d.others, { zoom: cam.z, minW, minH: MIN_H });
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
    clearDwell();
    if (!d) return;
    if (d.kind === "draw") {
      const now = worldPoint(e);
      setTool("select");
      if (Math.hypot(now.x - d.start.x, now.y - d.start.y) * cam.z < 4) place(d.tool, d.start);
      else addSection(drawnRect(d.start, now));
    } else if (d.kind === "move" && !d.moved && d.link) app.openLink(d.link);
    else if (d.kind === "sub") {
      const doc = items[d.id];
      if (d.moved && d.to && doc?.type === "doc") {
        store.undo.stopCapturing();
        Docs.moveSubchapter(store, doc.docId, d.ch, d.sub, d.to.ch, d.to.at);
        store.undo.stopCapturing();
      }
    } else if (d.kind === "chapter") {
      const doc = items[d.id];
      if (d.moved && doc?.type === "doc") {
        store.undo.stopCapturing();
        Docs.moveChapter(store, doc.docId, d.from, d.to);
        store.undo.stopCapturing();
      }
    } else if (d.kind === "move" && !d.moved && d.cell) {
      // 選取的表格再點一下：當成雙擊那一格
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-cell]");
      el?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: e.clientX, clientY: e.clientY, metaKey: e.metaKey, ctrlKey: e.ctrlKey }));
    } else if (d.kind === "inner") dropInner(e, d);
    else if (d.kind === "move" && d.moved && d.send) sendTo(d.send.board, d.sendable, !e.altKey);
    else if (d.kind === "move" && d.moved && d.drop) putIn(d.cards.map(cardIdOf), d.drop);
    else if (d.kind === "move" && d.moved && d.doc && d.pics.length) void officeHandle(d.doc.id)?.put?.(d.doc.office!.at, { images: d.pics });
    else if (d.kind === "move" && d.moved && d.doc?.office && d.db) {
      const db = dbThing(d.db);
      if (db) void officeHandle(d.doc.id)?.put?.(d.doc.office.at, { db });
    }
    else if (d.kind === "move" && d.moved && d.doc) putInDoc(Docs.readingOrder(d.cards, (id) => rectOf(items[id] as BoxItem)).map(cardIdOf), d.doc);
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
      if (it?.type === "table") {
        if (cur.w === rect.w) return;
        const ws = T.scaleCols(it.cols, cur.w);
        const left = d.corner === "nw" || d.corner === "sw";
        store.undo.stopCapturing();
        T.setColWidths(store, boardId, it.id, Object.fromEntries(it.cols.map((c, i) => [c.id, ws[i]])), left ? rect.x + rect.w - ws.reduce((a, b) => a + b, 0) : undefined);
        store.undo.stopCapturing();
      } else if (it && isBox(it) && (cur.x !== rect.x || cur.y !== rect.y || cur.w !== rect.w || cur.h !== rect.h)) {
        const flatMedia = it.type === "image" && widthOnly(store.getSnapshot().media[it.media]?.kind);
        A.updateItem(store, boardId, d.id, isRefCard(it) && !isCollapsed(it) ? { x: cur.x, w: cur.w, h: null } : fixedHeight(it) || flatMedia ? { x: cur.x, w: cur.w } : cur);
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
    // 文件紙上沒有字的地方不算
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || (t.isContentEditable && !t.matches(".doc-body, .doc-body > section"))) return;
    e.preventDefault();
    if (dragRef.current) return;
    // 文件的名稱在框的外面
    const name = t.closest<HTMLElement>(".doc-name")?.dataset.itemName;
    const hit = (name && byId(name)) || topBoxAt(worldPoint(e));
    if (!hit) {
      if (store.readOnly || t.closest(".canvas-ui")) return setCtx(null);
      const at = worldPoint(e);
      setSelection(new Set());
      setEditing(null);
      return setCtx({ x: e.clientX, y: e.clientY, blank: true, items: [{ label: "從模板新增", icon: "template", onSelect: () => placeTemplate(at) }] });
    }
    const sel = selection.has(hit.id) ? selection : new Set([hit.id]);
    setSelection(sel);
    const cname = !name && sel.size === 1 ? t.closest<HTMLElement>(".doc-chapter-name") : null;
    const named = cname ? nameMenu(hit.id, cname) : undefined;
    const at = !name && !named && sel.size === 1 ? pageAt(e, hit.id) : null;
    pickPage(sel, hit.id, at);
    setEditing(null);
    setCtx({ x: e.clientX, y: e.clientY, items: named ?? (at ? pageMenu(hit.id, at) : undefined) });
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

  // ---------- 複製成圖片（spec「複製成圖片」） ----------
  /** 選取的東西裡有可以畫的物件（只選連線不算） */
  const canShoot = (sel: Set<string>) => [...sel].some((id) => !!byId(id) || foreign.has(id));
  const copyImage = () => {
    const sel = selection;
    if (!canShoot(sel)) return;
    const z = camRef.current.z;
    const world = rootRef.current?.querySelector<HTMLElement>(".world");
    if (!world) return;
    // 只選資料庫裡的卡片：只畫那張卡片
    const inner = innerPicked && sel.size === 1 ? [...sel][0] : null;
    const box = inner && boxOf(inner);
    const innerEl = box ? dbEl(box)?.querySelector<HTMLElement>(`[data-item="${inner}"]`) : null;
    // 區塊帶著裡面的物件，心智圖的節點帶著下層
    const ids = new Set(withSectionContents(outerOf(sel).filter((id) => items[id] && isBox(items[id]))));
    const lines = new Set<string>();
    for (const ed of edges) if (ids.has(ed.from) && ids.has(ed.to)) lines.add(ed.id);
    for (const id of ids) {
      const parent = mind.parent.get(id);
      if (parent && ids.has(parent) && spots.has(id)) lines.add(id);
    }
    const simple = z < LOD_ZOOM;
    if (simple) flushSync(() => setShooting(true));
    const blob = (async () => {
      try {
        // 等畫面換回正常的樣子、量好大小、心智圖重新排好（量大小會再觸發一次重畫）
        if (simple) for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(() => requestAnimationFrame(r), 30));
        if (innerEl) return await shootElement({ el: innerEl, zoom: z });
        // 文件裡只選一頁：只畫那一頁
        const clip = page ? world.querySelector<HTMLElement>(`[data-id="${page.id}"] .doc-paper.picked`) ?? undefined : undefined;
        return await shootParts({ world, zoom: z, items: ids, lines, clip });
      } finally {
        if (simple) setShooting(false);
      }
    })();
    const slow = setTimeout(() => app.toast("正在產生圖片…", undefined, { icon: "spin", stay: true }), 300);
    copyPng(blob)
      .then(
        () => app.toast("已複製成圖片", undefined, { icon: "image" }),
        (err) => {
          console.error("複製成圖片失敗", err);
          app.toast("無法複製成圖片", undefined, { icon: "error" });
        },
      )
      .finally(() => clearTimeout(slow));
  };
  const copyImageRef = useRef(copyImage);
  copyImageRef.current = copyImage;

  // ---------- 章節摺疊（spec「章節和子章節摺疊」） ----------
  const foldKeys = (id: string, keys: string[], on: boolean) => {
    const it = items[id];
    if (it?.type !== "doc" || store.readOnly) return;
    store.undo.stopCapturing();
    Docs.setFolds(store, it.docId, keys, on);
    store.undo.stopCapturing();
  };
  /** 文件名稱的右鍵：摺疊全部章節、展開全部章節 */
  const chapterFolds = (id: string) => {
    const it = items[id];
    if (it?.type !== "doc" || it.collapsed || store.readOnly) return undefined;
    const keys = Docs.chapterKeys(store, it.docId);
    const folded = new Set(snap.docs[it.docId]?.folds ?? []);
    const all = keys.flatMap((k) => [k.key, ...k.subs]).filter((k) => folded.has(k));
    const open = keys.length > 1 ? keys.map((k) => k.key).filter((k) => !folded.has(k)) : [];
    return { fold: open.length ? () => foldKeys(id, open, true) : undefined, unfold: all.length ? () => foldKeys(id, all, false) : undefined };
  };
  /** 章名、子章節名稱的右鍵：摺疊或展開它 */
  const nameMenu = (id: string, el: HTMLElement): CtxItem[] | undefined => {
    const it = items[id];
    if (it?.type !== "doc" || store.readOnly) return undefined;
    const keys = Docs.chapterKeys(store, it.docId);
    const ch = Number(el.dataset.chapterIndex);
    const sub = el.dataset.sub === undefined ? -1 : Number(el.dataset.sub);
    const key = sub < 0 ? (keys.length > 1 ? keys[ch]?.key : undefined) : keys[ch]?.subs[sub];
    if (!key) return undefined;
    const on = (snap.docs[it.docId]?.folds ?? []).includes(key);
    return [on ? { label: "展開", icon: "chevR", onSelect: () => foldKeys(id, [key], false) } : { label: "摺疊", icon: "chevD", onSelect: () => foldKeys(id, [key], true) }];
  };

  /** 頁面的右鍵選單 */
  const pageMenu = (id: string, at: PageAt): CtxItem[] => {
    const acts = pageActions(id, at);
    if (!acts) return [];
    // 選的時候再算一次：選單開著時別人可能改了內容
    const del = [acts.remove && { ...acts.remove, run: () => pageActions(id, at)?.remove?.run() }, acts.unit].filter((d) => !!d);
    return [
      { label: "在後面新增頁面", icon: "plus", onSelect: () => pageActions(id, at)?.add() },
      ...del.map((d, i): CtxItem => ({ label: d.label, icon: "trash", danger: true, sep: i === 0, onSelect: d.run, onHover: (on) => setDoomed(on ? { id, pages: d.pages } : null) })),
    ];
  };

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
        hit.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: e.clientX, clientY: e.clientY, metaKey: e.metaKey, ctrlKey: e.ctrlKey }));
        return;
      }
    }
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains("world")) return;
    place("card", worldPoint(e));
  };

  // ---------- 拖放（卡片庫、白板列表） ----------
  /** 一次放好幾張卡片；at 是第一張的左上角，沒給就放在畫面正中央 */
  const placeCards = (ids: string[], at?: Point) => {
    if (store.readOnly) return;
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
    if (store.readOnly) return;
    if (e.dataTransfer.types.includes(MEDIA_DRAG)) {
      // 媒體庫的圖片可以放進 Word、PowerPoint
      const show = (doc: DocDrop | null) => setDropHint(doc && { p: screenPoint(e), icon: "image", many: false, drop: null, doc });
      show(docUnder(e, [], show, "image"));
    }
    if (draggingFiles(e.dataTransfer) || draggingUrl(e.dataTransfer) || e.dataTransfer.types.includes(MEDIA_DRAG)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      return;
    }
    const card = e.dataTransfer.types.includes(CARD_DRAG);
    if (card || e.dataTransfer.types.includes(BOARD_DRAG)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const drop = card ? dbUnder(e, []) : null;
      setDropHint({ p: screenPoint(e), icon: card ? "card" : "board", many: e.dataTransfer.types.includes(CARDS_DRAG), drop, doc: card && !drop ? docUnder(e, [], (doc) => setDropHint((x) => x && { ...x, doc })) : null });
    }
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!rootRef.current?.contains(e.relatedTarget as Node)) {
      setDropHint(null);
      clearDwell();
    }
  };
  const onDrop = (e: React.DragEvent) => {
    const toDoc = dropHint?.doc ?? null;
    setDropHint(null);
    clearDwell();
    if (store.readOnly) return;
    const p = worldPoint(e);
    const media = e.dataTransfer.getData(MEDIA_DRAG);
    if (media) {
      e.preventDefault();
      store.undo.stopCapturing();
      const snapMedia = store.getSnapshot().media;
      const ids = media.split(",");
      if (toDoc?.office && ids.every((id) => snapMedia[id]?.kind === "image")) return void officeHandle(toDoc.id)?.put?.(toDoc.office.at, { images: ids });
      return placeMedia(media.split(",").flatMap((id) => (snapMedia[id] ? [snapMedia[id]] : [])), p);
    }
    const files = filesOf(e.dataTransfer);
    if (files.length) {
      e.preventDefault();
      return void placeImages(files, p);
    }
    // 從瀏覽器拖網址、分頁進來
    const dropped = draggingUrl(e.dataTransfer) ? urlOf(e.dataTransfer) : null;
    if (dropped) {
      e.preventDefault();
      return void placeUrl(dropped, p);
    }
    const cardId = e.dataTransfer.getData(CARD_DRAG);
    const sub = e.dataTransfer.getData(BOARD_DRAG);
    store.undo.stopCapturing();
    const into = cardId ? dbUnder(e, []) : null;
    if (into) {
      e.preventDefault();
      putIn(cardId.split(","), into);
    } else if (cardId && toDoc) {
      e.preventDefault();
      putInDoc(cardId.split(","), toDoc);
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

  // ---------- 貼上（spec「怎麼把圖片放進來」） ----------
  /** 貼上 Banyan 自己複製的物件 */
  const pasteClip = () => {
    clearTimeout(pasteTimer.current);
    if (!clipboard) return;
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
  };
  const pasteClipRef = useRef(pasteClip);
  pasteClipRef.current = pasteClip;
  /** ⌘V 時收貼上事件的輸入框（看不見） */
  const pasteCatcher = useRef<HTMLTextAreaElement>(null);
  const pasteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** 滑鼠在畫布上的位置；不在畫布上是 null */
  const lastPtr = useRef<{ clientX: number; clientY: number } | null>(null);

  /** 系統剪貼簿裡有圖片、而且不是 Banyan 自己複製的時候貼圖片，否則貼 Banyan 複製的物件 */
  const onPaste = (e: React.ClipboardEvent) => {
    clearTimeout(pasteTimer.current);
    e.preventDefault();
    // 焦點還回去，不然之後的快捷鍵都會被當成在打字
    (e.currentTarget as HTMLElement).blur();
    if (store.readOnly) return;
    const files = filesOf(e.clipboardData);
    const mine = e.clipboardData.getData("text/plain") === clipMark || isDbMark(e.clipboardData);
    // 剪貼簿是一個網址：影片平台變成嵌入影片，其他變成網頁書籤
    const url = mine || files.length ? null : urlOf(e.clipboardData);
    if (files.length && !(clipboard && mine)) void placeImages(files);
    else if (url) void placeUrl(url);
    else pasteClip();
  };

  /** 把圖片檔加進媒體庫並放上白板：第一張的中心在 at（沒有就是滑鼠位置或畫面中央），其他的往右排 */
  const placeImages = async (files: File[], at?: Point) => {
    store.undo.stopCapturing();
    // 成功不用提示，圖片就出現在白板上了
    const r = await addFiles(files, (msg, _, opts) => void (opts?.icon && showToast(msg, undefined, opts)));
    if (!r?.media.length) return;
    placeMedia(r.media, at);
  };

  /** 把網址加進媒體庫並放上白板 */
  const placeUrl = async (url: string, at?: Point) => {
    store.undo.stopCapturing();
    const r = await addUrl(url, (msg, _, opts) => void showToast(msg, undefined, opts));
    if (r?.media.length) placeMedia(r.media, at);
  };

  /** 把媒體庫的媒體放上白板（同一次的修改，復原時一起拿掉） */
  const placeMedia = (list: Media[], at?: Point) => {
    if (store.readOnly || !list.length) return;
    const { w, h } = viewSize();
    const p = at ?? (lastPtr.current ? worldPoint(lastPtr.current) : toWorld(camRef.current, { x: w / 2, y: h / 2 }));
    const sizes = list.map((m) => boardSize(m));
    let x = p.x - sizes[0].w / 2;
    const ids: string[] = [];
    list.forEach((m, i) => {
      const size = sizes[i];
      // 高度跟著內容的（網頁書籤、附件）先用大概的高度置中
      const office = officeKind(m);
      ids.push(A.addItem(store, boardId, { type: "image", media: m.id, x, y: office ? p.y - 60 : p.y - (size.h ?? 120) / 2, ...size, ...(office && { collapsed: false }) }).id);
      x += size.w + 24;
    });
    store.undo.stopCapturing();
    setSelection(new Set(ids));
    return ids;
  };
  /** Word、PowerPoint 在右鍵選單多的項目 */
  const officeMenu = (id: string | null) => {
    const it = id ? items[id] : undefined;
    const m = it?.type === "image" ? snap.media[it.media] : undefined;
    const kind = officeKind(m);
    if (!it || !m || !kind) return undefined;
    const ask = (what: "play" | "history") => () => officeHandle(it.id)?.[what]?.();
    const r = rectOf(it as ImageItem);
    return {
      full: () => openOffice(it.id),
      play: kind === "slides" && isOffice(it) ? ask("play") : undefined,
      notes: kind === "word" && isOffice(it) ? () => openSide(it.id) : undefined,
      history: isOffice(it) ? ask("history") : undefined,
      copy: () => void mediaHub()?.duplicate(m.id).then((c) => c && placeMedia([c], { x: r.x + r.w + 80 + boardSize(c).w / 2, y: r.y + 60 })),
    };
  };
  const officeMenuRef = useRef(officeMenu);
  officeMenuRef.current = officeMenu;
  const placeMediaRef = useRef(placeMedia);
  placeMediaRef.current = placeMedia;

  // ---------- 鍵盤 ----------
  useEffect(() => {
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      // ⌘F 尋找、⌘⌥F 尋找與取代（spec「尋找與取代」）：選取或正在編輯一份文件時；沒有就不攔
      if (mod && !e.shiftKey && e.code === "KeyF" && !e.defaultPrevented) {
        const one = selection.size === 1 ? [...selection][0] : null;
        const id = [editing, one].find((x) => x && items[x]?.type === "doc" && !(items[x] as DocItem).collapsed);
        if (id) {
          e.preventDefault();
          const sel = getSelection();
          const inDoc = sel && !sel.isCollapsed && sel.anchorNode && rootRef.current?.querySelector(`[data-doc="${id}"]`)?.contains(sel.anchorNode);
          setFind((f) => ({ itemId: id, seed: inDoc ? sel.toString().slice(0, 200) : "", replace: e.altKey, n: (f?.n ?? 0) + 1 }));
          return;
        }
      }
      if (e.key === "Escape" && dragRef.current?.kind === "reconnect") return setDrag(null); // 取消改接，連線維持選取
      if (e.key === "Escape" && dragRef.current?.kind === "move" && dragRef.current.detach) return setDrag(null);
      if (e.key === "Escape" && (dragRef.current?.kind === "inner" || (dragRef.current?.kind === "move" && (dragRef.current.drop || dragRef.current.doc || dragRef.current.send)))) {
        clearDwell();
        return setDrag(null);
      }
      if (e.key === "Escape" && (dragRef.current?.kind === "sub" || dragRef.current?.kind === "chapter")) return setDrag(null);
      if (e.key === "Escape" && dragRef.current?.kind === "draw") {
        setTool("select");
        return setDrag(null);
      }
      if (mod && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) return; // 復原在 App 處理
      if (typing(e.target)) {
        if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) {
          (e.target as HTMLElement).blur();
          // 卡片、文件打字中：離開編輯，才可以接著拖
          if ((e.target as HTMLElement).closest(".ProseMirror")?.closest(".item-doc, .item-card")) setEditing(null);
        }
        return;
      }
      if (e.key === " " && !e.repeat) {
        setSpace(true);
        e.preventDefault();
        return;
      }
      if (e.key === "Escape") {
        if (e.defaultPrevented) return; // 這一下已經用來離開 Office 檔的打字：選取留著
        setSelection(new Set());
        setEditing(null);
        setTool("select");
      } else if (mod && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        void deleteRef.current([...selection]);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (page) pageActions(page.id, page)?.remove?.run();
        else if (selection.size && !store.readOnly) removeSelected();
      } else if (innerPicked && !mod && e.key.startsWith("Arrow")) {
        e.preventDefault();
        moveInner(e.key);
      } else if (e.key === "Enter" && !mod && !e.shiftKey && single && (items[single]?.type === "table" || items[single]?.type === "doc" || isOffice(items[single])) && !store.readOnly) {
        e.preventDefault();
        setEditing(single);
      } else if (e.key === "Enter" && !mod && !e.shiftKey && single && isRefCard(items[single])) {
        // 文獻的書目卡：↵ 和雙擊一樣打開文獻面板
        e.preventDefault();
        app.setOpenCard((items[single] as { cardId: string }).cardId);
      } else if (mod && e.key === "Enter") {
        const only = selection.size === 1 ? (items[[...selection][0]] ?? foreign.get([...selection][0])) : null;
        if (only?.type === "card") {
          e.preventDefault();
          if (isInner(only.id)) app.setOpenCard(only.cardId);
          else app.openFocus(only.cardId);
        } else if (page) {
          // 選了文件的一頁：從那一頁打開
          e.preventDefault();
          app.openDocFocus(page.id, { ch: page.ch, page: page.page });
        } else if (only?.type === "doc") {
          e.preventDefault();
          app.openDocFocus(only.id);
        } else if (only?.type === "image" && officeKind(snap.media[only.media])) {
          e.preventDefault();
          openOffice(only.id);
        }
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelection(new Set(outerOf(Object.keys(items))));
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        copyImageRef.current();
      } else if (mod && e.key.toLowerCase() === "c") {
        if (page) return; // 頁不能複製
        // 心智圖的節點連同下層一起複製
        const sel = new Set([...selection].flatMap((id) => (items[id] && inMind(mind, items[id]) ? mindTree(mind, id) : [id])));
        const picked = Object.values(items)
          .filter((i) => (dbOf(items, i) && sel.has(dbOf(items, i)!.id) && sel.add(i.id), true)) // 資料庫帶著裡面的卡片
          .filter((i) => (i.type === "edge" ? sel.has(i.from) && sel.has(i.to) : sel.has(i.id)))
          .map((i) => (isBox(i) && isMindChild(i.id) && spots.has(i.id) ? { ...i, x: spots.get(i.id)!.rect.x, y: spots.get(i.id)!.rect.y } : isBox(i) && isInner(i.id) && !sel.has(dbOf(items, i)!.id) ? { ...i, x: rectOf(i).x, y: rectOf(i).y } : i));
        const box = items[innerBox.current ?? ""];
        if (box && isBox(box)) picked.push(...[...foreign.values()].filter((r) => sel.has(r.id)).map((r) => ({ ...r, x: rectOf(box).x, y: rectOf(box).y })));
        if (picked.length) {
          clipboard = { sourceBoard: boardId, items: picked };
          // 資料庫：系統剪貼簿放表格，Word、PowerPoint 貼上變成表格（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」）
          // 選取裡有資料庫：資料庫和卡片照白板上的順序（由上而下、由左而右）
          const order = [...sel]
            .filter((id) => !isInner(id) && (items[id]?.type === "database" || items[id]?.type === "card"))
            .sort((a, b) => {
              const [p, q] = [rectOf(items[a] as BoxItem), rectOf(items[b] as BoxItem)];
              return p.y - q.y || p.x - q.x;
            });
          if (order.some((id) => items[id].type === "database")) {
            const parts = order.flatMap((id): ClipPart[] => {
              const it = items[id];
              if (it.type !== "card") {
                const thing = dbThing(id);
                return thing ? [{ kind: "db", thing }] : [];
              }
              return [{ kind: "card", name: snap.cards[it.cardId]?.name ?? "", blocks: (level: number) => Docs.cardBlocks(store, it.cardId, level) }];
            });
            dropSlideClip();
            clipMark = copyDb(parts);
          } else {
            dropDbClip();
            markClipboard();
          }
        }
      } else if (mod && e.key.toLowerCase() === "x") {
        // 只有文件可以剪下：貼到別的白板還是同一份
        const picked = [...selection].map((id) => items[id]);
        if (page || store.readOnly || !picked.length || picked.some((i) => i?.type !== "doc")) return;
        e.preventDefault();
        clipboard = { sourceBoard: boardId, items: picked };
        markClipboard();
        store.undo.stopCapturing();
        A.removeItems(store, boardId, picked.map((i) => i.id), true);
        store.undo.stopCapturing();
        setSelection(new Set());
      } else if (mod && e.key.toLowerCase() === "v") {
        if (store.readOnly) return;
        // 系統剪貼簿裡可能是圖片：讓藏起來的輸入框收到貼上事件，在 onPaste 決定貼什麼（spec「怎麼把圖片放進來」）
        pasteCatcher.current?.focus({ preventScroll: true });
        clearTimeout(pasteTimer.current);
        pasteTimer.current = setTimeout(() => {
          pasteCatcher.current?.blur();
          pasteClipRef.current();
        }, 120);
      } else if (mod && e.key === "0") {
        e.preventDefault();
        resetZoom();
      } else if (e.shiftKey && e.code === "Digit1") {
        fitAll();
      } else if (!mod && !e.altKey && e.key.toLowerCase() === "j") {
        if (app.preview || !sectionCount || document.querySelector(".dialog-mask")) return;
        e.preventDefault(); // 不然這個字會打進搜尋框
        setJumping(true);
      } else if (!mod && !e.altKey) {
        const t = ({ v: "select", c: "card", t: "text", s: "section", m: "node", b: "board", d: "database", g: "table", w: "doc", o: "office" } as const)[e.key.toLowerCase()];
        if (t && !store.readOnly) setTool(t);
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
  }, [store, boardId, items, selection, setSelection, setTool, fitAll, resetZoom, app, editing, sectionCount]);

  // 選取一個心智圖節點時的鍵盤：Tab、Enter 新增，方向鍵移動，直接打字編輯。
  // 用 capture 搶在工具快捷鍵前面
  useEffect(() => {
    const id = selection.size === 1 ? [...selection][0] : null;
    const spot = id ? spots.get(id) : undefined;
    if (!id || !spot || editing || app.focusCard || store.readOnly) return;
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
      : dropHint?.icon === "card" && !dropHint.many && !dropHint.drop && !dropHint.doc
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
  // 複製成圖片時暫時用正常的樣子畫（縮小時的簡化樣子不進圖片）
  const [shooting, setShooting] = useState(false);
  const lod = cam.z < LOD_ZOOM && !shooting;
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
  const docLine = (drag?.kind === "inner" || drag?.kind === "move" ? drag.doc : dropHint?.doc)?.line;
  const docBox = (drag?.kind === "move" ? drag.doc : dropHint?.doc)?.office?.box;
  const canvasBox = docBox || dropLine || docLine || drag?.kind === "inner" ? rootRef.current?.getBoundingClientRect() : undefined;
  const single = selection.size === 1 ? [...selection][0] : null;
  /** 尋找：鏡頭移到現在這一個（縮放不變）；在收起來的地方就先展開 */
  const revealHit = (view: EditorView, hit: Hit) => {
    const it = find && items[find.itemId];
    const dom = view.domAtPos(hit.from).node;
    const el = dom instanceof Element ? dom : dom.parentElement;
    if (it?.type === "doc" && el && !el.getClientRects().length) {
      const $p = view.state.doc.resolve(hit.from);
      const ch = $p.index(0);
      let sub = -1;
      const rel = hit.from - $p.start(1);
      view.state.doc.child(ch).forEach((n, o) => void (n.type.name === "heading" && n.attrs.level === 2 && o < rel && sub++));
      const k = Docs.chapterKeys(store, it.docId)[ch];
      const open = [k?.key, sub >= 0 ? k?.subs[sub] : undefined].filter((x): x is string => !!x);
      if (open.length && !store.readOnly) {
        Docs.setFolds(store, it.docId, open, false);
        requestAnimationFrame(() => requestAnimationFrame(() => app.canvas.current?.reveal(view.coordsAtPos(hit.from))));
      }
      return;
    }
    app.canvas.current?.reveal(view.coordsAtPos(hit.from));
  };
  const drawn = drag?.kind === "draw" ? drawnRect(drag.start, drag.now) : null;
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
      <g key={ed.id} data-id={ed.id} className={`edge c-${ed.color}${sel ? " selected" : ""}${aiGlow.has(ed.id) ? " ai-glow" : ""}`}>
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
            if (!store.readOnly) setEditing(ed.id);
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

  const sending = drag?.kind === "move" && drag.send ? drag : null;

  const cursor = drag?.kind === "pan" ? "grabbing" : space ? "grab" : tool !== "select" ? "crosshair" : "default";

  return (
    <div
      ref={rootRef}
      className={`canvas${fitted ? "" : " unfitted"}${sending ? (sending.copy ? " sending copy" : " sending") : ""}`}
      style={{ cursor }}
      onPointerDown={onBackgroundDown}
      onScroll={(e) => {
        // 打字打到畫面外，瀏覽器會把畫布整個捲走：改成移動鏡頭，游標一樣留在畫面裡
        const el = e.currentTarget;
        const { scrollLeft: dx, scrollTop: dy } = el;
        if (e.target !== el || (!dx && !dy)) return;
        el.scrollTo(0, 0);
        setCam((c) => ({ ...c, x: c.x - dx, y: c.y - dy }));
      }}
      onMouseDown={(e) => {
        // 剛放好的物件正在等著打字，不要讓滑鼠按下把焦點搶走
        if (placed.current) e.preventDefault();
        placed.current = false;
      }}
      onPointerMoveCapture={(e) => {
        lastPtr.current = { clientX: e.clientX, clientY: e.clientY };
        if (!sync) return;
        const p = worldPoint(e);
        sync.setPresence({ ptr: { x: Math.round(p.x), y: Math.round(p.y) } });
      }}
      onPointerLeave={() => {
        lastPtr.current = null;
        sync?.setPresence({ ptr: null });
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
      <GridBackground cam={cam} />
      {find && items[find.itemId] && (
        <FindBar
          className="board-find"
          target={() => viewIn(rootRef.current?.querySelector(`[data-doc="${find.itemId}"]`))}
          seed={find.seed}
          replace={find.replace}
          nonce={find.n}
          reveal={revealHit}
          onClose={() => setFind(null)}
        />
      )}
      <div className="world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`, "--z": cam.z } as React.CSSProperties}>
        <svg className="edges">
          {[...spots].map(([id, spot]) => {
            if (!spot.depth || (drag?.kind === "move" && drag.moved && drag.detach === id)) return null;
            const d = mindLine(id);
            return d && <path key={id} data-id={id} className={`mind-line c-${spot.color}`} style={{ stroke: spot.stroke }} d={d} strokeWidth={spot.depth === 1 ? 2 : 1.5} />;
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
              data-id={ed.id}
              className={`edge-label${selection.has(ed.id) ? " selected" : ""}`}
              style={{ left: mid.x, top: mid.y }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setSelection(new Set([ed.id]));
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (!store.readOnly) setEditing(ed.id);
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
            into={(drag?.kind === "move" && (drag.into === it.id || drag.send?.entry === it.id)) || host.drop?.dbId === it.id}
            autoHeight={it.h === null && !isCollapsed(it) && (it.type === "table" || !(drag?.kind === "resize" && drag.id === it.id))}
            selected={selection.has(it.id)}
            single={single === it.id}
            editing={editing === it.id}
            watched={(it.type === "card" && watched.has(it.cardId)) || (it.type === "doc" && (watched.has(it.docId) || find?.itemId === it.id)) || watched.has(it.id)}
            watchedCells={it.type === "table" ? [...watched].filter((k) => k.startsWith(`${it.id}/`)).join() : undefined}
            flash={flash === it.id}
            page={page?.id === it.id ? `${page.ch}/${page.page}` : undefined}
            doomed={doomed?.id === it.id ? doomed.pages : undefined}
            startAt={startAt?.id === it.id ? startAt.at : null}
            onStartAt={onStartAt}
            onPage={onPage}
            lod={lod}
            anchor={anchorOf(it.id)}
            mind={mindProps(it)}
            mindInto={!!mindDrop && !mindDrop.line && mindDrop.parent === it.id}
            onMindAdd={addMindChild}
            onMindToggle={onToggleMind}
            onNodeDone={onNodeDone}
            dragging={drag?.kind === "move" && drag.moved && (drag.send ? drag.sendable : drag.ids).includes(it.id)}
            onDown={onItemDown}
            onResizeDown={onResizeDown}
            onConnectDown={onConnectDown}
            setEditing={setEditing}
            onMeasure={onMeasure}
            onMore={onMore}
            onDocDouble={onDocDouble}
          />
        ))}
        </DbHostCtx.Provider>
        {drag?.kind === "chapter" && drag.moved && <ChapterDrag drag={drag} item={byId(drag.id)} rectOf={rectOf} page={toPage(snap.docs[(items[drag.id] as DocItem).docId]?.page)} geo={geoOf(drag.id)} />}
        {drag?.kind === "sub" && drag.moved && byId(drag.id)?.type === "doc" && (
          <SubDrag drag={drag} rect={rectOf(byId(drag.id)!)} rows={layoutOf(drag.id)} geo={geoOf(drag.id)} page={toPage(snap.docs[(items[drag.id] as DocItem).docId]?.page)} />
        )}
        {edges.some(overDb) && (
          <svg className="edges" style={{ zIndex: 1e6 }}>
            {edges.filter(overDb).map(drawEdge)}
          </svg>
        )}
      </div>
      {sync && (
        <RemoteLayer
          sync={sync}
          boardId={boardId}
          cam={cam}
          rect={(id) => {
            const it = byId(id);
            return it && rectOf(it);
          }}
        />
      )}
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
      {docLine && canvasBox && <div className="db-line doc-line" style={{ left: docLine.x - canvasBox.left, top: docLine.y - canvasBox.top - (docLine.h ? 0 : 1.5), width: docLine.w, height: docLine.h || 3 }} />}
      {docBox && canvasBox && <div className="doc-drop-box" style={{ left: docBox.x - canvasBox.left, top: docBox.y - canvasBox.top, width: docBox.w, height: docBox.h }} />}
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
      <textarea ref={pasteCatcher} className="paste-catcher" aria-hidden="true" tabIndex={-1} onPaste={onPaste} />
      <div className="canvas-ui" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        {store.readOnly ? null : editing && isOffice(items[editing]) ? <OfficeBar itemId={editing} /> : single && isOffice(items[single]) ? <OfficeBar itemId={single} fallback={<Toolbar />} /> : selection.size > 0 && !innerPicked ? <FloatingBar /> : <Toolbar />}
        <div className="zoom float">
          <Tip label="縮小">
            <button className="icon-btn" onClick={() => zoomAt({ x: viewSize().w / 2, y: viewSize().h / 2 }, (z) => z / 1.25)}>
              <Icon name="minus" />
            </button>
          </Tip>
          <Tip label="回到 100%" shortcut="⌘0">
            <button className="zoom-value" onClick={resetZoom}>
              {Math.round(cam.z * 100)}%
            </button>
          </Tip>
          <Tip label="放大">
            <button className="icon-btn" onClick={() => zoomAt({ x: viewSize().w / 2, y: viewSize().h / 2 }, (z) => z * 1.25)}>
              <Icon name="plus" />
            </button>
          </Tip>
          <span className="sep" />
          <Tip label="縮放到全部" shortcut="⇧1">
            <button className="icon-btn" onClick={fitAll}>
              <Icon name="fit" />
            </button>
          </Tip>
          {sectionCount > 0 && !app.preview && (
            <SectionJump
              open={jumping}
              onOpen={setJumping}
              sections={() => boxes.flatMap((b) => (b.type === "section" ? [{ id: b.id, title: b.title, color: b.color, rect: rectOf(b) }] : []))}
              middle={() => toWorld(cam, { x: viewSize().w / 2, y: viewSize().h / 2 })}
              onPick={jumpTo}
            />
          )}
        </div>
      </div>
      {deck && (
        <Suspense fallback={null}>
          <MakeDeck
            {...deck}
            onClose={() => setDeck(null)}
            onDone={(m) => {
              const at = { x: deck.at.x + boardSize(m).w / 2, y: deck.at.y + 60 };
              setDeck(null);
              const id = placeMedia([m], at)?.[0];
              // 選的東西佔滿畫面時，新的簡報在畫面外
              if (id && deck.at.x * camRef.current.z + camRef.current.x > viewSize().w - 80) showToast(`「${m.name}」放在右邊了`, { label: "過去看", run: () => jumpRef.current(id) });
            }}
          />
        </Suspense>
      )}
      {officePick && (
        <Pop at={officePick} onClose={() => setOfficePick(null)}>
          <OfficePick
            onNew={(kind) => {
              const { at } = officePick;
              setOfficePick(null);
              void newOffice(kind).then((m) => m && setEditing(placeMedia([m], at)?.[0] ?? null));
            }}
            onPick={(m) => {
              setOfficePick(null);
              store.undo.stopCapturing();
              placeMedia([m], officePick.at);
            }}
          />
        </Pop>
      )}
      {dbPick && (
        <Pop at={dbPick} onClose={() => setDbPick(null)}>
          <DbPick
            onNew={(k) => (setDbPick(null), place("database", dbPick.at, k))}
            onLink={(ref) => (setDbPick(null), place("database", dbPick.at, ref))}
          />
        </Pop>
      )}
      {ctx && (ctx.blank || (selection.size > 0 && (!innerPicked || canShoot(selection)))) && (
        <ContextMenu
          x={ctx.x}
          y={ctx.y}
          alignRight={ctx.alignRight}
          onClose={closeCtx}
          items={ctx.items ?? (store.readOnly || innerPicked
            // 檢視者、資料庫裡的卡片：只能複製成圖片
            ? [
                ...(!app.preview && single && items[single]?.type === "doc" ? [{ label: "歷史", icon: "clock" as const, onSelect: () => app.openHistory("doc", (items[single] as DocItem).docId) }] : []),
                { label: "複製成圖片", icon: "image", shortcut: "⇧⌘C", onSelect: copyImage },
              ]
            : itemMenu({
            store,
            boardId,
            picked: [...selection].map((id) => items[id]).filter(Boolean),
            rectOf: (id) => rectOf(items[id] as BoxItem),
            open: app.openFocus,
            showInRefs: (cardId) => {
              app.showRefs();
              app.setOpenCard(cardId);
            },
            enter: (id) => app.openBoard(id),
            rename: (id) => setEditing(id),
            remove: removeSelected,
            deleteCards: () => void deleteForever([...selection]),
            copyCards: (ids) => {
              store.undo.stopCapturing();
              if (A.copyCards(store, ids).length) app.toast("已複製到你的卡片庫");
            },
            wrap: wrapSelected,
            writeUp: Docs.canWriteUp([...selection].map((id) => items[id]).filter((i): i is BoxItem => !!i && isBox(i))) ? writeUp : undefined,
            makeDeck: innerWidth >= 768 && hasCards(deckParts().parts) ? makeDeck : undefined,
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
            copyImage: canShoot(selection) ? copyImage : undefined,
            showInMedia: (id) => app.showMedia(id),
            downloadMedia: (id) => void mediaHub()?.download(id),
            mediaUrl: (id) => store.getSnapshot().media[id]?.url,
            openUrl: (url) => void openExternal(url),
            office: officeMenu(single),
            chapters: single ? chapterFolds(single) : undefined,
            openDoc: (id) => app.openDocFocus(id),
            docHistory: (id) => app.openHistory("doc", id),
            saveDoc: (id) => app.saveTemplate("doc", id),
          }))}
        />
      )}
      {sending && (
        <div className={`send-chip${sending.sendable.length > 1 ? " many" : ""}`} style={{ left: sending.pt.x + 14, top: sending.pt.y + 18 }}>
          <Icon name="card" size={16} />
          <span className="name">{snap.cards[cardIdOf(sending.sendable[0])]?.name || "未命名卡片"}</span>
          <span className="send-mark">
            <Icon name={sending.copy ? "plus" : "jump"} size={14} />
          </span>
          {sending.sendable.length > 1 && <span className="send-count">{sending.sendable.length}</span>}
        </div>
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

/** 拖文件的一章：這一列變淡，藍線是放開後的位置 */
function ChapterDrag({ drag, item, rectOf, page, geo }: { drag: { from: number; to: number }; item: BoxItem | null; rectOf(it: BoxItem): Rect; page: PageSetup; geo: Geo | null }) {
  const g = geo?.rows[drag.from];
  if (!item || !geo || !g) return null;
  const r = rectOf(item);
  const stay = drag.to === drag.from || drag.to === drag.from + 1;
  // 收起來的章只有名稱：淡掉名稱那一行
  const top = g.folded ? g.top - ROW_GAP / 2 : g.top;
  const height = g.folded ? ROW_GAP / 2 : pageBox(page).h;
  return (
    <>
      <div className="chapter-dim" style={{ left: r.x, top: r.y + top, width: r.w, height }} />
      {!stay && <div className="chapter-line" style={{ left: r.x, top: r.y + chapterLineY(geo, drag.to), width: r.w }} />}
    </>
  );
}

/** 子章節可以放的地方，用第幾頁表示：每個子章節前面、最後 */
const subSpots = (row: Row) => [...row.subs, row.pages];
/** 第幾頁前面在畫面上是第幾格（最後一頁後面是格數） */
const spotSlot = (g: Geo["rows"][number] | undefined, page: number) => (!g ? page : page >= g.slotOf.length ? g.slots : g.slotOf[page]);

/** 拖文件的子章節（設計圖 56b）：原本的頁變淡，直的藍線是放開後的位置，拿著的第一頁跟著滑鼠 */
function SubDrag({ drag, rect, rows, geo, page }: { drag: { id: string; ch: number; sub: number; start: Point; now: Point; to: { ch: number; at: number } | null }; rect: Rect; rows: Row[]; geo: Geo | null; page: PageSetup }) {
  const ghost = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 把這個子章節的內容複製到拿著的紙上
    const section = document.querySelectorAll(`[data-doc="${drag.id}"] .doc-body > section`)[drag.ch];
    const el = ghost.current;
    if (!section || !el) return;
    let n = -1;
    el.replaceChildren(...[...section.children].filter((c) => (c.tagName === "H2" && n++, n === drag.sub)).slice(0, 40).map((c) => c.cloneNode(true)));
  }, [drag.id, drag.ch, drag.sub]);
  const { w, h, m, cw, ch } = pageBox(page);
  const row = rows[drag.ch];
  const g = geo?.rows[drag.ch];
  if (!row || !geo || !g) return null;
  /** 第 n 頁前面在畫面上的 x */
  const xOf = (gr: Geo["rows"][number], n: number) => rect.x + slotX(page, spotSlot(gr, n));
  const y = (n: number) => rect.y + (geo.rows[n]?.top ?? 0);
  const from = row.subs[drag.sub];
  const end = row.subs[drag.sub + 1] ?? row.pages;
  const { to } = drag;
  const stay = !to || (to.ch === drag.ch && (to.at === drag.sub || to.at === drag.sub + 1));
  const tg = to ? geo.rows[to.ch] : undefined;
  const width = spotSlot(g, end) - spotSlot(g, from);
  return (
    <>
      <div className="chapter-dim" style={{ left: xOf(g, from), top: y(drag.ch), width: Math.max(1, width) * (w + PAGE_GAP) - PAGE_GAP, height: h }} />
      {to && !stay && rows[to.ch] && tg && (
        <div className="sub-line" style={{ left: xOf(tg, tg.folded ? rows[to.ch].pages : subSpots(rows[to.ch])[to.at]) - PAGE_GAP / 2, top: tg.folded ? y(to.ch) - ROW_GAP / 2 : y(to.ch), height: tg.folded ? ROW_GAP / 2 : h }} />
      )}
      <div
        className="doc-ghost"
        style={{ left: xOf(g, from) + drag.now.x - drag.start.x, top: y(drag.ch) + drag.now.y - drag.start.y, width: w, height: h, "--m": `${m}px` } as React.CSSProperties}
      >
        <div ref={ghost} className="md doc-body" style={{ width: cw, height: ch, overflow: "hidden", boxSizing: "content-box" }} />
      </div>
    </>
  );
}
