// 勾選給 AI 的工作區（spec「伺服器的 MCP」設計圖 97；第二批 98、98b-2）：同意畫面和設定 › AI 的「修改工作區」共用。
// 每一列右邊是「可以修改」的開關（預設關，沒勾工作區時不能按）；檢視者、擁有者關掉修改的工作區寫「只能讀」。
import { ROLE_NAMES, type Role } from "../sync/server";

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

interface Props {
  list: AiWs[];
  checked: Set<string>;
  writable: Set<string>;
  onChange(checked: Set<string>, writable: Set<string>): void;
}

export function WsPicker({ list, checked, writable, onChange }: Props) {
  const flip = (id: string) => {
    const next = new Set(checked);
    const w = new Set(writable);
    // 取消勾選時「可以修改」一起關掉
    if (next.delete(id)) w.delete(id);
    else next.add(id);
    onChange(next, w);
  };
  const flipWrite = (id: string) => {
    const w = new Set(writable);
    if (!w.delete(id)) w.add(id);
    onChange(checked, w);
  };
  if (!list.length) return <p className="ai-empty">你在這台伺服器上還沒有工作區。</p>;
  return (
    <div className="ai-pick">
      <div className="ai-pick-head">
        <span>給 AI 讀的工作區</span>
        <span>可以修改</span>
      </div>
      {list.map((w) => {
        const sub = [ROLE_NAMES[w.role], `${w.members} 人`, ...(w.off ? ["擁有者關閉了 AI"] : w.hiddenBoards ? [`${w.hiddenBoards} 個白板不給 AI 讀`] : [])].join("・");
        const on = !w.off && checked.has(w.id);
        return (
          <div key={w.id} className={`ai-pick-row${w.off ? " off" : ""}`}>
            <label className="ai-pick-main">
              <input type="checkbox" disabled={w.off} checked={on} onChange={() => flip(w.id)} />
              <span className="set-row-text">
                <b>{w.name}</b>
                <small>{sub}</small>
              </span>
            </label>
            {!w.off &&
              (w.write ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={on && writable.has(w.id)}
                  aria-label={`「${w.name}」可以修改`}
                  className={`db-switch${on && writable.has(w.id) ? " on" : ""}`}
                  disabled={!on}
                  onClick={() => flipWrite(w.id)}
                />
              ) : (
                <span className="ai-pick-ro">只能讀</span>
              ))}
          </div>
        );
      })}
    </div>
  );
}
