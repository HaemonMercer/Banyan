import { Icon } from "../ui/Icon";

/** 白板名稱旁的劃掉的眼睛：這個白板不給 AI 讀（設計圖 95d） */
export function AiHiddenMark() {
  return (
    <span className="ai-hidden" title="不給 AI 讀">
      <Icon name="eyeOff" size={14} />
    </span>
  );
}
