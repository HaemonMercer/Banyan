// AI 正在改的提示（spec「伺服器的 MCP 第二批」設計圖 98e）：畫面上方中間，深色，「陳柏宇的 Claude 正在修改「第二章」」和「查看」。
// 改到的卡片在目前的白板上就寫白板名稱；使用者看不到的地方被改，只出現提示，不跳過去。
import { isLoose } from "../store/doc";
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { openAiChanges, useAiActivity } from "./activity";

export function AiActivityBar() {
  const { store, boardId } = useApp();
  const snap = useSnapshot(store);
  const a = useAiActivity();
  if (!a) return null;
  const touched = (b: string) => Object.values(snap.items[b] ?? {}).some((it) => a.items.includes(it.id) || (it.type === "card" && a.cards.includes(it.cardId)));
  // 目前的白板優先；只動了白板上的東西（沒有改卡片）就找是哪一個白板
  const at = boardId && touched(boardId) ? boardId : !a.cards.length ? Object.keys(snap.items).find((b) => !isLoose(b) && touched(b)) : undefined;
  const what = at ? `「${snap.boards[at]?.title || "未命名白板"}」` : a.cards.length === 1 ? `「${snap.cards[a.cards[0]]?.name || "未命名卡片"}」` : a.cards.length ? `${a.cards.length} 張卡片` : "這個工作區";
  return (
    <div className="ai-bar" role="status">
      <Icon name="sparkle" size={14} />
      <span>
        {a.gone ? `${a.who} 刪除了${/^\d/.test(a.gone) ? " " : ""}${a.gone}` : `${a.who} 正在修改${what}`}
      </span>
      <button onClick={() => openAiChanges(a.batch)}>查看</button>
    </div>
  );
}
