import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as A from "./store/actions";
import type { Store } from "./store/doc";
import {
  AppCtx,
  confirmDeleteBoard,
  loadLocal,
  saveLocal,
  useSnapshot,
  type AppState,
  type CanvasApi,
  type ConfirmOpts,
  type Page,
  type RecentItem,
  type Tool,
} from "./ui/app-state";
import { BoardsPage } from "./ui/BoardsPage";
import { Canvas } from "./ui/Canvas";
import { CardFocus, CardPanel } from "./ui/CardPanel";
import { CardsPage } from "./ui/CardsPage";
import { ConfirmDialog } from "./ui/Dialog";
import { Icon, type IconName } from "./ui/Icon";
import { LibraryColumn } from "./ui/LibraryColumn";
import { MoreMenu } from "./ui/Menu";
import { Sidebar } from "./ui/Sidebar";

const PAGE = "banyan.page";
const RECENT = "banyan.recent";
const LIB_OPEN = "banyan.libOpen";
const RECENT_MAX = 15;

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);

export function App({ store }: { store: Store }) {
  const snap = useSnapshot(store);
  const [page, setPage] = useState<Page>(() => loadLocal<Page>(PAGE, { kind: "boards" }));
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [openCard, setOpenCardRaw] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [sidebar, setSidebar] = useState(true);
  const [libOpen, setLibOpenRaw] = useState(() => loadLocal(LIB_OPEN, true));
  const [recent, setRecent] = useState<RecentItem[]>(() => loadLocal(RECENT, []));
  const [dialog, setDialog] = useState<{ opts: ConfirmOpts; resolve(ok: boolean): void } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [focus, setFocus] = useState<{ cardId: string; from: Page; trail: string[] } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const canvas = useRef<CanvasApi | null>(null);
  const pendingFocus = useRef<{ card?: string; item?: string } | null>(null);

  const boardId = page.kind === "board" ? page.id : "";

  // 打開的白板被刪掉（或第一次打開）時回到白板頁
  useEffect(() => {
    if (page.kind === "board" && !snap.boards[page.id]) setPage({ kind: "boards" });
  }, [page, snap.boards]);
  useEffect(() => saveLocal(PAGE, page), [page]);
  useEffect(() => saveLocal(RECENT, recent), [recent]);

  const touchRecent = useCallback((item: RecentItem) => {
    setRecent((r) => [item, ...r.filter((x) => !(x.kind === item.kind && x.id === item.id))].slice(0, RECENT_MAX));
  }, []);
  const forgetRecent = useCallback((item: RecentItem) => {
    setRecent((r) => r.filter((x) => !(x.kind === item.kind && x.id === item.id)));
  }, []);

  const openBoard = useCallback<AppState["openBoard"]>(
    (id, opts) => {
      setFocus(null);
      if (id !== boardId) {
        setPage({ kind: "board", id });
        setSelection(new Set());
        setTool("select");
      }
      touchRecent({ kind: "board", id });
      pendingFocus.current = opts ? { card: opts.focusCard, item: opts.focusItem } : null;
    },
    [boardId, touchRecent],
  );

  const openPage = useCallback((kind: "boards" | "cards") => {
    setFocus(null);
    setPage({ kind });
    setSelection(new Set());
    setOpenCardRaw(null);
  }, []);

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

  const setLibOpen = useCallback((v: boolean) => {
    setLibOpenRaw(v);
    saveLocal(LIB_OPEN, v);
  }, []);

  const confirm = useCallback((opts: ConfirmOpts) => new Promise<boolean>((resolve) => setDialog({ opts, resolve })), []);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2400);
  }, []);

  // 專注編輯的卡片被刪除（例如在別的裝置）
  useEffect(() => {
    if (focus && !snap.cards[focus.cardId]) {
      setFocus(null);
      toast("這張卡片已經被刪除");
    }
  }, [focus, snap.cards, toast]);

  // 從卡片面板跳到某個白板時，畫面移到那張卡片
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want || !boardId) return;
    const id = want.item ?? (want.card ? A.findCardItem(store, boardId, want.card) : null);
    pendingFocus.current = null;
    if (id) requestAnimationFrame(() => canvas.current?.focusItem(id));
  });

  // 復原、重做在每一頁都可以用；L 切換白板上的卡片庫右欄
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // 編輯器已經處理（例如文字的復原）
      if (dialog || focus) {
        if (focus && (e.metaKey || e.ctrlKey) && ["z", "y"].includes(e.key.toLowerCase())) {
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
  }, [store, dialog, focus, page.kind, libOpen, openCard, setLibOpen]);

  const recentAlive = useMemo(
    () => recent.filter((r) => (r.kind === "board" ? snap.boards[r.id] : snap.cards[r.id])),
    [recent, snap.boards, snap.cards],
  );

  const state = useMemo<AppState>(
    () => ({
      store, page, boardId, openBoard, openPage, selection, setSelection, openCard, setOpenCard, tool, setTool,
      focusCard: focus?.cardId ?? null, openFocus, closeFocus, openLink,
      libOpen, setLibOpen, recent: recentAlive, forgetRecent, confirm, toast, canvas,
    }),
    [store, page, boardId, openBoard, openPage, selection, openCard, setOpenCard, tool, focus, openFocus, closeFocus, openLink, libOpen, setLibOpen, recentAlive, forgetRecent, confirm, toast],
  );

  if (page.kind === "board" && !snap.boards[page.id]) return null;

  const crumbs: { label: string; icon: IconName; go?: () => void }[] =
    page.kind === "cards"
      ? [{ label: "卡片庫", icon: "cards" }]
      : page.kind === "boards"
        ? [{ label: "白板", icon: "board" }]
        : [
            { label: "白板", icon: "board", go: () => openPage("boards") },
            ...[...A.ancestorsOf(store, page.id), page.id].map((id) => ({
              label: snap.boards[id]?.title || "未命名白板",
              icon: "board" as IconName,
              go: () => openBoard(id),
            })),
          ];

  // 專注編輯時導航列多一段卡片標題；點前面打開它的那一段等於返回（spec「專注編輯畫面」）
  const focused = focus && snap.cards[focus.cardId] ? focus : null;
  if (focused) {
    const last = crumbs[crumbs.length - 1];
    last.go = exitFocus;
    crumbs.push({ label: snap.cards[focused.cardId].name || "未命名卡片", icon: "card" });
  }

  return (
    <AppCtx.Provider value={state}>
      <div className="app">
        {sidebar && <Sidebar onCollapse={() => setSidebar(false)} />}
        <main className="main">
          <header className="topbar">
            {!sidebar && (
              <button className="icon-btn" title="打開側欄" onClick={() => setSidebar(true)}>
                <Icon name="dblR" size={16} />
              </button>
            )}
            <nav className="crumbs">
              {crumbs.map((c, i) => {
                const last = i === crumbs.length - 1;
                return (
                  <span key={i} className="crumb-wrap">
                    {i > 0 && <span className="crumb-sep">/</span>}
                    {last && page.kind === "board" && !focused ? (
                      <BoardNameCrumb
                        key={page.id}
                        store={store}
                        id={page.id}
                        title={snap.boards[page.id]?.title ?? ""}
                        editing={renaming}
                        setEditing={setRenaming}
                      />
                    ) : (
                      <button className={`crumb${last ? " current" : ""}`} disabled={last || !c.go} onClick={c.go}>
                        <Icon name={c.icon} size={16} />
                        <span>{c.label}</span>
                      </button>
                    )}
                  </span>
                );
              })}
            </nav>
            <span className="grow" />
            {page.kind === "board" && (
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
          {page.kind === "board" ? <Canvas /> : page.kind === "boards" ? <BoardsPage /> : <CardsPage />}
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
                    : "白板"
              }
            />
          )}
          {toastMsg && <div className="toast">{toastMsg}</div>}
        </main>
        {focused ? null : page.kind === "board" ? (
          <LibraryColumn />
        ) : (
          openCard && snap.cards[openCard] && <CardPanel cardId={openCard} />
        )}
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
