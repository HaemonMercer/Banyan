import { lazy, memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useFileDrop } from "../shell/fileDrop";
import { highlightCode, parseCodeBlock } from "../editor/codeHighlight";
import { CodeTools } from "../editor/CodeTools";
import { Editor } from "../editor/Editor";
import {
  CalendarIcon,
  CloseIcon,
  DocIcon,
  BoardIcon,
  DrawIcon,
  SketchIcon,
  FitIcon,
  MinusIcon,
  NoteIcon,
  OpenIcon,
  PencilIcon,
  PlusIcon,
  SectionIcon,
  SendIcon,
  SheetIcon,
  SlidesIcon,
  ImageIcon,
  MindMapIcon,
  TrashIcon,
  WhiteboardIcon,
  DeskIcon,
  QuoteIcon,
  CatalogIcon,
  BrushIcon,
  ArchiveIcon,
  CheckboxIcon,
  GripIcon,
} from "../editor/icons";
import { citeItem, citeLabel, citeReference, citeRemark, citeStamp, remarkTitle, subscribeCites, suggestAnnotations, suggestCites } from "../drawer/citeRef";
import { isAnnotation, type Item } from "../drawer/model";
import { fetchMissingMedia, isStreamUrl, kindOf, mediaName, mediaUrl, saveMedia, streamUrl } from "../editor/media";
import { parseDiagram } from "./draw";
import { loadImages, pngBlob, toSvg } from "./drawExport";
import { copyPng, svgToPng } from "./imageClip";
import { mapSvg } from "./mindmapExport";
import { snapCard, snapItems, snapPng } from "./cardImage";
import { newCardWorkbook, sheetCardSize, sheetPreview, tabularClip } from "./boardSheet";
import { parseWorkbook, patchTable, serializeWorkbook, titleCss, type Workbook } from "../sheet/model";
import { COLORS, COLOR_LABELS, type Color } from "../editor/inline";
import { dayTitle, isDateKey, weekday } from "../journal/journal";
import type { Docs } from "../journal/useJournals";
import { cleanName, openPage, pageKey } from "../pages/pageRef";
import {
  addCard,
  addEdge,
  addCode,
  addDraw,
  addTableCard,
  addTaskCard,
  TASK_W,
  editsInPlace,
  DRAW_H,
  DRAW_W,
  fixedSize,
  addMedia,
  addNote,
  addSection,
  boundsOf,
  CARD_AUTO_MAX_H,
  CARD_MIN_H,
  CARD_MIN_W,
  CARD_W,
  CODE_W,
  DAYBOARD_W,
  ANNOT_W,
  cardRect,
  clipText,
  contains,
  copyItems,
  dangling,
  edgePath,
  findCard,
  fitCamera,
  flipEdge,
  intersects,
  isDocRef,
  isLinkRef,
  MEDIA_MIN,
  moveItems,
  NOTE_W,
  parseBoard,
  parseClip,
  pasteItems,
  readingOrder,
  removeItems,
  sectionAround,
  sectionMembers,
  SECTION_MIN,
  serializeBoard,
  setCardLook,
  toWorld,
  updateCard,
  updateEdge,
  updateSection,
  zoomAt,
  type Board,
  type Camera,
  type Card,
  type CardRef,
  type DocRef,
  type MediaType,
  type Rect,
  type Section,
  withCite,
  withoutCite,
  taskRef,
  cardCites,
  sectionCites,
} from "./board";
import { openItemBoard } from "../drawer/itemBoards";
import { openCatalog, type Catalog, type CatalogHost } from "../journal/catalogs";
import { CatalogPicker } from "../journal/CatalogPicker";
import { TaskGlyph } from "../bujo/TaskGlyph";
import { addTaskRow, clearDoneRows, dropDepths, indentTaskRow, moveTaskRow, removeTaskRow, setTaskRowText, setTaskTitle, taskProgress, taskRows, taskTitle, toggleTaskRow } from "./taskCard";
import { embedUrl, fitMediaSize, mediaFromUrl, resizeKeepRatio } from "./boardMedia";
import { DOCK_KINDS, kindLabel, type DockKind } from "./file";
import { loadCamera, saveCamera } from "./store";
import { MindMapView } from "./MindMapView";
import { CardStyleBar, MindMapStyleBar } from "./MindMapStyle";
import { TableStyleBar, type TablePatch } from "./TableStyleBar";
import {
  addChild,
  addSibling,
  detachTopic,
  findTopic,
  isWithin,
  layoutMap,
  mapBounds,
  mapOutline,
  moveTopic,
  neighbor,
  removeTopic,
  setMapStyle,
  setText,
  setTopicLook,
  siblingAxis,
  toggleCollapse,
  type DropMode,
} from "./mindmap";
import { insertMindMap, insertMindMapAt, mindMapSpot } from "./templates";
import { alignBounds, measureBetween, snapMove, snapResizeGrid, type Guide, type Measure } from "../align/align";
import { AlignOverlay } from "../align/AlignMarks";
import { BoardThumb } from "./BoardThumb";
import { dayCardOf, filterCards, gatherCards, pickFromDay, placeJournalCards, referable, type CardSources } from "../journal/dayBoards";
import { CardsDialog } from "../journal/CardsDialog";
import { DeskMenu } from "./DeskMenu";
import "./board.css";
import { useMenuPosition, usePopoverClose } from "../ui/popover";

/**
 * Excel 與 Draw 的編輯器用到才載入（`Design/Mobile.md` 第 3 步）：白板（包括 Journal 每天的白板）打開時不用先下載它們，
 * 只有表格卡片、編輯圖表時才載入；載入中那張卡片先空著（`Suspense` 只包那一塊，白板其他部分照常）。
 */
const SheetView = lazy(() => import("../sheet/SheetView").then((m) => ({ default: m.SheetView })));
const DrawView = lazy(() => import("./DrawView").then((m) => ({ default: m.DrawView })));

/**
 * Desk 檔案的白板（參考 Heptabase）：發想用，想到什麼就貼上去，不管順序。
 *
 * - 便利貼：連按兩下空白處、按 N、或在畫布上貼上文字／圖片就新增一張，直接打字。
 * - 卡片也可以是頁面或日記，在卡片裡直接編輯；拖標題列搬移，右邊、右下角拉大小。
 * - 選取卡片後「Send to Dock」：照閱讀順序（由上到下、由左到右）接到 Dock 的一份文件後面。
 * - 從卡片四邊的圓點拖到另一張卡片就連起來；連線可以加標籤、反轉方向。
 * - 區段是一個有標題的框，拖動標題時框裡的卡片一起移動。
 * - 媒體卡片：貼上（Ctrl＋V）或從檔案總管拖進來的圖片、GIF、影片，存到 media/；貼上 YouTube／Vimeo 網址是嵌入影片，
 *   .mp4／.webm 網址是影片（`boardMedia.ts`）。照比例改大小；影片、嵌入影片要先選取才能播放（沒選取時點下去是選取、拖曳）。
 * - Ctrl＋C／X／V 複製、剪下、貼上選取的東西，Ctrl＋D 原地複製一份（剪貼簿是 JSON 文字，`copyItems`、`pasteItems`）。
 * - 程式碼卡片：工具列「Code」、右鍵「Add code block here」，或在畫布上貼上 ``` 區塊；語法上色、語言選單、複製
 *   和編輯器的程式碼區塊共用（`src/editor/codeHighlight.ts`、`CodeTools.tsx`）。
 * - 範本只有心智圖（`templates.ts`）。
 * - 心智圖（參考 XMind，`mindmap.ts`、`MindMapView.tsx`）：自動排版；選取主題後 Tab 加子主題、Enter 加同層主題、
 *   Space／F2／連按兩下編輯、Delete 刪除、方向鍵移動、Ctrl＋. 收合；拖主題到別的主題上搬移，拖到空白處變成新的一張圖，
 *   拖中心主題搬整張圖。
 * - 滾輪（觸控板兩指）平移、Ctrl＋滾輪（捏合）縮放、按住空白鍵或滑鼠中鍵拖曳平移；
 *   在空白處拖曳框選，連按兩下新增卡片。
 *
 * 編輯器裡的按鍵（復原、刪除…）照舊交給編輯器；焦點在畫布本身時才是白板的操作。
 */

type Menu =
  | { kind: "card"; id: string; x: number; y: number }
  | { kind: "section"; id: string; x: number; y: number }
  | { kind: "edge"; id: string; x: number; y: number }
  | { kind: "topic"; map: string; topic: string; x: number; y: number }
  | { kind: "canvas"; x: number; y: number; wx: number; wy: number };

type Picker = { x: number; y: number; wx: number; wy: number };

/** 把卡片放到 Desk 檔案的白板：檔案清單、放進去（file 是 null＝新增一個檔案，回傳檔名）、打開檔案 */
export interface DeskTarget {
  files: string[];
  onAdd: (ids: string[], file: string | null) => string;
  onOpenFile: (name: string) => void;
}

/** 送到 Dock 的目標：既有的文件，或新增一份 */
export type SendTarget = { doc: string } | { kind: DockKind } | { tasks: true };

interface Props {
  /** Desk 檔案的名稱（記住畫面位置用） */
  name: string;
  /** 白板的 JSON */
  json: string;
  onWrite: (json: string) => void;
  pages: Docs;
  journals: Docs;
  /** 可以放上白板的頁面名稱（有內容的與被提到的） */
  pageNames: string[];
  now: string;
  onOpen: (ref: CardRef) => void;
  /** 刪除卡片指向的頁面或日記（App 確認），刪了回傳 true，這張白板上指向它的卡片也拿掉 */
  onDeleteRef?: (ref: CardRef) => boolean | Promise<boolean>;
  /** Dock 裡的文件（送到 Dock 的選單用） */
  dock?: { id: string; title: string; kind: DockKind }[];
  /** 把卡片（已照閱讀順序排好）送到 Dock，回傳那份文件的標題；沒有就沒有「Send to Dock」（日記的白板） */
  onSend?: (cards: Card[], to: SendTarget) => string;
  /** 打開 Dock 的某份文件 */
  onOpenDoc?: (id: string | null) => void;
  /** 日記每一天的白板（`journal/dayBoards.ts`）：「某天的白板」卡片的縮圖、卡片挑選器裡的白板 */
  dayBoards?: Docs;
  /** 打開時選取這張卡片並移到畫面中間（Cards 分頁點了某張卡片） */
  focus?: string;
  /** 日記的白板：選取的卡片放到 Desk 檔案的白板（沒有 `onSend` 時，送出按鈕變成「Add to Desk」） */
  desk?: DeskTarget;
  /** 打開這個檔案的 Tasks（送到 Tasks 之後按 Open） */
  onOpenTasks?: () => void;
  /** 別處的東西（文獻區段、某天白板上的卡片）看起來和原本一模一樣，只有選取時才標出來自哪一天（Drawer 條目的白板） */
  quietRefs?: boolean;
  /**
   * 使用者明確刪掉卡片（Delete 鍵、工具列的垃圾桶、右鍵的 Remove）：在接著的 `onWrite` 之前呼叫。
   * 剪下、刪頁面時拿掉指向它的卡片不算（Drawer 條目的白板靠它決定要不要連那天白板上的原本那張一起刪）。
   */
  onDeleteCards?: () => void;
  /**
   * 日記的白板：可以把區段歸到 Catalog（`journal/catalogs.ts`；Insert ▾ → Catalog section、區段右鍵）。
   * 沒有就沒有 Catalog 的選項（Desk 檔案、條目與 Catalog 自己的白板），已經歸到 Catalog 的區段只顯示標籤。
   */
  catalogs?: CatalogHost;
}

const refKey = (r: CardRef) =>
  r.kind === "page"
    ? pageKey(r.name)
    : r.kind === "day"
      ? r.date
      : r.kind === "dayboard"
        ? `board:${r.date}`
        : r.kind === "daycard"
          ? `card:${r.date}:${r.card}`
          : r.kind === "annot"
            ? `annot:${r.name.toLowerCase()}`
            : r.kind === "daysection"
              ? `section:${r.date}:${r.section}`
              : "";

