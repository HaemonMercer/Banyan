// 設定 › AI（spec「AI 管理資料（MCP）」設計圖 95、95b）：連接、各工作區的開關與權限。只有桌面版有。
import { useEffect, useState } from "react";
import type { Snapshot } from "../store/doc";
import { locals, remotes, ROLE_NAMES, servers, type Ws } from "../sync/server";
import type { Opened } from "../sync/session";
import type { ConfirmOpts } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { MoreMenu } from "../ui/Menu";
import { useAiStatus } from "./bridge";
import { setAiSetting, useAiSettings } from "./settings";

interface Props {
  now: Opened | null;
  ask(o: ConfirmOpts): Promise<boolean>;
  say(msg: string): void;
}

/** 這支程式的路徑（Claude 要用它啟動轉送程式） */
function useExe(): string | null {
  const [exe, setExe] = useState<string | null>(null);
  useEffect(() => {
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke<string>("mcp_exe").then(setExe, () => setExe(null)));
  }, []);
  return exe;
}

const shellQuote = (p: string) => (/^[\w./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`);
const isCode = (c: string | null) => !!c && /claude-code/i.test(c);
const isDesktopApp = (c: string | null) => !!c && !isCode(c) && /claude/i.test(c);
const viewer = (w: Ws) => w.kind === "remote" && w.role === "viewer";
const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).map((n) => `「${n}」`).join("")}等 ${list.length} 個` : list.map((n) => `「${n}」`).join(""));

/** 不給 AI 讀的白板名稱（只算最上面設定的那幾個） */
const hiddenBoards = (snap: Snapshot) => Object.values(snap.boards).filter((b) => b.aiHidden).map((b) => b.title || "未命名白板");

export function AiTab({ now, ask, say }: Props) {
  const settings = useAiSettings();
  const status = useAiStatus();
  const exe = useExe();
  const cmd = `claude mcp add banyan -- ${exe ? shellQuote(exe) : "banyan"} --mcp`;
  const all: Ws[] = [...remotes().filter((w) => servers().some((s) => s.url === w.server)), ...locals()].filter((w) => !w.archived);
  const snap = now?.store.getSnapshot();

  const copy = (text: string, msg: string) =>
    void navigator.clipboard.writeText(text).then(
      () => say(msg),
      () => say("沒有複製成功"),
    );

  /** 連線狀態那一行 */
  const connLine = (match: (c: string | null) => boolean) => {
    if (!status.conns.some((c) => match(c.client))) return <small>沒有連線</small>;
    const cur = all.find((w) => w.db === now?.ws.db);
    const on = cur && settings[cur.db]?.on;
    return (
      <small>
        <span className="ai-dot" />
        已連線・{cur ? (on ? `正在用「${cur.name}」` : `「${cur.name}」沒有開啟 AI`) : "沒有打開工作區"}
      </small>
    );
  };
  const others = status.conns.filter((c) => !isCode(c.client) && !isDesktopApp(c.client));

  const flip = async (w: Ws) => {
    const cur = settings[w.db];
    if (cur?.on) return setAiSetting(w.db, { on: false });
    const members = w.kind === "remote" ? (w.members ?? 1) : 1;
    const shared = members > 1;
    // 正在打開的工作區才數得出內容
    const mine = now?.ws.db === w.db ? now.store.getSnapshot() : null;
    const counts = mine
      ? [
          ...(shared ? [`${members} 位成員`] : []),
          `${Object.keys(mine.cards).length} 張卡片`,
          `${Object.keys(mine.docs).length} 份文件`,
          `${Object.values(mine.media).filter((m) => m.kind === "pdf").length} 個 PDF`,
        ].join("・")
      : shared
        ? `${members} 位成員`
        : "";
    const hidden = mine ? hiddenBoards(mine) : [];
    const ok = await ask({
      title: `讓 AI 使用「${w.name}」？`,
      body: `AI 讀到的卡片、文件和 PDF 會送到你使用的 AI 公司${shared ? "，包括其他成員寫的內容" : ""}。${viewer(w) ? "你在這個工作區是檢視者，AI 只能讀。" : ""}`,
      detail: counts || undefined,
      detailHint: mine ? { icon: "eyeOff", text: hidden.length ? `${names(hidden)}白板不給 AI 讀` : "沒有白板設成不給 AI 讀" } : undefined,
      note: mine ? undefined : "私密的白板可以在白板右上的「⋯」設成不給 AI 讀。",
      confirmLabel: "開啟",
    });
    if (ok) setAiSetting(w.db, { on: true, ...(viewer(w) ? { write: false } : {}) });
  };

  return (
    <div className="set-ai">
      <h1>AI</h1>
      <div className="set-card ai-card">
        <div className="ai-label">連接</div>
        {status.error && <p className="ai-error">{status.error}</p>}
        <div className="ai-conn">
          <Icon name="laptop" />
          <span className="set-row-text">
            <b>Claude 桌面版</b>
            {connLine(isDesktopApp)}
          </span>
          <MoreMenu
            title="Claude 桌面版"
            items={[
              {
                label: "複製設定",
                icon: "copy",
                onSelect: () =>
                  copy(
                    JSON.stringify({ mcpServers: { banyan: { command: exe ?? "banyan", args: ["--mcp"] } } }, null, 2),
                    "已複製，貼到 Claude 桌面版的 claude_desktop_config.json，再重新打開 Claude",
                  ),
              },
            ]}
          />
        </div>
        <div className="ai-sep" />
        <div className="ai-conn">
          <Icon name="terminal" />
          <span className="set-row-text">
            <b>Claude Code</b>
            {connLine(isCode)}
          </span>
        </div>
        <div className="ai-cmd">
          <code>{cmd}</code>
          <button className="btn" onClick={() => copy(cmd, "已複製，貼到終端機執行")}>
            複製
          </button>
        </div>
        {others.length > 0 && (
          <>
            <div className="ai-sep" />
            <div className="ai-conn">
              <Icon name="sparkle" />
              <span className="set-row-text">
                <b>{[...new Set(others.map((c) => c.client ?? "其他 AI"))].join("、")}</b>
                <small>
                  <span className="ai-dot" />
                  已連線
                </small>
              </span>
            </div>
          </>
        )}
      </div>

      <div className="set-card ai-card">
        <div className="ai-ws-head">
          <span>工作區</span>
          <span>AI 可以</span>
        </div>
        {all.length === 0 && <p className="ai-empty">還沒有工作區</p>}
        {all.map((w) => {
          const s = settings[w.db];
          const ro = viewer(w);
          const hidden = now?.ws.db === w.db && snap ? hiddenBoards(snap).length : 0;
          const sub =
            w.kind === "remote"
              ? `${ROLE_NAMES[w.role]}${w.members ? `・${w.members} 人` : ""}${hidden ? `・${hidden} 個白板不給 AI 讀` : ""}`
              : `這台裝置${hidden ? `・${hidden} 個白板不給 AI 讀` : ""}`;
          return (
            <div key={w.db} className="ai-ws">
              <Icon name={w.kind === "local" ? "laptop" : "board"} />
              <span className="set-row-text">
                <b>{w.name}</b>
                <small>{sub}</small>
              </span>
              <select
                className="db-select ai-perm"
                aria-label={`AI 在「${w.name}」可以做什麼`}
                disabled={ro}
                value={ro || !s?.write ? "read" : "write"}
                onChange={(e) => setAiSetting(w.db, { write: e.target.value === "write" })}
              >
                <option value="write">可以修改</option>
                <option value="read">只能讀</option>
              </select>
              <button
                type="button"
                role="switch"
                aria-checked={!!s?.on}
                aria-label={`讓 AI 使用「${w.name}」`}
                className={`db-switch${s?.on ? " on" : ""}`}
                onClick={() => void flip(w)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
