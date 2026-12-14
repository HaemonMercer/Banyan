import { Lightbox } from "./media/MediaImage";
import { MediaPage } from "./ui/MediaPage";
import { mediaNav } from "./media/hub";
import { openWebPane, WebPane } from "./media/WebPane";
import { PdfReader } from "./media/PdfReader";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as A from "./store/actions";
import { allDatabases } from "./store/dbActions";
import { findDoc } from "./store/docs";
import { isLoose, type Store } from "./store/doc";
import {
  AppCtx,
  confirmDeleteBoard,
  loadLocal,
  REFS_ALL,
  saveLocal,
  useSnapshot,
  type AppState,
  type ToastOpts,
  type DocFocusAt,
  type DocPageAt,
  type CanvasApi,
  type ConfirmOpts,
  type Page,
  type PageKind,
  type RecentItem,
  type Tool,
} from "./ui/app-state";
import { BoardsPage } from "./ui/BoardsPage";
import { Canvas } from "./ui/Canvas";
import { CardFocus, CardPanel } from "./ui/CardPanel";
import { RefsPage, refsScopeName } from "./ui/refs/RefsPage";
import { REFS_BOARD, REFS_DB } from "./refs/ids";
import { DocFocus } from "./ui/DocFocus";
import { CardsPage } from "./ui/CardsPage";
import { DatabasesPage } from "./ui/DatabasesPage";
import { CalendarPage } from "./ui/CalendarPage";
import { ConfirmDialog } from "./ui/Dialog";
import { Icon, type IconName } from "./ui/Icon";
import { useLayout } from "./ui/layout";
import { LibraryColumn } from "./ui/LibraryColumn";
import { MoreMenu } from "./ui/Menu";
import { takeLastDoc } from "./editor/lastDoc";
import { writeFragment } from "./editor/markdown";
import { useSync } from "./sync/ctx";
import { isDesktop, SCHEMA, type Ws } from "./sync/server";
import { TopStatus } from "./sync/TopStatus";
import { QuickCapture } from "./ui/QuickCapture";
import { Sidebar } from "./ui/Sidebar";

/** 每個工作區各記各的；本機工作區沿用原本的名字 */
const keyFor = (name: string, ws: Ws) => (ws.db === "banyan" ? name : `${name}:${ws.db}`);
const LIB_OPEN = "banyan.libOpen";
const RECENT_MAX = 15;

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);

