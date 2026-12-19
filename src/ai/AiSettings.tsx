// 設定 › AI（spec「伺服器的 MCP」設計圖 97b；第二批 98b、98b-2；其他 AI 工具 98g）：連接網址、各家的步驟、已連線的 AI 工具、
// 「AI 的修改」的入口。網頁版和桌面版都有；看的是登入的伺服器（有好幾台時可以切換）。
import { useEffect, useState } from "react";
import { Actions, messageOf, Modal } from "../sync/Modal";
import { ApiError, call, remotes, servers, type ServerInfo, type Ws } from "../sync/server";
import { Offline } from "../sync/dialogs";
import type { Opened } from "../sync/session";
import type { ConfirmOpts } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { MoreMenu } from "../ui/Menu";
import { openAiChanges } from "./activity";
import { WsPicker, type AiWs } from "./WsPicker";

interface Grant {
  id: string;
  name: string;
  workspaces: { id: string; name: string; write: boolean }[];
  createdAt: number;
  usedAt: number | null;
}
interface Info {
  url: string;
  grants: Grant[];
  workspaces: AiWs[];
  /** 今天幾批 AI 的修改、最近一批 */
  changes: { today: number; latest: { ws: string; wsName: string; text: string; at: number } | null };
}

interface Props {
  now: Opened | null;
  ask(o: ConfirmOpts): Promise<boolean>;
  say(msg: string): void;
  /** 打開工作區（「AI 的修改」在別的工作區時） */
  open(w: Ws): void;
  close(): void;
}

const DAY = 86400_000;
const md = (t: number) => `${new Date(t).getMonth() + 1} 月 ${new Date(t).getDate()} 日`;
/** 最後使用：剛剛、幾分鐘前、幾小時前、昨天、幾月幾日 */
export function usedText(t: number | null, now = Date.now()): string {
  if (!t) return "還沒使用";
  const d = now - t;
  if (d < 60_000) return "剛剛使用";
  if (d < 3600_000) return `${Math.floor(d / 60_000)} 分鐘前使用`;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (t >= midnight) return `${Math.floor(d / 3600_000)} 小時前使用`;
  if (t >= midnight - DAY) return "昨天使用";
  return `${md(t)}使用`;
}

/** 只有 Tailscale 的網址：網頁版的 AI 從外面連不到 */
export const tailnetOnly = (url: string) => {
  try {
    const h = new URL(url).hostname;
    return h.endsWith(".ts.net") || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h);
  } catch {
    return false;
  }
};

/** 已連線那一列的工作區：可以修改的後面寫出來，全部只能讀的另外寫 */
export function grantText(g: Pick<Grant, "workspaces">): string {
  if (!g.workspaces.length) return "沒有工作區";
  const names = g.workspaces.map((w) => (w.write ? `${w.name}（可以修改）` : w.name)).join("、");
  return g.workspaces.some((w) => w.write) ? names : `${names}・只能讀`;
}

/** 各家 AI 工具怎麼加上 Banyan（設計圖 98g-2） */
interface Tool {
  name: string;
  web: { title: string; how: string; limit?: string };
  cli?: { title: string; note?: string; cmds(url: string): string[] };
}
const TOOLS: Tool[] = [
  {
    name: "Claude",
    web: { title: "Claude 網頁版、桌面版、手機", how: "在「設定 › 連接器 › 新增自訂連接器」貼上網址" },
    cli: { title: "Claude Code", cmds: (u) => [`claude mcp add --transport http banyan ${u}`] },
  },
  {
    name: "ChatGPT",
    web: { title: "ChatGPT 網頁版", how: "在 chatgpt.com/plugins › ＋ › Add custom MCP server 貼上網址", limit: "ChatGPT 的說明只列出 Business、Enterprise、Edu 方案" },
    cli: { title: "Codex CLI", cmds: (u) => [`codex mcp add banyan --url ${u}`, "codex mcp login banyan"] },
  },
  {
    name: "Gemini",
    web: { title: "Gemini 網頁版", how: "在「Settings › Connected Apps › Custom apps」貼上網址", limit: "只開放美國、滿 18 歲的個人 Google 帳號，介面要用英文" },
    cli: { title: "Gemini CLI", note: "第二行在 Gemini CLI 裡輸入", cmds: (u) => [`gemini mcp add --transport http banyan ${u}`, "/mcp auth banyan"] },
  },
  { name: "其他", web: { title: "其他 AI 工具", how: "貼上網址，登入方式選 OAuth。AI 工具要支援 MCP（Streamable HTTP）。" } },
];

