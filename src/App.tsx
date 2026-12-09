import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as A from "./store/actions";
import type { Store } from "./store/doc";
import { AppCtx, useSnapshot, type AppState, type CanvasApi, type Tool } from "./ui/app-state";
import { Canvas } from "./ui/Canvas";
import { CardPanel } from "./ui/CardPanel";
import { FloatingBar } from "./ui/FloatingBar";
import { Sidebar } from "./ui/Sidebar";

const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: "select", label: "選取", key: "V" },
  { tool: "card", label: "卡片", key: "C" },
  { tool: "text", label: "文字", key: "T" },
  { tool: "section", label: "區塊", key: "S" },
  { tool: "board", label: "子白板", key: "B" },
];

const LAST_BOARD = "banyan.board";

export function App({ store }: { store: Store }) {
  const snap = useSnapshot(store);
  const [boardId, setBoardId] = useState(() => localStorage.getItem(LAST_BOARD) ?? "");
  const [history, setHistory] = useState<string[]>([]);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [sidebar, setSidebar] = useState(true);
  const canvas = useRef<CanvasApi | null>(null);
  const pendingFocus = useRef<string | null>(null);

  // 目前的白板不存在（第一次打開、或被刪掉）時，換到最近修改的白板，一個都沒有就建一個
  useEffect(() => {
    if (snap.boards[boardId]) return;
    const latest = Object.values(snap.boards).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    setBoardId(latest ? latest.id : A.createBoard(store, "我的白板"));
    setHistory((h) => h.filter((id) => snap.boards[id]));
  }, [snap.boards, boardId, store]);

  useEffect(() => {
    if (boardId) localStorage.setItem(LAST_BOARD, boardId);
  }, [boardId]);

  const openBoard = useCallback<AppState["openBoard"]>(
    (id, opts) => {
      if (id !== boardId) {
        if (opts?.push) setHistory((h) => [...h, boardId]);
        else setHistory([]);
        setBoardId(id);
        setSelection(new Set());
        setTool("select");
      }
      pendingFocus.current = opts?.focusCard ?? null;
    },
    [boardId],
  );

  // 從卡片面板跳到某個白板時，畫面移到那張卡片
  useEffect(() => {
    const cardId = pendingFocus.current;
    if (!cardId) return;
    const id = A.findCardItem(store, boardId, cardId);
    pendingFocus.current = null;
    if (id) requestAnimationFrame(() => canvas.current?.focusItem(id));
  });

  const back = history.length
    ? () => {
        setBoardId(history[history.length - 1]);
        setHistory(history.slice(0, -1));
        setSelection(new Set());
      }
    : null;

  const state = useMemo<AppState>(
    () => ({ store, boardId, openBoard, back, selection, setSelection, openCard, setOpenCard, tool, setTool, canvas }),
    [store, boardId, openBoard, back, selection, openCard, tool],
  );

  const board = snap.boards[boardId];
  if (!board) return null;

  return (
    <AppCtx.Provider value={state}>
      <div className="app">
        {sidebar && <Sidebar onCollapse={() => setSidebar(false)} />}
        <main className="main">
          <header className="topbar">
            {!sidebar && (
              <button className="icon" title="打開側欄" onClick={() => setSidebar(true)}>
                ⟩
              </button>
            )}
            {back && (
              <button className="back" onClick={back} title="回到上一個白板">
                ← {snap.boards[history[history.length - 1]]?.title || "未命名白板"}
              </button>
            )}
            <input
              className="board-title"
              value={board.title}
              placeholder="未命名白板"
              onChange={(e) => A.renameBoard(store, boardId, e.target.value)}
            />
          </header>
          <div className="toolbar">
            {TOOLS.map((t) => (
              <button
                key={t.tool}
                className={tool === t.tool ? "on" : ""}
                title={`${t.label}（${t.key}）`}
                onClick={() => setTool(t.tool)}
              >
                {t.label}
              </button>
            ))}
            <span className="sep" />
            <button title="復原（⌘Z）" onClick={() => store.undo.undo()}>
              ↶
            </button>
            <button title="重做（⌘⇧Z）" onClick={() => store.undo.redo()}>
              ↷
            </button>
          </div>
          <Canvas />
          <FloatingBar />
        </main>
        {openCard && snap.cards[openCard] && <CardPanel cardId={openCard} />}
      </div>
    </AppCtx.Provider>
  );
}
