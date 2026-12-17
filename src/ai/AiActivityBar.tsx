// AI 正在改的提示（spec「伺服器的 MCP 第二批」設計圖 98e）：畫面上方中間，深色，「陳柏宇的 Claude 正在修改「第二章」」和「查看」。
// 改到的卡片在目前的白板上就寫白板名稱；使用者看不到的地方被改，只出現提示，不跳過去。
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { openAiChanges, useAiActivity } from "./activity";

export function AiActivityBar() {
  const { store, boardId } = useApp();
  const snap = useSnapshot(store);
  const a = useAiActivity();
  if (!a) return null;
  const items = boardId ? Object.values(snap.items[boardId] ?? {}) : [];
  const here = items.some((it) => it.type === "card" && a.cards.includes(it.cardId));
  const what = here ? `「${snap.boards[boardId]?.title || "未命名白板"}」` : a.cards.length === 1 ? `「${snap.cards[a.cards[0]]?.name || "未命名卡片"}」` : `${a.cards.length} 張卡片`;
  return (
    <div className="ai-bar" role="status">
      <Icon name="sparkle" size={14} />
      <span>
        {a.who} 正在修改{what}
      </span>
      <button onClick={() => openAiChanges(a.batch)}>查看</button>
    </div>
  );
}
