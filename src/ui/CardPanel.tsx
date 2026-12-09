// 右側卡片面板（照設計圖 02）：像打開一頁筆記，大標題、寬鬆的內文；上方是「出現在」哪些白板。
import { useState } from "react";
import * as A from "../store/actions";
import { useApp, useSnapshot } from "./app-state";
import { AutoTextarea } from "./AutoTextarea";
import { Icon } from "./Icon";
import { MoreMenu } from "./Menu";
import { confirmDeleteCard } from "./Sidebar";

export function CardPanel({ cardId }: { cardId: string }) {
  const { store, setOpenCard, openBoard } = useApp();
  const snap = useSnapshot(store);
  const [wide, setWide] = useState(false);
  const card = snap.cards[cardId];
  if (!card) return null;
  const boards = A.boardsWithCard(store, cardId).map((id) => snap.boards[id]).filter(Boolean);

  return (
    <aside className={`panel${wide ? " wide" : ""}`}>
      <div className="panel-head">
        <button className="icon-btn" title="關閉" onClick={() => setOpenCard(null)}>
          <Icon name="dblR" size={16} />
        </button>
        <span className="grow" />
        <MoreMenu
          title="卡片選項"
          items={[{ label: "永久刪除卡片", danger: true, onSelect: () => confirmDeleteCard(store, cardId) && setOpenCard(null) }]}
        />
        <button className="icon-btn" title={wide ? "縮回" : "放寬面板"} onClick={() => setWide(!wide)}>
          <Icon name="expand" size={16} />
        </button>
      </div>
      <div className="panel-body">
        <div className="appears">
          <span className="appears-label">出現在</span>
          {boards.length ? (
            boards.map((b) => (
              <button key={b.id} className="chip" onClick={() => openBoard(b.id, { focusCard: cardId })}>
                <Icon name="board" size={15} />
                {b.title || "未命名白板"}
              </button>
            ))
          ) : (
            <span className="appears-none">不在任何白板上，可以從卡片庫拖進白板</span>
          )}
        </div>
        <input
          className="panel-title"
          value={card.title}
          placeholder="未命名卡片"
          onChange={(e) => A.setCardTitle(store, cardId, e.target.value)}
        />
        <AutoTextarea
          className="panel-text"
          value={card.body}
          placeholder="輸入 / 插入區塊"
          onChange={(v) => A.setCardBody(store, cardId, v)}
        />
      </div>
    </aside>
  );
}
