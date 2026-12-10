// 資料庫頁（設計圖 39b）：列出所有白板上的資料庫，點一列跳過去。
import { useMemo, useState } from "react";
import { rowsOf } from "../store/database";
import { allDatabases, linksTo } from "../store/dbActions";
import { useApp, useSnapshot } from "./app-state";
import { Icon } from "./Icon";

export function DatabasesPage() {
  const { store, openDatabase } = useApp();
  const snap = useSnapshot(store);
  const [query, setQuery] = useState("");
  const all = useMemo(
    () =>
      allDatabases(store)
        .map(({ boardId, db }) => ({
          ref: { boardId, dbId: db.id },
          title: db.title,
          name: db.title || "未命名資料庫",
          board: snap.boards[boardId]?.title || "未命名白板",
          cards: rowsOf(snap.items[boardId] ?? {}, db.id).length,
          links: linksTo(store, db.id).length,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant")),
    [store, snap],
  );
  const q = query.trim().toLowerCase();
  const rows = all.filter((x) => `${x.name} ${x.board}`.toLowerCase().includes(q));

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <h1 className="page-title">資料庫</h1>
        </div>
        <label className="page-search">
          <Icon name="search" />
          <input placeholder="搜尋" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {!all.length ? (
          <div className="page-empty">沒有資料庫</div>
        ) : (
          <div className="dblist">
            <div className="dblist-head">
              <span>名稱</span>
              <span>所在白板</span>
              <span>卡片</span>
              <span>連結</span>
            </div>
            {rows.map((x) => (
              <button key={x.ref.dbId} className="dblist-row" onClick={() => openDatabase(x.ref)}>
                <span className="cell">
                  <Icon name="database" />
                  <span className={`name${x.title ? "" : " empty"}`}>{x.name}</span>
                </span>
                <span className="cell board">
                  <Icon name="board" size={16} />
                  <span className="label">{x.board}</span>
                </span>
                <span className="num">{x.cards}</span>
                <span className="num">{x.links}</span>
              </button>
            ))}
            {!rows.length && <div className="page-none">沒有符合的資料庫</div>}
          </div>
        )}
      </div>
    </div>
  );
}