export function Whiteboard(props: Props) {
  const { name, pages, journals, now, json, onWrite } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const markerId = useId().replace(/:/g, "");

  /* ─── 白板內容與復原 ─── */

  const [board, setBoardState] = useState<Board>(() => parseBoard(json));
  const boardRef = useRef(board);
  const lastJson = useRef(json);
  const history = useRef<{ past: Board[]; future: Board[] }>({ past: [], future: [] });
  // 檔案在別處被改了（例如頁面改名、另一個視窗）就採用
  useEffect(() => {
    if (json !== lastJson.current) {
      lastJson.current = json;
      const b = parseBoard(json);
      boardRef.current = b;
      setBoardState(b);
    }
  }, [json]);

  const write = useCallback(
    (next: Board) => {
      boardRef.current = next;
      setBoardState(next);
      const j = serializeBoard(next);
      lastJson.current = j;
      onWrite(j);
    },
    [onWrite],
  );
  /** 改白板；record=false 是拖曳中途（拖曳開始時已經記過復原點）。 */
  const apply = useCallback(
    (next: Board, record = true) => {
      if (next === boardRef.current) return;
      if (record) {
        const h = history.current;
        h.past.push(boardRef.current);
        if (h.past.length > 200) h.past.shift();
        h.future = [];
      }
      write(next);
    },
    [write],
  );
  const checkpoint = () => {
    const h = history.current;
    h.past.push(boardRef.current);
    if (h.past.length > 200) h.past.shift();
    h.future = [];
  };
  const undo = (redo: boolean) => {
    const h = history.current;
    const from = redo ? h.future : h.past;
    const to = redo ? h.past : h.future;
    const b = from.pop();
    if (!b) return;
    to.push(boardRef.current);
    write(b);
  };

  /* ─── 卡片實際高度（高度跟著內容的卡片要量） ─── */

  const [heights, setHeights] = useState<Record<string, number>>({});
  const heightsRef = useRef(heights);
  heightsRef.current = heights;
  const onHeight = useCallback((id: string, h: number) => {
    setHeights((hs) => (Math.abs((hs[id] ?? 0) - h) < 0.5 ? hs : { ...hs, [id]: h }));
  }, []);
  const rectOf = useCallback((c: Card) => cardRect(c, heightsRef.current), []);

  /* ─── 畫面（平移、縮放） ─── */

  const [cam, setCamState] = useState<Camera>(() => loadCamera(name) ?? { x: 80, y: 80, zoom: 1 });
  const camRef = useRef(cam);
  const setCam = useCallback((c: Camera) => {
    camRef.current = c;
    setCamState(c);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => saveCamera(name, cam), 300);
    return () => clearTimeout(t);
  }, [name, cam]);
  const viewport = () => {
    const r = rootRef.current?.getBoundingClientRect();
    return { left: r?.left ?? 0, top: r?.top ?? 0, w: r?.width ?? 800, h: r?.height ?? 600 };
  };
  const screenToWorld = (clientX: number, clientY: number) => {
    const v = viewport();
    return toWorld(camRef.current, clientX - v.left, clientY - v.top);
  };
  const allRects = (b = boardRef.current): Rect[] => [...b.cards.map(rectOf), ...b.sections, ...b.maps.map(mapBounds)];
  const fit = (rects = allRects()) => {
    const v = viewport();
    setCam(fitCamera(boundsOf(rects), v.w, v.h));
  };
  // 第一次開（沒有記住的畫面位置）：把全部內容放進畫面
  useLayoutEffect(() => {
    if (!loadCamera(name)) fit();
  }, []);
  const zoomBy = (factor: number) => {
    const v = viewport();
    setCam(zoomAt(camRef.current, camRef.current.zoom * factor, v.w / 2, v.h / 2));
  };
  /** 把白板上的點捲到畫面中央。 */
  const centerOn = (r: Rect) => {
    const v = viewport();
    const z = camRef.current.zoom;
    setCam({ zoom: z, x: v.w / 2 - (r.x + r.w / 2) * z, y: v.h / 2 - (r.y + Math.min(r.h, 200) / 2) * z });
  };

  // 滾輪：平移；Ctrl＋滾輪（觸控板捏合）：以滑鼠為中心縮放。要 passive: false 才能擋掉頁面捲動。
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest?.(".board-ui, .board-menu, .board-picker")) return;
      const v = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const c = camRef.current;
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
        setCam(zoomAt(c, c.zoom * factor, e.clientX - v.left, e.clientY - v.top));
        return;
      }
      // 卡片內容可以捲就先捲卡片
      const scroller = t.closest?.(".bc-body") as HTMLElement | null;
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 1 && !e.shiftKey) {
        const down = e.deltaY > 0;
        const atEdge = down
          ? scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1
          : scroller.scrollTop <= 0;
        if (!atEdge) return;
      }
      e.preventDefault();
      const k = e.deltaMode === 1 ? 16 : 1;
      const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k;
      const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * k;
      const c = camRef.current;
      setCam({ ...c, x: c.x - dx, y: c.y - dy });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [setCam]);

  // 觸控：兩指捏合縮放＋平移（`.board` 是 touch-action: none，瀏覽器不會自己縮放捲動）；
  // 第二指放下時取消正在進行的拖曳（搬卡片、框選、一指平移），放開後不會跳
  const trackCancel = useRef<(() => void) | null>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let start: { d: number; mx: number; my: number; cam: Camera } | null = null;
    const pair = (e: TouchEvent) => {
      const v = el.getBoundingClientRect();
      const [a, b] = [e.touches[0], e.touches[1]];
      return {
        d: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
        mx: (a.clientX + b.clientX) / 2 - v.left,
        my: (a.clientY + b.clientY) / 2 - v.top,
      };
    };
    const down = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const t = e.target as HTMLElement;
      if (t.closest?.(".board-ui, .board-menu, .board-picker")) return;
      trackCancel.current?.();
      start = { ...pair(e), cam: camRef.current };
    };
    const move = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      const p = pair(e);
      const c = zoomAt(start.cam, start.cam.zoom * (p.d / start.d), start.mx, start.my);
      setCam({ ...c, x: c.x + p.mx - start.mx, y: c.y + p.my - start.my });
    };
    const up = (e: TouchEvent) => {
      if (e.touches.length < 2) start = null;
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", up);
    el.addEventListener("touchcancel", up);
    return () => {
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", up);
    };
  }, [setCam]);

  // 按住空白鍵拖曳平移（在編輯器、輸入框裡打空白不算）
  const [spaceDown, setSpaceDown] = useState(false);
  const spaceRef = useRef(false);
  useEffect(() => {
    const editable = (t: EventTarget | null) =>
      !!(t as HTMLElement)?.closest?.("input, textarea, [contenteditable='true'], [contenteditable='']");
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !e.repeat && !editable(e.target) && e.target === rootRef.current && !topicSelRef.current) {
        e.preventDefault();
        spaceRef.current = true;
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" && spaceRef.current) {
        spaceRef.current = false;
        setSpaceDown(false);
      }
    };
    const blur = () => {
      spaceRef.current = false;
      setSpaceDown(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  /* ─── 選取 ─── */

  /** 心智圖：選取的主題、正在編輯的主題、拖曳中的主題 */
  const [topicSel, setTopicSelState] = useState<{ map: string; topic: string } | null>(null);
  const topicSelRef = useRef<{ map: string; topic: string } | null>(null);
  /** 同一張圖裡所有選取的主題（含 `topicSel`；Ctrl／Shift＋點、框選可以選好幾個） */
  const [topicMany, setTopicManyState] = useState<string[]>([]);
  const topicManyRef = useRef<string[]>([]);
  /** 選一個主題（其他選取的主題取消） */
  const setTopicSel = useCallback((t: { map: string; topic: string } | null) => {
    topicSelRef.current = t;
    setTopicSelState(t);
    topicManyRef.current = t ? [t.topic] : [];
    setTopicManyState(topicManyRef.current);
  }, []);
  /** 選好幾個主題；`main` 是工具列、按鍵操作的那一個（省略或不在裡面就是最後一個） */
  const setTopicPick = useCallback((map: string, topics: string[], main?: string) => {
    const list = [...new Set(topics)];
    const primary = main && list.includes(main) ? main : list[list.length - 1];
    const t = primary ? { map, topic: primary } : null;
    topicSelRef.current = t;
    setTopicSelState(t);
    topicManyRef.current = t ? list : [];
    setTopicManyState(topicManyRef.current);
  }, []);
  type Editing = { map: string; topic: string; text: string; selectAll: boolean };

  const [selected, setSelectedState] = useState<string[]>([]);
  const selRef = useRef<string[]>([]);
  const select = useCallback((ids: string[]) => {
    selRef.current = ids;
    setSelectedState(ids);
  }, []);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  // 白板內容變了，選取裡已經不存在的就拿掉
  useEffect(() => {
    const ids = new Set([...board.cards, ...board.sections, ...board.edges, ...board.maps].map((x) => x.id));
    if (selRef.current.some((id) => !ids.has(id))) select(selRef.current.filter((id) => ids.has(id)));
    const ts = topicSelRef.current;
    if (ts) {
      const m = board.maps.find((x) => x.id === ts.map);
      const alive = m ? topicManyRef.current.filter((id) => findTopic(m, id)) : [];
      if (alive.length !== topicManyRef.current.length) setTopicPick(ts.map, alive, ts.topic);
    }
  }, [board, select, setTopicPick]);

  const [menu, setMenu] = useState<Menu | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  /** 引用 Drawer 文獻的搜尋框（右鍵選單的 Cite from Drawer…）：要加到哪幾張卡片 */
  const [citePick, setCitePick] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  /** 文獻區段的條目搜尋框：section 是要改引用的區段；沒有就是新增一個（at 是畫布座標，沒有＝包住選取的卡片或畫面中央） */
  const [litPick, setLitPick] = useState<{ x: number; y: number; section?: string; at?: { x: number; y: number } } | null>(null);
  /** 選 Catalog（新增 Catalog 區段，或把 section 歸到 Catalog） */
  const [catPick, setCatPick] = useState<{ x: number; y: number; section?: string; at?: { x: number; y: number } } | null>(null);
  const catalogs = props.catalogs;
  const catalogOf = (id: string | undefined): Catalog | null => (id && catalogs?.list.find((c) => c.id === id)) || null;
  /** 這張白板的 Insert 種類（Catalog 區段只有日記的白板有） */
  const inserts = catalogs ? INSERTS : INSERTS.filter((it) => it.id !== "catsection");
  /** Insert ▸ Annotation：挑 Drawer 的標註放到 at（畫布座標）；x、y 是挑選器在畫面上的位置 */
  const [annotPick, setAnnotPick] = useState<{ x: number; y: number; at: { x: number; y: number } } | null>(null);
  // 文獻庫或引用格式改了，卡片下方的引用跟著重畫
  useSyncExternalStore(subscribeCites, citeStamp);
  /** 日記卡片的對話框（J） */
  const [cardsOpen, setCardsOpen] = useState(false);
  const openJournalCards = () => {
    if (!props.dayBoards) return;
    setMenu(null);
    setPicker(null);
    setCardsOpen(true);
  };
  const [box, setBox] = useState<Rect | null>(null);
  const [link, setLink] = useState<{ from: string; x: number; y: number; over: string | null } | null>(null);
  const [editLabel, setEditLabel] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const [dragging, setDragging] = useState(false);

  /* ─── 輔助對齊（和 Draw 共用 src/align）：拖曳、改大小時吸到其他東西的邊、中線或等距，顯示距離；Alt 量距離 ─── */

  const [guides, setGuides] = useState<Guide[]>([]);
  const [measures, setMeasures] = useState<Measure[]>([]);
  const clearAlign = () => {
    setGuides([]);
    setMeasures([]);
  };
  /** 卡片、區段、心智圖的外框 */
  const itemRect = (b: Board, id: string): Rect | null => {
    const c = b.cards.find((x) => x.id === id);
    if (c) return rectOf(c);
    const sec = b.sections.find((x) => x.id === id);
    if (sec) return { x: sec.x, y: sec.y, w: sec.w, h: sec.h };
    const m = b.maps.find((x) => x.id === id);
    return m ? mapBounds(m) : null;
  };
  const itemIds = (b: Board) => [...b.cards.map((c) => c.id), ...b.sections.map((x) => x.id), ...b.maps.map((m) => m.id)];
  const rectsOf = (b: Board, ids: Iterable<string>) => [...ids].map((id) => itemRect(b, id)).filter((r): r is Rect => !!r);
  /** 拖曳時吸附：回傳修正後的位移（Alt 暫時不吸附） */
  const snapDrag = (b: Board, moving: Set<string>, dx: number, dy: number, ev: PointerEvent) => {
    const bb = alignBounds(rectsOf(b, moving));
    if (ev.altKey || !bb) {
      clearAlign();
      return { dx, dy };
    }
    const others = rectsOf(b, itemIds(b).filter((id) => !moving.has(id)));
    const r = snapMove(bb, dx, dy, others, 6 / camRef.current.zoom, null);
    setGuides(r.guides);
    setMeasures(r.measures);
    return r;
  };
  // 選取後按住 Alt：量到滑過的卡片、區段或心智圖
  const [altAt, setAltAt] = useState<{ x: number; y: number } | null>(null);
  const altRef = useRef(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Alt") altRef.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== "Alt") return;
      altRef.current = false;
      setAltAt(null);
    };
    const blur = () => {
      altRef.current = false;
      setAltAt(null);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  /** 「送到 Dock」的選單（位置是畫布內的座標） */
  const [send, setSend] = useState<{ x: number; y: number } | null>(null);
  const [editing, setEditingState] = useState<Editing | null>(null);
  const editRef = useRef<Editing | null>(null);
  const setEditing = useCallback((e: Editing | null) => {
    editRef.current = e;
    setEditingState(e);
  }, []);
  const [mmDrag, setMmDrag] = useState<{
    map: string;
    topic: string;
    x: number;
    y: number;
    text: string;
    drop: { map: string; topic: string; mode: DropMode } | null;
  } | null>(null);
  /** 剛送出：顯示「Sent to …」一下 */
  const [sent, setSent] = useState<{ title: string; doc: string | null; n: number; tasks?: boolean; desk?: boolean } | null>(null);
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(null), 4000);
    return () => clearTimeout(t);
  }, [sent]);
  /** 短暫的提示（複製成圖片） */
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);
  /** 心智圖（選的主題和它底下的主題，中心主題是整張圖）或卡片複製成圖片（PNG；Draw 用匯出的圖，其他卡片拍下畫面） */
  const copyAsImage = (what: { map: string; topics?: string[] } | { card: string } | { items: string[] }) => {
    const b = boardRef.current;
    let make: (() => Promise<Blob>) | null = null;
    let label = "";
    if ("items" in what) {
      // 群選：一張圖裡放選取的卡片、區段（連同裡面的東西）、心智圖，以及兩端都在裡面的連線
      const ids = new Set(what.items);
      const secs = b.sections.filter((x) => ids.has(x.id));
      const inside = (r: Rect) => secs.some((sec) => r.x >= sec.x && r.y >= sec.y && r.x + r.w <= sec.x + sec.w && r.y + r.h <= sec.y + sec.h);
      for (const c of b.cards) if (inside(rectOf(c))) ids.add(c.id);
      for (const m of b.maps) if (inside(mapBounds(m))) ids.add(m.id);
      const edges = new Set(b.edges.filter((ed) => ids.has(ed.from) && ids.has(ed.to)).map((ed) => ed.id));
      const rect = boundsOf(rectsOf(b, ids));
      const world = rootRef.current?.querySelector<HTMLElement>(".board-world");
      if (rect && world) {
        const keep = (el: Element) => {
          const h = el as HTMLElement;
          if (h.dataset.id) return ids.has(h.dataset.id);
          if (h.dataset.mapRoot) return ids.has(h.dataset.mapRoot);
          if (el.classList.contains("board-edges")) return true;
          const edge = h.dataset.edge ?? el.querySelector<HTMLElement>("[data-edge]")?.dataset.edge;
          return !!edge && edges.has(edge);
        };
        const snap = snapItems(world, keep, rect);
        make = () => snapPng(snap);
        label = `${what.items.length} items`;
      }
    } else if ("map" in what) {
      const m = b.maps.find((x) => x.id === what.map);
      if (m) {
        const { svg, w, h } = mapSvg(m, what.topics);
        make = () => svgToPng(svg, w, h);
        const n = what.topics?.length ?? 0;
        label = !n || what.topics!.includes(m.root.id) ? "mind map" : n > 1 ? `${n} topics` : "topic";
      }
    } else {
      const c = b.cards.find((x) => x.id === what.card);
      if (c?.ref.kind === "draw") {
        const d = parseDiagram(c.text ?? "");
        make = () => pngBlob(d);
        label = "diagram";
      } else if (c && canCopyImage(c)) {
        // 其他卡片：拍下畫面上的樣子（要在這裡同步拍，之後才非同步畫成 PNG）
        const el = rootRef.current?.querySelector<HTMLElement>(`.board-card[data-id="${CSS.escape(c.id)}"]`);
        if (el) {
          const snap = snapCard(el);
          make = () => snapPng(snap);
          label = "card";
        }
      }
    }
    if (!make) return;
    copyPng(make).then(
      () => setNotice(`Copied ${label} as image`),
      (err) => setNotice(`Couldn't copy: ${err instanceof Error ? err.message : String(err)}`),
    );
  };

  /** 選取的東西複製成圖片：只有一張卡片或心智圖時用它自己的圖，其他（好幾個、區段）拍成一張 */
  const copySelectionImage = (sel: readonly string[]) => {
    const b = boardRef.current;
    if (sel.length === 1) {
      const c = b.cards.find((x) => x.id === sel[0]);
      if (c && canCopyImage(c)) return copyAsImage({ card: c.id });
      if (b.maps.some((m) => m.id === sel[0])) return copyAsImage({ map: sel[0] });
    }
    const items = sel.filter((id) => b.cards.some((c) => c.id === id) || b.sections.some((x) => x.id === id) || b.maps.some((m) => m.id === id));
    if (items.length) copyAsImage({ items });
  };

  const focusCanvas = () => rootRef.current?.focus({ preventScroll: true });
  /** 白板上的表格：拖它的名稱、握把就是拖這張卡片（像拖一張圖片） */
  const forceGrab = useRef(false);
  const pointerDownRef = useRef<(e: React.PointerEvent) => void>(() => {});
  const grabCard = useCallback((e: React.PointerEvent) => {
    forceGrab.current = true;
    try {
      pointerDownRef.current(e);
    } finally {
      forceGrab.current = false;
    }
  }, []);
  /** 上次拖曳（搬移、拉大小、連線）的時間：剛拖完的兩下點擊不算連按兩下 */
  const draggedAt = useRef(0);

  /* ─── 指標操作（全部從畫布根元素分派） ─── */

  const lastDown = useRef({ x: 0, y: 0 });
  const onPointerDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    lastDown.current = { x: e.clientX, y: e.clientY };
    // 卡片內容交給編輯器；浮動的工具列、選單自己處理（表格的名稱、握把由 grabCard 交過來，照拖卡片處理）
    if (!forceGrab.current && t.closest(".bc-body, .bm-live, .board-ui, .board-menu, .board-picker, input, textarea")) return;
    setMenu(null);
    setPicker(null);
    setSend(null);
    if (editRef.current) endEdit("blur");
    if (!t.closest("[data-topic], [data-fold]") && e.button === 0 && !spaceRef.current && !(e.shiftKey || e.ctrlKey || e.metaKey)) setTopicSel(null);
    const x0 = e.clientX;
    const y0 = e.clientY;

    // 平移：滑鼠中鍵，或按住空白鍵拖曳
    if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
      e.preventDefault();
      const c0 = camRef.current;
      setPanning(true);
      track(
        (ev) => setCam({ ...c0, x: c0.x + ev.clientX - x0, y: c0.y + ev.clientY - y0 }),
        () => setPanning(false),
      );
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    focusCanvas();
    const zoom = camRef.current.zoom;
    const base = boardRef.current;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;

    // 心智圖：收合鈕
    const foldEl = t.closest<HTMLElement>("[data-fold]");
    if (foldEl) {
      apply({ ...base, maps: toggleCollapse(base.maps, foldEl.dataset.map!, foldEl.dataset.fold!) });
      return;
    }
    // 心智圖的主題：點一下選取；拖中心主題搬整張圖，拖其他主題搬到別的主題上（或拉出來變成新的一張圖）
    const topicEl = t.closest<HTMLElement>("[data-topic]");
    if (topicEl) {
      const mapId = topicEl.dataset.map!;
      const tid = topicEl.dataset.topic!;
      const m = base.maps.find((x) => x.id === mapId);
      if (!m) return;
      if (additive) {
        // Ctrl／Shift＋點：加進或拿掉（同一張圖；換一張圖就重新開始）
        select([]);
        const cur = topicSelRef.current?.map === mapId ? topicManyRef.current : [];
        if (cur.includes(tid)) setTopicPick(mapId, cur.filter((x) => x !== tid), topicSelRef.current?.topic);
        else setTopicPick(mapId, [...cur, tid], tid);
        return;
      }
      setTopicSel({ map: mapId, topic: tid });
      if (tid === m.root.id) {
        const keep = selRef.current.includes(mapId);
        if (!keep) select([]);
        const moving = new Set(keep ? selRef.current : [mapId]);
        for (const id of [...moving]) {
          if (base.sections.some((s) => s.id === id)) sectionMembers(base, id, heightsRef.current).forEach((x) => moving.add(x));
        }
        let started = false;
        track(
          (ev) => {
            const dx = (ev.clientX - x0) / zoom;
            const dy = (ev.clientY - y0) / zoom;
            if (!started) {
              if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
              started = true;
              checkpoint();
              setDragging(true);
            }
            const sn = snapDrag(base, moving, dx, dy, ev);
          apply(moveItems(base, moving, sn.dx, sn.dy), false);
          },
          () => {
          setDragging(false);
          clearAlign();
        },
        );
        return;
      }
      select([]);
      const found = findTopic(m, tid);
      let started = false;
      let last: {
        map: string;
        topic: string;
        x: number;
        y: number;
        text: string;
        drop: { map: string; topic: string; mode: DropMode } | null;
      } | null = null;
      track(
        (ev) => {
          if (!started) {
            if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
            started = true;
            setDragging(true);
          }
          const w = screenToWorld(ev.clientX, ev.clientY);
          last = { map: mapId, topic: tid, x: w.x, y: w.y, text: found?.topic.text ?? "", drop: topicDrop(ev.clientX, ev.clientY, mapId, tid) };
          setMmDrag(last);
        },
        (ev) => {
          setDragging(false);
          setMmDrag(null);
          const end = last;
          if (!started || !ev || !end) return;
          const b = boardRef.current;
          if (end.drop) {
            const maps = moveTopic(b.maps, { map: mapId, topic: tid }, end.drop);
            if (maps !== b.maps) {
              apply({ ...b, maps });
              setTopicSel({ map: end.drop.map, topic: tid });
            }
          } else if (!(ev.target as HTMLElement).closest?.(".board-ui, .board-card, .bs-head, [data-topic]")) {
            // 拖到空白處：變成新的一張心智圖
            const r = detachTopic(b.maps, mapId, tid, end.x - 40, end.y - 24);
            if (r.id) {
              apply({ ...b, maps: r.maps });
              setTopicSel({ map: r.id, topic: tid });
            }
          }
        },
      );
      return;
    }

    // 從卡片邊上的圓點拉出連線
    const connect = t.closest<HTMLElement>("[data-connect]");
    if (connect) {
      const from = connect.dataset.connect!;
      const start = screenToWorld(x0, y0);
      setLink({ from, x: start.x, y: start.y, over: null });
      track(
        (ev) => {
          const p = screenToWorld(ev.clientX, ev.clientY);
          const over = cardUnder(ev.clientX, ev.clientY);
          setLink({ from, x: p.x, y: p.y, over: over !== from ? over : null });
        },
        (ev) => {
          setLink(null);
          const to = ev ? cardUnder(ev.clientX, ev.clientY) : null;
          if (!to || to === from) return;
          const res = addEdge(boardRef.current, from, to);
          apply(res.board);
          if (res.id) select([res.id]);
        },
      );
      return;
    }

    // 拉大小：卡片右邊（只改寬）、右下角（寬高）；區段右下角
    const handle = t.closest<HTMLElement>("[data-resize]");
    if (handle) {
      const id = handle.dataset.resize!;
      const mode = handle.dataset.mode ?? "both";
      const card = base.cards.find((c) => c.id === id);
      const sec = base.sections.find((s) => s.id === id);
      const r0 = card ? rectOf(card) : sec;
      if (!r0) return;
      let started = false;
      setDragging(true);
      track(
        (ev) => {
          const dx = (ev.clientX - x0) / zoom;
          const dy = (ev.clientY - y0) / zoom;
          if (!started) {
            if (Math.hypot(dx, dy) < 1) return;
            started = true;
            checkpoint();
          }
          // 右邊（只改寬）或右下角；動的邊吸到其他東西的邊或中線（Alt 暫時不吸附）
          const media = !!card && fixedSize(card.ref);
          const handleDir = card && mode === "width" && !media ? "e" : "se";
          const minW = media ? MEDIA_MIN : card ? CARD_MIN_W : SECTION_MIN;
          const minH = media ? MEDIA_MIN : card ? CARD_MIN_H : SECTION_MIN;
          let next = { ...r0, w: Math.max(minW, r0.w + dx), h: handleDir === "e" ? r0.h : Math.max(minH, r0.h + dy) };
          if (!ev.altKey) {
            const others = rectsOf(base, itemIds(base).filter((x) => x !== id && !(sec && sectionMembers(base, id, heightsRef.current).includes(x))));
            const sr = snapResizeGrid(next, r0, handleDir, others, 6 / zoom, null, Math.min(minW, minH));
            next = { ...sr.rect, w: Math.max(minW, sr.rect.w), h: Math.max(minH, sr.rect.h) };
            setGuides(sr.guides);
            setMeasures(sr.measures);
          } else clearAlign();
          // 媒體卡片照原本的比例
          if (media) next = { ...next, ...resizeKeepRatio(next.w, next.h, r0.h / r0.w) };
          if (card && media) {
            apply(updateCard(base, id, { w: next.w, h: next.h }), false);
          } else if (card) {
            apply(updateCard(base, id, { w: next.w, h: mode === "width" ? card.h : next.h }), false);
          } else if (sec) {
            apply(updateSection(base, id, { w: next.w, h: next.h }), false);
          }
        },
        () => {
          setDragging(false);
          clearAlign();
        },
      );
      return;
    }

    // 搬移：卡片標題列、區段標題
    const cardEl = t.closest<HTMLElement>(".board-card");
    const secEl = t.closest<HTMLElement>(".bs-head");
    const itemId = cardEl?.dataset.id ?? secEl?.dataset.id;
    if (itemId) {
      let ids = selRef.current;
      if (additive) {
        ids = ids.includes(itemId) ? ids.filter((x) => x !== itemId) : [...ids, itemId];
        select(ids);
        if (!ids.includes(itemId)) return;
      } else if (!ids.includes(itemId)) {
        ids = [itemId];
        select(ids);
      }
      // 區段連同裡面的東西一起動
      const moving = new Set(ids.filter((id) => !base.edges.some((x) => x.id === id)));
      for (const id of [...moving]) {
        if (base.sections.some((s) => s.id === id)) sectionMembers(base, id, heightsRef.current).forEach((m) => moving.add(m));
      }
      let started = false;
      track(
        (ev) => {
          const dx = (ev.clientX - x0) / zoom;
          const dy = (ev.clientY - y0) / zoom;
          if (!started) {
            if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
            started = true;
            checkpoint();
            setDragging(true);
          }
          const sn = snapDrag(base, moving, dx, dy, ev);
          apply(moveItems(base, moving, sn.dx, sn.dy), false);
        },
        () => {
          setDragging(false);
          clearAlign();
        },
      );
      return;
    }

    // 連線：點一下選取
    const edgeEl = t.closest<SVGElement | HTMLElement>("[data-edge]");
    if (edgeEl) {
      const id = edgeEl.dataset.edge!;
      select(additive ? (selRef.current.includes(id) ? selRef.current.filter((x) => x !== id) : [...selRef.current, id]) : [id]);
      return;
    }

    // 觸控在空白處：一指拖曳是平移（框選要用滑鼠或觸控筆），點一下取消選取
    if (e.pointerType === "touch" && !additive) {
      const c0 = camRef.current;
      let moved = false;
      track(
        (ev) => {
          if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
          if (!moved) setPanning(true);
          moved = true;
          setCam({ ...c0, x: c0.x + ev.clientX - x0, y: c0.y + ev.clientY - y0 });
        },
        () => {
          setPanning(false);
          if (!moved) {
            select([]);
            if (topicSelRef.current) setTopicSel(null);
          }
        },
      );
      return;
    }

    // 空白處：框選（沒拖曳就是取消選取）
    const keep = additive ? selRef.current : [];
    const ts0 = topicSelRef.current;
    const keepTopics = additive && ts0 ? { map: ts0.map, topics: topicManyRef.current, main: ts0.topic } : null;
    const v = viewport();
    let moved = false;
    track(
      (ev) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        moved = true;
        const sr = {
          x: Math.min(x0, ev.clientX) - v.left,
          y: Math.min(y0, ev.clientY) - v.top,
          w: Math.abs(ev.clientX - x0),
          h: Math.abs(ev.clientY - y0),
        };
        setBox(sr);
        const c = camRef.current;
        const wr = { x: (sr.x - c.x) / c.zoom, y: (sr.y - c.y) / c.zoom, w: sr.w / c.zoom, h: sr.h / c.zoom };
        const b = boardRef.current;
        const hits = [
          ...b.cards.filter((x) => intersects(wr, rectOf(x))).map((x) => x.id),
          ...b.sections.filter((s) => contains(wr, s)).map((s) => s.id),
          ...b.maps.filter((m) => intersects(wr, layoutMap(m).nodes.get(m.root.id)!)).map((m) => m.id),
        ];
        // 沒框到卡片、區段、中心主題，只框到一張圖的主題：選那些主題（Ctrl／Shift 加進原本選的主題）
        const topicHits = hits.length
          ? []
          : b.maps.flatMap((m) => [...layoutMap(m).nodes.values()].filter((n) => intersects(wr, n)).map((n) => ({ map: m.id, topic: n.id })));
        if (!keep.length && new Set(topicHits.map((h) => h.map)).size === 1) {
          const map = topicHits[0].map;
          const prev = keepTopics?.map === map ? keepTopics.topics : [];
          select([]);
          setTopicPick(map, [...prev, ...topicHits.map((h) => h.topic)], keepTopics?.main);
          return;
        }
        if (keepTopics) setTopicPick(keepTopics.map, keepTopics.topics, keepTopics.main);
        else if (topicSelRef.current) setTopicSel(null);
        select([...new Set([...keep, ...hits])]);
      },
      () => {
        setBox(null);
        if (!moved) select(keep);
      },
    );
  };

  /** 拖曳：在 window 上追蹤到放開為止。 */
  const track = (move: (e: PointerEvent) => void, end: (e: PointerEvent | null) => void) => {
    const x0 = lastDown.current.x;
    const y0 = lastDown.current.y;
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) >= 3) moved = true;
      move(ev);
    };
    const up = (ev: PointerEvent) => {
      if (moved) draggedAt.current = Date.now();
      cleanup();
      end(ev.type === "pointercancel" ? null : ev);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        cleanup();
        end(null);
      }
    };
    const cleanup = () => {
      if (trackCancel.current === cancel) trackCancel.current = null;
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", key);
    };
    const cancel = () => {
      cleanup();
      end(null);
    };
    trackCancel.current = cancel;
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key);
  };

  const cardUnder = (x: number, y: number): string | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      const c = (el as HTMLElement).closest?.<HTMLElement>(".board-card");
      if (c && rootRef.current?.contains(c)) return c.dataset.id ?? null;
    }
    return null;
  };

  /** 拖曳主題時，指標下方的主題與放法：上緣（組織圖是左緣）四分之一放前面、另一邊四分之一放後面、中間當子主題。 */
  const topicDrop = (x: number, y: number, mapId: string, tid: string): { map: string; topic: string; mode: DropMode } | null => {
    for (const el of document.elementsFromPoint(x, y)) {
      const tEl = (el as HTMLElement).closest?.<HTMLElement>("[data-topic]");
      if (!tEl || !rootRef.current?.contains(tEl)) continue;
      const map = tEl.dataset.map!;
      const topic = tEl.dataset.topic!;
      const m = boardRef.current.maps.find((q) => q.id === map);
      if (!m || (map === mapId && isWithin(m, topic, tid))) return null;
      const r = tEl.getBoundingClientRect();
      // 組織圖的同層主題左右排：看左右；其他看上下
      const f = siblingAxis(m) === "x" ? (x - r.left) / r.width : (y - r.top) / r.height;
      const isRoot = topic === m.root.id;
      const mode: DropMode = isRoot ? "child" : f < 0.25 ? "before" : f > 0.75 ? "after" : "child";
      return { map, topic, mode };
    }
    return null;
  };

  /* ─── 心智圖的編輯 ─── */

  /** 開始編輯主題；text 省略就是原本的文字（全選），有給就是打字開始編輯（取代原本的文字） */
  const startEdit = (map: string, topic: string, text?: string) => {
    const m = boardRef.current.maps.find((x) => x.id === map);
    const f = m && findTopic(m, topic);
    if (!f) return;
    setTopicSel({ map, topic });
    setEditing({ map, topic, text: text ?? f.topic.text, selectAll: text === undefined });
    reveal(map, topic);
  };
  /** 主題在畫面外（或太靠邊）就把它捲到畫面中央 */
  const reveal = (map: string, topic: string) => {
    const m = boardRef.current.maps.find((x) => x.id === map);
    const node = m && layoutMap(m).nodes.get(topic);
    if (!node) return;
    const v = viewport();
    const c = camRef.current;
    const sx = node.x * c.zoom + c.x;
    const sy = node.y * c.zoom + c.y;
    if (sx < 40 || sy < 60 || sx + (node.w + 120) * c.zoom > v.w - 40 || sy + node.h * c.zoom > v.h - 40) centerOn(node);
  };
  const onDraft = useCallback(
    (text: string) => {
      const e = editRef.current;
      if (e) setEditing({ ...e, text });
    },
    [setEditing],
  );
  const endEdit = (how: "enter" | "tab" | "esc" | "blur") => {
    const e = editRef.current;
    if (!e) return;
    setEditing(null);
    const b = boardRef.current;
    const text = e.text.replace(/\s+$/, "");
    let maps = setText(b.maps, e.map, e.topic, text);
    if (how === "tab") {
      const r = addChild(maps, e.map, e.topic);
      maps = r.maps;
      if (maps !== b.maps) apply({ ...b, maps });
      if (r.id) startEdit(e.map, r.id);
      return;
    }
    if (maps !== b.maps) apply({ ...b, maps });
    if (how !== "blur") focusCanvas();
  };
  const endEditRef = useRef(endEdit);
  endEditRef.current = endEdit;
  const onEditEnd = useCallback((how: "enter" | "tab" | "esc" | "blur") => endEditRef.current(how), []);

  /** 加一個主題並開始編輯 */
  const growTopic = (kind: "child" | "after" | "before") => {
    const ts = topicSelRef.current;
    if (!ts) return;
    const b = boardRef.current;
    const r = kind === "child" ? addChild(b.maps, ts.map, ts.topic) : addSibling(b.maps, ts.map, ts.topic, kind === "before");
    if (!r.id) return;
    apply({ ...b, maps: r.maps });
    startEdit(ts.map, r.id);
  };
  const deleteTopic = () => {
    const ts = topicSelRef.current;
    if (!ts) return;
    const b = boardRef.current;
    const m = b.maps.find((x) => x.id === ts.map);
    const f = m && findTopic(m, ts.topic);
    if (!f || !m) return;
    const many = topicManyRef.current.filter((id) => id !== m.root.id);
    if (topicManyRef.current.length > 1 && many.length) {
      // 好幾個：中心主題不刪（要刪整張圖就只選中心主題）；刪完選第一個還在的父主題
      let maps = b.maps;
      for (const id of many) maps = removeTopic(maps, ts.map, id);
      apply({ ...b, maps });
      const next = maps.find((x) => x.id === ts.map);
      const parent = many.map((id) => findTopic(m, id)?.parent?.id).find((p) => p && next && findTopic(next, p));
      return setTopicSel(parent ? { map: ts.map, topic: parent } : null);
    }
    apply({ ...b, maps: removeTopic(b.maps, ts.map, ts.topic) });
    if (!f.parent) return setTopicSel(null);
    // 選同層的下一個（沒有就上一個，再沒有就父主題）
    const sib = f.parent.children[f.index + 1] ?? f.parent.children[f.index - 1] ?? f.parent;
    setTopicSel({ map: ts.map, topic: sib.id });
  };

  /** 選取主題時的按鍵（XMind）；有處理就回傳 true */
  const topicKey = (e: React.KeyboardEvent): boolean => {
    const ts = topicSelRef.current;
    if (!ts) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    const m = boardRef.current.maps.find((x) => x.id === ts.map);
    if (!m) return false;
    if (e.key === "Tab" && !ctrl) growTopic("child");
    else if (e.key === "Enter" && !ctrl) growTopic(e.shiftKey ? "before" : "after");
    else if (e.key === "Delete" || e.key === "Backspace") deleteTopic();
    else if ((e.key === "F2" || e.code === "Space") && !ctrl) startEdit(ts.map, ts.topic);
    else if (ctrl && (e.key === "." || e.code === "Period")) apply({ ...boardRef.current, maps: toggleCollapse(boardRef.current.maps, ts.map, ts.topic) });
    else if (e.key === "Escape") setTopicSel(null);
    else if (ctrl && !e.altKey && e.key.toLowerCase() === "a") {
      // 整張圖看得到的主題
      const all: string[] = [];
      const walk = (t: typeof m.root) => {
        all.push(t.id);
        if (!t.collapsed) t.children.forEach(walk);
      };
      walk(m.root);
      setTopicPick(ts.map, all, ts.topic);
    }
    else if (!ctrl && !e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      const n = neighbor(m, ts.topic, e.key);
      if (n) {
        setTopicSel({ map: ts.map, topic: n });
        reveal(ts.map, n);
      }
    } else if (!ctrl && !e.altKey && e.key.length === 1) startEdit(ts.map, ts.topic, e.key);
    else return false;
    return true;
  };

  pointerDownRef.current = onPointerDown;

  const onDoubleClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const topicEl = t.closest<HTMLElement>("[data-topic]");
    if (topicEl) {
      if (!t.closest("textarea")) startEdit(topicEl.dataset.map!, topicEl.dataset.topic!);
      return;
    }
    if (t.closest("[data-fold]")) return;
    if (Date.now() - draggedAt.current < 500) return;
    if (t.closest(".bc-body, .bm-live, .board-ui, .board-menu, .board-picker, input, textarea")) return;
    const cardEl = t.closest<HTMLElement>(".board-card");
    if (cardEl) {
      const c = boardRef.current.cards.find((x) => x.id === cardEl.dataset.id);
      if (c && t.closest("[data-resize]")) {
        if (!fixedSize(c.ref)) apply(updateCard(boardRef.current, c.id, { h: null }));
      } else if (c?.ref.kind === "note" || c?.ref.kind === "code" || c?.ref.kind === "task") focusCardEditor(c.id);
      else if (c && editsInPlace(c.ref) && !t.closest("[data-connect]")) setCardEdit(c.id);
      else if (c && isLinkRef(c.ref) && !t.closest("[data-connect]")) props.onOpen(c.ref);
      return;
    }
    const secEl = t.closest<HTMLElement>(".bs-head");
    if (secEl) return setEditTitle(secEl.dataset.id!);
    const edgeEl = t.closest<HTMLElement>("[data-edge]");
    if (edgeEl) return setEditLabel(edgeEl.dataset.edge!);
    // 空白處：貼一張便利貼，直接打字
    const w = screenToWorld(e.clientX, e.clientY);
    newNote(w.x, w.y);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest(".bc-body, .board-ui, .board-menu, .board-picker, input")) return;
    // 白板上的表格：格子的右鍵是 Excel 的選單；名稱、握把上是白板的選單（Edit table…）
    if (t.closest(".bm-live") && !t.closest(".st-name, .st-rowcap, .st-grip, .st-all")) return;
    e.preventDefault();
    setSend(null);
    const v = viewport();
    const x = e.clientX - v.left;
    const y = e.clientY - v.top;
    const topicEl = t.closest<HTMLElement>("[data-topic]");
    if (topicEl) {
      setPicker(null);
      select([]);
      const tm = topicEl.dataset.map!;
      const tt = topicEl.dataset.topic!;
      if (topicSelRef.current?.map === tm && topicManyRef.current.includes(tt)) setTopicPick(tm, topicManyRef.current, tt);
      else setTopicSel({ map: tm, topic: tt });
      setMenu({ kind: "topic", map: topicEl.dataset.map!, topic: topicEl.dataset.topic!, x, y });
      return;
    }
    setTopicSel(null);
    const cardEl = t.closest<HTMLElement>(".board-card");
    const secEl = t.closest<HTMLElement>(".bs-head");
    const edgeEl = t.closest<HTMLElement>("[data-edge]");
    const id = cardEl?.dataset.id ?? secEl?.dataset.id ?? edgeEl?.dataset.edge;
    if (id && !selRef.current.includes(id)) select([id]);
    setPicker(null);
    if (cardEl) setMenu({ kind: "card", id: id!, x, y });
    else if (secEl) setMenu({ kind: "section", id: id!, x, y });
    else if (edgeEl) setMenu({ kind: "edge", id: id!, x, y });
    else {
      const w = screenToWorld(e.clientX, e.clientY);
      setMenu({ kind: "canvas", x, y, wx: w.x, wy: w.y });
    }
  };

  /* ─── 鍵盤（焦點在畫布本身時） ─── */

  const onKeyDown = (e: React.KeyboardEvent) => {
    // 卡片的編輯器（Draw、Excel）開著時，白板的按鍵一律不處理（焦點萬一還在畫布上，打字不能變成刪除卡片、新增便利貼）
    if (cardEdit || e.target !== rootRef.current || e.nativeEvent.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    let handled = true;
    if (topicKey(e)) {
      // 心智圖的主題
    } else if (ctrl && !e.altKey && (k === "z" || k === "y")) undo(k === "y" || e.shiftKey);
    else if (ctrl && e.shiftKey && !e.altKey && k === "c" && selRef.current.length) {
      // 複製成圖片（和 Draw 一樣是 Ctrl＋Shift＋C）：一張卡片、一張心智圖，或群選的全部
      copySelectionImage(selRef.current);
    } else if (ctrl && k === "a") select([...boardRef.current.cards, ...boardRef.current.sections, ...boardRef.current.maps].map((x) => x.id));
    else if (ctrl && !e.altKey && k === "d" && selRef.current.length) {
      const clip = copyItems(boardRef.current, selRef.current, heightsRef.current);
      const res = pasteItems(boardRef.current, clip, 24, 24);
      apply(res.board);
      select(res.ids);
    }
    else if (ctrl && (k === "=" || k === "+")) zoomBy(1.2);
    else if (ctrl && k === "-") zoomBy(1 / 1.2);
    else if (ctrl && k === "0") {
      const v = viewport();
      setCam(zoomAt(camRef.current, 1, v.w / 2, v.h / 2));
    } else if (e.shiftKey && e.code === "Digit1") fit();
    else if (e.key === "Delete" || e.key === "Backspace") {
      if (selRef.current.length) {
        props.onDeleteCards?.();
        apply(removeItems(boardRef.current, selRef.current));
      }
    } else if (e.key === "Escape") {
      select([]);
      setMenu(null);
      setPicker(null);
      setSend(null);
    } else if (!ctrl && !e.altKey && k === "n") {
      const c = viewCenter();
      newNote(c.x, c.y);
    } else if (!ctrl && !e.altKey && k === "j" && props.dayBoards) {
      openJournalCards();
    } else if (e.key === "Enter" && selRef.current.length === 1) {
      const c = boardRef.current.cards.find((x) => x.id === selRef.current[0]);
      if (c?.ref.kind === "sheet") setTableFocus({ id: c.id, n: Date.now() });
      else if (c && editsInPlace(c.ref)) setCardEdit(c.id);
      else if (c) focusCardEditor(c.id);
      else handled = false;
    } else if (e.key.startsWith("Arrow") && selRef.current.length) {
      const step = e.shiftKey ? 40 : 8;
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      apply(moveItems(boardRef.current, selRef.current, dx, dy));
    } else handled = false;
    if (handled) {
      e.preventDefault();
      // 不要再傳到編輯器（掛在 window 上的復原、全選）
      e.stopPropagation();
    }
  };

  const focusCardEditor = (id: string) => {
    const go = () => {
      const card = rootRef.current?.querySelector<HTMLElement>(`.board-card[data-id="${id}"]`);
      // Task 小組件：「Add a task」那一格
      const add = card?.querySelector<HTMLInputElement>("input.tk-add");
      if (add) {
        add.focus({ preventScroll: true });
        return;
      }
      // 程式碼卡片：游標放到最後
      const ta = card?.querySelector<HTMLTextAreaElement>("textarea.code-input");
      if (ta) {
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(ta.value.length, ta.value.length);
        return;
      }
      const rows = card?.querySelectorAll<HTMLElement>(".md-editor .row .content");
      const row = rows && rows.length ? rows[rows.length - 1] : null;
      if (row) {
        row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        row.click();
        return;
      }
      // 空的便利貼：編輯器在「按下＋放開文件下方空白」時新增第一個區塊並開始編輯
      const tail = card?.querySelector<HTMLElement>(".md-editor .tail");
      if (!tail) return;
      const r = tail.getBoundingClientRect();
      const at = { bubbles: true, button: 0, clientX: r.left + 4, clientY: r.top + r.height / 2 };
      tail.dispatchEvent(new PointerEvent("pointerdown", at));
      window.dispatchEvent(new PointerEvent("pointerup", at));
    };
    // 剛新增的卡片要等畫面更新
    requestAnimationFrame(() => requestAnimationFrame(go));
  };

  /* ─── 新增 ─── */

  // Cards 分頁點了某張卡片：選取它、移到畫面中間（等版面量好高度）
  const focusId = props.focus;
  useEffect(() => {
    if (!focusId) return;
    const t = setTimeout(() => {
      const c = boardRef.current.cards.find((x) => x.id === focusId);
      // 也可以是區段（條目白板上的文獻區段卡片打開那天的白板）
      const s = c ? null : boardRef.current.sections.find((x) => x.id === focusId);
      if (!c && !s) return;
      select([focusId]);
      centerOn(c ? rectOf(c) : s!);
    }, 60);
    return () => clearTimeout(t);
  }, [focusId]);

  const place = (ref: CardRef, wx: number, wy: number) => {
    const had = findCard(boardRef.current, ref);
    if (had) {
      select([had.id]);
      centerOn(rectOf(had));
      return;
    }
    let res = addCard(boardRef.current, ref, wx - (ref.kind === "dayboard" ? DAYBOARD_W : ref.kind === "annot" ? ANNOT_W : CARD_W) / 2, wy - 20);
    if (ref.kind === "daycard") {
      const src = dayCardOf(props.dayBoards?.view ?? {}, ref.date, ref.card);
      if (src) res = { ...res, board: updateCard(res.board, res.id, { w: src.w, h: src.h, x: Math.round(wx - src.w / 2) }) };
    }
    apply(res.board);
    select([res.id]);
  };

  const viewCenter = () => {
    const v = viewport();
    return toWorld(camRef.current, v.w / 2, v.h / 2.5);
  };

  /** 在 (wx, wy) 貼一張便利貼（以那一點為中心），然後開始打字。 */
  /** 工具列的 Insert ▾ 選單 */
  const [insertOpen, setInsertOpen] = useState(false);
  const insertRef = useRef<HTMLDivElement>(null);
  usePopoverClose(insertRef, () => setInsertOpen(false), { open: insertOpen });
  /** 在畫布座標 at 新增一種東西（工具列的 Insert 用畫面中央，右鍵選單用按的位置） */
  const insertAt = (kind: InsertKind, at: { x: number; y: number }) => {
    if (kind === "section") newSection({ x: at.x + 320, y: at.y + 200 });
    else if (kind === "litsection") pickLitSection({ x: at.x + 320, y: at.y + 200 });
    else if (kind === "catsection") pickCatSection({ x: at.x + 320, y: at.y + 200 });
    else if (kind === "map") addMindMap({ x: at.x, y: at.y });
    else if (kind === "media") pickMedia(at);
    else if (kind === "code") newCode(at.x, at.y);
    else if (kind === "task") newTask(at.x, at.y);
    else if (kind === "draw") newDraw(at.x, at.y);
    else if (kind === "annot") {
      const cam = camRef.current;
      const v = viewport();
      setAnnotPick({ x: Math.min(Math.max(8, at.x * cam.zoom + cam.x - 180), v.w - 368), y: Math.max(8, at.y * cam.zoom + cam.y - 40), at });
    } else newTable(at.x, at.y);
  };
  /** 正在白板上方編輯的卡片（圖表用 Draw、表格用 Excel） */
  const [cardEdit, setCardEdit] = useState<string | null>(null);

  /** 白板上的表格（`LiveSheetCard`）：活頁簿存在卡片裡，改了寫回卡片（記復原） */
  const onSheetModify = useCallback((id: string, fn: (wb: Workbook) => Workbook) => {
    const x = boardRef.current.cards.find((y) => y.id === id);
    if (x?.ref.kind !== "sheet") return;
    const json = serializeWorkbook(fn(parseWorkbook(x.text)));
    if (json !== x.text) apply(updateCard(boardRef.current, id, { text: json }));
  }, []);
  /** 卡片大小跟著表格（加了列、欄、改了欄寬）；不記復原 */
  const onSheetSize = useCallback((id: string, w: number, h: number) => {
    const x = boardRef.current.cards.find((y) => y.id === id);
    if (!x || (Math.abs(x.w - w) < 1 && Math.abs((x.h ?? 0) - h) < 1)) return;
    apply(updateCard(boardRef.current, id, { w, h }), false);
  }, []);
  /** 在表格裡按 Esc：回到白板、選取這張卡片 */
  const onSheetExit = useCallback((id: string) => {
    select([id]);
    focusCanvas();
  }, []);
  /** 這張表格卡片選取第一格並拿到焦點（新增的表格、選取時按 Enter）；n 每次都換新的 */
  const [tableFocus, setTableFocus] = useState<{ id: string; n: number } | null>(null);
  /** 在 (wx, wy) 放一張空白的圖表卡片（以那一點為中心），直接打開編輯器。 */
  const newDraw = (wx: number, wy: number) => {
    const res = addDraw(boardRef.current, wx - DRAW_W / 2, wy - DRAW_H / 2);
    apply(res.board);
    select([res.id]);
    setCardEdit(res.id);
    return res.id;
  };

  /** 在 (wx, wy) 放一張表格卡片（以那一點為中心）；grid 是貼上的格子。edit：直接打開 Excel 編輯。 */
  const newTable = (wx: number, wy: number, grid?: string[][], edit = true) => {
    const json = newCardWorkbook(grid);
    const size = sheetCardSize(json);
    // 表格只存在白板上（活頁簿存在卡片裡），不放進 Dock
    const res = addTableCard(boardRef.current, wx - size.w / 2, wy - size.h / 2, json, size.w, size.h);
    apply(res.board);
    select([res.id]);
    // 新的表格直接在白板上打第一格（完整的 Excel 用卡片上的 Excel）
    if (edit) setTableFocus({ id: res.id, n: Date.now() });
    return res.id;
  };

  /** 在 (wx, wy) 放一張程式碼卡片（以那一點為中心），然後開始打字。 */
  const newCode = (wx: number, wy: number, code = "", lang = "", edit = true) => {
    const res = addCode(boardRef.current, wx - CODE_W / 2, wy - 24, code, lang);
    apply(res.board);
    select([res.id]);
    if (edit) focusCardEditor(res.id);
    return res.id;
  };
  const onCodeLang = useCallback(
    (id: string, lang: string) => {
      const c = boardRef.current.cards.find((x) => x.id === id);
      if (c?.ref.kind === "code" && c.ref.lang !== lang) apply(updateCard(boardRef.current, id, { ref: { kind: "code", lang } }));
    },
    [apply],
  );

  /** 在 (wx, wy) 放一張 Task 小組件（以那一點為中心），然後開始打第一項。 */
  const newTask = (wx: number, wy: number) => {
    const res = addTaskCard(boardRef.current, wx - TASK_W / 2, wy - 24);
    apply(res.board);
    select([res.id]);
    focusCardEditor(res.id);
    return res.id;
  };

  const newNote = (wx: number, wy: number, text = "", edit = true) => {
    const res = addNote(boardRef.current, wx - NOTE_W / 2, wy - 24, text);
    apply(res.board);
    select([res.id]);
    if (edit) focusCardEditor(res.id);
    return res.id;
  };

  // 某天白板上的卡片（`daycard`）：便利貼、程式碼在這裡改，就是改那天白板上的那張
  const dayBoardsRef = useRef(props.dayBoards);
  dayBoardsRef.current = props.dayBoards;
  const onOpenRef = useRef(props.onOpen);
  onOpenRef.current = props.onOpen;
  const editDayCard = useCallback((id: string, patch: (c: Card) => Partial<Omit<Card, "id">> | null) => {
    const ref = boardRef.current.cards.find((x) => x.id === id)?.ref;
    const docs = dayBoardsRef.current;
    if (ref?.kind !== "daycard" || !docs) return;
    docs.modify(ref.date, (j) => {
      const b = parseBoard(j || "{}");
      const c = b.cards.find((x) => x.id === ref.card);
      const p = c && patch(c);
      return c && p ? serializeBoard(updateCard(b, c.id, p)) : j;
    });
  }, []);
  /** 改卡片的引用；某天白板上的卡片（`daycard`）改的是那天白板上的那張 */
  const editCites = (ids: string[], fn: (c: Card) => string[] | undefined) => {
    let next = boardRef.current;
    for (const id of ids) {
      const c = next.cards.find((x) => x.id === id);
      if (!c) continue;
      if (c.ref.kind === "daycard") editDayCard(id, (src) => (sameCites(fn(src), src.cites) ? null : { cites: fn(src) }));
      else if (!sameCites(fn(c), c.cites)) next = updateCard(next, id, { cites: fn(c) });
    }
    if (next !== boardRef.current) apply(next);
  };
  /** 畫面上這張卡片的引用（`daycard` 是那天白板上那張的） */
  const citesOf = (c: Card): string[] => {
    if (c.ref.kind !== "daycard") return c.cites ?? [];
    return dayCardOf(props.dayBoards?.view ?? {}, c.ref.date, c.ref.card)?.cites ?? [];
  };
  const onDayText = useCallback((id: string, text: string) => editDayCard(id, (c) => (c.text === text ? null : { text })), [editDayCard]);
  /** 封存／取消封存 Task 小組件（`daycard` 改的是那天白板上的那張） */
  const onDayArchive = useCallback(
    (id: string, archived: boolean) => editDayCard(id, (c) => (c.ref.kind === "task" && !!c.ref.archived !== archived ? { ref: taskRef(archived) } : null)),
    [editDayCard],
  );
  const onTaskArchive = useCallback(
    (id: string, archived: boolean) => {
      const c = boardRef.current.cards.find((x) => x.id === id);
      if (c?.ref.kind === "task" && !!c.ref.archived !== archived) apply(updateCard(boardRef.current, id, { ref: taskRef(archived) }));
    },
    [apply],
  );
  const onDayLang = useCallback(
    (id: string, lang: string) => editDayCard(id, (c) => (c.ref.kind === "code" && c.ref.lang !== lang ? { ref: { kind: "code", lang } } : null)),
    [editDayCard],
  );
  const onDayOpen = useCallback((id: string) => {
    const ref = boardRef.current.cards.find((x) => x.id === id)?.ref;
    if (ref) onOpenRef.current(ref);
  }, []);
  const onNoteText = useCallback(
    (id: string, text: string) => {
      const c = boardRef.current.cards.find((x) => x.id === id);
      if (c && c.text !== text) apply(updateCard(boardRef.current, id, { text }), false);
    },
    [apply],
  );

  /**
   * 在畫布上貼上（焦點在畫布本身），放在滑鼠最後的位置：白板內容（Ctrl＋C 複製的）照原樣貼上；
   * 圖片、GIF、影片檔變成媒體卡片；YouTube／Vimeo、影片、圖片網址也是媒體卡片；其他文字是一張便利貼。
   */
  const onPaste = async (e: React.ClipboardEvent) => {
    if (cardEdit || e.target !== rootRef.current) return;
    const files = [...e.clipboardData.files].filter((f) => kindOf(f.name, f.type));
    const text = e.clipboardData.getData("text/plain");
    if (!files.length && !text.trim()) return;
    e.preventDefault();
    const at = lastPointer.current ?? viewCenter();
    const clip = files.length ? null : parseClip(text);
    if (clip) return pasteClip(clip, at);
    if (files.length) return addFiles(files, at);
    // 整段是 ``` 區塊：程式碼卡片
    const fenced = /^\s*(```|~~~)/.test(text) ? parseCodeBlock(text.replace(/\r\n?/g, "\n").trim()) : null;
    if (fenced) {
      newCode(at.x, at.y, fenced.code, fenced.lang, false);
      return focusCanvas();
    }
    const url = mediaFromUrl(text);
    if (url) return addMediaItems([url], at);
    // 從 Excel、Google 試算表複製的格子（每列有 Tab、欄數一樣）：表格卡片
    const grid = tabularClip(text);
    if (grid) {
      newTable(at.x, at.y, grid, false);
      return focusCanvas();
    }
    newNote(at.x, at.y, text.replace(/\r\n?/g, "\n").trim(), false);
    focusCanvas();
  };
  const lastPointer = useRef<{ x: number; y: number } | null>(null);

  /* ─── 複製、貼上白板內容 ─── */

  /** Ctrl＋C／X：焦點在畫布本身時，用瀏覽器的 copy／cut 事件寫進剪貼簿（不需要剪貼簿權限） */
  const onCopy = (e: React.ClipboardEvent, cut: boolean) => {
    if (cardEdit || e.target !== rootRef.current || !selRef.current.length) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", clipText(copyItems(boardRef.current, selRef.current, heightsRef.current)));
    // 剪下不算刪掉（不呼叫 onDeleteCards：條目的白板上剪下貼上是搬動，不能連那天的原本那張一起刪）
    if (cut) apply(removeItems(boardRef.current, selRef.current));
  };
  /** 貼上複製的內容：整體的中心放在 at */
  const pasteClip = (clip: Board, at: { x: number; y: number }) => {
    const r = boundsOf([...clip.cards.map(rectOf), ...clip.sections, ...clip.maps.map(mapBounds)]);
    const dx = r ? at.x - (r.x + r.w / 2) : 0;
    const dy = r ? at.y - (r.y + r.h / 2) : 0;
    const res = pasteItems(boardRef.current, clip, dx, dy);
    apply(res.board);
    select(res.ids);
    focusCanvas();
  };

  /* ─── 媒體卡片 ─── */

  /** 放好幾張媒體卡片：第一張的中心在 at，其他往右排；先量原始大小，一次記一個復原點。 */
  const addMediaItems = async (items: { src: string; type: MediaType }[], at: { x: number; y: number }) => {
    if (!items.length) return;
    const sizes = await Promise.all(items.map((it) => measureMedia(it.src, it.type)));
    let b = boardRef.current;
    const ids: string[] = [];
    let x = at.x - sizes[0].w / 2;
    items.forEach((it, i) => {
      const { w, h } = sizes[i];
      const res = addMedia(b, it.src, it.type, x, at.y - h / 2, w, h);
      b = res.board;
      ids.push(res.id);
      x += w + 24;
    });
    apply(b);
    select(ids);
    focusCanvas();
  };
  /** 檔案（貼上、選擇檔案）存到 media/ 再放上白板 */
  const addFiles = async (files: File[], at: { x: number; y: number }) => {
    const items: { src: string; type: MediaType }[] = [];
    for (const f of files) {
      const kind = kindOf(f.name, f.type);
      if (!kind) continue;
      try {
        items.push({ src: await saveMedia(f), type: kind });
      } catch (err) {
        console.error("Couldn't add the file", f.name, err);
      }
    }
    await addMediaItems(items, at);
  };
  /** 選擇圖片或影片檔（工具列、右鍵選單） */
  const pickMedia = (at: { x: number; y: number }) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,video/*";
    input.multiple = true;
    input.onchange = () => void addFiles([...(input.files ?? [])], at);
    input.click();
  };
  /** 從檔案總管拖進來的檔案（`useFileDrop`，桌面版、網頁版一樣）；放在卡片的編輯器上的交給編輯器 */
  useFileDrop(async (files, x, y) => {
    const hit = document.elementFromPoint(x, y);
    if (!hit || !rootRef.current?.contains(hit) || hit.closest(".bc-body, .board-ui, .board-menu, .board-picker")) return;
    const items: { src: string; type: MediaType }[] = [];
    for (const f of files) {
      const kind = kindOf(f.name, f.type);
      if (!kind) continue;
      try {
        items.push({ src: await f.save(), type: kind });
      } catch (err) {
        console.error("Couldn't import the file", f.name, err);
      }
    }
    await addMediaItems(items, screenToWorld(x, y));
  });

  /* ─── 送到 Dock ─── */

  /** 要送到 Dock 的卡片：選取的卡片，加上選取的心智圖（或選了主題的那一張），心智圖寫成大綱 */
  const selectedCards = () => {
    const b = boardRef.current;
    const mapIds = new Set(selRef.current);
    if (topicSelRef.current) mapIds.add(topicSelRef.current.map);
    const maps: Card[] = b.maps
      .filter((m) => mapIds.has(m.id))
      .map((m) => {
        const r = mapBounds(m);
        return { id: m.id, ref: { kind: "note" }, x: r.x, y: r.y, w: r.w, h: r.h, color: null, text: mapOutline(m) };
      });
    return readingOrder([...b.cards.filter((c) => selRef.current.includes(c.id)), ...maps], heightsRef.current);
  };
  /** 選取的卡片放到 Desk 檔案的白板（日記的白板） */
  const addToDesk = (file: string | null) => {
    setSend(null);
    const ids = boardRef.current.cards.filter((c) => selRef.current.includes(c.id)).map((c) => c.id);
    if (!ids.length || !props.desk) return;
    const title = props.desk.onAdd(ids, file);
    setSent({ title, doc: null, n: ids.length, desk: true });
    focusCanvas();
  };
  const sendTo = (to: SendTarget) => {
    setSend(null);
    const cards = selectedCards();
    if (!cards.length) return;
    if (!props.onSend) return;
    // 文獻區段裡的卡片：區段的引用也算這張卡片的（送到 Dock 寫成 [[@…]]）
    const filed = sectionCites(boardRef.current, heightsRef.current);
    const title = props.onSend(
      cards.map((c) => (filed.has(c.id) ? { ...c, cites: cardCites(c, filed) } : c)),
      to,
    );
    setSent({ title, doc: "doc" in to ? to.doc : null, n: cards.length, tasks: "tasks" in to });
    focusCanvas();
  };

  const newSection = (at?: { x: number; y: number }, cite?: string, catalog?: Catalog) => {
    const b = boardRef.current;
    const picked = b.cards.filter((c) => selRef.current.includes(c.id)).map(rectOf);
    const c = at ?? viewCenter();
    const r = sectionAround(picked) ?? { x: c.x - 320, y: c.y - 200, w: 640, h: 400 };
    // 文獻區段：標題先用條目的標題（之後可以改），區段裡的卡片都算引用它；Catalog 區段的標題先用 Catalog 的名稱
    const item = cite ? citeItem(`@${cite}`) : null;
    const t = item?.title.trim().replace(/\s+/g, " ") || "Untitled";
    const res = addSection(b, r, item ? (t.length > 80 ? t.slice(0, 79) + "…" : t) : catalog ? catalog.name : "Section");
    apply(cite ? updateSection(res.board, res.id, { cite }) : catalog ? updateSection(res.board, res.id, { catalog: catalog.id }) : res.board);
    select([res.id]);
    if (!cite && !catalog) setEditTitle(res.id);
  };
  /** 新增 Catalog 區段：先選 Catalog（和 `pickLitSection` 一樣，at 是新區段的中心） */
  const pickCatSection = (at?: { x: number; y: number }) => {
    const cam = camRef.current;
    const v = viewport();
    const p = at ? { x: (at.x - 320) * cam.zoom + cam.x, y: (at.y - 200) * cam.zoom + cam.y } : { x: v.w / 2 - 170, y: 80 };
    setCatPick({ x: Math.min(Math.max(8, p.x), v.w - 348), y: Math.max(8, p.y), at });
  };
  /** 選好 Catalog（id）或新增一個（name）：放新的區段，或把那個區段歸過去 */
  const pickedCatalog = (pick: { x: number; y: number; section?: string; at?: { x: number; y: number } }, chosen: { id: string } | { name: string }) => {
    if (!catalogs) return;
    const cat: Catalog = "id" in chosen ? (catalogOf(chosen.id) ?? { id: chosen.id, name: "" }) : { id: catalogs.create(chosen.name), name: chosen.name };
    if (pick.section) apply(updateSection(boardRef.current, pick.section, { catalog: cat.id }));
    else newSection(pick.at, undefined, cat);
  };
  /**
   * 新增文獻區段：先選 Drawer 的條目。at 是新區段的中心（畫布座標，和 `newSection` 一樣；沒有＝包住選取的卡片或畫面中央），
   * 搜尋框開在那附近（沒有 at 就開在畫面上方）。
   */
  const pickLitSection = (at?: { x: number; y: number }) => {
    const cam = camRef.current;
    const v = viewport();
    const p = at ? { x: (at.x - 320) * cam.zoom + cam.x, y: (at.y - 200) * cam.zoom + cam.y } : { x: v.w / 2 - 180, y: 80 };
    setLitPick({ x: Math.min(Math.max(8, p.x), v.w - 368), y: Math.max(8, p.y), at });
  };

  /** 放一張心智圖（at：左上角；null＝畫面中央，或既有內容的右邊），選取它並讓畫面對準它。 */
  const addMindMap = (at: { x: number; y: number } | null) => {
    const b = boardRef.current;
    const c = viewCenter();
    const spot = mindMapSpot(b, c.x, c.y, heightsRef.current);
    const res = at ? insertMindMapAt(b, at.x, at.y) : insertMindMap(b, spot.x, spot.y);
    apply(res.board);
    select(res.ids);
    fit([res.bounds]);
    focusCanvas();
  };

  const removeSelected = () => {
    props.onDeleteCards?.();
    apply(removeItems(boardRef.current, selRef.current));
  };

  /* ─── 畫面 ─── */

  // 卡片裡的編輯器有焦點時，下方是編輯器自己的格式列：卡片樣式列先藏起來（"live"＝白板上的表格，下方是格子的樣式列）
  const [cardFocus, setCardFocus] = useState<"body" | "live" | null>(null);
  const empty = !board.cards.length && !board.sections.length && !board.maps.length;
  /** 選取的卡片與區段（下方的樣式列用） */
  const selectedCardList = useMemo(
    () => board.cards.filter((c) => selectedSet.has(c.id) && !fixedSize(c.ref) && c.ref.kind !== "code" && c.ref.kind !== "daycard" && c.ref.kind !== "daysection"),
    [board.cards, selectedSet],
  );
  const selectedSectionList = useMemo(() => board.sections.filter((s) => selectedSet.has(s.id)), [board.sections, selectedSet]);
  const styledList = useMemo(() => [...selectedCardList, ...selectedSectionList], [selectedCardList, selectedSectionList]);
  /** 選取的表格卡片（下方的表格樣式列用） */
  const selectedTables = useMemo(
    () => board.cards.filter((c) => selectedSet.has(c.id) && c.ref.kind === "sheet"),
    [board.cards, selectedSet],
  );
  /** 第一張表格卡片的第一個表格：樣式列顯示它目前的樣式 */
  const firstTable = useMemo(() => {
    const c = selectedTables[0];
    if (c?.ref.kind !== "sheet") return null;
    return parseWorkbook(c.text).sheets[0]?.tables[0] ?? null;
  }, [selectedTables]);
  /** 表格樣式列：改所有選取的表格卡片裡的每一個表格 */
  const onTablePatch = (patch: TablePatch) => {
    for (const c of selectedTables)
      onSheetModify(c.id, (wb) => wb.sheets.flatMap((x) => x.tables).reduce((w, t) => patchTable(w, t.id, patch), wb));
  };
  const tableBar = !topicSel && !styledList.length && !!firstTable && !cardFocus;
  const styleBar = !!topicSel || (styledList.length > 0 && !cardFocus) || tableBar || cardFocus === "live";
  const world = `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})`;
  const altMeasures = (() => {
    if (!altAt || dragging || !selected.length) return [];
    const box = alignBounds(rectsOf(board, selected));
    if (!box) return [];
    // 滑過的東西：卡片、心智圖優先，再來是區段（最小的那個）
    const inside = (r: Rect) => altAt.x >= r.x && altAt.x <= r.x + r.w && altAt.y >= r.y && altAt.y <= r.y + r.h;
    const hits = itemIds(board)
      .filter((id) => !selectedSet.has(id))
      .map((id) => itemRect(board, id))
      .filter((r): r is Rect => !!r && inside(r))
      .sort((a, b) => a.w * a.h - b.w * b.h);
    return hits.length ? measureBetween(box, hits[0]) : [];
  })();
  const grid = 24 * cam.zoom;
  const cardById = useMemo(() => new Map(board.cards.map((c) => [c.id, c])), [board.cards]);
  const onBoard = useMemo(() => new Set(board.cards.map((c) => refKey(c.ref))), [board.cards]);

  /**
   * React 的事件會從 portal（`CardEditor`、選單）沿著元件樹傳到白板，但 DOM 上不在白板裡：這些不處理。
   * 不在 CardEditor 用 stopPropagation 擋：那會連原生事件一起擋住，Draw／Excel 掛在 window 上的
   * pointerup、keydown（拖曳結束、空白鍵平移、Esc 關選單）就收不到了。
   */
  const own = <E extends React.SyntheticEvent>(fn: (e: E) => void) => (e: E) => {
    if (rootRef.current?.contains(e.target as Node)) fn(e);
  };

  return (
    <div
      ref={rootRef}
      className={`board no-box${spaceDown || panning ? " panning" : ""}${panning ? " grabbing" : ""}${dragging || link ? " dragging" : ""}${styleBar ? " has-mm-bar" : ""}`}
      tabIndex={0}
      onPointerDown={own(onPointerDown)}
      onDoubleClick={own(onDoubleClick)}
      onContextMenu={own(onContextMenu)}
      onKeyDown={own(onKeyDown)}
      onPaste={own(onPaste)}
      onCopy={own((e: React.ClipboardEvent) => onCopy(e, false))}
      onCut={own((e: React.ClipboardEvent) => onCopy(e, true))}
      onFocus={own((e: React.FocusEvent) => {
        const t = e.target as HTMLElement;
        setCardFocus(t.closest?.(".bc-body") ? "body" : t.closest?.(".bm-live, .sv-cellbar") ? "live" : null);
      })}
      onBlur={own((e: React.FocusEvent) => {
        if (!(e.relatedTarget as HTMLElement | null)?.closest?.(".bc-body, .bm-live, .sv-cellbar")) setCardFocus(null);
      })}
      // 畫布是 overflow: hidden，聚焦到主題的文字框時瀏覽器會把它捲過去；一律捲回來（畫面位置只由 cam 決定）
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollLeft || el.scrollTop) {
          el.scrollLeft = 0;
          el.scrollTop = 0;
        }
      }}
      onPointerMove={(e) => {
        if (e.target === rootRef.current) lastPointer.current = screenToWorld(e.clientX, e.clientY);
        if (altRef.current || e.altKey) setAltAt(screenToWorld(e.clientX, e.clientY));
        else if (altAt) setAltAt(null);
      }}
      style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${cam.x}px ${cam.y}px` }}
    >
      <div className="board-world" style={{ transform: world }}>
        <AlignOverlay guides={guides} measures={[...measures, ...altMeasures]} zoom={cam.zoom} />
        {board.sections.map((s) => (
          <SectionBox
            key={s.id}
            section={s}
            cite={(s.cite && citeItem(`@${s.cite}`)) || null}
            catalog={s.catalog ? (catalogOf(s.catalog)?.name ?? (catalogs?.ready ? null : "")) : undefined}
            selected={selectedSet.has(s.id)}
            editing={editTitle === s.id}
            onRename={(title) => {
              setEditTitle(null);
              if (title !== null && title !== s.title) apply(updateSection(boardRef.current, s.id, { title: title || "Section" }));
              focusCanvas();
            }}
          />
        ))}
        <svg className="board-edges" width="1" height="1">
          <defs>
            <marker id={`${markerId}-a`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" className="edge-arrow" />
            </marker>
            <marker id={`${markerId}-s`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" className="edge-arrow on" />
            </marker>
          </defs>
          {board.edges.map((ed) => {
            const a = cardById.get(ed.from);
            const b = cardById.get(ed.to);
            if (!a || !b) return null;
            const { d } = edgePath(cardRect(a, heights), cardRect(b, heights));
            const on = selectedSet.has(ed.id);
            return (
              <g key={ed.id} className={`board-edge${on ? " on" : ""}`}>
                <path d={d} className="edge-line" markerEnd={`url(#${markerId}-${on ? "s" : "a"})`} />
                <path d={d} className="edge-hit" data-edge={ed.id} />
              </g>
            );
          })}
          {link && (() => {
            const a = cardById.get(link.from);
            if (!a) return null;
            const over = link.over ? cardById.get(link.over) : null;
            const d = over ? edgePath(cardRect(a, heights), cardRect(over, heights)).d : dangling(cardRect(a, heights), link.x, link.y);
            return <path d={d} className="edge-line pending" markerEnd={`url(#${markerId}-s)`} />;
          })()}
        </svg>
        {board.edges.map((ed) => {
          const a = cardById.get(ed.from);
          const b = cardById.get(ed.to);
          if (!a || !b || (!ed.label && editLabel !== ed.id)) return null;
          const { mid } = edgePath(cardRect(a, heights), cardRect(b, heights));
          return (
            <EdgeLabel
              key={ed.id}
              id={ed.id}
              x={mid.x}
              y={mid.y}
              label={ed.label}
              selected={selectedSet.has(ed.id)}
              editing={editLabel === ed.id}
              onDone={(label) => {
                setEditLabel(null);
                if (label !== null && label !== ed.label) apply(updateEdge(boardRef.current, ed.id, { label }));
                focusCanvas();
              }}
            />
          );
        })}
        {board.maps.map((m) => (
          <MindMapView
            key={m.id}
            map={m}
            selected={topicSel?.map === m.id ? topicMany : null}
            mapSelected={selectedSet.has(m.id)}
            editing={editing?.map === m.id ? editing : null}
            dragging={mmDrag?.map === m.id ? mmDrag.topic : null}
            drop={mmDrag?.drop?.map === m.id ? mmDrag.drop : null}
            onDraft={onDraft}
            onEditEnd={onEditEnd}
          />
        ))}
        {mmDrag && (
          <div className="mm-ghost" style={{ left: mmDrag.x + 12, top: mmDrag.y + 8 }}>
            {mmDrag.text || "\u00a0"}
          </div>
        )}
        {(() => {
          const renderCard = (c: Card, live: boolean): React.ReactNode => {
              if (c.ref.kind === "code") {
                return (
                  <CodeCard
                    key={c.id}
                    card={c}
                    selected={selectedSet.has(c.id)}
                    linkTarget={link?.over === c.id}
                    onHeight={onHeight}
                    onText={live ? onDayText : onNoteText}
                    onLang={live ? onDayLang : onCodeLang}
                    onExit={focusCanvas}
                  />
                );
              }
              if (c.ref.kind === "media") {
                return <MediaCard key={c.id} card={c} selected={selectedSet.has(c.id)} linkTarget={link?.over === c.id} />;
              }
              if (c.ref.kind === "draw") {
                return <DrawCard key={c.id} card={c} selected={selectedSet.has(c.id)} linkTarget={link?.over === c.id} onEdit={live ? onDayOpen : setCardEdit} />;
              }
              if (c.ref.kind === "dayboard") {
                const d = c.ref.date;
                return (
                  <DayBoardCard
                    key={c.id}
                    card={c}
                    json={props.dayBoards?.view[d]}
                    exists={!!props.dayBoards?.dates?.has(d)}
                    docs={props.dayBoards}
                    now={now}
                    selected={selectedSet.has(c.id)}
                    linkTarget={link?.over === c.id}
                  />
                );
              }
              if (c.ref.kind === "sheet") {
                // 某天白板上的卡片：唯讀的預覽
                if (live) return <SheetCard key={c.id} card={c} selected={selectedSet.has(c.id)} linkTarget={link?.over === c.id} onEdit={onDayOpen} />;
                return (
                  <LiveSheetCard
                    key={c.id}
                    card={c}
                    json={c.text}
                    scale={cam.zoom}
                    selected={selectedSet.has(c.id)}
                    linkTarget={link?.over === c.id}
                    focus={tableFocus?.id === c.id ? tableFocus.n : 0}
                    onModify={onSheetModify}
                    onSize={onSheetSize}
                    onExit={onSheetExit}
                    onGrab={grabCard}
                  />
                );
              }
              if (c.ref.kind === "annot") {
                return <AnnotCard key={c.id} card={c} selected={selectedSet.has(c.id)} linkTarget={link?.over === c.id} onHeight={onHeight} />;
              }
              if (c.ref.kind === "task") {
                return (
                  <TaskCard
                    key={c.id}
                    card={c}
                    selected={selectedSet.has(c.id)}
                    linkTarget={link?.over === c.id}
                    onHeight={onHeight}
                    onText={live ? onDayText : onNoteText}
                    onArchive={live ? onDayArchive : onTaskArchive}
                    onExit={focusCanvas}
                  />
                );
              }
              if (c.ref.kind === "note") {
                return (
                  <NoteCard
                    key={c.id}
                    card={c}
                    selected={selectedSet.has(c.id)}
                    linkTarget={link?.over === c.id}
                    onHeight={onHeight}
                    onText={live ? onDayText : onNoteText}
                  />
                );
              }
              const docs = c.ref.kind === "page" ? pages : journals;
              const key = c.ref.kind === "page" ? c.ref.name : c.ref.date;
              return (
                <BoardCard
                  key={c.id}
                  card={c}
                  content={docs.contents[key]}
                  exists={!!docs.dates?.has(key)}
                  docs={docs}
                  docKey={key}
                  now={now}
                  selected={selectedSet.has(c.id)}
                  linkTarget={link?.over === c.id}
                  onHeight={onHeight}
                />
              );
          };
          // 卡片下方的引用（文中引用的樣子），點了打開條目的筆記
          const chips = (c: Card, cites: string[] | undefined) => {
            if (!cites?.length) return null;
            const r = cardRect(c, heights);
            return (
              <CiteChips
                key={`${c.id}:cites`}
                x={r.x}
                y={r.y + r.h + 6}
                w={r.w}
                cites={cites}
                onRemove={(k) => editCites([c.id], (x) => withoutCite(x, k))}
              />
            );
          };
          // 某天白板上的東西左上角標出是哪一天的（`quietRefs`：只有選取時）
          const sourceBadge = (c: Card, r: CardRef & { date: string }, title: string, lift = 22) =>
            !props.quietRefs || selectedSet.has(c.id) ? (
              <button
                key={`${c.id}:badge`}
                className="bdc-badge board-ui"
                style={{ left: c.x, top: c.y - lift }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => props.onOpen(r)}
                title={title}
              >
                <WhiteboardIcon />
                {dayTitle(r.date, now)}
              </button>
            ) : null;
          const dayView = props.dayBoards?.view ?? {};
          // 舊版條目白板上的整個文獻區段（`daysection`）：那天的白板讀到了就換成裡面的卡片（`drawer/itemBoards.ts` 的 `fileSections`），之前先顯示這個
          const sectionRef = (c: Card, r: Extract<CardRef, { kind: "daysection" }>): React.ReactNode[] => [
            <div key={c.id} className="board-card daycard-missing" data-id={c.id} style={cardStyle({ ...c, h: c.h ?? 80 })}>
              <div className="bm-broken">{props.dayBoards?.dates?.has(r.date) ? "Loading…" : `Section not found on ${dayTitle(r.date, now)}`}</div>
            </div>,
            sourceBadge(c, r, "Open this section on its day's whiteboard"),
          ];
          return board.cards.map((c) => {
            if (c.ref.kind === "daysection") return sectionRef(c, c.ref);
            if (c.ref.kind !== "daycard") return [renderCard(c, false), chips(c, c.cites)];
            // 某天白板上的一張卡片：照那張卡片畫（位置、大小是這張的），左上角標出是哪一天的
            const r = c.ref;
            const src = dayCardOf(dayView, r.date, r.card);
            const badge = sourceBadge(c, r, "Open this card on its day's whiteboard");
            if (!src || src.ref.kind === "daycard") {
              return [
                <div key={c.id} className="board-card daycard-missing" data-id={c.id} style={cardStyle({ ...c, h: c.h ?? 80 })}>
                  <div className="bm-broken">{props.dayBoards?.ready === false ? "Loading…" : `Card not found on ${dayTitle(r.date, now)}`}</div>
                  <span className="bc-resize both" data-resize={c.id} data-mode="both" />
                </div>,
                badge,
              ];
            }
            const shown = { ...src, id: c.id, x: c.x, y: c.y, w: c.w, h: c.h };
            return [renderCard(shown, true), badge, chips(shown, src.cites)];
          });
        })()}
      </div>

      {box && <div className="board-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
      {(() => {
        const found = cardEdit ? board.cards.find((x) => x.id === cardEdit && editsInPlace(x.ref)) : undefined;
        if (!found) return null;
        const c = found;
        const cur = () => boardRef.current.cards.find((x) => x.id === c.id);
        return (
          <CardEditor
            key={c.id}
            card={c}
            onChange={(json) => {
              const x = cur();
              if (x && x.text !== json) apply(updateCard(boardRef.current, c.id, { text: json }));
            }}
            onModifySheet={(fn) => {
              const x = cur();
              if (!x) return;
              const json = serializeWorkbook(fn(parseWorkbook(x.text)));
              if (json !== x.text) apply(updateCard(boardRef.current, c.id, { text: json }));
            }}
            onClose={() => {
              // 表格卡片照新的內容調整大小（加了列、欄才看得到）
              const x = cur();
              if (x?.ref.kind === "sheet") {
                const size = sheetCardSize(x.text);
                if (size.w !== x.w || size.h !== x.h) apply(updateCard(boardRef.current, x.id, size));
              }
              setCardEdit(null);
              focusCanvas();
            }}
            onSendToDock={() => {
              const x = cur();
              if (!x) return;
              if (!props.onSend) return;
              const title = props.onSend([x], { kind: x.ref.kind === "sheet" ? "sheet" : "draw" });
              setCardEdit(null);
              setSent({ title, doc: null, n: 1 });
              focusCanvas();
            }}
          />
        );
      })()}

      {empty && (
        <div className="board-empty">
          <p className="be-title">Put your thoughts here, in any order</p>
          <p className="be-hint">
            Double-click anywhere (or press N) for a sticky note, or paste text, images, GIFs and video links.
            {props.onSend ? " When ideas take shape, select them and send them to the Dock." : " Every card here also shows up in All cards."}
          </p>
          <div className="be-actions">
            <button
              className="be-btn board-ui"
              onClick={() => {
                const c = viewCenter();
                newNote(c.x, c.y);
              }}
            >
              <NoteIcon /> Add a note
            </button>
            <button className="be-btn board-ui" onClick={() => addMindMap(null)} title="Central topic with branches · Tab / Enter to grow">
              <MindMapIcon /> Start a mind map
            </button>
          </div>
        </div>
      )}

      <div className="board-toolbar board-ui">
        <button
          onClick={() => {
            const c = viewCenter();
            newNote(c.x, c.y);
          }}
          className="bt-icon"
          title="Add a sticky note (N, or double-click the canvas)"
          aria-label="Add a sticky note"
        >
          <NoteIcon />
        </button>
        <button
          onClick={() => {
            const c = viewCenter();
            setPicker({ x: 12, y: 52, wx: c.x, wy: c.y });
          }}
          className="bt-icon"
          title="Add a page or journal as a card"
          aria-label="Add a page or journal"
        >
          <DocIcon />
        </button>
        {props.dayBoards && (
          <button className="bt-icon" onClick={openJournalCards} title="Add cards from your journal whiteboards (J)" aria-label="Add journal cards">
            <CalendarIcon />
          </button>
        )}
        <div className="bt-insert-wrap" ref={insertRef}>
          <button
            className={`bt-icon${insertOpen ? " on" : ""}`}
            onClick={() => setInsertOpen((v) => !v)}
            title="Insert a section, mind map, image or video, code, diagram or table"
            aria-label="Insert"
            aria-expanded={insertOpen}
          >
            <PlusIcon />
          </button>
          {insertOpen && (
            <div className="popover block-menu board-insert" role="menu">
              {inserts.map((it) => (
                <button
                  key={it.id}
                  role="menuitem"
                  title={it.hint}
                  onClick={() => {
                    setInsertOpen(false);
                    // 和原本的工具列一樣：區段包住選取的卡片、心智圖放在預設的位置
                    if (it.id === "section") newSection();
                    else if (it.id === "litsection") pickLitSection();
                    else if (it.id === "catsection") pickCatSection();
                    else if (it.id === "map") addMindMap(null);
                    else insertAt(it.id, viewCenter());
                  }}
                >
                  <span className="glyph">{it.icon}</span>
                  <span className="label">{it.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {(selected.length > 0 || topicSel) && (
          <>
            <span className="bt-sep" />
            {(selected.length > 1 || topicMany.length > 1) && (
              <span className="bt-count" title={`${selected.length || topicMany.length} selected`}>
                {selected.length || topicMany.length}
              </span>
            )}
            {!props.onSend && props.desk && board.cards.some((c) => selectedSet.has(c.id)) && (
              <button
                className="bt-send bt-icon"
                onClick={(e) => {
                  const v = viewport();
                  const r = e.currentTarget.getBoundingClientRect();
                  setSend(send ? null : { x: r.left - v.left, y: r.bottom - v.top + 6 });
                }}
                title="Add to Desk — put the selected cards on a Desk file's whiteboard"
                aria-label="Add to Desk"
              >
                <DeskIcon />
              </button>
            )}
            {props.onSend && (topicSel || [...board.cards, ...board.maps].some((c) => selectedSet.has(c.id))) && (
              <button
                className="bt-send bt-icon"
                onClick={(e) => {
                  const v = viewport();
                  const r = e.currentTarget.getBoundingClientRect();
                  setSend(send ? null : { x: r.left - v.left, y: r.bottom - v.top + 6 });
                }}
                title="Send to Dock — append the selected cards to a Dock document"
                aria-label="Send to Dock"
              >
                <SendIcon />
              </button>
            )}
            {selected.length > 0 && (
              <button className="bt-icon" onClick={removeSelected} title="Remove from whiteboard (Delete)" aria-label="Remove from whiteboard">
                <TrashIcon />
              </button>
            )}
          </>
        )}
      </div>

      <div className="board-zoom board-ui">
        <button onClick={() => zoomBy(1 / 1.2)} title="Zoom out (Ctrl+−)">
          <MinusIcon />
        </button>
        <button
          className="bz-pct"
          onClick={() => {
            const v = viewport();
            setCam(zoomAt(camRef.current, 1, v.w / 2, v.h / 2));
          }}
          title="Reset to 100% (Ctrl+0)"
        >
          {Math.round(cam.zoom * 100)}%
        </button>
        <button onClick={() => zoomBy(1.2)} title="Zoom in (Ctrl+=)">
          <PlusIcon />
        </button>
        <button onClick={() => fit()} title="Fit to screen (Shift+1)">
          <FitIcon />
        </button>
      </div>


      {!topicSel && styledList.length > 0 && !dragging && !cardFocus && (
        <CardStyleBar
          items={styledList}
          cards={selectedCardList.length}
          sections={selectedSectionList.length}
          onLook={(patch) => {
            const b = boardRef.current;
            apply(setCardLook(b, styledList.map((c) => c.id), patch));
          }}
        />
      )}
      {tableBar && !dragging && <TableStyleBar table={firstTable!} count={selectedTables.length} onPatch={onTablePatch} />}
      {topicSel && board.maps.some((m) => m.id === topicSel.map) && (
        <MindMapStyleBar
          key={topicSel.map}
          map={board.maps.find((m) => m.id === topicSel.map)!}
          topic={topicSel.topic}
          onMap={(patch) => {
            const b = boardRef.current;
            apply({ ...b, maps: setMapStyle(b.maps, topicSel.map, patch) });
          }}
          onTopic={(patch) => {
            const b = boardRef.current;
            let maps = b.maps;
            for (const id of topicManyRef.current.length ? topicManyRef.current : [topicSel.topic]) maps = setTopicLook(maps, topicSel.map, id, patch);
            apply({ ...b, maps });
          }}
        />
      )}

      {send && props.onSend && <SendMenu x={send.x} y={send.y} dock={props.dock ?? []} onPick={sendTo} onClose={() => setSend(null)} />}
      {send && !props.onSend && props.desk && (
        <DeskMenu x={send.x} y={send.y} files={props.desk.files} onPick={addToDesk} onClose={() => setSend(null)} />
      )}

      {notice && !sent && (
        <div className="board-toast board-ui" role="status">
          {notice}
        </div>
      )}
      {sent && (
        <div className="board-toast board-ui" role="status">
          {sent.desk ? "Added" : "Sent"} {sent.n === 1 ? "1 card" : `${sent.n} cards`} to “{sent.title}”
          <button
            onClick={() => {
              setSent(null);
              if (sent.desk) props.desk?.onOpenFile(sent.title);
              else if (sent.tasks) props.onOpenTasks?.();
              else props.onOpenDoc?.(sent.doc);
            }}
          >
            Open
          </button>
        </div>
      )}

      {cardsOpen && props.dayBoards && (
        <CardsDialog
          boards={props.dayBoards}
          pages={pages}
          journals={journals}
          now={now}
          exclude={name.startsWith("day:") ? name.slice(4) : undefined}
          onBoard={(date, c) => !!findCard(boardRef.current, isLinkRef(c.ref) ? c.ref : { kind: "daycard", date, card: c.id })}
          onClose={() => {
            setCardsOpen(false);
            focusCanvas();
          }}
          onAdd={(picks) => {
            const contents = props.dayBoards?.view ?? {};
            // 新的日子在上面；放在畫面左上方一點
            const days = [...picks.keys()].sort().reverse().map((d) => pickFromDay(contents, d, picks.get(d)!));
            const v = viewport();
            const at = toWorld(camRef.current, v.w * 0.2, v.h * 0.18);
            const res = placeJournalCards(boardRef.current, days, { x: Math.round(at.x), y: Math.round(at.y) });
            setCardsOpen(false);
            if (res.added) {
              apply(res.board);
              select(res.ids);
            }
            focusCanvas();
          }}
        />
      )}

      {annotPick && (
        <CitePicker
          x={annotPick.x}
          y={annotPick.y}
          annots
          cited={new Set(board.cards.flatMap((c) => (c.ref.kind === "annot" ? [c.ref.name.slice(1)] : [])))}
          many={1}
          onPick={(key) => {
            place({ kind: "annot", name: `@${key}` }, annotPick.at.x, annotPick.at.y);
            setAnnotPick(null);
            focusCanvas();
          }}
          onClose={() => {
            setAnnotPick(null);
            focusCanvas();
          }}
        />
      )}

      {catPick && catalogs && (
        <CatalogPicker
          x={catPick.x}
          y={catPick.y}
          catalogs={catalogs.list}
          current={catPick.section ? board.sections.find((x) => x.id === catPick.section)?.catalog : undefined}
          onPick={(id) => {
            setCatPick(null);
            pickedCatalog(catPick, { id });
            focusCanvas();
          }}
          onCreate={(name) => {
            setCatPick(null);
            pickedCatalog(catPick, { name });
            focusCanvas();
          }}
          onClose={() => {
            setCatPick(null);
            focusCanvas();
          }}
        />
      )}

      {litPick && (
        <CitePicker
          x={litPick.x}
          y={litPick.y}
          section
          cited={new Set(litPick.section ? [board.sections.find((x) => x.id === litPick.section)?.cite ?? ""].filter(Boolean) : [])}
          many={1}
          onPick={(key) => {
            const id = litPick.section;
            setLitPick(null);
            if (id) apply(updateSection(boardRef.current, id, { cite: key }));
            else newSection(litPick.at, key);
            focusCanvas();
          }}
          onClose={() => {
            setLitPick(null);
            focusCanvas();
          }}
        />
      )}

      {citePick && (
        <CitePicker
          x={citePick.x}
          y={citePick.y}
          cited={(() => {
            // 每張要加的卡片都已經有的引用
            const lists = citePick.ids.map((id) => boardRef.current.cards.find((c) => c.id === id)).filter((c): c is Card => !!c).map(citesOf);
            return new Set(lists.length ? lists.reduce((a, b) => a.filter((k) => b.some((x) => x.toLowerCase() === k.toLowerCase()))) : []);
          })()}
          many={citePick.ids.length}
          onPick={(key) => {
            editCites(citePick.ids, (c) => withCite(c, key));
            setCitePick(null);
            focusCanvas();
          }}
          onClose={() => {
            setCitePick(null);
            focusCanvas();
          }}
        />
      )}

      {picker && (
        <CardPicker
          x={picker.x}
          y={picker.y}
          pageNames={props.pageNames}
          journalDates={journals.dates}
          boardDates={props.dayBoards?.dates ?? null}
          boardContents={props.dayBoards?.view}
          self={name}
          now={now}
          onBoard={onBoard}
          onPick={(ref) => {
            setPicker(null);
            place(ref, picker.wx, picker.wy);
            focusCanvas();
          }}
          onClose={() => {
            setPicker(null);
            focusCanvas();
          }}
        />
      )}

      {menu && (
        <BoardMenu
          menu={menu}
          board={board}
          count={selected.length}
          topics={topicMany.length}
          canDeleteRef={!!props.onDeleteRef}
          canSend={!!props.onSend}
          canAddDesk={!props.onSend && !!props.desk}
          catalogName={catalogs ? (id) => catalogOf(id)?.name ?? (catalogs.ready ? null : "") : undefined}
          onClose={() => setMenu(null)}
          act={(a) => {
            setMenu(null);
            const b = boardRef.current;
            switch (a.type) {
              case "open": {
                const c = b.cards.find((x) => x.id === a.id);
                if (c && isLinkRef(c.ref)) props.onOpen(c.ref);
                else if (c && editsInPlace(c.ref)) setCardEdit(c.id);
                return;
              }
              case "delete-ref": {
                const c = b.cards.find((x) => x.id === a.id);
                if (!c || !isDocRef(c.ref) || !props.onDeleteRef) return;
                const del = props.onDeleteRef;
                void (async () => {
                  if (!(await del(c.ref))) return;
                  // 頁面刪了，這張白板上指向它的卡片也拿掉（其他白板的卡片留著，像連結一樣）
                  const key = refKey(c.ref);
                  const ids = boardRef.current.cards.filter((x) => x.ref.kind === c.ref.kind && refKey(x.ref) === key).map((x) => x.id);
                  apply(removeItems(boardRef.current, ids));
                })();
                return;
              }
              case "send":
                return setSend({ x: menu.x, y: menu.y });
              case "cite": {
                const ids = selRef.current.filter((id) => b.cards.some((c) => c.id === id));
                return setCitePick({ x: menu.x, y: menu.y, ids: ids.length ? ids : [a.id] });
              }
              case "add-note":
                return newNote(a.x, a.y);
              case "color":
                if (menu.kind === "card") {
                  const ids = selRef.current.filter((id) => b.cards.some((c) => c.id === id));
                  let next = b;
                  for (const id of ids.length ? ids : [a.id]) next = updateCard(next, id, { color: a.color });
                  apply(next);
                } else apply(updateSection(b, a.id, { color: a.color }));
                return;
              case "auto-height":
                return apply(updateCard(b, a.id, { h: null }));
              case "remove":
                props.onDeleteCards?.();
                return apply(removeItems(b, selRef.current.length ? selRef.current : [a.id]));
              case "rename":
                return setEditTitle(a.id);
              case "file-section":
                return setLitPick({ x: menu.x, y: menu.y, section: a.id });
              case "unfile-section":
                return apply(updateSection(b, a.id, { cite: undefined }));
              case "open-item-board": {
                const s = b.sections.find((x) => x.id === a.id);
                if (s?.cite) openItemBoard(s.cite);
                return;
              }
              case "catalog-section":
                return setCatPick({ x: menu.x, y: menu.y, section: a.id });
              case "uncatalog-section":
                return apply(updateSection(b, a.id, { catalog: undefined }));
              case "open-catalog": {
                const s = b.sections.find((x) => x.id === a.id);
                if (s?.catalog) openCatalog(s.catalog);
                return;
              }
              case "label":
                return setEditLabel(a.id);
              case "flip":
                return apply(flipEdge(b, a.id));
              case "group":
                return newSection();
              case "add-card": {
                const v = viewport();
                const w = { x: a.x, y: a.y };
                const s = { x: w.x * camRef.current.zoom + camRef.current.x, y: w.y * camRef.current.zoom + camRef.current.y };
                return setPicker({ x: Math.min(s.x, v.w - 360), y: s.y, wx: w.x, wy: w.y });
              }
              case "add-section":
                return newSection({ x: a.x + 320, y: a.y + 200 });
              case "add-map":
                return addMindMap({ x: a.x, y: a.y });
              case "add-media":
                return pickMedia({ x: a.x, y: a.y });
              case "add-code":
                return newCode(a.x, a.y);
              case "add-draw":
                return newDraw(a.x, a.y);
              case "add-table":
                return newTable(a.x, a.y);
              case "add-kind":
                return insertAt(a.kind, { x: a.x, y: a.y });
              case "topic-child":
                return growTopic("child");
              case "topic-after":
                return growTopic("after");
              case "topic-edit":
                if (menu.kind === "topic") startEdit(menu.map, menu.topic);
                return;
              case "topic-fold":
                if (menu.kind === "topic") apply({ ...b, maps: toggleCollapse(b.maps, menu.map, menu.topic) });
                return focusCanvas();
              case "topic-delete":
                deleteTopic();
                return focusCanvas();
              case "topic-send":
                return setSend({ x: menu.x, y: menu.y });
              case "topic-image":
                if (menu.kind === "topic") copyAsImage({ map: menu.map, topics: topicManyRef.current.length ? topicManyRef.current : [menu.topic] });
                return focusCanvas();
              case "copy-image":
                // 右鍵在選取的東西上：整個選取；不然只有那一個
                copySelectionImage(selRef.current.includes(a.id) ? selRef.current : [a.id]);
                return focusCanvas();
              case "fit":
                return fit();
            }
          }}
        />
      )}
    </div>
  );
}

/* ─── 卡片 ─── */

/** 卡片與區段外觀的 class：填色 f-*、形狀 s-*、粗體（預設的淡色底、圓角不加） */
const lookClass = (c: { look?: Card["look"] }) =>
  `${c.look?.fill ? ` f-${c.look.fill}` : ""}${c.look?.shape ? ` s-${c.look.shape}` : ""}${c.look?.bold ? " bold" : ""}`;

/**
 * 位置與顏色變數：--cc 是卡片顏色的深色版（實心、外框、底線用）。沒有顏色時用 --board-ink，
 * 不能用 --ed-text 之類：實心卡片會把那些變數換成白色，底色也跟著變白、文字就看不到了。
 */
const cardStyle = (c: Card): React.CSSProperties =>
  ({
    left: c.x,
    top: c.y,
    width: c.w,
    height: c.h ?? undefined,
    "--cc": c.color ? `var(--tc-${c.color})` : "var(--board-ink)",
  }) as React.CSSProperties;

const BoardCard = memo(function BoardCard(props: {
  card: Card;
  content: string | undefined;
  exists: boolean;
  docs: Docs;
  docKey: string;
  now: string;
  selected: boolean;
  linkTarget: boolean;
  onHeight: (id: string, h: number) => void;
}) {
  const { card, docs, docKey, exists, onHeight } = props;
  const ref = useRef<HTMLDivElement>(null);
  const { load, update } = docs;
  useEffect(() => {
    if (exists) load(docKey);
  }, [exists, docKey, load]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const report = () => onHeight(card.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [card.id, onHeight]);

  const content = props.content ?? (exists ? undefined : "");
  const r = card.ref as DocRef;
  const isDay = r.kind === "day";
  const title = r.kind === "day" ? dayTitle(r.date, props.now) : r.name;
  const sub = r.kind === "day" ? weekday(r.date) : "";
  const onChange = useCallback((md: string) => update(docKey, md), [update, docKey]);

  return (
    <div
      ref={ref}
      className={`board-card${props.selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}${card.color ? ` c-${card.color}` : ""}${lookClass(card)}`}
      data-id={card.id}
      style={cardStyle(card)}
    >
      <div className="bc-head" title="Drag to move · double-click to open">
        <span className="bc-icon">{isDay ? <CalendarIcon /> : <DocIcon />}</span>
        <span className="bc-title">{title}</span>
        {sub && <span className="bc-sub">{sub}</span>}
      </div>
      <div className="bc-body" style={card.h === null ? { maxHeight: CARD_AUTO_MAX_H } : undefined}>
        {content === undefined ? (
          <div className="bc-loading">Loading…</div>
        ) : (
          <Editor
            value={content}
            onChange={onChange}
            compact
            placeholder={isDay ? "What happened this day?" : "Write something…"}
          />
        )}
      </div>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize width" data-resize={card.id} data-mode="width" />
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize · double-click for automatic height" />
    </div>
  );
});

/* ─── Drawer 的標註 ─── */

/**
 * 標註卡片（`CardRef` 的 `annot`）：只是參照，畫面照 Drawer 裡那個標註現在的樣子畫
 * （劃記顏色的原文、評論、文中引用）；連按兩下（或右鍵 Open in Drawer）在 Drawer 打開它。
 */
const AnnotCard = memo(function AnnotCard(props: { card: Card; selected: boolean; linkTarget: boolean; onHeight: (id: string, h: number) => void }) {
  const { card, onHeight } = props;
  const ref = useRef<HTMLDivElement>(null);
  // 文獻庫改了（改評論、換顏色）就重畫
  useSyncExternalStore(subscribeCites, citeStamp);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const report = () => onHeight(card.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [card.id, onHeight]);
  const name = (card.ref as Extract<CardRef, { kind: "annot" }>).name;
  const rm = citeRemark(name);
  const a = rm && isAnnotation(rm.remark) ? rm.remark : null;
  return (
    <div
      ref={ref}
      className={`board-card annot-card${a ? ` anno-${a.color}` : " missing"}${props.selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}${lookClass(card)}`}
      data-id={card.id}
      style={cardStyle(card)}
      title={rm ? remarkTitle(rm.item, rm.remark) : undefined}
    >
      <div className="bc-head" title="Drag to move · double-click to open in Drawer">
        <span className="bc-icon">
          <BrushIcon />
        </span>
        <span className="bc-title">{rm ? `(${citeLabel(rm.item, undefined, rm.remark.page)})` : name}</span>
        {rm && <span className="bc-sub">{rm.item.title.trim() || "Untitled"}</span>}
      </div>
      <div className="bc-body annot-body" style={card.h === null ? { maxHeight: CARD_AUTO_MAX_H } : undefined}>
        {!a ? (
          <div className="bm-broken">{citeItem(name) ? "This annotation was deleted" : `${name} isn't in your Drawer`}</div>
        ) : (
          <>
            {a.quote.trim() && <div className="anno-quote">{a.quote.trim()}</div>}
            {a.text.trim() && <div className="annot-comment">{a.text.trim()}</div>}
            {!a.quote.trim() && !a.text.trim() && <div className="bm-broken">Empty annotation</div>}
          </>
        )}
      </div>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize width" data-resize={card.id} data-mode="width" />
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize · double-click for automatic height" />
    </div>
  );
});

/* ─── 便利貼 ─── */

/* ─── 程式碼卡片 ─── */

/**
 * 程式碼卡片：上方是語言與複製（和編輯器的程式碼區塊同一個 CodeTools），下面是上色的程式碼。
 * 編輯用一個透明的 textarea 疊在上色的 pre 上面（兩者同樣自動換行，高度跟著 pre）。
 * Tab 插入兩個空白、Esc 回到畫布。
 */
const CodeCard = memo(function CodeCard(props: {
  card: Card;
  selected: boolean;
  linkTarget: boolean;
  onHeight: (id: string, h: number) => void;
  onText: (id: string, text: string) => void;
  onLang: (id: string, lang: string) => void;
  onExit: () => void;
}) {
  const { card, onHeight, onText } = props;
  const lang = card.ref.kind === "code" ? card.ref.lang : "";
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const report = () => onHeight(card.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [card.id, onHeight]);
  // 最後多一個換行：textarea 最後一行是空行時，pre 也要一樣高
  const html = useMemo(() => highlightCode(card.text, lang) + "\n", [card.text, lang]);
  const textRef = useRef(card.text);
  textRef.current = card.text;
  return (
    <div
      ref={ref}
      className={`board-card code${props.selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}`}
      data-id={card.id}
      style={cardStyle(card)}
    >
      <div className="bc-head code-head" title="Drag to move">
        <span className="bc-icon bc-code-icon">{"</>"}</span>
        <CodeTools lang={lang} code={() => textRef.current} onLang={(l) => props.onLang(card.id, l)} className="in-card" />
      </div>
      <div className="bc-body code-body" style={card.h === null ? { maxHeight: CARD_AUTO_MAX_H } : undefined}>
        <div className="code-edit">
          <pre className="code-hl" aria-hidden>
            <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
          </pre>
          <textarea
            className="code-input"
            data-no-assist
            value={card.text}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            placeholder="Paste or type code…"
            onChange={(e) => onText(card.id, e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing) return;
              const ta = e.currentTarget;
              if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
                e.preventDefault();
                const a = ta.selectionStart;
                const b = ta.selectionEnd;
                const v = ta.value;
                if (e.shiftKey) {
                  // 去掉這一行開頭最多兩個空白
                  const ls = v.lastIndexOf("\n", a - 1) + 1;
                  const n = /^ {1,2}/.exec(v.slice(ls))?.[0].length ?? 0;
                  if (!n) return;
                  onText(card.id, v.slice(0, ls) + v.slice(ls + n));
                  requestAnimationFrame(() => ta.setSelectionRange(Math.max(ls, a - n), Math.max(ls, b - n)));
                } else {
                  onText(card.id, v.slice(0, a) + "  " + v.slice(b));
                  requestAnimationFrame(() => ta.setSelectionRange(a + 2, a + 2));
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                ta.blur();
                props.onExit();
              }
            }}
          />
        </div>
      </div>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize width" data-resize={card.id} data-mode="width" />
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize · double-click for automatic height" />
    </div>
  );
});

/* ─── Task 小組件 ─── */

/** 子任務每一層往右縮多少（px） */
const TASK_INDENT = 22;
/** 拖曳時一起移動的列（那一項與它的子任務） */
const subtreeOf = (line: number, rows: { line: number; depth: number }[]) => {
  const i = rows.findIndex((r) => r.line === line);
  if (i < 0) return [];
  const out = [line];
  for (let k = i + 1; k < rows.length && rows[k].depth > rows[i].depth; k++) out.push(rows[k].line);
  return out;
};
const lines = (text: string) => (text ? text.replace(/\n+$/, "").split("\n") : []);

/**
 * Task 小組件：一份待辦清單（內容是卡片的 text，`taskCard.ts`）。每一項一個輸入框，
 * Enter 在下面加一項（游標後面的字搬過去）、空的項目按 Backspace 刪掉、↑↓ 換項目、Esc 回到畫布；
 * Tab／Shift＋Tab 變成上一項的子任務／提回上一層（空的子任務按 Backspace 也是先提回上一層）；
 * 拖左邊的握把可以搬動（連子任務），往右拖就是子任務（`TaskDrag`，放置的層數由指標的水平位置決定）；
 * 最下面的「Add a task」加在最後。頂端列的 Tasks 視窗也列出這裡的項目（`bujo/allTasks.ts`）。
 */
const TaskCard = memo(function TaskCard(props: {
  card: Card;
  selected: boolean;
  linkTarget: boolean;
  onHeight: (id: string, h: number) => void;
  onText: (id: string, text: string) => void;
  onArchive: (id: string, archived: boolean) => void;
  onExit: () => void;
}) {
  const { card, onHeight, onText } = props;
  const archived = card.ref.kind === "task" && card.ref.archived === true;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const report = () => onHeight(card.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [card.id, onHeight]);
  const rows = useMemo(() => taskRows(card.text), [card.text]);
  const { done, total } = taskProgress(card.text);
  const [draft, setDraft] = useState("");
  // 名稱打字時先放在這裡，離開或按 Enter 才寫回（每打一個字就改行號，項目的焦點會亂）
  const saved = useMemo(() => taskTitle(card.text), [card.text]);
  const [title, setTitle] = useState(saved);
  useEffect(() => setTitle(saved), [saved]);
  const input = (line: number) => ref.current?.querySelector<HTMLInputElement>(line < 0 ? "input.tk-add" : `input[data-line="${line}"]`);
  const focusAt = (el: HTMLInputElement | null | undefined, at: "start" | "end" | number) => {
    if (!el) return;
    el.focus({ preventScroll: true });
    const n = at === "start" ? 0 : at === "end" ? el.value.length : Math.min(at, el.value.length);
    el.setSelectionRange(n, n);
  };
  /** 改完內容後要把焦點放到哪一項（行號；-1 是「Add a task」） */
  const focusNext = useRef<{ line: number; at: "start" | "end" | number } | null>(null);
  useLayoutEffect(() => {
    const f = focusNext.current;
    if (!f) return;
    focusNext.current = null;
    focusAt(input(f.line), f.at);
  });
  const set = (text: string, focus?: { line: number; at: "start" | "end" | number }) => {
    if (focus) focusNext.current = focus;
    onText(card.id, text);
  };
  /** 拖曳中：搬哪一行、放到哪一行前面、第幾層，與畫插入線的位置（卡片內的座標） */
  const [drag, setDrag] = useState<{ line: number; slot: number; depth: number; top: number } | null>(null);
  const startDrag = (e: React.PointerEvent<HTMLElement>, r: (typeof rows)[number]) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const body = ref.current?.querySelector<HTMLElement>(".tk-body");
    if (!body) return;
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    (document.activeElement as HTMLElement | null)?.blur();
    const text = card.text;
    const x0 = e.clientX;
    let cur: typeof drag = null;
    const move = (ev: PointerEvent) => {
      const rect = body.getBoundingClientRect();
      const scale = rect.width / body.offsetWidth || 1;
      const y = (ev.clientY - rect.top) / scale + body.scrollTop;
      const els = [...body.querySelectorAll<HTMLElement>(".tk-row[data-row]")];
      // 指標在哪一列的上半／下半：放在那一列前面／後面（後面＝下一列前面，最後是全部的最後）
      let slot = lines(text).length;
      let top = els.length ? els[els.length - 1].offsetTop + els[els.length - 1].offsetHeight : 0;
      for (let k = 0; k < els.length; k++) {
        const el = els[k];
        if (y < el.offsetTop + el.offsetHeight / 2) {
          slot = Number(el.dataset.row);
          top = el.offsetTop;
          break;
        }
      }
      const { min, max } = dropDepths(text, r.line, slot);
      const depth = Math.min(max, Math.max(min, r.depth + Math.round((ev.clientX - x0) / scale / TASK_INDENT)));
      cur = { line: r.line, slot, depth, top };
      setDrag(cur);
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      setDrag(null);
      if (!cur) return;
      const next = moveTaskRow(card.text, cur.line, cur.slot, cur.depth);
      if (next !== card.text) onText(card.id, next);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  };
  /** 第 i 項（超過最後一項是「Add a task」） */
  const go = (i: number) => focusAt(input(i >= rows.length ? -1 : rows[Math.max(0, i)].line), "end");
  const exit = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    e.currentTarget.blur();
    props.onExit();
  };
  const rowKey = (e: React.KeyboardEvent<HTMLInputElement>, i: number) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    const r = rows[i];
    const el = e.currentTarget;
    if (e.key === "Enter") {
      e.preventDefault();
      const a = el.selectionStart ?? el.value.length;
      const res = addTaskRow(setTaskRowText(card.text, r.line, el.value.slice(0, a)), el.value.slice(a), r.line);
      set(res.text, { line: res.line, at: "start" });
    } else if (e.key === "Tab") {
      e.preventDefault();
      const next = indentTaskRow(card.text, r.line, e.shiftKey ? -1 : 1);
      if (next !== card.text) set(next, { line: r.line, at: el.selectionStart ?? "end" });
    } else if (e.key === "Backspace" && !el.value && r.depth > 0) {
      e.preventDefault();
      set(indentTaskRow(card.text, r.line, -1), { line: r.line, at: "end" });
    } else if (e.key === "Backspace" && !el.value) {
      e.preventDefault();
      const prev = rows[i - 1];
      set(removeTaskRow(card.text, r.line), { line: prev ? prev.line : -1, at: "end" });
    } else if (e.key === "ArrowUp" && i > 0) {
      e.preventDefault();
      go(i - 1);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      go(i + 1);
    } else if (e.key === "Escape") exit(e);
  };
  return (
    <div
      ref={ref}
      className={`board-card task${archived ? " archived" : ""}${props.selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}${card.color ? ` c-${card.color}` : ""}${lookClass(card)}`}
      data-id={card.id}
      style={cardStyle(card)}
    >
      <div className="bc-head tk-head" title="Drag to move">
        <span className="bc-icon">
          <CheckboxIcon />
        </span>
        <input
          className="tk-title"
          value={title}
          placeholder="Tasks"
          aria-label="Task list name"
          title="Click to rename"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title !== saved && set(setTaskTitle(card.text, title))}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              if (title !== saved) set(setTaskTitle(card.text, title));
              go(rows.length);
            } else if (e.key === "Escape") {
              setTitle(saved);
              exit(e);
            }
          }}
        />
        {total > 0 && (
          <span className="tk-count">
            {done}/{total}
          </span>
        )}
        {done > 0 && (
          <button className="tk-clear board-ui" title="Remove the completed tasks" onPointerDown={(e) => e.stopPropagation()} onClick={() => set(clearDoneRows(card.text))}>
            Clear done
          </button>
        )}
        <button
          className={`tk-archive board-ui${archived ? " on" : ""}`}
          title={archived ? "Unarchive: show it in Tasks again" : "Archive: hide it from Tasks"}
          aria-label={archived ? "Unarchive" : "Archive"}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => props.onArchive(card.id, !archived)}
        >
          <ArchiveIcon />
          {archived && <span>Archived</span>}
        </button>
      </div>
      {total > 0 && (
        <div className="tk-bar">
          <span style={{ width: `${(done / total) * 100}%` }} />
        </div>
      )}
      <div className="bc-body tk-body" style={card.h === null ? { maxHeight: CARD_AUTO_MAX_H } : undefined}>
        {rows.map((r, i) => (
          <div
            key={r.line}
            data-row={r.line}
            className={`tk-row t-${r.state}${r.depth ? " sub" : ""}${drag && subtreeOf(drag.line, rows).includes(r.line) ? " dragging" : ""}`}
            style={r.depth ? { paddingLeft: 4 + r.depth * TASK_INDENT } : undefined}
          >
            <span className="tk-grip" title="Drag to move · drag right to make it a sub-task" onPointerDown={(e) => startDrag(e, r)}>
              <GripIcon />
            </span>
            <TaskGlyph state={r.state} box={r.state === "open" || r.state === "done"} onClick={() => set(toggleTaskRow(card.text, r.line))} />
            <input
              className="tk-input"
              data-line={r.line}
              value={r.text}
              placeholder={r.depth ? "Sub-task" : "Task"}
              title="Tab: make it a sub-task · Shift+Tab: move it out"
              onChange={(e) => set(setTaskRowText(card.text, r.line, e.target.value))}
              onKeyDown={(e) => rowKey(e, i)}
            />
            <button className="tk-del" title="Delete this task" tabIndex={-1} onClick={() => set(removeTaskRow(card.text, r.line))}>
              <CloseIcon />
            </button>
          </div>
        ))}
        {drag && <div className="tk-drop" style={{ top: drag.top, left: 26 + drag.depth * TASK_INDENT }} />}
        <div className="tk-row tk-new">
          <span className="tk-plus">
            <PlusIcon />
          </span>
          <input
            className="tk-input tk-add"
            value={draft}
            placeholder="Add a task"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                if (!draft.trim()) return;
                set(addTaskRow(card.text, draft).text, { line: -1, at: "end" });
                setDraft("");
              } else if ((e.key === "ArrowUp" || (e.key === "Backspace" && !draft)) && rows.length) {
                e.preventDefault();
                go(rows.length - 1);
              } else if (e.key === "Escape") exit(e);
            }}
          />
        </div>
      </div>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize width" data-resize={card.id} data-mode="width" />
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize · double-click for automatic height" />
    </div>
  );
});

