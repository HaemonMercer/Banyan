// 左側欄（設計圖 09、39b、75、76、106）：搜尋、「白板」「卡片庫」「關係圖」「文獻庫」「媒體庫」「資料庫」「行事曆」的入口、「最近」打開的白板、卡片和文件。
import { own } from "../store/doc";
import { useMemo, useState } from "react";
import { allDatabases } from "../store/dbActions";
import { refIds } from "../store/refs";
import { REFS_BOARD } from "../refs/ids";
import { findDoc } from "../store/docs";
import { useApp, useSnapshot, type RecentItem } from "./app-state";
import { BOARD_DRAG, CARD_DRAG } from "./Canvas";
import { nameHas } from "../store/database";
import { Icon } from "./Icon";
import { useTodayCount } from "./CalendarPage";
import { MoreMenu } from "./Menu";
import { WorkspaceMenu } from "../sync/WorkspaceMenu";
import { aiHiddenBy } from "../ai/scope";
import { AiHiddenMark } from "../ai/AiHiddenMark";

const SEARCH_MAX = 20;

type SideItem = RecentItem | { kind: "database"; id: string; boardId: string; name: string };

export function Sidebar({ onCollapse, className }: { onCollapse(): void; className?: string }) {
  const { store, page, openPage, showDatabase, showRefs, recent } = useApp();
  const snap = useSnapshot(store);
  const refCount = useMemo(() => refIds(snap).length, [snap]);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const todayCount = useTodayCount();

  const results = useMemo<SideItem[]>(() => {
    if (!q) return [];
    const hit = (t: string) => t.toLowerCase().includes(q);
    const boards = Object.values(snap.boards)
      .filter((b) => hit(b.title || "未命名白板"))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((b) => ({ kind: "board" as const, id: b.id }));
    const cards = Object.values(snap.cards)
      .filter((c) => hit(c.name || "未命名卡片") || nameHas(c, q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({ kind: "card" as const, id: c.id }));
    const docs = Object.values(snap.docs)
      .filter((d) => hit(d.name || "未命名文件") && findDoc(store, d.id))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((d) => ({ kind: "doc" as const, id: d.id }));
    const dbs = allDatabases(store)
      .filter(({ boardId }) => boardId !== REFS_BOARD)
      .map(({ boardId, db }) => ({ kind: "database" as const, id: db.id, boardId, name: db.title || "未命名資料庫" }))
      .filter((d) => hit(d.name))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
    return [...boards, ...docs, ...dbs, ...cards].slice(0, SEARCH_MAX);
  }, [q, store, snap]);

  return (
    <aside className={`sidebar${className ? ` ${className}` : ""}`}>
      <div className="workspace">
        <WorkspaceMenu />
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
        <span className="count">{own(store, snap.cards).length}</span>
      </button>
      <button className={`side-nav${page.kind === "graph" ? " on" : ""}`} onClick={() => openPage("graph")}>
        <Icon name="graph" />
        <span>關係圖</span>
      </button>
      <button className={`side-nav${page.kind === "refs" ? " on" : ""}`} onClick={() => showRefs()}>
        <Icon name="ref" />
        <span>文獻庫</span>
        <span className="count">{refCount}</span>
      </button>
      <button className={`side-nav${page.kind === "media" ? " on" : ""}`} onClick={() => openPage("media")}>
        <Icon name="image" />
        <span>媒體庫</span>
        <span className="count">{own(store, snap.media).length}</span>
      </button>
      <button className={`side-nav${page.kind === "databases" ? " on" : ""}`} onClick={() => openPage("databases")}>
        <Icon name="database" />
        <span>資料庫</span>
        <span className="count">{allDatabases(store).filter(({ boardId }) => boardId !== REFS_BOARD).length}</span>
      </button>
      <button className={`side-nav${page.kind === "calendar" ? " on" : ""}`} onClick={() => openPage("calendar")}>
        <Icon name="calendar" />
        <span>行事曆</span>
        <span className="count">{todayCount}</span>
      </button>
      <div className="side-divider" />
      <div className="side-group">
        <span>{q ? "搜尋結果" : "最近"}</span>
      </div>
      <ul className="side-list">
        {(q ? results : recent).map((r) =>
          r.kind === "database" ? (
            <li key={`database:${r.id}`} className="side-row" onClick={() => showDatabase(r.id)}>
              <Icon name="database" size={16} />
              <span className="name">{r.name}</span>
            </li>
          ) : (
            <RecentRow key={`${r.kind}:${r.id}`} item={r} removable={!q} />
          ),
        )}
        {q && !results.length && <li className="side-none">沒有符合的項目</li>}
      </ul>
    </aside>
  );
}

function RecentRow({ item, removable }: { item: RecentItem; removable: boolean }) {
  const { store, page, openBoard, openCard, setOpenCard, forgetRecent } = useApp();
  const snap = useSnapshot(store);
  const isBoard = item.kind === "board";
  const isDoc = item.kind === "doc";
  const open = () => {
    if (isBoard) return openBoard(item.id);
    if (!isDoc) return setOpenCard(item.id);
    const at = findDoc(store, item.id);
    if (at) openBoard(at.boardId, { focusItem: at.itemId });
  };
  const name = isDoc ? snap.docs[item.id]?.name || "未命名文件" : isBoard ? snap.boards[item.id]?.title || "未命名白板" : snap.cards[item.id]?.name || "未命名卡片";
  const on = isBoard ? page.kind === "board" && page.id === item.id : !isDoc && openCard === item.id;
  return (
    <li
      className={`side-row${on ? " on" : ""}`}
      draggable={!isDoc}
      data-drop-board={isBoard ? item.id : undefined}
      onDragStart={(e) => {
        e.dataTransfer.setData(isBoard ? BOARD_DRAG : CARD_DRAG, item.id);
        e.dataTransfer.effectAllowed = isBoard ? "move" : "copy";
      }}
      onClick={open}
    >
      <Icon name={isDoc ? "doc" : isBoard ? "board" : snap.cards[item.id]?.ref ? "ref" : snap.cards[item.id]?.idea ? "idea" : "card"} size={16} />
      <span className="name">
        {name}
        {isBoard && aiHiddenBy(snap.boards, item.id) && <AiHiddenMark />}
      </span>
      {removable && (
        <MoreMenu className="row-more" title="選項" items={[{ label: "從最近移除", onSelect: () => forgetRecent(item) }]} />
      )}
    </li>
  );
}