const hm = (t: number) => new Date(t).toTimeString().slice(0, 5);

export function AiTab({ now, ask, say, open, close }: Props) {
  const list = servers();
  const [url, setUrl] = useState(now?.ws.kind === "remote" ? now.ws.server : list[0]?.url);
  const server = list.find((s) => s.url === url) ?? list[0];
  if (!server)
    return (
      <div className="set-page set-ai">
        <h1>AI</h1>
        <div className="set-card">
          <p>AI 讀的是伺服器上的工作區。先登入 Banyan 伺服器，才能讓 AI 連線。</p>
        </div>
      </div>
    );
  return (
    <div className="set-page set-ai">
      <h1>
        AI{list.length > 1 && <small>{new URL(server.url).host}</small>}
      </h1>
      {list.length > 1 && (
        <select className="db-select ai-server" aria-label="伺服器" value={server.url} onChange={(e) => setUrl(e.target.value)}>
          {list.map((s) => (
            <option key={s.url} value={s.url}>
              {new URL(s.url).host}
            </option>
          ))}
        </select>
      )}
      <AiServer
        key={server.url}
        server={server}
        ask={ask}
        say={say}
        openChanges={(id) => {
          // 「AI 的修改」看的是一個工作區：是目前的就直接打開，不是就先換過去
          const w = remotes().find((x) => x.server === server.url && x.id === id);
          if (!w) return say("這台裝置還沒有這個工作區，先到「工作區」打開它");
          close();
          if (now?.ws.db !== w.db) open(w);
          openAiChanges(undefined, w.db);
        }}
      />
    </div>
  );
}