/* ─── 便利貼 ─── */

const NoteCard = memo(function NoteCard(props: {
  card: Card;
  selected: boolean;
  linkTarget: boolean;
  onHeight: (id: string, h: number) => void;
  onText: (id: string, text: string) => void;
}) {
  const { card, onHeight, onText } = props;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const report = () => onHeight(card.id, el.offsetHeight);
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [card.id, onHeight]);
  const onChange = useCallback((md: string) => onText(card.id, md), [onText, card.id]);
  return (
    <div
      ref={ref}
      className={`board-card note${props.selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}${card.color ? ` c-${card.color}` : ""}${lookClass(card)}`}
      data-id={card.id}
      style={cardStyle(card)}
    >
      <div className="bc-head note-grip" title="Drag to move" />
      <div className="bc-body" style={card.h === null ? { maxHeight: CARD_AUTO_MAX_H } : undefined}>
        <Editor value={card.text} onChange={onChange} compact placeholder="Type an idea…" />
      </div>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize width" data-resize={card.id} data-mode="width" />
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize · double-click for automatic height" />
    </div>
  );
});

/* ─── 媒體卡片 ─── */

/** 量圖片、影片的原始大小，算出卡片大小（量不到就是 16:9）。 */
function measureMedia(src: string, type: MediaType): Promise<{ w: number; h: number }> {
  if (type === "embed") return Promise.resolve(fitMediaSize(560, 315, 560));
  return new Promise((resolve) => {
    let done = false;
    const finish = (w: number, h: number) => {
      if (done) return;
      done = true;
      resolve(fitMediaSize(w, h));
    };
    setTimeout(() => finish(0, 0), 5000);
    if (type === "image") {
      const img = new Image();
      img.onload = () => finish(img.naturalWidth, img.naturalHeight);
      img.onerror = () => finish(0, 0);
      img.src = mediaUrl(src);
    } else {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.onloadedmetadata = () => finish(v.videoWidth, v.videoHeight);
      v.onerror = () => finish(0, 0);
      v.src = mediaUrl(src);
    }
  });
}

