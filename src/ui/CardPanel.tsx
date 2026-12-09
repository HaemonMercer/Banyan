// 右側面板：完整編輯一張卡片，列出它出現在哪些白板。
import * as A from "../store/actions";
import { useApp, useSnapshot } from "./app-state";
import { AutoTextarea } from "./AutoTextarea";
import { confirmDeleteCard } from "./Sidebar";

export function CardPanel({ cardId }: { cardId: string }) {
  const { store, setOpenCard, openBoard } = useApp();
  const snap = useSnapshot(store);
  const card = snap.cards[cardId];
  if (!card) return null;
  const boards = A.boardsWithCard(store, cardId).map((id) => snap.boards[id]).filter(Boolean);

  return (
    <aside className="panel">
      <div className="panel-head">
        <span className="muted">卡片</span>
        <button className="icon" title="關閉" onClick={() => setOpenCard(null)}>
          ×
        </button>
      </div>
      <div className="panel-body">
        <input
          className="panel-title"
          value={card.title}
          placeholder="未命名卡片"
          onChange={(e) => A.setCardTitle(store, cardId, e.target.value)}
        />
        <AutoTextarea
          className="panel-text"
          value={card.body}
          placeholder="內容"
          onChange={(v) => A.setCardBody(store, cardId, v)}
        />
      </div>
      <div className="panel-foot">
        <div className="muted">出現在</div>
        {boards.length ? (
          <ul>
            {boards.map((b) => (
              <li key={b.id}>
                <button className="link" onClick={() => openBoard(b.id, { focusCard: cardId })}>
                  {b.title || "未命名白板"}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="muted small">不在任何白板上，可以從卡片庫拖進白板。</div>
        )}
        <button
          className="danger"
          onClick={() => {
            if (confirmDeleteCard(store, cardId)) setOpenCard(null);
          }}
        >
          永久刪除卡片
        </button>
      </div>
    </aside>
  );
}
