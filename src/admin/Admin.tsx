// 控制臺（設計圖 42）：網址 /admin，只有管理員看得到。
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthCard } from "../sync/AuthCard";
import { messageOf } from "../sync/Modal";
import { ApiError, call } from "../sync/server";
import { Monitor } from "./Monitor";
import { Users } from "./Users";
import { adminCall, type EventPage, type History, type Overview, type Range } from "./types";
import "./admin.css";

const server = location.origin;

type Gate = "loading" | "login" | "forbidden" | "in";
const pageOf = () => (location.pathname.startsWith("/admin/users") ? "users" : "monitor");

export function Admin() {
  const [gate, setGate] = useState<Gate>("loading");
  const [page, setPage] = useState<"monitor" | "users">(pageOf);
  const [offline, setOffline] = useState(false);
  const [me, setMe] = useState("");

  useEffect(() => {
    document.title = "控制臺";
    const onPop = () => setPage(pageOf());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  /** 請求失敗：該登入就登入；回傳要顯示的訊息 */
  const failed = useCallback((e: unknown): string => {
    const status = e instanceof ApiError ? e.status : -1;
    if (status === 0) setOffline(true);
    if (status === 401) setGate("login");
    if (status === 403) setGate("forbidden");
    return messageOf(e);
  }, []);

  const enter = useCallback(async () => {
    try {
      const { user } = await call<{ user: { id: string; admin: boolean } }>(server, "GET", "/api/me");
      setMe(user.id);
      setOffline(false);
      setGate(user.admin ? "in" : "forbidden");
    } catch (e) {
      failed(e);
      // 還沒看過任何東西就連不上：過一會再試
      if (e instanceof ApiError && e.status !== 401) setTimeout(() => void enter(), 3000);
    }
  }, [failed]);
  useEffect(() => void enter(), [enter]);

  const go = (p: "monitor" | "users") => {
    history.pushState(null, "", p === "users" ? "/admin/users" : "/admin");
    setPage(p);
  };

  if (gate === "login")
    return (
      <div className="auth">
        <div className="dialog">
          <AuthCard auth={{ kind: "login", server, fixed: true }} onDone={() => void enter()} />
        </div>
      </div>
    );
  if (gate === "forbidden")
    return (
      <div className="auth">
        <div className="dialog admin-no">
          <div className="dialog-title">只有管理員可以看</div>
          <a className="btn primary" href="/">
            回到 Banyan
          </a>
        </div>
      </div>
    );
  if (gate === "loading") return offline ? <div className="auth"><div className="dialog dialog-title">連不上伺服器</div></div> : null;
  return (
    <div className="admin">
      <header className="admin-bar">
        <span className="ws-mark">B</span>
        <b>控制臺</b>
        <span className="admin-host">{location.host}</span>
        <nav>
          {(["monitor", "users"] as const).map((p) => (
            <button key={p} className={p === page ? "on" : ""} aria-current={p === page ? "page" : undefined} onClick={() => go(p)}>
              {p === "users" ? "用戶" : "監控"}
            </button>
          ))}
        </nav>
        <span className="grow" />
        <a href="/">回到 Banyan</a>
      </header>
      <div className="admin-body">{page === "users" ? <Users me={me} failed={failed} /> : <MonitorPage offline={offline} setOffline={setOffline} failed={failed} />}</div>
    </div>
  );
}

function MonitorPage({ offline, setOffline, failed }: { offline: boolean; setOffline(v: boolean): void; failed(e: unknown): string }) {
  const [range, setRange] = useState<Range>("24h");
  const [problems, setProblems] = useState(false);
  const [limit, setLimit] = useState(20);
  const [data, setData] = useState<{ overview: Overview; at: number } | null>(null);
  const [history, setHistory] = useState<(History & { range: Range }) | null>(null);
  const [events, setEvents] = useState<EventPage | null>(null);
  const historyAt = useRef({ key: "", t: 0 });

  const load = useCallback(async () => {
    const stale = historyAt.current.key !== range || Date.now() - historyAt.current.t > 60_000;
    const [overview, ev, h] = await Promise.all([
      adminCall<Overview>("GET", "overview"),
      adminCall<EventPage>("GET", `events?limit=${limit}${problems ? "&problems=1" : ""}`),
      stale ? adminCall<History>("GET", `history?range=${range}`) : null,
    ]);
    return { overview, ev, h };
  }, [range, problems, limit]);

  useEffect(() => {
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      clearTimeout(timer);
      if (document.hidden) return;
      try {
        const r = await load();
        if (dead) return;
        setData({ overview: r.overview, at: Date.now() });
        setEvents(r.ev);
        if (r.h) {
          setHistory({ ...r.h, range });
          historyAt.current = { key: range, t: Date.now() };
        }
        setOffline(false);
      } catch (e) {
        if (dead) return;
        failed(e);
      }
      clearTimeout(timer);
      timer = setTimeout(() => void tick(), 5000);
    };
    void tick();
    const onShow = () => void tick();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      dead = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [load, range, failed, setOffline]);

  const backup = async () => {
    try {
      const { last } = await adminCall<{ last: number }>("POST", "backup", {});
      setData((d) => d && { ...d, overview: { ...d.overview, backup: { last, failed: false } } });
      setEvents(await adminCall<EventPage>("GET", `events?limit=${limit}${problems ? "&problems=1" : ""}`));
    } catch (e) {
      failed(e);
      setData((d) => d && { ...d, overview: { ...d.overview, backup: { ...d.overview.backup, failed: true } } });
    }
  };

  /** 改工作區的圖片空間；成功就更新表格和紀錄 */
  const quota = async (ws: string, gb: number | null) => {
    try {
      const r = await adminCall<{ mediaQuota: number; mediaDefault: boolean }>("PUT", `workspaces/${ws}/media-quota`, { gb });
      setData((d) => d && { ...d, overview: { ...d.overview, workspaces: d.overview.workspaces.map((w) => (w.id === ws ? { ...w, ...r } : w)) } });
      setEvents(await adminCall<EventPage>("GET", `events?limit=${limit}${problems ? "&problems=1" : ""}`));
      return true;
    } catch (e) {
      failed(e);
      return false;
    }
  };

  if (!data) return offline ? <div className="admin-page"><h1>連不上伺服器</h1></div> : null;
  return (
    <Monitor
      o={data.overview}
      at={data.at}
      offline={offline}
      history={history?.range === range ? history : null}
      range={range}
      onRange={setRange}
      events={events}
      problemsOnly={problems}
      onProblemsOnly={(v) => (setProblems(v), setLimit(20))}
      onMore={() => setLimit(limit + 20)}
      onBackup={backup}
      onQuota={quota}
    />
  );
}