/**
 * 圖片、GIF、影片、嵌入影片。圖片整張都可以拖；影片、嵌入影片沒選取時上面蓋一層（點下去是選取、拖曳），
 * 選取後才能播放，拖上方的握把搬移。
 */
const MediaCard = memo(function MediaCard(props: { card: Card; selected: boolean; linkTarget: boolean }) {
  const { card, selected } = props;
  const ref = card.ref as Extract<CardRef, { kind: "media" }>;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [ref.src]);
  const embed = ref.type === "embed" ? embedUrl(ref.src) : null;
  const playable = ref.type !== "image";
  let body: React.ReactNode;
  if (broken || (ref.type === "embed" && !embed)) {
    body = (
      <div className="bm-broken">
        <ImageIcon />
        <span>{ref.type === "image" ? "Image not found" : "Video not found"}</span>
      </div>
    );
  } else if (ref.type === "image") {
    body = <img className="bm-img" src={mediaUrl(ref.src)} alt="" draggable={false} onError={() => void fetchMissingMedia(ref.src).then((ok) => !ok && setBroken(true))} />;
  } else if (ref.type === "video") {
    body = (
      <video
        className={`bm-video${selected ? " bm-live" : ""}`}
        src={mediaUrl(ref.src)}
        controls={selected}
        preload="metadata"
        playsInline
        // 本機沒有：先試 Vault 的串流連結（`installMediaFallback` 換網址，不用下載整個影片），沒有才下載
        onError={(e) => {
          if (isStreamUrl(e.currentTarget.currentSrc)) return;
          void streamUrl(mediaName(ref.src) ?? "").then((s) => {
            if (!s) void fetchMissingMedia(ref.src).then((ok) => !ok && setBroken(true));
          });
        }}
      />
    );
  } else {
    body = (
      <iframe
        className="bm-frame"
        src={embed!}
        title="Embedded video"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    );
  }
  return (
    <div
      className={`board-card media${selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}${playable ? " playable" : ""}`}
      data-id={card.id}
      style={cardStyle(card)}
    >
      <div className="bm-body">
        {body}
        {playable && !selected && <div className="bm-shield" title="Click to select · then play" />}
      </div>
      {playable && <div className="bc-head bm-grip" title="Drag to move" />}
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize" />
    </div>
  );
});

