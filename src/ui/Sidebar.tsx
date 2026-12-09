// 左側欄（照設計圖 01、07）：搜尋、白板／卡片庫切換、列表。依最後修改時間排序。
import { useMemo, useState } from "react";
import * as A from "../store/actions";
import type { Store } from "../store/doc";
import { useApp, useSnapshot, type SidebarTab } from "./app-state";
import { BOARD_DRAG, CARD_DRAG } from "./Canvas";
import { Icon } from "./Icon";
import { MoreMenu } from "./Menu";

interface Props {
  tab: SidebarTab;
  setTab(t: SidebarTab): void;
  onCollapse(): void;
}

export function Sidebar({ tab, setTab, onCollapse }: Props) {
  const { store } = useApp();
  const snap = useSnapshot(store);
  const [query, setQuery] = useState("");
  return (
    <aside className="sidebar">
      <div className="workspace">
        <span className="ws-mark">B</span>
        <span className="ws-name">Banyan</span>
        <button className="icon-btn ws-collapse" title="收起側欄" onClick={onCollapse}>
          <Icon name="dblL" size={16} />
        </button>
      </div>
      <label className="side-search">
        <Icon name="search" />
        <input placeholder="搜尋" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <button className={`side-nav${tab === "boards" ? " on" : ""}`} onClick={() => setTab("boards")}>
        <Icon name="board" />
        <span>白板</span>
        <span className="count">{Object.keys(snap.boards).length}</span>
      </button>
      <button className={`side-nav${tab === "cards" ? " on" : ""}`} onClick={() => setTab("cards")}>
        <Icon name="cards" />
        <span>卡片庫</span>
        <span className="count">{Object.keys(snap.cards).length}</span>
      </button>
      <div className="side-divider" />
      {tab === "boards" ? <BoardList query={query} /> : <CardList query={query} />}
    </aside>
  );
}

const match = (title: string, q: string) => !q.trim() || title.toLowerCase().includes(q.trim().toLowerCase());

export function confirmDeleteBoard(store: Store, id: string) {
  const title = (store.boards.get(id)?.get("title") as string) || "未命名白板";
  const n = A.boardEntryCount(store, id);
  const extra = n ? `\n有 ${n} 個白板放了它的入口，入口會一起移除。` : "";
  if (!confirm(`刪除白板「${title}」？\n上面的卡片會留在卡片庫。${extra}`)) return;
  store.undo.stopCapturing();
  A.deleteBoard(store, id);
}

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

  return (
    <>
      <div className="side-group">
        <span>白板</span>
        <button className="icon-btn" title="新白板" onClick={() => openBoard(A.createBoard(store, ""))}>
          <Icon name="plus" size={16} />
        </button>
      </div>
      <ul className="side-list">
        {list.map((b) => (
          <li
            key={b.id}
            className={`side-row${b.id === boardId ? " on" : ""}`}
            draggable={renaming !== b.id}
            onDragStart={(e) => {
              e.dataTransfer.setData(BOARD_DRAG, b.id);
              e.dataTransfer.effectAllowed = "copy";
            }}
            onClick={() => openBoard(b.id)}
            onDoubleClick={() => setRenaming(b.id)}
            title="點一下打開，雙擊改名，拖到白板上放入口"
          >
            <Icon name="board" />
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
            <MoreMenu
              className="row-more"
              title="白板選項"
              items={[
                { label: "重新命名", onSelect: () => setRenaming(b.id) },
                { label: "刪除白板", danger: true, onSelect: () => confirmDeleteBoard(store, b.id) },
              ]}
            />
          </li>
        ))}
        {!list.length && <li className="side-none">沒有符合的白板</li>}
        <li className="side-row side-new" onClick={() => openBoard(A.createBoard(store, ""))}>
          <Icon name="plus" />
          <span className="name">新白板</span>
        </li>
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
  /** 每張卡片出現在幾個白板，以及它在白板上用的顏色 */
  const usage = useMemo(() => {
    const m: Record<string, { n: number; color: string }> = {};
    for (const items of Object.values(snap.items)) {
      for (const it of Object.values(items)) {
        if (it.type !== "card") continue;
        const u = (m[it.cardId] ??= { n: 0, color: "default" });
        u.n++;
        if (u.color === "default") u.color = it.color;
      }
    }
    return m;
  }, [snap.items]);

  return (
    <>
      <div className="side-group">
        <span>卡片庫・依最後修改</span>
        <button className="icon-btn" title="新卡片" onClick={() => setOpenCard(A.createCard(store))}>
          <Icon name="plus" size={16} />
        </button>
      </div>
      <ul className="side-list">
        {list.map((c) => {
          const u = usage[c.id];
          return (
            <li
              key={c.id}
              className={`side-card${c.id === openCard ? " on" : ""}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(CARD_DRAG, c.id);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onClick={() => setOpenCard(c.id)}
              title="點一下打開，拖到白板上放進去"
            >
              <div className="name">
                {u && u.color !== "default" && <span className={`bar c-${u.color}`} />}
                {c.title || "未命名卡片"}
              </div>
              {c.body && <div className="snippet">{c.body}</div>}
              <div className="meta">{u ? `${u.n} 個白板` : "不在白板上"}</div>
            </li>
          );
        })}
        {!list.length && <li className="side-none">沒有符合的卡片</li>}
      </ul>
    </>
  );
}

/** 刪除卡片前提示它出現在幾個白板上 */
export function confirmDeleteCard(store: Store, cardId: string): boolean {
  const title = (store.cards.get(cardId)?.get("title") as string) || "未命名卡片";
  const n = A.boardsWithCard(store, cardId).length;
  const where = n ? `它出現在 ${n} 個白板上，會從這些白板一起移除。` : "它不在任何白板上。";
  if (!confirm(`永久刪除卡片「${title}」？\n${where}`)) return false;
  store.undo.stopCapturing();
  A.deleteCard(store, cardId);
  return true;
}
