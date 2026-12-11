// 登入、接受邀請、第一次架設、重設密碼（設計圖 40c、41、41b）。網頁版和桌面版共用。
import { useEffect, useState, type FormEvent } from "react";
import { Field, messageOf } from "./Modal";
import { ApiError, call, isDesktop, lastLogin, parseAddress, rememberWs, ROLE_NAMES, serverStatus, servers, signedIn, type Account, type RemoteWs, type Role, type ServerInfo, type WsInfo } from "./server";

/** 登入的 server 空白是還不知道哪個伺服器；fixed 是重新登入，不能改伺服器 */
export type Auth = { kind: "login"; server: string; fixed?: boolean } | { kind: "setup"; server: string; email?: string } | { kind: "join"; server: string; code: string } | { kind: "reset"; server: string; code: string };

type SignIn = { user: Account; token?: string; workspace?: WsInfo };

export function AuthCard({ auth, onSwitch, onDone, onLocal }: { auth: Auth; onSwitch?(a: Auth): void; onDone(server: ServerInfo, ws?: RemoteWs): void; onLocal?(): void }) {
  const { kind, server } = auth;
  const known = servers().find((s) => s.url === server);
  const [name, setName] = useState("");
  const last = lastLogin();
  const pickServer = auth.kind === "login" && !auth.fixed;
  const [address, setAddress] = useState(() => server.replace(/^https?:\/\//, ""));
  const [email, setEmail] = useState(known?.user.email ?? (auth.kind === "setup" ? auth.email : undefined) ?? (kind === "login" && (!server || last?.url === server) ? last?.email : undefined) ?? "");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<{ workspace: string; inviter: string; role: Role } | null>(null);
  /** 已經登入的帳號 */
  const [me, setMe] = useState<Account | null>(null);
  const [hasAccount, setHasAccount] = useState(!!known);

  useEffect(() => {
    if (auth.kind !== "join") return;
    void (async () => {
      try {
        setInvite(await call(server, "GET", `/api/invites/${auth.code}`));
        setMe(await call<{ user: Account }>(server, "GET", "/api/me").then((r) => r.user, () => null));
      } catch (e) {
        setError(messageOf(e));
      }
    })();
  }, [auth, server]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (auth.kind === "setup") onDone(await signedIn(server, await call<SignIn>(server, "POST", "/api/setup", { code, name, email, password })));
      else if (auth.kind === "login" && !auth.fixed) {
        const to = parseAddress(address);
        // 網頁版只能登入自己的伺服器，別的就轉過去
        if (!isDesktop && to.server !== location.origin) return location.assign(to.server + (to.invite ? `/i/${to.invite}` : ""));
        if (to.invite) return onSwitch?.({ kind: "join", server: to.server, code: to.invite });
        if ((await serverStatus(to.server)).needsSetup) return onSwitch?.({ kind: "setup", server: to.server, email });
        onDone(await signedIn(to.server, await call<SignIn>(to.server, "POST", "/api/login", { email, password })));
      } else if (auth.kind === "login") onDone(await signedIn(server, await call<SignIn>(server, "POST", "/api/login", { email, password })));
      else if (auth.kind === "reset") onDone(await signedIn(server, await call<SignIn>(server, "POST", "/api/reset", { code: auth.code, password })));
      else {
        const accept = `/api/invites/${auth.code}/accept`;
        let info = servers().find((s) => s.url === server);
        let ws: WsInfo;
        if (!me && !hasAccount) {
          const r = await call<SignIn>(server, "POST", accept, { name, email, password });
          info = await signedIn(server, r);
          ws = r.workspace!;
        } else {
          if (!me) info = await signedIn(server, await call<SignIn>(server, "POST", "/api/login", { email, password }));
          info ??= await signedIn(server, { user: me! });
          ws = (await call<{ workspace: WsInfo }>(server, "POST", accept, {})).workspace;
        }
        onDone(info!, rememberWs(info!, ws));
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "email_taken") setHasAccount(true);
      setError(messageOf(err));
      setBusy(false);
    }
  };

  /** 貼上邀請連結：不用填 Email、密碼，直接換成加入的畫面 */
  const typeAddress = (v: string) => {
    setAddress(v);
    if (!/\/i\/[\w-]{20,}\s*$/.test(v)) return;
    try {
      const to = parseAddress(v);
      if (!isDesktop && to.server !== location.origin) location.assign(`${to.server}/i/${to.invite}`);
      else onSwitch?.({ kind: "join", server: to.server, code: to.invite! });
    } catch (e) {
      setError(messageOf(e));
    }
  };
  const title = kind === "login" ? (pickServer ? "登入 Banyan" : `登入 ${new URL(server).host}`) : kind === "setup" ? "設定 Banyan 伺服器" : kind === "reset" ? "設定新密碼" : invite ? `加入「${invite.workspace}」` : "";
  const signUp = kind === "setup" || (kind === "join" && !hasAccount);
  if (kind === "join" && !invite)
    return (
      <div className="auth-form">
        <span className="ws-mark big">B</span>
        {error && <div className="dialog-title">{error}</div>}
        {onLocal && error && (
          <button className="link-btn" onClick={onLocal}>
            打開 Banyan
          </button>
        )}
      </div>
    );
  return (
    <form className="auth-form" onSubmit={submit}>
      <span className="ws-mark big">B</span>
      <div className="dialog-title">{title}</div>
      {invite && (
        <div className="dialog-body">
          {invite.inviter}邀請你成為{ROLE_NAMES[invite.role]}
        </div>
      )}
      {me ? (
        <div className="dialog-detail">
          {me.name}・{me.email}
        </div>
      ) : (
        <>
          {pickServer && <Field label="伺服器或邀請連結" required autoFocus={!address} value={address} onChange={(e) => typeAddress(e.target.value)} autoComplete="url" spellCheck={false} autoCapitalize="off" />}
          {kind === "setup" && <Field label="設定碼" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />}
          {signUp && <Field label="名字" autoFocus={kind === "join"} required maxLength={50} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />}
          {kind !== "reset" && (
            <Field label="Email" type="email" required autoFocus={kind === "login" && !email && (!pickServer || !!address)} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
          )}
          <Field
            label="密碼"
            type="password"
            required
            minLength={signUp || kind === "reset" ? 8 : undefined}
            autoFocus={kind === "reset" || (kind === "login" && !!email && (!pickServer || !!address))}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={signUp || kind === "reset" ? "new-password" : "current-password"}
          />
        </>
      )}
      {error && <div className="form-error">{error}</div>}
      <button className="btn primary block" disabled={busy}>
        {kind === "login" ? "登入" : kind === "setup" ? "建立" : kind === "reset" ? "儲存" : me ? "加入" : hasAccount ? "登入並加入" : "建立帳號並加入"}
      </button>
      {kind === "join" && !me && (
        <button type="button" className="link-btn" onClick={() => (setHasAccount(!hasAccount), setError(""))}>
          {hasAccount ? "還沒有帳號？建立帳號" : "已經有帳號？登入"}
        </button>
      )}
      {kind === "login" && !pickServer && <div className="dialog-note">忘記密碼？請伺服器管理員給你重設連結</div>}
      {onLocal && kind === "login" && (
        <button type="button" className="link-btn" onClick={onLocal}>
          不登入，只在這台裝置使用
        </button>
      )}
    </form>
  );
}