/**
 * 某天的白板（日記的 Whiteboard）：只是參照，顯示那張白板的縮圖，內容永遠是最新的；
 * 連按兩下（或右鍵 Open whiteboard）打開那天的白板。
 */
const DayBoardCard = memo(function DayBoardCard(props: {
  card: Card;
  json: string | undefined;
  exists: boolean;
  docs: Docs | undefined;
  now: string;
  selected: boolean;
  linkTarget: boolean;
}) {
  const { card, exists, docs } = props;
  const date = (card.ref as Extract<CardRef, { kind: "dayboard" }>).date;
  const load = docs?.load;
  useEffect(() => {
    if (exists) load?.(date);
  }, [exists, date, load]);
  const board = useMemo(() => parseBoard(props.json ?? "{}"), [props.json]);
  const n = board.cards.length;
  return (
    <div
      className={`board-card media dayboard${props.selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}`}
      data-id={card.id}
      style={cardStyle(card)}
      title="Double-click to open this day's whiteboard"
    >
      <div className="bdb-head">
        <WhiteboardIcon />
        <span className="bdb-title">{dayTitle(date, props.now)}</span>
        <span className="bdb-sub">{weekday(date)}</span>
        <span className="bdb-count">{exists ? `${n} card${n === 1 ? "" : "s"}` : docs?.dates ? "Empty" : ""}</span>
      </div>
      <div className="bm-body bdb-body">
        {exists && props.json === undefined ? <div className="bm-broken">Loading…</div> : <BoardThumb board={board} />}
      </div>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize" />
    </div>
  );
});

