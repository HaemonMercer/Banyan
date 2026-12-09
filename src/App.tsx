import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as A from "./store/actions";
import type { Store } from "./store/doc";
import { AppCtx, useSnapshot, type AppState, type CanvasApi, type SidebarTab, type Tool } from "./ui/app-state";
import { Canvas } from "./ui/Canvas";
import { CardPanel } from "./ui/CardPanel";
import { Icon } from "./ui/Icon";
import { MoreMenu } from "./ui/Menu";
import { confirmDeleteBoard, Sidebar } from "./ui/Sidebar";

const LAST_BOARD = "banyan.board";

export function App({ store }: { store: Store }) {
  const snap = useSnapshot(store);
  const [boardId, setBoardId] = useState(() => localStorage.getItem(LAST_BOARD) ?? "");
  const [trail, setTrail] = useState<string[]>([]);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [sidebar, setSidebar] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("boards");
  const canvas = useRef<CanvasApi | null>(null);
  const pendingFocus = useRef<string | null>(null);

  // 目前的白板不存在（第一次打開、或被刪掉）時，換到最近修改的白板，一個都沒有就建一個
  useEffect(() => {
    if (snap.boards[boardId]) return;
    const latest = Object.values(snap.boards).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    setBoardId(latest ? latest.id : A.createBoard(store, "我的白板"));
    setTrail((t) => t.filter((id) => snap.boards[id]));
  }, [snap.boards, boardId, store]);

  useEffect(() => {
    if (boardId) localStorage.setItem(LAST_BOARD, boardId);
  }, [boardId]);

  const openBoard = useCallback<AppState["openBoard"]>(
    (id, opts) => {
      if (id !== boardId) {
        setTrail((t) => (opts?.push ? [...t, boardId] : []));
        setBoardId(id);
        setSelection(new Set());
        setTool("select");
      }
      pendingFocus.current = opts?.focusCard ?? null;
    },
    [boardId],
  );

  const backTo = useCallback(
    (index: number) => {
      const id = trail[index];
      if (!id) return;
      setTrail(trail.slice(0, index));
      setBoardId(id);
      setSelection(new Set());
    },
    [trail],
  );

  // 從卡片面板跳到某個白板時，畫面移到那張卡片
  useEffect(() => {
    const cardId = pendingFocus.current;
    if (!cardId) return;
    const id = A.findCardItem(store, boardId, cardId);
    pendingFocus.current = null;
    if (id) requestAnimationFrame(() => canvas.current?.focusItem(id));
  });

  const showSidebar = useCallback((tab: SidebarTab) => {
    setSidebar(true);
    setSidebarTab(tab);
  }, []);

  const state = useMemo<AppState>(
    () => ({
      store, boardId, trail, openBoard, backTo, selection, setSelection, openCard, setOpenCard,
      tool, setTool, sidebarTab, showSidebar, canvas,
    }),
    [store, boardId, trail, openBoard, backTo, selection, openCard, tool, sidebarTab, showSidebar],
  );

  const board = snap.boards[boardId];
  if (!board) return null;
  const crumbs = [...trail, boardId].filter((id) => snap.boards[id]);

  return (
    <AppCtx.Provider value={state}>
      <div className="app">
        {sidebar && <Sidebar tab={sidebarTab} setTab={setSidebarTab} onCollapse={() => setSidebar(false)} />}
        <main className="main">
          <header className="topbar">
            {!sidebar && (
              <button className="icon-btn" title="打開側欄" onClick={() => setSidebar(true)}>
                <Icon name="dblR" size={16} />
              </button>
            )}
            <nav className="crumbs">
              {crumbs.map((id, i) => {
                const last = i === crumbs.length - 1;
                return (
                  <span key={id} className="crumb-wrap">
                    {i > 0 && <span className="crumb-sep">/</span>}
                    <button className={`crumb${last ? " current" : ""}`} disabled={last} onClick={() => backTo(i)}>
                      <Icon name="board" size={16} />
                      <span>{snap.boards[id].title || "未命名白板"}</span>
                    </button>
                  </span>
                );
              })}
            </nav>
            <span className="grow" />
            <MoreMenu
              title="白板選項"
              items={[
                { label: "重新命名", onSelect: () => document.querySelector<HTMLInputElement>(".board-title")?.select() },
                { label: "刪除白板", danger: true, onSelect: () => confirmDeleteBoard(store, boardId) },
              ]}
            />
          </header>
          <Canvas />
        </main>
        {openCard && snap.cards[openCard] && <CardPanel cardId={openCard} />}
      </div>
    </AppCtx.Provider>
  );
}