function AiServer({ server, ask, say, openChanges }: { server: ServerInfo; ask: Props["ask"]; say: Props["say"]; openChanges(ws: string): void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [editing, setEditing] = useState<Grant | null>(null);
  const [tool, setTool] = useState(TOOLS[0]);

  const load = async () => {
    try {
      setInfo(await call<Info>(server.url, "GET", "/api/ai"));
      setOffline(false);
      setError("");
    } catch (e) {
      if (e instanceof ApiError && e.status === 0) setOffline(true);
      else setError(messageOf(e));
    }
  };
  useEffect(() => void load(), []);

  const copy = (text: string, msg: string) =>
    void navigator.clipboard.writeText(text).then(
      () => say(msg),
      () => say("沒有複製成功，請自己選取複製"),
    );
  const disconnect = async (g: Grant) => {
    const ok = await ask({
      title: `中斷「${g.name}」的連線？`,
      body: `「${g.name}」之後讀不到你的 Banyan；要再用，得在 AI 工具重新連線。`,
      confirmLabel: "中斷連線",
      danger: true,
    });
    if (!ok) return;
    try {
      await call(server.url, "DELETE", `/api/ai/grants/${g.id}`);
      say("已中斷連線");
    } catch (e) {
      say(messageOf(e));
    }
    await load();
  };

  if (offline)
    return (
      <div className="set-card">
        <Offline onRetry={() => void load()} />
      </div>
    );
  if (!info) return error ? <div className="form-error">{error}</div> : null;
  // 「其他」可能是本機的工具，不變灰
  const noWeb = !!tool.cli && tailnetOnly(info.url);
  return (
    <>
      <div className="set-card ai-card">
        <div className="ai-label">連接器</div>
        <div className="ai-conn">
          <Icon name="link" />
          <span className="set-row-text">
            <b>連接網址</b>
            <small>貼到支援 MCP 的 AI 工具，再用 Banyan 帳號登入</small>
          </span>
        </div>
        <Command text={info.url} onCopy={() => copy(info.url, "已複製網址")} />
        <div className="ai-sep" />
        <div className="ai-tools" role="group" aria-label="AI 工具">
          {TOOLS.map((t) => (
            <button key={t.name} className={t === tool ? "on" : ""} aria-pressed={t === tool} onClick={() => setTool(t)}>
              {t.name}
            </button>
          ))}
        </div>
        <div className={`ai-conn${noWeb ? " off" : ""}`}>
          <Icon name="link" />
          <span className="set-row-text">
            <b>{tool.web.title}</b>
            <small>{tool.web.how}</small>
            {noWeb ? <small className="ai-why">這個網址只有同一個 Tailscale 網路裡的電腦連得到，網頁版連不到</small> : tool.web.limit && <small>{tool.web.limit}</small>}
          </span>
        </div>
        {tool.cli && (
          <>
            <div className="ai-sep" />
            <div className="ai-conn">
              <Icon name="terminal" />
              <span className="set-row-text">
                <b>{tool.cli.title}</b>
                {tool.cli.note && <small>{tool.cli.note}</small>}
              </span>
            </div>
            {tool.cli.cmds(info.url).map((c) => (
              <Command key={c} text={c} onCopy={() => copy(c, c.startsWith("/") ? "已複製" : "已複製，貼到終端機執行")} />
            ))}
          </>
        )}
      </div>

      <div className="set-card ai-card">
        <div className="ai-label">已連線</div>
        {error && <div className="form-error">{error}</div>}
        {info.grants.length === 0 && <p className="ai-empty">還沒有連線。照上面的步驟加上 Banyan。</p>}
        {info.grants.map((g) => (
          <div key={g.id} className="ai-grant">
            <Icon name="sparkle" />
            <span className="set-row-text">
              <b>{g.name}</b>
              <small>{[grantText(g), usedText(g.usedAt), `${md(g.createdAt)}連線`].join("・")}</small>
            </span>
            <MoreMenu
              title={`「${g.name}」的選項`}
              items={[
                { label: "修改工作區", onSelect: () => setEditing(g) },
                { label: "中斷連線", danger: true, onSelect: () => void disconnect(g) },
              ]}
            />
          </div>
        ))}
      </div>

      {info.changes.latest && (
        <button type="button" className="set-card ai-card ai-changes-row" onClick={() => openChanges(info.changes.latest!.ws)}>
          <Icon name="clock" />
          <span className="set-row-text">
            <b>AI 的修改</b>
            <small>
              {info.changes.today ? `今天 ${info.changes.today} 批・最近一批：` : "最近一批："}
              {info.changes.latest.text}（{info.changes.latest.wsName}，{hm(info.changes.latest.at)}）
            </small>
          </span>
          <Icon name="chevR" />
        </button>
      )}
      {editing && (
        <EditDialog
          grant={editing}
          list={info.workspaces}
          onClose={() => setEditing(null)}
          onSave={async (ids, writable) => {
            await call(server.url, "PATCH", `/api/ai/grants/${editing.id}`, { workspaces: ids, writable });
            setEditing(null);
            say("已儲存");
            await load();
          }}
        />
      )}
    </>
  );
}

function Command({ text, onCopy }: { text: string; onCopy(): void }) {
  return (
    <div className="ai-cmd">
      <code>{text}</code>
      <button className="btn" onClick={onCopy}>
        複製
      </button>
    </div>
  );
}

function EditDialog({ grant, list, onSave, onClose }: { grant: Grant; list: AiWs[]; onSave(ids: string[], writable: string[]): Promise<void>; onClose(): void }) {
  const [checked, setChecked] = useState(() => new Set(grant.workspaces.map((w) => w.id)));
  const [writable, setWritable] = useState(() => new Set(grant.workspaces.filter((w) => w.write).map((w) => w.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Modal title={`「${grant.name}」可以用的工作區`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!checked.size) return setError("至少要勾一個工作區；不想給讀就中斷連線。");
          setBusy(true);
          try {
            await onSave([...checked], [...writable].filter((id) => checked.has(id)));
          } catch (err) {
            setError(messageOf(err));
            setBusy(false);
          }
        }}
      >
        <WsPicker
          list={list}
          checked={checked}
          writable={writable}
          onChange={(c, w) => {
            setChecked(c);
            setWritable(w);
          }}
        />
        <p className="ai-note">改成只能讀，之前的修改還是可以在「AI 的修改」還原。</p>
        {error && <div className="form-error">{error}</div>}
        <Actions onCancel={onClose} label="儲存" busy={busy} />
      </form>
    </Modal>
  );
}