/** 可以複製成圖片的卡片：嵌入的影片（YouTube 等，iframe 拍不到）以外都可以 */
function canCopyImage(c: Card): boolean {
  return !(c.ref.kind === "media" && c.ref.type === "embed");
}

/* ─── 新增的種類（工具列 Insert ▾ 與右鍵選單共用；便利貼、頁面另外有自己的按鈕） ─── */

type InsertKind = "section" | "litsection" | "catsection" | "map" | "media" | "code" | "task" | "draw" | "table" | "annot";
const INSERTS: { id: InsertKind; icon: React.ReactNode; label: string; hint: string }[] = [
  { id: "section", icon: <SectionIcon />, label: "Section", hint: "Group cards" },
  { id: "litsection", icon: <QuoteIcon />, label: "Literature section", hint: "Files its cards under a Drawer item" },
  { id: "catsection", icon: <CatalogIcon />, label: "Catalog section", hint: "Files its cards under a catalog" },
  { id: "map", icon: <MindMapIcon />, label: "Mind map", hint: "Tab / Enter to grow" },
  { id: "media", icon: <ImageIcon />, label: "Image or video", hint: "Or paste one" },
  { id: "code", icon: <span className="bt-code">{"</>"}</span>, label: "Code", hint: "Or paste a ``` block" },
  { id: "task", icon: <CheckboxIcon />, label: "Tasks", hint: "A to-do list" },
  { id: "draw", icon: <DrawIcon />, label: "Diagram", hint: "Shapes and arrows" },
  { id: "table", icon: <SheetIcon />, label: "Table", hint: "Or paste cells" },
  { id: "annot", icon: <BrushIcon />, label: "Annotation", hint: "From your Drawer" },
];

