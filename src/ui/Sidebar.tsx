// 左側欄（設計圖 09）：搜尋、「白板」「卡片庫」兩頁的入口、「最近」打開的白板和卡片。
import { useMemo, useState } from "react";
import { useApp, useSnapshot, type RecentItem } from "./app-state";
import { BOARD_DRAG, CARD_DRAG } from "./Canvas";
import { Icon } from "./Icon";
import { MoreMenu } from "./Menu";

const SEARCH_MAX = 20;

export function Sidebar({ onCollapse }: { onCollapse(): void }) {
  const { store, page, openPage, recent } = useApp();
  const snap = useSnapshot(store);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const results = useMemo<RecentItem[]>(() => {
    if (!q) return [];
    const hit = (t: string) => t.toLowerCase().includes(q);
    const boards = Object.values(snap.boards)
      .filter((b) => hit(b.title || "未命名白板"))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((b) => ({ kind: "board" as const, id: b.id }));
    const cards = Object.values(snap.cards)
      .filter((c) => hit(c.title || "未命名卡片"))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({ kind: "card" as const, id: c.id }));
    return [...boards, ...cards].slice(0, SEARCH_MAX);
  }, [q, snap.boards, snap.cards]);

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
        <input
          placeholder="搜尋"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setQuery("")}
        />
      </label>
      <button className={`side-nav${page.kind === "boards" ? " on" : ""}`} onClick={() => openPage("boards")}>
        <Icon name="board" />
        <span>白板</span>
        <span className="count">{Object.keys(snap.boards).length}</span>
      </button>
      <button className={`side-nav${page.kind === "cards" ? " on" : ""}`} onClick={() => openPage("cards")}>
        <Icon name="cards" />
        <span>卡片庫</span>
        <span className="count">{Object.keys(snap.cards).length}</span>
      </button>
      <div className="side-divider" />
      <div className="side-group">
        <span>{q ? "搜尋結果" : "最近"}</span>
      </div>
      <ul className="side-list">
        {(q ? results : recent).map((r) => (
          <RecentRow key={`${r.kind}:${r.id}`} item={r} removable={!q} />
        ))}
        {q && !results.length && <li className="side-none">沒有符合的白板或卡片</li>}
        {!q && !recent.length && <li className="side-none">打開過的白板和卡片會出現在這裡</li>}
      </ul>
    </aside>
  );
}

function RecentRow({ item, removable }: { item: RecentItem; removable: boolean }) {
  const { store, page, openBoard, openCard, setOpenCard, forgetRecent } = useApp();
  const snap = useSnapshot(store);
  const isBoard = item.kind === "board";
  const name = isBoard ? snap.boards[item.id]?.title || "未命名白板" : snap.cards[item.id]?.title || "未命名卡片";
  const on = isBoard ? page.kind === "board" && page.id === item.id : openCard === item.id;
  return (
    <li
      className={`side-row${on ? " on" : ""}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(isBoard ? BOARD_DRAG : CARD_DRAG, item.id);
        e.dataTransfer.effectAllowed = isBoard ? "move" : "copy";
      }}
      onClick={() => (isBoard ? openBoard(item.id) : setOpenCard(item.id))}
      title={isBoard ? "點一下打開，拖到白板上搬家" : "點一下打開，拖到白板上放進去"}
    >
      <Icon name={isBoard ? "board" : "card"} size={16} />
      <span className="name">{name}</span>
      {removable && (
        <MoreMenu className="row-more" title="選項" items={[{ label: "從最近移除", onSelect: () => forgetRecent(item) }]} />
      )}
    </li>
  );
}
