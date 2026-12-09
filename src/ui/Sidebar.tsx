// 左側欄：白板列表與卡片庫，可以切換、搜尋，依最後修改時間排序。
import { useMemo, useState } from "react";
import * as A from "../store/actions";
import { useApp, useSnapshot } from "./app-state";
import { BOARD_DRAG, CARD_DRAG } from "./Canvas";

type Tab = "boards" | "cards";

export function Sidebar({ onCollapse }: { onCollapse(): void }) {
  const [tab, setTab] = useState<Tab>("boards");
  const [query, setQuery] = useState("");
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <div className="tabs">
          <button className={tab === "boards" ? "on" : ""} onClick={() => setTab("boards")}>
            白板
          </button>
          <button className={tab === "cards" ? "on" : ""} onClick={() => setTab("cards")}>
            卡片庫
          </button>
        </div>
        <button className="icon" title="收起側欄" onClick={onCollapse}>
          ⟨
        </button>
      </div>
      <input className="search" placeholder="搜尋標題" value={query} onChange={(e) => setQuery(e.target.value)} />
      {tab === "boards" ? <BoardList query={query} /> : <CardList query={query} />}
    </aside>
  );
}

const match = (title: string, q: string) => !q.trim() || title.toLowerCase().includes(q.trim().toLowerCase());

function BoardList({ query }: { query: string }) {
  const { store, boardId, openBoard } = useApp();
  const snap = useSnapshot(store);
  const [renaming, setRenaming] = useState<string | null>(null);
  const list = useMemo(
    () =>
      Object.values(snap.boards)
        .filter((b) => match(b.title || "未命名白板", query))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [snap.boards, query],
  );

  const remove = (id: string) => {
    const b = snap.boards[id];
    const n = A.boardEntryCount(store, id);
    const extra = n ? `\n有 ${n} 個白板放了它的入口，入口會一起移除。` : "";
    if (!confirm(`刪除白板「${b.title || "未命名白板"}」？\n上面的卡片會留在卡片庫。${extra}`)) return;
    store.undo.stopCapturing();
    A.deleteBoard(store, id);
  };

  return (
    <>
      <button className="new" onClick={() => openBoard(A.createBoard(store))}>
        ＋ 新白板
      </button>
      <ul className="list">
        {list.map((b) => (
          <li
            key={b.id}
            className={b.id === boardId ? "on" : ""}
            draggable={renaming !== b.id}
            onDragStart={(e) => {
              e.dataTransfer.setData(BOARD_DRAG, b.id);
              e.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => openBoard(b.id)}
            onDoubleClick={() => setRenaming(b.id)}
            title="點一下打開，雙擊改名，拖到白板上放入口"
          >
            {renaming === b.id ? (
              <input
                autoFocus
                defaultValue={b.title}
                onClick={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  A.renameBoard(store, b.id, e.currentTarget.value);
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <span className="name">{b.title || "未命名白板"}</span>
            )}
            <button
              className="icon del"
              title="刪除白板"
              onClick={(e) => {
                e.stopPropagation();
                remove(b.id);
              }}
            >
              ×
            </button>
          </li>
        ))}
        {!list.length && <li className="none">沒有符合的白板</li>}
      </ul>
    </>
  );
}

function CardList({ query }: { query: string }) {
  const { store, openCard, setOpenCard } = useApp();
  const snap = useSnapshot(store);
  const list = useMemo(
    () =>
      Object.values(snap.cards)
        .filter((c) => match(c.title || "未命名卡片", query))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [snap.cards, query],
  );
  const usage = useMemo(() => {
    const m: Record<string, number> = {};
    for (const items of Object.values(snap.items)) {
      for (const it of Object.values(items)) if (it.type === "card") m[it.cardId] = (m[it.cardId] ?? 0) + 1;
    }
    return m;
  }, [snap.items]);

  return (
    <>
      <button className="new" onClick={() => setOpenCard(A.createCard(store))}>
        ＋ 新卡片
      </button>
      <ul className="list cards">
        {list.map((c) => (
          <li
            key={c.id}
            className={c.id === openCard ? "on" : ""}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(CARD_DRAG, c.id);
              e.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => setOpenCard(c.id)}
            title="點一下打開，拖到白板上放進去"
          >
            <div className="name">{c.title || "未命名卡片"}</div>
            <div className="snippet">{c.body.slice(0, 80)}</div>
            <div className="meta">{usage[c.id] ? `在 ${usage[c.id]} 個白板上` : "不在任何白板上"}</div>
          </li>
        ))}
        {!list.length && <li className="none">沒有符合的卡片</li>}
      </ul>
    </>
  );
}

/** 刪除卡片前提示它出現在幾個白板上 */
export function confirmDeleteCard(store: ReturnType<typeof useApp>["store"], cardId: string): boolean {
  const title = (store.cards.get(cardId)?.get("title") as string) || "未命名卡片";
  const n = A.boardsWithCard(store, cardId).length;
  const where = n ? `它出現在 ${n} 個白板上，會從這些白板一起移除。` : "它不在任何白板上。";
  if (!confirm(`永久刪除卡片「${title}」？\n${where}`)) return false;
  store.undo.stopCapturing();
  A.deleteCard(store, cardId);
  return true;
}