/* ─── 圖表卡片（Draw） ─── */

/**
 * 圖表卡片：白板上顯示圖表的圖（`drawExport.ts` 的 `toSvg`，和匯出 SVG 同一套，所以是固定的淺色），
 * 連按兩下（或卡片上的 Edit）在白板上方打開完整的 Draw 編輯器（`DrawEditor`）。
 */
const DrawCard = memo(function DrawCard(props: { card: Card; selected: boolean; linkTarget: boolean; onEdit: (id: string) => void }) {
  const { card, selected } = props;
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const d = parseDiagram(card.text);
    if (!d.shapes.length && !d.edges.length) {
      setSvg("");
      return;
    }
    // 圖形裡的圖片要先讀成 data URL，SVG 當成 <img> 才看得到
    void loadImages(d)
      .catch(() => ({}))
      .then((images) => live && setSvg(toSvg(d, images).svg));
    return () => {
      live = false;
    };
  }, [card.text]);
  return (
    <div className={`board-card media draw${selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}`} data-id={card.id} style={cardStyle(card)}>
      <div className="bm-body bd-body">
        {svg ? (
          <img className="bm-img bd-img" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt="Diagram" draggable={false} />
        ) : (
          <div className="bm-broken">
            <DrawIcon />
            <span>{svg === null ? "Loading…" : "Empty diagram · double-click to draw"}</span>
          </div>
        )}
      </div>
      <button className="bd-edit board-ui" title="Edit this diagram (or double-click it)" onPointerDown={(e) => e.stopPropagation()} onClick={() => props.onEdit(card.id)}>
        <PencilIcon /> Edit
      </button>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize" />
    </div>
  );
});

/**
 * 表格卡片的唯讀預覽（照格式算好的值，標題列、標題欄、表尾列另外上色）：某天白板上的卡片（`daycard`）用，
 * 連按兩下打開那天的白板。可以直接操作的是 `LiveSheetCard`。
 */
const SheetCard = memo(function SheetCard(props: { card: Card; selected: boolean; linkTarget: boolean; onEdit: (id: string) => void }) {
  const { card, selected } = props;
  const tables = useMemo(() => sheetPreview(card.text), [card.text]);
  return (
    <div className={`board-card media sheet${selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}`} data-id={card.id} style={cardStyle(card)}>
      <div className="bm-body bt-body">
        {tables.length ? (
          tables.map((t, i) => (
            <div className="bt-table" key={i}>
              {t.showName && <div className="bt-name" style={titleCss(t.titleS, false)}>{t.name}</div>}
              <table>
                <colgroup>
                  {t.widths.map((w, c) => (
                    <col key={c} style={{ width: w }} />
                  ))}
                </colgroup>
                <tbody>
                  {t.rows.map((r, ri) => (
                    <tr key={ri}>
                      {r.map((x, ci) => (
                        <td key={ci} className={`${x.head ? "h" : ""}${x.b ? " b" : ""}${x.i ? " i" : ""}`} style={{ textAlign: x.align }}>
                          {x.text}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {t.more && <div className="bt-more">…</div>}
            </div>
          ))
        ) : (
          <div className="bm-broken">
            <SheetIcon />
            <span>Empty table</span>
          </div>
        )}
      </div>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={card.id} title="Drag to another card to connect" />
      ))}
      <span className="bc-resize both" data-resize={card.id} data-mode="both" title="Drag to resize" />
    </div>
  );
});

/**
 * 白板上直接操作的表格（使用者：「表格直接在白板上」「它的感覺會像圖片般 沒有其他外物 但保留基礎的操作」）：
 * 沒有卡片的底色、外框與按鈕，只有表格本身；裡面是 Excel 的畫布（`SheetView` 的 `board`：選取、打字、公式、
 * 拖曳增減列欄與改欄寬、欄名列與列號、右鍵選單、復原），跟著白板縮放，卡片大小跟著表格（`onSize`）。
 * 拖表格的名稱或握把搬動卡片（`onGrab`）；完整的 Excel 用名稱上的右鍵「Edit table」。
 */
const LiveSheetCard = memo(function LiveSheetCard(props: {
  card: Card;
  /** 活頁簿 JSON（Dock 的 Excel 文件或卡片自己的） */
  json: string;
  /** 白板的縮放 */
  scale: number;
  selected: boolean;
  linkTarget: boolean;
  /** 改了就換成新的值：選取第一格並拿到焦點 */
  focus: number;
  onModify: (id: string, fn: (wb: Workbook) => Workbook) => void;
  onSize: (id: string, w: number, h: number) => void;
  onExit: (id: string) => void;
  onGrab: (e: React.PointerEvent) => void;
}) {
  const { card, onModify, onSize, onExit, onGrab } = props;
  const id = card.id;
  const modify = useCallback((fn: (wb: Workbook) => Workbook) => onModify(id, fn), [id, onModify]);
  const size = useCallback((w: number, h: number) => onSize(id, w, h), [id, onSize]);
  const exit = useCallback(() => onExit(id), [id, onExit]);
  const board = useMemo(() => ({ scale: props.scale, focus: props.focus, onSize: size, onExit: exit, onGrab }), [props.scale, props.focus, size, exit, onGrab]);
  return (
    <div className={`board-card media sheet live${props.selected ? " selected" : ""}${props.linkTarget ? " link-target" : ""}`} data-id={id} style={cardStyle(card)}>
      <div className="bm-live bt-live">
        <Suspense fallback={null}>
          <SheetView json={props.json} onModify={modify} board={board} />
        </Suspense>
      </div>
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <span key={side} className={`bc-dot ${side}`} data-connect={id} title="Drag to another card to connect" />
      ))}
    </div>
  );
});

/**
 * 在白板上方編輯圖表或表格卡片：完整的 Draw（`DrawView`）或 Excel（`SheetView`），改了就寫回卡片。
 * 蓋在整個視窗上（portal 到 body）。React 的 portal 會把事件往白板傳，由白板的 `own` 略過（不在這裡擋）。
 */
function CardEditor(props: {
  card: Card;
  onChange: (json: string) => void;
  onModifySheet: (fn: (wb: Workbook) => Workbook) => void;
  onClose: () => void;
  onSendToDock?: () => void;
}) {
  const sheet = props.card.ref.kind === "sheet";
  // 打開時把焦點移進編輯器（Excel 是選取格上的輸入框），不然按鍵會送到白板的畫布
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const t = setTimeout(() => (box.querySelector<HTMLElement>(".st-input") ?? box).focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, []);
  // 事件不在這裡 stopPropagation（會擋住 Draw／Excel 掛在 window 上的 pointerup、keydown）；
  // 白板的處理（`own`）自己略過不在白板 DOM 裡的事件
  return createPortal(
    <div ref={boxRef} tabIndex={-1} className="board-draw-editor" role="dialog" aria-label={sheet ? "Edit table" : "Edit diagram"}>
      <div className="bde-bar">
        {sheet ? <SheetIcon /> : <DrawIcon />}
        <span className="bde-title">{sheet ? "Table on the whiteboard" : "Diagram on the whiteboard"}</span>
        <span className="bde-hint">Changes are saved to the card</span>
        {props.onSendToDock && (
          <button className="dp-btn" onClick={props.onSendToDock} title={sheet ? "Make an Excel document in the Dock from this table" : "Make a Draw document in the Dock from this diagram"}>
            <SendIcon /> Send to Dock
          </button>
        )}
        <button className="dp-btn primary" onClick={props.onClose} title="Back to the whiteboard">
          Done
        </button>
      </div>
      <div className="bde-body">
        <Suspense fallback={null}>
          {sheet ? (
            <SheetView json={props.card.text} onModify={props.onModifySheet} />
          ) : (
            <DrawView docId={`board-${props.card.id}`} title="Diagram" value={props.card.text} onChange={props.onChange} />
          )}
        </Suspense>
      </div>
    </div>,
    document.body,
  );
}

/* ─── 送到 Dock 的選單 ─── */

