// 同意畫面（spec「伺服器的 MCP」設計圖 97、98h）：AI 工具（Claude、ChatGPT 等）連線時打開 /oauth/authorize，
// 沒登入先登入，勾選給 AI 讀的工作區，按「允許」轉回去。只在網頁上（伺服器的網址）。
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, call, type Account } from "../sync/server";
import { Field, messageOf } from "../sync/Modal";
import { listsOf, WsPicker, type AiWs, type Levels } from "./WsPicker";

interface Req {
  client: string;
  /** 允許後回到哪裡；company 是從網址認出來的公司，認不出來是 null */
  back: { host: string; local: boolean; company: string | null };
  user: Account;
  workspaces: AiWs[];
  checked: string[];
  checkedWrite: string[];
  checkedDelete: string[];
}

const here = location.origin;
const query = location.search.slice(1);

export function Consent() {
  const [req, setReq] = useState<Req | null>(null);
  const [login, setLogin] = useState(false);
  const [error, setError] = useState("");
  const [levels, setLevels] = useState<Levels>(new Map());
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setError("");
    try {
      const r = await call<Req>(here, "GET", `/api/oauth/authorize?${query}`);
      setReq(r);
      // 預設都不勾；同一個 AI 工具重新連線時，勾上次勾的
      setLevels(
        new Map(
          r.workspaces
            .filter((w) => !w.off && r.checked.includes(w.id))
            .map((w) => [w.id, !w.write || !r.checkedWrite.includes(w.id) ? "read" : r.checkedDelete.includes(w.id) ? "delete" : "write"]),
        ),
      );
      setLogin(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setLogin(true);
      else setError(messageOf(e));
    }
  };
  useEffect(() => void load(), []);

  const decide = async (allow: boolean) => {
    setBusy(true);
    setError("");
    try {
      const { redirect } = await call<{ redirect: string }>(here, "POST", "/api/oauth/authorize", { query, allow, ...listsOf(levels) });
      location.href = redirect;
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const switchUser = async () => {
    await call(here, "POST", "/api/logout", {}).catch(() => {});
    setReq(null);
    setLogin(true);
  };

  return (
    <div className="consent">
      <div className="consent-card">
        <div className="consent-logo">B</div>
        {login ? (
          <Login onDone={() => void load()} />
        ) : req ? (
          <>
            <h1>{req.client} 想要使用你的 Banyan</h1>
            <p className="consent-lead">
              可以讀你勾選的工作區；選了「可以修改」的，也能新增和修改內容。
              <br />
              AI 改過、刪除的，30 天內都能還原。讀到的內容會送到{req.back.company ? ` ${req.back.company}` : "這個 AI 工具使用的服務"}。
            </p>
            <p className="consent-who">
              以 {req.user.name}（{req.user.email}）登入・
              <button className="link-btn" onClick={() => void switchUser()}>
                換帳號
              </button>
            </p>
            <div className="consent-sep" />
            <WsPicker list={req.workspaces} levels={levels} onChange={setLevels} />
            <div className="consent-sep" />
            {req.back.company || req.back.local ? (
              <p className="consent-back">允許後會回到{req.back.local ? "這台電腦" : ` ${req.back.host}`}</p>
            ) : (
              <p className="consent-warn">
                不認得 {req.back.host}，允許後會回到那裡。
                <br />
                只在你自己剛剛從那裡連線時才按允許。
              </p>
            )}
            <p className="consent-note">之後可以在 Banyan 的設定 › AI 修改或中斷連線。</p>
            {error && <div className="form-error">{error}</div>}
            <div className="dialog-actions">
              <button className="btn" disabled={busy} onClick={() => void decide(false)}>
                取消
              </button>
              <button className="btn primary" disabled={busy || !levels.size} onClick={() => void decide(true)}>
                允許
              </button>
            </div>
          </>
        ) : error ? (
          <>
            <h1>沒辦法連線</h1>
            <p className="consent-lead">{error}</p>
          </>
        ) : null}
      </div>
    </div>
  );
}

function Login({ onDone }: { onDone(): void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [client, setClient] = useState("AI 工具");
  useEffect(() => {
    call<{ client: string }>(here, "GET", `/api/oauth/client?${query}`).then(
      (r) => setClient(r.client),
      (e) => setError(messageOf(e)),
    );
  }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await call(here, "POST", "/api/login", { email, password });
      onDone();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit}>
      <h1>登入 Banyan</h1>
      <p className="consent-lead">{client} 想要使用你的 Banyan，請先登入。</p>
      <Field label="Email" type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      <Field label="密碼" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      {error && <div className="form-error">{error}</div>}
      <div className="dialog-actions">
        <button className="btn primary" disabled={busy}>
          登入
        </button>
      </div>
    </form>
  );
}
