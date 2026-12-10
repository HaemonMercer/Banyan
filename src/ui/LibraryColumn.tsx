// 白板上的卡片庫右欄（設計圖 12、12b、12c）：可以摺疊；打開卡片時換成卡片面板，上方「← 卡片庫」回來。
import { useMemo, useState } from "react";
import { useApp, useSnapshot } from "./app-state";
import { CARD_DRAG } from "./Canvas";
import { CardPanel } from "./CardPanel";
import { Icon } from "./Icon";
import { Tip } from "./Menu";

export function LibraryColumn() {
  const { store, boardId, openCard, setOpenCard, libOpen, setLibOpen } = useApp();
  const snap = useSnapshot(store);
  const [query, setQuery] = useState("");

  /** 每張卡片在幾個白板，和是不是已經在這個白板上 */
  const usage = useMemo(() => {
    const m: Record<string, { n: number; here: boolean }> = {};
    for (const [bid, items] of Object.entries(snap.items)) {
      const seen = new Set<string>();
      for (const it of Object.values(items)) {
        if (it.type !== "card" || seen.has(it.cardId)) continue;
        seen.add(it.cardId);
        const u = (m[it.cardId] ??= { n: 0, here: false });
        u.n++;
        if (bid === boardId) u.here = true;
      }
    }
    return m;
  }, [snap.items, boardId]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.values(snap.cards)
      .filter((c) => !q || c.title.toLowerCase().includes(q) || c.body.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [snap.cards, query]);

  if (openCard && snap.cards[openCard]) {
    return (
      <div className="lib-col">
        <CardPanel cardId={openCard} inColumn />
      </div>
    );
  }

  if (!libOpen) {
    return (
      <div className="lib-col collapsed">
        <Tip label="展開卡片庫" shortcut="L">
          <button className="icon-btn" onClick={() => setLibOpen(true)}>
            <Icon name="dblL" size={16} />
          </button>
        </Tip>
        <button className="icon-btn" title="卡片庫" onClick={() => setLibOpen(true)}>
          <Icon name="cards" />
        </button>
      </div>
    );
  }

  return (
    <div className="lib-col">
      <div className="lib-head">
        <Tip label="摺疊" shortcut="L">
          <button className="icon-btn" onClick={() => setLibOpen(false)}>
            <Icon name="dblR" size={16} />
          </button>
        </Tip>
        <Icon name="cards" />
        <span className="lib-title">卡片庫</span>
      </div>
      <label className="lib-search">
        <Icon name="search" size={16} />
        <input placeholder="搜尋" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <ul className="lib-list">
        {list.map((c) => {
          const u = usage[c.id];
          return (
            <li
              key={c.id}
              className="lib-item"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(CARD_DRAG, c.id);
                e.dataTransfer.effectAllowed = "copy";
              }}
              onClick={() => setOpenCard(c.id)}
            >
              <div className={`lib-item-title${c.title ? "" : " empty"}`}>{c.title || "未命名卡片"}</div>
              {c.body && <div className="lib-item-body">{c.body.split("\n")[0]}</div>}
              <div className="lib-item-meta">
                {u ? `${u.n} 個白板` : "不在白板上"}
                {u?.here && (
                  <span className="here" title="在這個白板上" aria-label="在這個白板上">
                    <Icon name="board" size={13} />
                  </span>
                )}
              </div>
            </li>
          );
        })}
        {!list.length && <li className="side-none">{query ? "沒有符合的卡片" : "還沒有卡片"}</li>}
      </ul>
    </div>
  );
}