export function App({ store, ws }: { store: Store; ws: Ws }) {
  const PAGE = keyFor("banyan.page", ws);
  const RECENT = keyFor("banyan.recent", ws);
  const sync = useSync();
  const snap = useSnapshot(store);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const [page, setPage] = useState<Page>(() => loadLocal<Page>(PAGE, { kind: "boards" }));
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [openCard, setOpenCardRaw] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [sidebar, setSidebar] = useState(true);
  const [libDocked, setLibDocked] = useState(() => loadLocal(LIB_OPEN, true));
  // 視窗不夠寬時，左側欄和右欄改成浮在畫面上；使用者自己的開或關（sidebar、libDocked）不受影響
  const layout = useLayout();
  const [sideOver, setSideOver] = useState(false);
  const [libOver, setLibOver] = useState(false);
  const [away, setAway] = useState(false);
  const [prevLayout, setPrevLayout] = useState(layout);
  if (prevLayout !== layout) {
    // 跨過界線：浮出來的先收起；正在欄裡打字的話留著，不打斷輸入
    const inside = (sel: string) => !!document.activeElement?.closest(sel);
    setPrevLayout(layout);
    setSideOver(layout !== "wide" && inside(".sidebar input"));
    setLibOver(layout === "narrow" && inside(".lib-col"));
  }
  const libOpen = layout === "narrow" ? libOver : libDocked;
  const [recent, setRecent] = useState<RecentItem[]>(() => loadLocal(RECENT, []));
  const [dialog, setDialog] = useState<{ opts: ConfirmOpts; resolve(ok: boolean): void } | null>(null);
  const [toastMsg, setToastMsg] = useState<{ msg: string; action?: { label: string; run(): void }; opts?: ToastOpts } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [focus, setFocus] = useState<{ cardId: string; from: Page; trail: string[] } | null>(null);
  const [docFocus, setDocFocus] = useState<DocFocusAt | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const canvas = useRef<CanvasApi | null>(null);
  const pendingFocus = useRef<{ card?: string; item?: string; at?: { x: number; y: number } } | null>(null);

  const boardId = page.kind === "board" ? page.id : "";

  // 打開的白板被刪掉（或第一次打開）時回到白板頁
  useEffect(() => {
    if (page.kind === "board" && !snap.boards[page.id]) setPage({ kind: "boards" });
  }, [page, snap.boards]);
  useEffect(() => saveLocal(PAGE, page), [page]);
  useEffect(() => sync?.setPresence({ page }), [sync, page]);
  useEffect(() => saveLocal(RECENT, recent), [recent]);

  const touchRecent = useCallback((item: RecentItem) => {
    setRecent((r) => [item, ...r.filter((x) => !(x.kind === item.kind && x.id === item.id))].slice(0, RECENT_MAX));
  }, []);
  const forgetRecent = useCallback((item: RecentItem) => {
    setRecent((r) => r.filter((x) => !(x.kind === item.kind && x.id === item.id)));
  }, []);

  const showRefs = useCallback<AppState["showRefs"]>((scope) => {
    setFocus(null);
    setPage({ kind: "refs", scope });
    setSelection(new Set());
  }, []);

  const showDatabase = useCallback<AppState["showDatabase"]>((db) => {
    // 內建的文獻庫有自己的頁面
    if (db === REFS_DB) return showRefs();
    setFocus(null);
    setPage({ kind: "databases", db: db ?? undefined });
    setSelection(new Set());
  }, [showRefs]);

  const openBoard = useCallback<AppState["openBoard"]>(
    (id, opts) => {
      // 不屬於白板的資料庫：沒有白板可以打開，改看資料庫頁
      if (id === REFS_BOARD) return showRefs();
      if (isLoose(id)) return showDatabase(Object.keys(store.getSnapshot().items[id] ?? {}).find((k) => store.getSnapshot().items[id][k].type === "database") ?? null);
      setFocus(null);
      if (id !== boardId) {
        setPage({ kind: "board", id });
        setSelection(new Set());
        setTool("select");
      }
      touchRecent({ kind: "board", id });
      pendingFocus.current = opts ? { card: opts.focusCard, item: opts.focusItem } : null;
    },
    [store, boardId, touchRecent, showDatabase, showRefs],
  );

  const openDatabase = useCallback<AppState["openDatabase"]>(
    ({ boardId: b, dbId }) => {
      openBoard(b, { focusItem: dbId });
      setSelection(new Set([dbId]));
    },
    [openBoard],
  );

  const showMedia = useCallback<AppState["showMedia"]>((id) => {
    setFocus(null);
    setPage({ kind: "media", media: id ?? undefined });
    setSelection(new Set());
    setOpenCardRaw(null);
  }, []);

  const openPage = useCallback((kind: PageKind) => {
    setFocus(null);
    setPage({ kind });
    setSelection(new Set());
    setOpenCardRaw(null);
  }, []);

  const jumpTo = useCallback<AppState["jumpTo"]>(
    (to) => {
      if (to.kind !== "board") return openPage(to.kind);
      openBoard(to.id);
      if (to.at) pendingFocus.current = { at: to.at };
    },
    [openPage, openBoard],
  );

  const setOpenCard = useCallback(
    (id: string | null) => {
      setOpenCardRaw(id);
      if (id) {
        setFocus(null);
        touchRecent({ kind: "card", id });
      }
    },
    [touchRecent],
  );

  const openFocus = useCallback(
    (cardId: string) => {
      setFocus({ cardId, from: page, trail: [] });
      touchRecent({ kind: "card", id: cardId });
    },
    [page, touchRecent],
  );

  // 文件的全螢幕（spec「文件的全螢幕」）：只在白板上打開；返回時移到文件並閃一下
  const openDocFocus = useCallback(
    (itemId: string, at?: DocPageAt) => {
      const it = boardId ? store.boards.get(boardId) && snapRef.current.items[boardId]?.[itemId] : undefined;
      if (it?.type !== "doc") return;
      setFocus(null);
      setDocFocus({ itemId, docId: it.docId, at });
      touchRecent({ kind: "doc", id: it.docId });
    },
    [boardId, store, touchRecent],
  );
  /** 全螢幕裡現在看到的那一頁；返回時移到那一頁 */
  const docPage = useRef<{ ch: number; page: number } | undefined>(undefined);
  const closeDocFocus = useCallback(() => {
    const at = docPage.current;
    docPage.current = undefined;
    setDocFocus((f) => {
      if (f) requestAnimationFrame(() => canvas.current?.focusItem(f.itemId, at));
      return null;
    });
  }, []);
  // 換頁面、文件被刪除時離開
  useEffect(() => {
    if (docFocus && (!boardId || !snap.items[boardId]?.[docFocus.itemId])) {
      if (boardId && snap.items[boardId] && !snap.docs[docFocus.docId]) toast("這份文件已經被刪除");
      setDocFocus(null);
    }
  }, [docFocus, boardId, snap.items, snap.docs]);

  // 離開專注畫面：回到原本的白板時移到這張卡片並閃一下
  const exitFocus = useCallback(() => {
    setFocus((f) => {
      if (f && f.from.kind === "board") pendingFocus.current = { card: f.trail[0] ?? f.cardId };
      return null;
    });
  }, []);

  // 返回：從連結點過來的，先回到上一張（中途被刪掉的跳過）
  const trail = focus?.trail.filter((id) => snap.cards[id]) ?? [];
  const prevCard = trail[trail.length - 1];
  const closeFocus = useCallback(() => {
    if (prevCard) setFocus((f) => f && { ...f, cardId: prevCard, trail: f.trail.slice(0, f.trail.lastIndexOf(prevCard)) });
    else exitFocus();
  }, [prevCard, exitFocus]);

  const openLink = useCallback(
    (id: string) => {
      if (!store.cards.has(id)) return;
      if (!focus) return setOpenCard(id);
      if (id === focus.cardId) return;
      setFocus({ ...focus, cardId: id, trail: [...focus.trail, focus.cardId] });
      touchRecent({ kind: "card", id });
    },
    [focus, setOpenCard, store, touchRecent],
  );

  const setLibOpen = useCallback(
    (v: boolean) => {
      if (layout === "narrow") return setLibOver(v);
      setLibDocked(v);
      saveLocal(LIB_OPEN, v);
    },
    [layout],
  );

  // 從浮出來的左側欄打開東西之後，左側欄收起
  useEffect(() => setSideOver(false), [page, openCard, focus]);

  // 浮出來的欄：按欄外面或 Esc 收起；拖東西出去時先讓開，放開後不再打開
  const rightOver = layout === "narrow" && (libOver || !!openCard);
  useEffect(() => {
    if (!sideOver && !rightOver) return;
    const close = () => {
      setSideOver(false);
      if (!rightOver) return;
      setLibOver(false);
      setOpenCardRaw(null);
    };
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(".main, .lib-col.collapsed")) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !dialog && !focus && !docFocus && !typing(e.target)) close();
    };
    let dragging = false;
    let out = false;
    const onDragStart = (e: DragEvent) => {
      dragging = e.target instanceof Element && !!e.target.closest(".over");
      out = false;
    };
    const onDragOver = (e: DragEvent) => {
      if (!dragging || out || (e.target instanceof Element && e.target.closest(".over"))) return;
      out = true;
      setAway(true);
    };
    const onDragEnd = () => {
      if (out) close();
      dragging = out = false;
      setAway(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragend", onDragEnd);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragend", onDragEnd);
    };
  }, [sideOver, rightOver, dialog, focus]);

  const confirm = useCallback((opts: ConfirmOpts) => new Promise<boolean>((resolve) => setDialog({ opts, resolve })), []);

  const toast = useCallback<AppState["toast"]>((msg, action, opts) => {
    setToastMsg({ msg, action, opts });
    clearTimeout(toastTimer.current);
    if (!opts?.stay) toastTimer.current = setTimeout(() => setToastMsg(null), action ? 5000 : 2400);
  }, []);

  // 編輯器的圖片區塊不在 React 裡，透過 mediaNav 打開媒體庫、顯示提示
  useEffect(() => {
    mediaNav.show = (id) => showMedia(id);
    mediaNav.toast = (msg) => toast(msg, undefined, { icon: "error" });
    mediaNav.browse = (id) => openWebPane(id);
    mediaNav.confirm = (title, body) => confirm({ title, body, confirmLabel: "打開", danger: true });
  }, [showMedia, toast, confirm]);

  // 專注編輯的卡片被刪除（例如在別的裝置）
  useEffect(() => {
    if (focus && !snap.cards[focus.cardId]) {
      setFocus(null);
      if (!sync) toast("這張卡片已經被刪除");
    }
  }, [focus, snap.cards, toast, sync]);

  // 正在編輯的卡片被別人刪掉：告訴他是誰，可以把畫面上的內容另存成新卡片
  useEffect(() => {
    if (!sync) return;
    return sync.onRemoved((id, kind) => {
      const doc = takeLastDoc(id);
      if (!doc) return;
      if (kind === "doc") return void setTimeout(() => toast(`${sync.deletedBy(id) ?? "有人"} 刪除了這份文件`), 300);
      // 等一下，讓「是誰刪的」也送到
      setTimeout(() => {
        toast(`${sync.deletedBy(id) ?? "有人"} 刪除了這張卡片`, {
          label: "另存成新卡片",
          run: () => {
            const card = A.createCard(store);
            const body = A.cardBody(store, card);
            if (body) store.transact(() => writeFragment(body, doc));
            setOpenCard(card);
          },
        });
      }, 300);
    });
  }, [sync, store, toast, setOpenCard]);

  // 從卡片面板跳到某個白板時，畫面移到那張卡片
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want || !boardId) return;
    const id = want.item ?? (want.card ? A.findCardItem(store, boardId, want.card) : null);
    const at = want.at;
    pendingFocus.current = null;
    if (at) requestAnimationFrame(() => canvas.current?.goTo(at));
    if (id) requestAnimationFrame(() => canvas.current?.focusItem(id));
  });

  // 快速記下（⌘⇧N）：在任何地方都能叫出來
  const [capturing, setCapturing] = useState(false);

  // 復原、重做在每一頁都可以用；L 切換白板上的卡片庫右欄
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // 編輯器已經處理（例如文字的復原）
      if (!dialog && (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        if (store.readOnly) toast("檢視者不能新增");
        else setCapturing(true);
        return;
      }
      if (dialog || focus || docFocus) {
        if ((focus || docFocus) && (e.metaKey || e.ctrlKey) && ["z", "y"].includes(e.key.toLowerCase())) {
          e.preventDefault();
          if (e.key.toLowerCase() === "y" || e.shiftKey) store.undo.redo();
          else store.undo.undo();
        }
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) store.undo.redo();
        else store.undo.undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        store.undo.redo();
      } else if (!mod && !e.altKey && e.key.toLowerCase() === "l" && page.kind === "board" && !typing(e.target)) {
        if (openCard) {
          setOpenCardRaw(null);
          setLibOpen(true);
        } else setLibOpen(!libOpen);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store, dialog, focus, docFocus, page.kind, libOpen, openCard, setLibOpen, toast]);

  const recentAlive = useMemo(
    () => recent.filter((r) => (r.kind === "board" ? snap.boards[r.id] : r.kind === "doc" ? snap.docs[r.id] && findDoc(store, r.id) : snap.cards[r.id])),
    [store, recent, snap.boards, snap.cards, snap.docs, snap.items],
  );

  const state = useMemo<AppState>(
    () => ({
      store, page, boardId, openBoard, openDatabase, openPage, showDatabase, showRefs, showMedia, jumpTo, selection, setSelection, openCard, setOpenCard, tool, setTool,
      focusCard: focus?.cardId ?? null, openFocus, closeFocus, openLink, focusDoc: docFocus, openDocFocus, closeDocFocus,
      layout, libOpen, setLibOpen, recent: recentAlive, touchRecent, forgetRecent, confirm, toast, canvas,
    }),
    [store, page, boardId, openBoard, openDatabase, openPage, showDatabase, showRefs, showMedia, jumpTo, selection, openCard, setOpenCard, tool, focus, openFocus, closeFocus, openLink, docFocus, openDocFocus, closeDocFocus, layout, libOpen, setLibOpen, recentAlive, touchRecent, forgetRecent, confirm, toast],
  );

  if (page.kind === "board" && !snap.boards[page.id]) return null;

  const shownDb = page.kind === "databases" && page.db ? allDatabases(store).find(({ db }) => db.id === page.db) : undefined;
  const crumbs: { label: string; icon?: IconName; go?: () => void; board?: string }[] =
    page.kind === "cards"
      ? [{ label: "卡片庫", icon: "cards" }]
      : page.kind === "refs"
      ? [{ label: "文獻庫", icon: "ref", go: page.scope && page.scope !== REFS_ALL ? () => showRefs() : undefined }, ...(refsScopeName(snap, page.scope) ? [{ label: refsScopeName(snap, page.scope)! }] : [])]
      : page.kind === "media"
      ? [{ label: "媒體庫", icon: "image", go: page.media ? () => showMedia(null) : undefined }, ...(page.media && snap.media[page.media] ? [{ label: snap.media[page.media].name }] : [])]
      : page.kind === "databases"
      ? [
          { label: "資料庫", icon: "database", go: layout === "narrow" ? () => showDatabase(null) : undefined },
          ...(shownDb ? [{ label: shownDb.db.title || "未命名資料庫" }] : []),
        ]
      : page.kind === "calendar"
        ? [{ label: "行事曆", icon: "calendar" }]
      : page.kind === "boards"
        ? [{ label: "白板", icon: "board" }]
        : [
            { label: "白板", icon: "board", go: () => openPage("boards") },
            ...[...A.ancestorsOf(store, page.id), page.id].map((id) => ({
              label: snap.boards[id]?.title || "未命名白板",
              icon: "board" as IconName,
              go: () => openBoard(id),
              board: id,
            })),
          ];

  // 專注編輯時導航列多一段卡片標題；點前面打開它的那一段等於返回（spec「專注編輯畫面」）
  const focused = focus && snap.cards[focus.cardId] ? focus : null;
  if (focused) {
    const last = crumbs[crumbs.length - 1];
    last.go = exitFocus;
    crumbs.push({ label: snap.cards[focused.cardId].name || "未命名卡片", icon: "card" });
  } else if (docFocus && snap.docs[docFocus.docId]) {
    crumbs[crumbs.length - 1].go = closeDocFocus;
    crumbs.push({ label: snap.docs[docFocus.docId].name || "未命名文件", icon: "doc" });
  }

  const sideDocked = layout === "wide" && sidebar;
  const sideFloat = layout !== "wide" && sideOver;

  return (
    <AppCtx.Provider value={state}>
      <div className={`app${store.readOnly ? " read-only" : ""}`}>
        {(sideDocked || sideFloat) && (
          <Sidebar
            className={sideFloat ? `over${away ? " away" : ""}` : undefined}
            onCollapse={() => (sideFloat ? setSideOver(false) : setSidebar(false))}
          />
        )}
        <main className="main">
          <header className="topbar">
            {!sideDocked && (
              <button className="icon-btn" title="打開側欄" onClick={() => (layout === "wide" ? setSidebar(true) : setSideOver(true))}>
                <Icon name="dblR" size={16} />
              </button>
            )}
            <nav className="crumbs">
              {crumbs.map((c, i) => {
                const last = i === crumbs.length - 1;
                return (
                  <span key={i} className="crumb-wrap">
                    {i > 0 && <span className="crumb-sep">/</span>}
                    {last && page.kind === "board" && !focused && !docFocus && !store.readOnly ? (
                      <BoardNameCrumb
                        key={page.id}
                        store={store}
                        id={page.id}
                        title={snap.boards[page.id]?.title ?? ""}
                        editing={renaming}
                        setEditing={setRenaming}
                      />
                    ) : (
                      <button className={`crumb${last ? " current" : ""}`} disabled={last || !c.go} onClick={c.go} data-drop-board={!last && c.board ? c.board : undefined}>
                        {c.icon && <Icon name={c.icon} size={16} />}
                        <span>{c.label}</span>
                      </button>
                    )}
                  </span>
                );
              })}
            </nav>
            <span className="grow" />
            <TopStatus />
            {page.kind === "board" && !store.readOnly && (
              <MoreMenu
                title="白板選項"
                items={[
                  { label: "重新命名", onSelect: () => setRenaming(true) },
                  {
                    label: "刪除白板",
                    danger: true,
                    onSelect: async () => {
                      if (await confirmDeleteBoard(state, page.id, A.descendantsOf(store, page.id))) {
                        store.undo.stopCapturing();
                        A.deleteBoard(store, page.id);
                      }
                    },
                  },
                ]}
              />
            )}
          </header>
          {ws.kind === "remote" && ws.schema > SCHEMA && (
            <div className="old-version">
              這個工作區需要新版的 Banyan，目前只能檢視
              {!isDesktop && (
                <button className="btn primary small" onClick={() => location.reload()}>
                  更新
                </button>
              )}
            </div>
          )}
          {page.kind === "board" ? <Canvas /> : page.kind === "boards" ? <BoardsPage /> : page.kind === "databases" ? <DatabasesPage /> : page.kind === "refs" ? <RefsPage /> : page.kind === "calendar" ? <CalendarPage /> : page.kind === "media" ? <MediaPage /> : <CardsPage />}
          {/* 專注畫面只佔滿導航列下面的區域，蓋住畫布或卡片庫頁；右欄收起（方案 A，設計圖 16a） */}
          {focused && (
            <CardFocus
              key={focused.cardId}
              cardId={focused.cardId}
              backLabel={
                prevCard
                  ? snap.cards[prevCard].name || "未命名卡片"
                  : focused.from.kind === "board"
                  ? snap.boards[focused.from.id]?.title || "未命名白板"
                  : focused.from.kind === "cards"
                    ? "卡片庫"
                  : focused.from.kind === "refs"
                    ? "文獻庫"
                    : focused.from.kind === "databases"
                      ? "資料庫"
                      : focused.from.kind === "calendar"
                        ? "行事曆"
                      : focused.from.kind === "media"
                        ? "媒體庫"
                      : "白板"
              }
            />
          )}
          {docFocus && !focused && <DocFocus key={docFocus.itemId} focus={docFocus} onPage={(at) => (docPage.current = at)} backLabel={snap.boards[boardId]?.title || "未命名白板"} />}
          {toastMsg && (
            <div className="toast">
              {toastMsg.opts?.icon === "spin" ? (
                <span className="toast-spin" />
              ) : toastMsg.opts?.icon === "error" ? (
                <span className="toast-error">!</span>
              ) : toastMsg.opts?.icon ? (
                <Icon name={toastMsg.opts.icon} size={16} />
              ) : null}
              {toastMsg.msg}
              {toastMsg.action && (
                <button
                  onClick={() => {
                    toastMsg.action!.run();
                    setToastMsg(null);
                  }}
                >
                  {toastMsg.action.label}
                </button>
              )}
            </div>
          )}
        </main>
        {focused || docFocus ? null : page.kind === "board" ? (
          <LibraryColumn away={away} />
        ) : (
          openCard && snap.cards[openCard] && <CardPanel cardId={openCard} />
        )}
        <Lightbox />
        <PdfReader />
        <WebPane />
        {capturing && <QuickCapture onClose={() => setCapturing(false)} />}
        {dialog && (
          <ConfirmDialog
            opts={dialog.opts}
            onClose={(ok) => {
              dialog.resolve(ok);
              setDialog(null);
            }}
          />
        )}
      </div>
    </AppCtx.Provider>
  );
}

/** 麵包屑最後一段：目前白板的名稱，點一下就地改名（設計圖 14） */
function BoardNameCrumb({
  store,
  id,
  title,
  editing,
  setEditing,
}: {
  store: Store;
  id: string;
  title: string;
  editing: boolean;
  setEditing(v: boolean): void;
}) {
  const cancelled = useRef(false);
  if (!editing) {
    return (
      <button className={`crumb current editable${title ? "" : " empty"}`} onClick={() => setEditing(true)}>
        <Icon name="board" size={16} />
        <span>{title || "未命名白板"}</span>
      </button>
    );
  }
  return (
    <>
      <label className="crumb-edit">
        <Icon name="board" size={16} />
        <input
          autoFocus
          defaultValue={title}
          placeholder="未命名白板"
          onFocus={(e) => {
            cancelled.current = false;
            e.currentTarget.select();
          }}
          onBlur={(e) => {
            if (!cancelled.current && e.currentTarget.value !== title) {
              store.undo.stopCapturing();
              A.renameBoard(store, id, e.currentTarget.value);
            }
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              cancelled.current = true;
              e.currentTarget.blur();
            }
          }}
        />
      </label>
    </>
  );
}