function SendMenu(props: {
  x: number;
  y: number;
  dock: { id: string; title: string; kind: DockKind }[];
  onPick: (to: SendTarget) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useMenuPosition(ref, props.x, props.y, { within: "parent" });
  usePopoverClose(ref, props.onClose, { ignore: ".bt-send" });
  const icon = (k: DockKind) =>
    k === "slides" ? <SlidesIcon /> : k === "word" ? <DocIcon /> : k === "sheet" ? <SheetIcon /> : k === "draw" ? <DrawIcon /> : k === "sketch" ? <SketchIcon /> : <NoteIcon />;
  return (
    <div className="popover block-menu board-menu send-menu" ref={ref} style={pos}>
      <button onClick={() => props.onPick({ tasks: true })} title="Each card becomes a task card in the first list">
        <span className="glyph">
          <BoardIcon />
        </span>
        <span className="label">Tasks</span>
        <span className="hint">Add as cards</span>
      </button>
      <div className="popover-sep" />
      {props.dock.length > 0 && <div className="popover-title">Append to</div>}
      {props.dock.map((d) => (
        <button key={d.id} onClick={() => props.onPick({ doc: d.id })}>
          <span className="glyph">{icon(d.kind)}</span>
          <span className="label">{d.title}</span>
          <span className="hint">{kindLabel(d.kind)}</span>
        </button>
      ))}
      {props.dock.length > 0 && <div className="popover-sep" />}
      <div className="popover-title">New in the Dock</div>
      {DOCK_KINDS.map((k) => (
        <button key={k.kind} onClick={() => props.onPick({ kind: k.kind })}>
          <span className="glyph">
            <PlusIcon />
          </span>
          <span className="label">{k.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ─── 區段 ─── */

function SectionBox(props: {
  section: Section;
  cite: Item | null;
  /** Catalog 區段：Catalog 的名稱（null＝找不到，已經刪掉；空字串＝這張白板不管 Catalog，只標出來） */
  catalog?: string | null;
  selected: boolean;
  editing: boolean;
  onRename: (t: string | null) => void;
}) {
  const s = props.section;
  const it = props.cite;
  return (
    <div
      className={`board-section${props.selected ? " selected" : ""}${s.color ? ` c-${s.color}` : ""}${s.cite ? " cited" : ""}${lookClass(s)}`}
      style={
        {
          left: s.x,
          top: s.y,
          width: s.w,
          height: s.h,
          "--cc": s.color ? `var(--tc-${s.color})` : "var(--board-ink)",
        } as React.CSSProperties
      }
    >
      <div className="bs-head" data-id={s.id} title="Drag to move the section and everything in it · double-click to rename">
        {props.editing ? (
          <InlineInput value={s.title} className="bs-input" onDone={props.onRename} />
        ) : (
          s.title || "Section"
        )}
      </div>
      {(s.cite || (s.catalog && props.catalog !== undefined)) && (
        // 區段上框的標籤：文獻、Catalog
        <div className="bs-tags">
          {s.cite && (
            // 文獻區段：引用的條目，點了打開條目的白板（這個區段也在那裡）
            <button
              className={`bs-cite board-ui${it ? "" : " missing"}`}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={() => openItemBoard(s.cite!)}
              title={it ? `${citeReference(it)}\nEverything in this section is filed under this item · click to open its whiteboard` : `@${s.cite} isn't in your Drawer`}
            >
              <QuoteIcon />
              <span>{it ? citeLabel(it) : `@${s.cite}`}</span>
            </button>
          )}
          {s.catalog && props.catalog !== undefined && (
            // Catalog 區段：Catalog 的名稱，點了打開 Catalog 的白板（這個區段的卡片也在那裡）
            <button
              className={`bs-cite bs-catalog board-ui${props.catalog === null ? " missing" : ""}`}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={() => props.catalog !== null && openCatalog(s.catalog!)}
              title={props.catalog === null ? "This catalog was deleted" : `Everything in this section is filed under the catalog “${props.catalog || "…"}” · click to open its whiteboard`}
            >
              <CatalogIcon />
              <span>{props.catalog === null ? "Deleted catalog" : props.catalog || "Catalog"}</span>
            </button>
          )}
        </div>
      )}
      <span className="bs-resize" data-resize={s.id} />
    </div>
  );
}

function EdgeLabel(props: {
  id: string;
  x: number;
  y: number;
  label: string;
  selected: boolean;
  editing: boolean;
  onDone: (label: string | null) => void;
}) {
  return (
    <div className={`board-edge-label${props.selected ? " on" : ""}`} data-edge={props.id} style={{ left: props.x, top: props.y }}>
      {props.editing ? <InlineInput value={props.label} className="bel-input" placeholder="Label" onDone={props.onDone} /> : props.label}
    </div>
  );
}

/** 原地輸入：Enter 或點別處儲存、Esc 取消（回傳 null）。 */
function InlineInput(props: { value: string; className: string; placeholder?: string; onDone: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    props.onDone(v);
  };
  return (
    <input
      ref={ref}
      className={props.className}
      defaultValue={props.value}
      placeholder={props.placeholder}
      spellCheck={false}
      size={Math.max(6, props.value.length + 1)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") finish(e.currentTarget.value.trim());
        if (e.key === "Escape") finish(null);
      }}
      onInput={(e) => (e.currentTarget.size = Math.max(6, e.currentTarget.value.length + 1))}
      onBlur={(e) => finish(e.currentTarget.value.trim())}
    />
  );
}

/* ─── 新增卡片：搜尋頁面與日記 ─── */

type PickItem = { ref: CardRef; label: string; hint: string; create?: boolean };

function CardPicker(props: {
  x: number;
  y: number;
  pageNames: string[];
  journalDates: Set<string> | null;
  /** 有白板的日子（`journal/dayBoards.ts`） */
  boardDates: Set<string> | null;
  /** 每天白板的內容：打字時也找那些白板上的單張卡片（`daycard`） */
  boardContents?: Record<string, string>;
  /** 這張白板的名稱（日記的白板是 `day:日期`，不能放自己） */
  self: string;
  now: string;
  onBoard: Set<string>;
  onPick: (ref: CardRef) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const items = useMemo<PickItem[]>(() => {
    const q = pageKey(query);
    const out: PickItem[] = [];
    const name = cleanName(query);
    if (isDateKey(name)) out.push({ ref: { kind: "day", date: name }, label: dayTitle(name, props.now), hint: "Journal" });
    const pagesHit = props.pageNames.filter((n) => !q || pageKey(n).includes(q));
    // 完全相同的排前面
    pagesHit.sort((a, b) => Number(pageKey(b) === q) - Number(pageKey(a) === q));
    for (const n of pagesHit.slice(0, 40)) out.push({ ref: { kind: "page", name: n }, label: n, hint: "Page" });
    const days = [props.now, ...[...(props.journalDates ?? [])].filter((d) => d !== props.now).sort().reverse()];
    for (const d of days) {
      if (out.length > 60) break;
      const label = dayTitle(d, props.now);
      if (q && !(d.includes(q) || label.toLowerCase().includes(q) || (d === props.now && "today".includes(q)))) continue;
      if (isDateKey(name) && d === name) continue;
      out.push({ ref: { kind: "day", date: d }, label, hint: d === props.now ? "Today" : "Journal" });
    }
    // 有白板的日子（放上去是「某天的白板」卡片，只是參照）
    const boards = [...(props.boardDates ?? [])].filter((d) => `day:${d}` !== props.self).sort().reverse();
    for (const d of boards) {
      if (out.length > 80) break;
      const label = `${dayTitle(d, props.now)} whiteboard`;
      if (q && !(d.includes(q) || label.toLowerCase().includes(q) || "whiteboard".includes(q) || (d === props.now && "today".includes(q)))) continue;
      out.push({ ref: { kind: "dayboard", date: d }, label, hint: "Whiteboard" });
    }
    // 某天白板上的單張卡片（有打字才找，最多 20 張）
    if (q && props.boardContents) {
      const src: CardSources = { page: () => undefined, day: () => undefined, dayTitle: (d) => dayTitle(d, props.now) };
      const mine = props.boardContents;
      const contents: Record<string, string> = {};
      for (const d of Object.keys(mine)) if (mine[d] && `day:${d}` !== props.self) contents[d] = mine[d];
      const hits = filterCards(gatherCards(contents, src).filter((g) => referable(g.kind)), query, src).slice(0, 20);
      for (const g of hits) {
        out.push({ ref: { kind: "daycard", date: g.date, card: g.card.id }, label: g.title, hint: `${dayTitle(g.date, props.now)} card` });
      }
    }
    // 沒有同名的頁面：可以新增（有符合的就排在它們後面，Enter 先選到既有的頁面）
    if (name && !isDateKey(name) && !props.pageNames.some((n) => pageKey(n) === q)) {
      const item = { ref: { kind: "page" as const, name }, label: `Create page “${name}”`, hint: "New", create: true };
      if (pagesHit.length) out.splice(Math.min(pagesHit.length, 40), 0, item);
      // 只符合日記或白板：新增頁面排在最後（Enter 先選到既有的）
      else if (out.length) out.push(item);
      else out.unshift(item);
    }
    return out;
  }, [query, props.pageNames, props.journalDates, props.boardDates, props.boardContents, props.self, props.now]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    ref.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  // 連按兩下開啟時，滑鼠事件結束後畫布會再拿走焦點：等一下再聚焦到輸入框
  useEffect(() => {
    const focus = () => ref.current?.querySelector("input")?.focus({ preventScroll: true });
    focus();
    const t = setTimeout(focus, 30);
    return () => clearTimeout(t);
  }, []);
  // 不要超出白板的範圍
  const [pos, setPos] = useState({ left: props.x, top: props.y });
  useLayoutEffect(() => {
    const host = ref.current?.parentElement?.getBoundingClientRect();
    if (!host) return;
    const w = 340;
    const h = 380;
    setPos({
      left: Math.max(8, Math.min(props.x, host.width - w - 8)),
      top: Math.max(8, Math.min(props.y, host.height - h - 8)),
    });
  }, [props.x, props.y]);
  usePopoverClose(ref, props.onClose, { esc: false });

  return (
    <div className="board-picker popover" ref={ref} style={pos}>
      <input
        value={query}
        placeholder="Search pages, journals and journal cards, or type a new page name"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, items.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const it = items[active];
            if (it) props.onPick(it.ref);
          } else if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      />
      <div className="bp-list">
        {items.length === 0 && <div className="popover-empty">Type a page name to create a card</div>}
        {items.map((it, i) => (
          <button
            key={`${it.ref.kind}:${refKey(it.ref)}:${it.create ? "new" : ""}`}
            className={`${i === active ? "active" : ""}${it.create ? " create" : ""}`}
            onMouseEnter={() => setActive(i)}
            onClick={() => props.onPick(it.ref)}
          >
            <span className="glyph">{it.create ? <PlusIcon /> : it.ref.kind === "day" ? <CalendarIcon /> : it.ref.kind === "dayboard" ? <WhiteboardIcon /> : it.ref.kind === "daycard" ? <NoteIcon /> : <DocIcon />}</span>
            <span className="label">{it.label}</span>
            {!it.create && props.onBoard.has(refKey(it.ref)) ? (
              <span className="bp-tag">On board</span>
            ) : (
              <span className="bp-hint">{it.hint}</span>
            )}
          </button>
        ))}
      </div>
      <div className="popover-footer">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> choose
        </span>
        <span>
          <kbd>Enter</kbd> add
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
      </div>
    </div>
  );
}

/* ─── 引用 Drawer 的文獻 ─── */

const sameCites = (a: string[] | undefined, b: string[] | undefined) => (a ?? []).join("\u0000") === (b ?? []).join("\u0000");

/** 卡片下方的引用：「(Smith, 2020)」，點了打開條目的筆記（備註的引用在 Drawer 打開那個備註），滑過出現 × */
function CiteChips(props: { x: number; y: number; w: number; cites: string[]; onRemove: (key: string) => void }) {
  return (
    <div
      className="bc-cites board-ui"
      style={{ left: props.x, top: props.y, maxWidth: Math.max(props.w, 200) }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {props.cites.map((k) => {
        const item = citeItem(`@${k}`);
        const rm = citeRemark(`@${k}`);
        const label = item ? citeLabel(item, undefined, rm?.remark.page ?? "") : `@${k}`;
        const title = rm ? remarkTitle(rm.item, rm.remark) : item ? citeReference(item) : `@${k} isn't in your Drawer`;
        return (
          <span key={k} className={`bc-cite${item ? "" : " missing"}`}>
            <button className="bc-cite-open" onClick={() => openPage(`@${k}`)} title={title}>
              <QuoteIcon />
              {label}
            </button>
            <button className="bc-cite-x" onClick={() => props.onRemove(k)} title="Remove citation" aria-label={`Remove citation ${label}`}>
              <CloseIcon />
            </button>
          </span>
        );
      })}
    </div>
  );
}

/** 搜尋 Drawer 的條目與備註（和編輯器裡打 `[[@` 的建議一樣），選一筆加到卡片上 */
function CitePicker(props: {
  x: number;
  y: number;
  /** 已經引用的（每張卡片都有） */
  cited: Set<string>;
  /** 要加到幾張卡片 */
  many: number;
  /** 文獻區段：只列條目（不列備註） */
  section?: boolean;
  /** 只列標註（Insert ▸ Annotation，放一張標註卡片；cited 是已經在白板上的） */
  annots?: boolean;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const items = useMemo(
    () => (props.annots ? suggestAnnotations(query, 30) : props.section ? suggestCites(query, 60).filter((it) => !it.key.includes("#")).slice(0, 30) : suggestCites(query, 30)),
    [query, props.annots, props.section],
  );
  const has = (k: string) => [...props.cited].some((x) => x.toLowerCase() === k.toLowerCase());
  // 先選到還沒引用的那一筆（Enter 不會白按）
  useEffect(() => setActive(Math.max(0, items.findIndex((it) => !has(it.key)))), [items]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    ref.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  useEffect(() => {
    const focus = () => ref.current?.querySelector("input")?.focus({ preventScroll: true });
    focus();
    const t = setTimeout(focus, 30);
    return () => clearTimeout(t);
  }, []);
  const [pos, setPos] = useState({ left: props.x, top: props.y });
  useLayoutEffect(() => {
    const host = ref.current?.parentElement?.getBoundingClientRect();
    if (!host) return;
    setPos({
      left: Math.max(8, Math.min(props.x, host.width - 360 - 8)),
      top: Math.max(8, Math.min(props.y, host.height - 380 - 8)),
    });
  }, [props.x, props.y]);
  usePopoverClose(ref, props.onClose, { esc: false });
  return (
    <div className="board-picker cite-picker popover" ref={ref} style={pos} role="dialog" aria-label="Cite from Drawer">
      <input
        value={query}
        placeholder={
          props.annots
            ? "Search annotations: quote, comment, title or author"
            : props.section
              ? "File this section under a Drawer item: title, author, year or key"
              : props.many > 1
              ? `Cite on ${props.many} cards: search your Drawer`
              : "Search your Drawer: title, author, year, key or remark"
        }
        spellCheck={false}
        data-no-assist
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, items.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const it = items[active];
            if (it) props.onPick(it.key);
          } else if (e.key === "Escape") {
            e.preventDefault();
            props.onClose();
          }
        }}
      />
      <div className="bp-list">
        {items.length === 0 && (
          <div className="popover-empty">
            {props.annots
              ? query.trim()
                ? "No matching annotations"
                : "No annotations yet — open an attachment in Drawer and highlight some text"
              : query.trim()
                ? "No matching items or remarks"
                : "Your Drawer has no items with a citation key yet"}
          </div>
        )}
        {items.map((it, i) => (
          <button
            key={it.key}
            className={`${i === active ? "active" : ""}${has(it.key) ? " cited" : ""}`}
            // 用 mousemove：搜尋框開在滑鼠底下時，游標停著不動不要搶走選取
            onMouseMove={() => i !== active && setActive(i)}
            onClick={() => props.onPick(it.key)}
            title={`@${it.key}`}
          >
            <span className="glyph">{props.annots ? <BrushIcon /> : it.key.includes("#") ? <NoteIcon /> : <QuoteIcon />}</span>
            <span className="cp-text">
              <span className="label">{it.title}</span>
              {it.detail && <span className="cp-detail">{it.detail}</span>}
            </span>
            {has(it.key) ? <span className="bp-tag">{props.annots ? "On board" : props.section ? "Filed" : "Cited"}</span> : <span className="bp-hint">@{it.key}</span>}
          </button>
        ))}
      </div>
      <div className="popover-footer">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> choose
        </span>
        <span>
          <kbd>Enter</kbd> {props.annots ? "place" : props.section ? "file" : "cite"}
        </span>
        <span>
          <kbd>Esc</kbd> close
        </span>
      </div>
    </div>
  );
}

/* ─── 右鍵選單 ─── */

type MenuAction =
  | { type: "open" | "auto-height" | "remove" | "rename" | "label" | "flip" | "send" | "delete-ref" | "copy-image" | "cite"; id: string }
  | { type: "file-section" | "unfile-section" | "open-item-board" | "catalog-section" | "uncatalog-section" | "open-catalog"; id: string }
  | { type: "color"; id: string; color: Color | null }
  | { type: "group" | "fit" }
  | { type: "add-card" | "add-section" | "add-note" | "add-map" | "add-media" | "add-code" | "add-draw" | "add-table"; x: number; y: number }
  | { type: "add-kind"; kind: InsertKind; x: number; y: number }
  | { type: "topic-child" | "topic-after" | "topic-fold" | "topic-delete" | "topic-send" | "topic-edit" | "topic-image" };

function BoardMenu(props: {
  menu: Menu;
  board: Board;
  count: number;
  /** 選了幾個主題 */
  topics: number;
  /** 頁面／日記卡片可以「刪除頁面」 */
  canDeleteRef: boolean;
  /** 有「Send to Dock」（日記的白板沒有） */
  canSend: boolean;
  /** 有「Add to Desk」（日記的白板） */
  canAddDesk: boolean;
  /** 可以歸到 Catalog（日記的白板）：Catalog 的名稱（找不到是 null） */
  catalogName?: (id: string) => string | null;
  onClose: () => void;
  act: (a: MenuAction) => void;
}) {
  const { menu, board, act } = props;
  const ref = useRef<HTMLDivElement>(null);
  const pos = useMenuPosition(ref, menu.x, menu.y, { within: "parent" });
  usePopoverClose(ref, props.onClose);

  const many = props.count > 1;
  const swatches = (id: string, current: Color | null) => (
    <>
      <div className="popover-title">Color</div>
      <div className="swatches">
        {[null, ...COLORS].map((c) => (
          <button
            key={c ?? "none"}
            className={`swatch bg${c ? ` bg-${c}` : " none"}${current === c ? " on" : ""}`}
            title={c ? COLOR_LABELS[c] : "Default"}
            onClick={() => act({ type: "color", id, color: c })}
          />
        ))}
      </div>
    </>
  );

  let body: React.ReactNode = null;
  if (menu.kind === "card") {
    const c = board.cards.find((x) => x.id === menu.id);
    if (!c) return null;
    body = (
      <>
        {many && <div className="popover-count">{props.count} items selected</div>}
        {isLinkRef(c.ref) && (
          <button onClick={() => act({ type: "open", id: c.id })}>
            <span className="glyph">
              <OpenIcon />
            </span>
            <span className="label">
              {c.ref.kind === "daycard" || c.ref.kind === "daysection"
                ? "Open on its whiteboard"
                : c.ref.kind === "annot"
                  ? "Open in Drawer"
                  : `Open ${c.ref.kind === "day" ? "journal" : c.ref.kind === "dayboard" ? "whiteboard" : "page"}`}
            </span>
          </button>
        )}
        {editsInPlace(c.ref) && (
          <button onClick={() => act({ type: "open", id: c.id })}>
            <span className="glyph">
              <PencilIcon />
            </span>
            <span className="label">{c.ref.kind === "sheet" ? "Edit table" : "Edit diagram"}</span>
          </button>
        )}
        <button onClick={() => act({ type: "cite", id: c.id })} title="Cite an item from your Drawer on this card">
          <span className="glyph">
            <QuoteIcon />
          </span>
          <span className="label">{many ? `Cite on ${props.count} cards…` : "Cite from Drawer…"}</span>
        </button>
        {(many || canCopyImage(c)) && (
          <button onClick={() => act({ type: "copy-image", id: c.id })}>
            <span className="glyph">
              <ImageIcon />
            </span>
            <span className="label">{many ? `Copy ${props.count} items as image` : "Copy as image"}</span>
            <span className="hint">Ctrl+Shift+C</span>
          </button>
        )}
        {props.canSend && (
          <button onClick={() => act({ type: "send", id: c.id })}>
            <span className="glyph">
              <SendIcon />
            </span>
            <span className="label">Send to Dock…</span>
          </button>
        )}
        {props.canAddDesk && (
          <button onClick={() => act({ type: "send", id: c.id })}>
            <span className="glyph">
              <DeskIcon />
            </span>
            <span className="label">{many ? `Add ${props.count} cards to Desk…` : "Add to Desk…"}</span>
          </button>
        )}
        {c.h !== null && !fixedSize(c.ref) && (
          <button onClick={() => act({ type: "auto-height", id: c.id })}>
            <span className="glyph">↕</span>
            <span className="label">Automatic height</span>
          </button>
        )}
        {many && (
          <button onClick={() => act({ type: "group" })}>
            <span className="glyph">
              <SectionIcon />
            </span>
            <span className="label">Group in a section</span>
          </button>
        )}
        {!fixedSize(c.ref) && c.ref.kind !== "code" && c.ref.kind !== "daycard" && c.ref.kind !== "daysection" && swatches(c.id, c.color)}
        <div className="popover-sep" />
        <button className="danger" onClick={() => act({ type: "remove", id: c.id })}>
          <span className="glyph">
            <CloseIcon />
          </span>
          <span className="label">{many ? `Remove ${props.count} from whiteboard` : "Remove from whiteboard"}</span>
        </button>
        {!many && props.canDeleteRef && isDocRef(c.ref) && (
          <button className="danger" onClick={() => act({ type: "delete-ref", id: c.id })}>
            <span className="glyph">
              <TrashIcon />
            </span>
            <span className="label">Delete {c.ref.kind === "day" ? "journal" : "page"}…</span>
          </button>
        )}
      </>
    );
  } else if (menu.kind === "section") {
    const s = board.sections.find((x) => x.id === menu.id);
    if (!s) return null;
    body = (
      <>
        <button onClick={() => act({ type: "rename", id: s.id })}>
          <span className="glyph">✎</span>
          <span className="label">Rename</span>
        </button>
        {s.cite && (
          <button onClick={() => act({ type: "open-item-board", id: s.id })} title={`Open the whiteboard of @${s.cite} in Drawer`}>
            <span className="glyph">
              <WhiteboardIcon />
            </span>
            <span className="label">Open item whiteboard</span>
          </button>
        )}
        <button onClick={() => act({ type: "file-section", id: s.id })} title="Everything in this section counts as citing a Drawer item">
          <span className="glyph">
            <QuoteIcon />
          </span>
          <span className="label">{s.cite ? "Change Drawer item…" : "File under a Drawer item…"}</span>
        </button>
        {s.cite && (
          <button onClick={() => act({ type: "unfile-section", id: s.id })}>
            <span className="glyph">
              <CloseIcon />
            </span>
            <span className="label">Stop filing under @{s.cite}</span>
          </button>
        )}
        {props.catalogName && (
          <>
            <div className="popover-sep" />
            {s.catalog && props.catalogName(s.catalog) !== null && (
              <button onClick={() => act({ type: "open-catalog", id: s.id })} title="Open this catalog's whiteboard in Card Library">
                <span className="glyph">
                  <WhiteboardIcon />
                </span>
                <span className="label">Open catalog whiteboard</span>
              </button>
            )}
            <button onClick={() => act({ type: "catalog-section", id: s.id })} title="Everything in this section also shows up on the catalog's whiteboard">
              <span className="glyph">
                <CatalogIcon />
              </span>
              <span className="label">{s.catalog ? "Change catalog…" : "File under a catalog…"}</span>
            </button>
            {s.catalog && (
              <button onClick={() => act({ type: "uncatalog-section", id: s.id })}>
                <span className="glyph">
                  <CloseIcon />
                </span>
                <span className="label">Stop filing under {props.catalogName(s.catalog) || "the catalog"}</span>
              </button>
            )}
          </>
        )}
        <button onClick={() => act({ type: "copy-image", id: s.id })}>
          <span className="glyph">
            <ImageIcon />
          </span>
          <span className="label">{many ? `Copy ${props.count} items as image` : "Copy as image"}</span>
          <span className="hint">Ctrl+Shift+C</span>
        </button>
        {swatches(s.id, s.color)}
        <div className="popover-sep" />
        <button className="danger" onClick={() => act({ type: "remove", id: s.id })}>
          <span className="glyph">
            <TrashIcon />
          </span>
          <span className="label">{many ? `Remove ${props.count} items` : "Delete section (keeps the cards)"}</span>
        </button>
      </>
    );
  } else if (menu.kind === "topic") {
    const m = board.maps.find((x) => x.id === menu.map);
    const f = m && findTopic(m, menu.topic);
    if (!f) return null;
    const isRoot = !f.parent;
    const manyTopics = props.topics > 1;
    body = (
      <>
        <button onClick={() => act({ type: "topic-child" })}>
          <span className="glyph">↳</span>
          <span className="label">Add subtopic</span>
          <span className="hint">Tab</span>
        </button>
        {!isRoot && (
          <button onClick={() => act({ type: "topic-after" })}>
            <span className="glyph">
              <PlusIcon />
            </span>
            <span className="label">Add topic</span>
            <span className="hint">Enter</span>
          </button>
        )}
        <button onClick={() => act({ type: "topic-edit" })}>
          <span className="glyph">✎</span>
          <span className="label">Edit text</span>
          <span className="hint">F2</span>
        </button>
        {!isRoot && f.topic.children.length > 0 && (
          <button onClick={() => act({ type: "topic-fold" })}>
            <span className="glyph">{f.topic.collapsed ? "+" : "−"}</span>
            <span className="label">{f.topic.collapsed ? "Expand" : "Collapse"}</span>
            <span className="hint">Ctrl+.</span>
          </button>
        )}
        {props.canSend && (
          <button onClick={() => act({ type: "topic-send" })}>
            <span className="glyph">
              <SendIcon />
            </span>
            <span className="label">Send mind map to Dock…</span>
          </button>
        )}
        <button onClick={() => act({ type: "topic-image" })}>
          <span className="glyph">
            <ImageIcon />
          </span>
          <span className="label">{manyTopics ? `Copy ${props.topics} topics as image` : isRoot ? "Copy mind map as image" : "Copy topic as image"}</span>
        </button>
        <div className="popover-sep" />
        <button className="danger" onClick={() => act({ type: "topic-delete" })}>
          <span className="glyph">
            <TrashIcon />
          </span>
          <span className="label">{manyTopics ? `Delete ${props.topics} topics` : isRoot ? "Delete mind map" : "Delete topic"}</span>
          <span className="hint">Delete</span>
        </button>
      </>
    );
  } else if (menu.kind === "edge") {
    body = (
      <>
        <button onClick={() => act({ type: "label", id: menu.id })}>
          <span className="glyph">✎</span>
          <span className="label">Edit label</span>
        </button>
        <button onClick={() => act({ type: "flip", id: menu.id })}>
          <span className="glyph">⇄</span>
          <span className="label">Reverse direction</span>
        </button>
        <div className="popover-sep" />
        <button className="danger" onClick={() => act({ type: "remove", id: menu.id })}>
          <span className="glyph">
            <TrashIcon />
          </span>
          <span className="label">Delete connection</span>
        </button>
      </>
    );
  } else {
    body = (
      <>
        <button onClick={() => act({ type: "add-note", x: menu.wx, y: menu.wy })}>
          <span className="glyph">
            <NoteIcon />
          </span>
          <span className="label">Add note here</span>
        </button>
        <button onClick={() => act({ type: "add-card", x: menu.wx, y: menu.wy })}>
          <span className="glyph">
            <DocIcon />
          </span>
          <span className="label">Add page or journal here</span>
        </button>
        <div className="board-menu-tiles" role="group" aria-label="Add here">
          {INSERTS.filter((it) => it.id !== "catsection" || props.catalogName).map((it) => (
            <button key={it.id} title={`Add ${it.label.toLowerCase()} here`} aria-label={`Add ${it.label.toLowerCase()} here`} onClick={() => act({ type: "add-kind", kind: it.id, x: menu.wx, y: menu.wy })}>
              {it.icon}
            </button>
          ))}
        </div>
        <div className="popover-sep" />
        <button onClick={() => act({ type: "fit" })}>
          <span className="glyph">
            <FitIcon />
          </span>
          <span className="label">Fit to screen</span>
        </button>
      </>
    );
  }
  return (
    <div className="popover block-menu board-menu" ref={ref} style={pos}>
      {body}
    </div>
  );
}
