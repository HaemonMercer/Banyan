// 勾選給 AI 的工作區（spec「伺服器的 MCP」設計圖 97；第三批 98i）：同意畫面和設定 › AI 的「修改工作區」共用。
// 勾了的工作區右邊是選單「只能讀／可以修改／可以修改和刪除」（預設只能讀）；檢視者、擁有者關掉修改的工作區寫「只能讀」。
import { ROLE_NAMES, type Role } from "../sync/server";
import { Icon } from "../ui/Icon";
import { Popover } from "../ui/Menu";

export interface AiWs {
  id: string;
  name: string;
  role: Role;
  members: number;
  /** 擁有者關掉了「成員可以用 AI」 */
  off: boolean;
  /** AI 能不能修改：不是檢視者，擁有者也沒有關掉「成員的 AI 可以修改」 */
  write: boolean;
  hiddenBoards?: number;
}

export type Level = "read" | "write" | "delete";
/** 勾選的工作區和各自的等級；沒勾的不在裡面 */
export type Levels = Map<string, Level>;

export const LEVELS: { level: Level; label: string; note: string }[] = [
  { level: "read", label: "只能讀", note: "搜尋和閱讀" },
  { level: "write", label: "可以修改", note: "新增、修改、整理" },
  { level: "delete", label: "可以修改和刪除", note: "刪除的 30 天內能還原" },
];
const labelOf = (l: Level) => LEVELS.find((x) => x.level === l)!.label;

/** 送給伺服器的三份清單 */
export const listsOf = (levels: Levels) => ({
  workspaces: [...levels.keys()],
  writable: [...levels].filter(([, l]) => l !== "read").map(([id]) => id),
  deletable: [...levels].filter(([, l]) => l === "delete").map(([id]) => id),
});

export function WsPicker({ list, levels, onChange }: { list: AiWs[]; levels: Levels; onChange(levels: Levels): void }) {
  const put = (id: string, level: Level | null) => {
    const next = new Map(levels);
    if (level) next.set(id, level);
    else next.delete(id);
    onChange(next);
  };
  if (!list.length) return <p className="ai-empty">你在這台伺服器上還沒有工作區。</p>;
  return (
    <div className="ai-pick">
      <div className="ai-pick-head">
        <span>給 AI 讀的工作區</span>
        <span>AI 可以做什麼</span>
      </div>
      {list.map((w) => {
        const sub = [ROLE_NAMES[w.role], `${w.members} 人`, ...(w.off ? ["擁有者關閉了 AI"] : w.hiddenBoards ? [`${w.hiddenBoards} 個白板不給 AI 讀`] : [])].join("・");
        const now = w.off ? undefined : levels.get(w.id);
        return (
          <div key={w.id} className={`ai-pick-row${w.off ? " off" : ""}`}>
            <label className="ai-pick-main">
              <input type="checkbox" disabled={w.off} checked={!!now} onChange={() => put(w.id, now ? null : "read")} />
              <span className="set-row-text">
                <b>{w.name}</b>
                <small>{sub}</small>
              </span>
            </label>
            {now &&
              (w.write ? (
                <Popover
                  className="ai-level"
                  align="right"
                  button={(open, toggle) => (
                    <button type="button" className="ai-level-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`AI 在「${w.name}」可以做什麼：${labelOf(now)}`} onClick={toggle}>
                      {labelOf(now)}
                      <Icon name="chevD" size={14} />
                    </button>
                  )}
                >
                  {(close) => (
                    <div role="menu">
                      {LEVELS.map((l) => (
                        <button
                          type="button"
                          key={l.level}
                          role="menuitemradio"
                          aria-checked={l.level === now}
                          className={l.level === now ? "on" : ""}
                          onClick={() => {
                            put(w.id, l.level);
                            close();
                          }}
                        >
                          <b>{l.label}</b>
                          <small>{l.note}</small>
                        </button>
                      ))}
                    </div>
                  )}
                </Popover>
              ) : (
                <span className="ai-pick-ro">只能讀</span>
              ))}
          </div>
        );
      })}
    </div>
  );
}
