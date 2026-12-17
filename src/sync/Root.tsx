// 最外層：決定打開哪個工作區、要不要先登入，再畫出 App。
import { Activity, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { App } from "../App";
import type { ConfirmOpts } from "../ui/app-state";
import { ConfirmDialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { AuthCard, type Auth } from "./AuthCard";
import { SyncCtx, type SyncApi } from "./ctx";
import { NameDialog, serverOf } from "./dialogs";
import { messageOf, Modal } from "./Modal";
import {
  anyLocal, ApiError, archiveLocal, call, createRemote, currentWs, DEFAULT_LOCAL, DELETED_LOCALS, deletedLocals, deleteLocal, forget, hasUnsynced, hostedStatus, isDesktop, lastLogin, lastWs, LOCAL_KEYS, locals, nextWs, otherWs, purgeLocals, refresh, rememberWs, remotes, servers, setCurrent, setUnsynced, signedIn, signOut, undeleteLocal,
  type Account, type LocalWs, type RemoteWs, type ServerInfo, type Ws, type WsInfo,
} from "./server";
import { isDemo } from "../demo/mode";
import { seedMedia, seedView } from "../demo/seed";
import { MediaHub, mediaHub, setMediaHub } from "../media/hub";
import { emptyState, openWorkspace, saveAsLocal, viewOnly, wholeDoc, type Opened, type Sync, type SyncEvent } from "./session";
import { Settings, type SettingsTab } from "./Settings";
import { WorkspaceMenu } from "./WorkspaceMenu";
import { setAiWorkspace } from "../ai/bridge";

type Dialog = { kind: "new" } | { kind: "upload"; ws: LocalWs };
const LOCAL_ONLY = "banyan.localOnly";

export function Root() {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [ready, setReady] = useState(false);
  /** 整頁的登入畫面 */
  const [screen, setScreen] = useState<Auth | null>(null);
  /** 登入畫面的左上角可以返回 */
  const [back, setBack] = useState<Auth | "app" | null>(null);
  /** 對話框裡的登入 */
  const [auth, setAuth] = useState<Auth | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  /** 打開的設定頁 */
  const [settings, setSettings] = useState<SettingsTab | null>(null);
  /** 要刪除的工作區（確認對話框） */
  const [removing, setRemoving] = useState<Ws | null>(null);
  const [question, setQuestion] = useState<{ opts: ConfirmOpts; resolve(ok: boolean): void } | null>(null);
  const [notice, setNotice] = useState<{ msg: string; action?: { label: string; run(): void } } | null>(null);
  const [fatal, setFatal] = useState("");
  const [rev, redraw] = useReducer((n: number) => n + 1, 0);
  const cur = useRef<Opened | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const handling = useRef(false);
  const booted = useRef(false);
  /** 登入之後接著做的事 */
  const after = useRef<((s: ServerInfo) => void) | null>(null);
  // AI（MCP）讀的是現在打開的工作區；放在這裡而不是 App，打開設定頁時 App 被藏起來也照樣讀得到
  const aiWs = opened && ready ? opened : null;
  useEffect(() => (aiWs ? setAiWorkspace(aiWs.store, { db: aiWs.ws.db, name: aiWs.ws.name }) : undefined), [aiWs, aiWs?.ws.name]);

  const show = (a: Auth, from: Auth | "app" | null = null) => {
    setBack(from);
    setScreen(a);
  };
  /** 登入頁：網頁版先填好自己的網址，桌面版填上次的伺服器 */
  const showLogin = (from: "app" | null = null) =>
    show({ kind: "login", server: isDesktop ? (servers().length ? "" : (lastLogin()?.url ?? "")) : location.origin }, from);

  const ask = useCallback((opts: ConfirmOpts) => new Promise<boolean>((resolve) => setQuestion({ opts, resolve })), []);
  const say = useCallback((msg: string, action?: { label: string; run(): void }) => {
    const it = { msg, action };
    setNotice(it);
    setTimeout(() => setNotice((n) => (n === it ? null : n)), action ? 6000 : 3500);
  }, []);

  const open = useCallback((ws: Ws): Promise<unknown> => {
    const run = async () => {
      await cur.current?.close();
      mediaHub()?.close();
      setMediaHub(null);
      cur.current = null;
      setOpened(null);
      setReady(false);
      const o = await openWorkspace(ws);
      cur.current = o;
      const hub = new MediaHub(o.store, o.ws, o.sync);
      setMediaHub(hub);
      setCurrent(ws);
      if (o.sync) o.sync.onEvent = (e) => void onEventRef.current(e, o);
      if (o.noCopy) say("這台裝置沒有離線副本");
      if (o.seeded) seedView(o.store, o.seeded);
      setOpened(o);
      redraw();
      if (o.seeded) void seedMedia(o.store, hub, o.seeded);
      void o.ready.then(() => cur.current === o && setReady(true));
    };
    return (queue.current = queue.current.then(run).catch((e) => setFatal(messageOf(e))));
  }, [say]);

  // 被移除、工作區被刪除、改角色、改名
  const onEvent = async (e: SyncEvent, o: Opened) => {
    if (cur.current !== o || o.ws.kind !== "remote" || handling.current) return;
    const ws = o.ws;
    handling.current = true;
    try {
      const keep = (title: string) =>
        hasUnsynced(ws.db) ? ask({ title, body: "還有修改沒送出。要把這份存成本機工作區嗎？", confirmLabel: "存到本機", cancelLabel: "刪除", must: true }) : Promise.resolve(false);
      if (e.type === "gone") {
        const title = `你已經不在「${ws.name}」`;
        const asked = hasUnsynced(ws.db);
        const copy = (await keep(title)) ? await saveAsLocal(ws.name, wholeDoc(o.store)) : null;
        setDialog(null);
        setRemoving(null);
        await open(copy ?? nextWs(ws));
        await forget(ws);
        if (!asked) say(title);
      } else if (e.ws.role !== ws.role || e.ws.schema !== ws.schema || !e.ws.archived !== !ws.archived || !e.ws.split !== !ws.split) {
        // 拆開的工作區改成檢視者：個人空間照常可以改，白板的修改伺服器會拒絕，不用另存
        const lost = e.ws.split && !ws.split ? false : e.ws.split ? !!e.ws.archived && !ws.archived : viewOnly(e.ws) && !viewOnly(ws);
        if (lost && hasUnsynced(ws.db)) {
          const copy = (await keep(e.ws.archived ? `「${ws.name}」已歸檔` : `你在「${ws.name}」改成檢視者`)) ? await saveAsLocal(ws.name, wholeDoc(o.store)) : null;
          await open(copy ?? anyLocal());
          await forget(ws);
          const s = serverOf(ws);
          if (s) rememberWs(s, e.ws);
          if (copy) return;
        }
        setDialog(null);
        await open(e.ws);
      } else {
        o.ws = e.ws;
        Object.assign(ws, e.ws);
        redraw();
      }
    } finally {
      handling.current = false;
    }
  };
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  /** 登入完成：打開指定的（或第一個）工作區 */
  const enter = async (server: ServerInfo, ws?: RemoteWs) => {
    if (!isDesktop && location.pathname !== "/") history.replaceState(null, "", "/");
    localStorage.removeItem(LOCAL_ONLY);
    setScreen(null);
    setAuth(null);
    const next = after.current;
    after.current = null;
    const now = cur.current?.ws;
    if (!ws && now?.kind === "remote" && now.server === server.url && remotes().some((w) => w.db === now.db)) return cur.current!.sync!.reconnect();
    try {
      const { list } = await refresh(server);
      if (next) {
        if (!cur.current) await open(anyLocal());
        return next(server);
      }
      const to = ws ?? list.find((w) => w.id === lastWs(server.url)) ?? list.find((w) => !w.archived);
      await open(to ?? anyLocal());
      if (!to) setDialog({ kind: "new" });
    } catch (e) {
      await open(currentWs());
      say(messageOf(e));
    }
  };

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      // 試用版沒有伺服器：直接打開工作區
      if (isDemo) return void open(currentWs());
      const link = isDesktop ? null : /^\/(i|reset)\/([\w-]+)$/.exec(location.pathname);
      if (link) return setScreen({ kind: link[1] === "i" ? "join" : "reset", server: location.origin, code: link[2] });
      if (servers().length || localStorage.getItem(LOCAL_ONLY)) return void open(currentWs());
      if (isDesktop) return showLogin();
      const status = await hostedStatus();
      if (status?.needsSetup) return show({ kind: "setup", server: location.origin });
      // 還在登入中（cookie），只是這台裝置忘了
      const me = status && (await call<{ user: Account }>(location.origin, "GET", "/api/me").catch(() => null));
      if (me) return void enter(await signedIn(location.origin, me));
      showLogin();
    })().catch((e) => setFatal(messageOf(e)));
  }, []);

  // 別的視窗刪掉（或歸檔）了正在打開的本機工作區
  useEffect(() => {
    void purgeLocals();
    const onStorage = (e: StorageEvent) => {
      const ws = cur.current?.ws;
      if (ws?.kind !== "local") return;
      if (e.key && LOCAL_KEYS.includes(e.key)) {
        const now = locals().find((w) => w.db === ws.db);
        if (now && !now.archived !== !ws.archived) void open(now);
      }
      if (e.key !== DELETED_LOCALS || !deletedLocals().some((w) => w.db === ws.db)) return;
      setDialog(null);
      setRemoving(null);
      void open(nextWs(ws));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [open]);

  const leave = async (ws: RemoteWs) => {
    const server = serverOf(ws);
    if (!server || !(await ask({ title: `離開「${ws.name}」？`, body: "要有新的邀請才能再加入。", confirmLabel: "離開", danger: true }))) return;
    try {
      await call(server.url, "DELETE", `/api/workspaces/${ws.id}/members/${server.user.id}`);
      // 正在打開的會切到其他工作區；其他的有沒送出的修改就留著，打開時再問
      if (cur.current?.ws.db === ws.db) await cur.current.sync!.check();
      else if (!hasUnsynced(ws.db)) await forget(ws);
      redraw();
    } catch (e) {
      say(e instanceof ApiError && e.code === "last_owner" ? "你是唯一的擁有者，先把別人改成擁有者" : messageOf(e));
    }
  };

  const remove = async (ws: Ws) => {
    const isOpen = cur.current?.ws.db === ws.db;
    if (ws.kind === "local") {
      const to = isOpen ? nextWs(ws) : null;
      deleteLocal(ws);
      setRemoving(null);
      if (to) await open(to);
      redraw();
      return;
    }
    // 自己刪的，不用再通知「你已經不在」，也不用問沒送出的修改
    if (isOpen) handling.current = true;
    try {
      await call(ws.server, "DELETE", `/api/workspaces/${ws.id}`);
      setUnsynced(ws.db, false);
      setRemoving(null);
      setDialog(null);
      if (isOpen) await open(nextWs(ws));
      await forget(ws);
    } finally {
      if (isOpen) handling.current = false;
    }
    redraw();
  };

  /** 歸檔或取消歸檔 */
  const archive = async (ws: Ws, on: boolean) => {
    if (on && ws.kind === "remote" && !(await ask({ title: `歸檔「${ws.name}」？`, body: "所有成員都只能檢視，隨時可以取消歸檔。", confirmLabel: "歸檔" }))) return;
    const isOpen = cur.current?.ws.db === ws.db;
    if (isOpen) handling.current = true;
    try {
      let now: Ws;
      if (ws.kind === "local") now = archiveLocal(ws, on);
      else {
        await call(ws.server, "PATCH", `/api/workspaces/${ws.id}`, { archived: on });
        const s = serverOf(ws)!;
        now = (await refresh(s)).list.find((w) => w.id === ws.id) ?? { ...ws, archived: on ? Date.now() : null };
      }
      // 歸檔正在打開的：切到其他的，沒有別的就留著看
      if (isOpen) await open((on && otherWs(now)) || now);
      if (on) say(`已歸檔「${ws.name}」`, { label: "復原", run: () => (setNotice(null), void archive(now, false)) });
    } catch (e) {
      say(messageOf(e));
    } finally {
      if (isOpen) handling.current = false;
    }
    redraw();
  };

  const login = () => {
    setSettings(null);
    showLogin("app");
  };
  const logout = async (server: ServerInfo) => {
    const lost = remotes().some((w) => w.server === server.url && hasUnsynced(w.db));
    if (lost && !(await ask({ title: "還有修改沒有同步", body: "登出會刪掉這台裝置上的副本。", confirmLabel: "仍要登出", danger: true }))) return;
    const now = cur.current?.ws;
    if (now?.kind === "remote" && now.server === server.url) await open(anyLocal());
    await signOut(server.url);
    redraw();
    if (!servers().length) {
      setSettings(null);
      showLogin();
    }
  };
  const upload = (ws: LocalWs) => {
    if (servers().length) return setDialog({ kind: "upload", ws });
    after.current = () => setDialog({ kind: "upload", ws });
    login();
  };
  const undelete = async (server: ServerInfo, w: WsInfo) => {
    try {
      await call(server.url, "POST", `/api/workspaces/${w.id}/undelete`, {});
      rememberWs(server, w);
      redraw();
    } catch (e) {
      say(messageOf(e));
    }
  };
  /** 試用版：清掉試用工作區，重新放示範內容；刪掉或歸檔過的也救回來 */
  const resetDemo = async () => {
    const ok = await ask({
      title: "重設示範內容？",
      body: `「${DEFAULT_LOCAL.name}」會換回一開始的示範內容，你在裡面做的修改都會不見。其他工作區不受影響。`,
      confirmLabel: "重設",
      danger: true,
    });
    if (!ok) return;
    const run = async () => {
      if (cur.current?.ws.db === DEFAULT_LOCAL.db) {
        await cur.current.close();
        mediaHub()?.close();
        setMediaHub(null);
        cur.current = null;
        setOpened(null);
      }
      await forget(DEFAULT_LOCAL);
      undeleteLocal(DEFAULT_LOCAL);
      archiveLocal(DEFAULT_LOCAL, false);
    };
    await (queue.current = queue.current.then(run).catch((e) => say(messageOf(e))));
    await open(DEFAULT_LOCAL);
    say("已重設示範內容");
  };
  /** 工作區改了名字之類的：正在打開的也要跟著更新 */
  const changed = async (ws: RemoteWs) => {
    if (cur.current?.ws.db === ws.db) await cur.current.sync!.check();
    redraw();
  };

  const api = useMemo<SyncApi | null>(() => {
    if (!opened) return null;
    const { ws } = opened;
    return {
      ws,
      sync: opened.sync,
      noCopy: opened.noCopy,
      switchTo: (w) => void open(w),
      newWorkspace: () => setDialog({ kind: "new" }),
      settings: () => setSettings(isDemo ? "workspaces" : "account"),
      login: () => ws.kind === "remote" && setAuth({ kind: "login", server: ws.server, fixed: true }),
      archive: (w, on) => void archive(w, on),
      remove: setRemoving,
      leave: (w) => void leave(w),
      resetDemo: () => void resetDemo(),
    };
    // opened.ws 會在改名時換掉
  }, [opened, opened?.ws, open, ask, say, servers().length]);

  const here = opened?.ws;
  const target = here?.kind === "remote" ? serverOf(here) : undefined;
  const close = () => setDialog(null);
  const counts = () => `${Object.keys(opened!.store.getSnapshot().boards).filter((id) => !id.startsWith("loose:")).length} 個白板、${opened!.store.cards.size} 張卡片`;
  const create = async (name: string, state: Uint8Array) => {
    // 試用版：新增的是本機工作區
    if (isDemo) {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, state);
      const ws = await saveAsLocal(name, doc);
      close();
      await open(ws);
      return;
    }
    const server = target ?? servers()[0];
    const ws = await createRemote(server, name, state);
    close();
    await open(ws);
  };

  return (
    <>
      {screen ? (
        <div className="auth">
          {back && (
            <button
              className="icon-btn auth-back"
              title="返回"
              onClick={() => {
                after.current = null;
                if (back === "app") setScreen(null);
                else show(back);
              }}
            >
              <Icon name="chevL" size={16} />
            </button>
          )}
          <div className="dialog">
            <AuthCard
              key={`${screen.kind}${screen.server}`}
              onSwitch={(a) => show(a, screen)}
              auth={screen}
              onDone={(s, w) => void enter(s, w)}
              onLocal={back ? undefined : () => {
                if (screen.kind === "login") localStorage.setItem(LOCAL_ONLY, "1");
                history.replaceState(null, "", "/");
                setScreen(null);
                if (!cur.current) void open(currentWs());
              }}
            />
          </div>
        </div>
      ) : fatal ? (
        <div className="auth">
          <div className="dialog dialog-title">{fatal}</div>
        </div>
      ) : opened && api ? (
        <SyncCtx.Provider value={api}>
          {/* 打開設定頁時先藏起來：畫面和選取留著，快捷鍵停用 */}
          <Activity mode={settings ? "hidden" : "visible"}>
          {ready ? <App key={`${opened.ws.db}:${opened.ws.kind === "remote" ? opened.ws.role : ""}`} store={opened.store} ws={opened.ws} /> : <Waiting sync={opened.sync} />}
          </Activity>
        </SyncCtx.Provider>
      ) : null}

      {settings && !screen && !fatal && (
        <Settings
          tab={settings}
          onTab={setSettings}
          rev={rev}
          now={opened}
          ask={ask}
          say={say}
          onClose={() => setSettings(null)}
          onLogin={login}
          onLogout={(x) => void logout(x)}
          onNew={() => setDialog({ kind: "new" })}
          onOpen={(w) => (setSettings(null), w.db !== here?.db && void open(w))}
          onUpload={upload}
          onArchive={(w, on) => void archive(w, on)}
          onRemove={setRemoving}
          onLeave={(w) => void leave(w)}
          onUndelete={(x, w) => void undelete(x, w)}
          onUndeleteLocal={(w) => (undeleteLocal(w), redraw())}
          onRestored={(x, w) => (rememberWs(x, w), redraw(), say(`已還原成「${w.name}」`))}
          onChanged={(w) => void changed(w)}
        />
      )}
      {auth && (
        <Modal onClose={() => (setAuth(null), (after.current = null))}>
          <AuthCard auth={auth} onDone={(s, w) => void enter(s, w)} />
        </Modal>
      )}
      {dialog?.kind === "new" && <NameDialog title="新增工作區" label="工作區名稱" confirm="新增" onClose={close} onSubmit={(v) => create(v, emptyState())} />}
      {dialog?.kind === "upload" && (
        <NameDialog
          title="上傳到伺服器"
          label="工作區名稱"
          initial={dialog.ws.db === DEFAULT_LOCAL.db ? "" : dialog.ws.name}
          body={dialog.ws.db === here?.db && ready ? counts() : undefined}
          note="這台裝置上的會留著，之後兩邊各自獨立。"
          confirm="上傳"
          onClose={close}
          onSubmit={async (v) => {
            // 沒有打開的先在背後打開，讀出內容
            const it = dialog.ws.db === cur.current?.ws.db ? null : await openWorkspace(dialog.ws);
            const state = Y.encodeStateAsUpdate(wholeDoc((it ?? cur.current!).store));
            await it?.close();
            await create(v, state);
            say("已上傳");
          }}
        />
      )}
      {removing && (
        <NameDialog
          title={`刪除工作區「${removing.name}」？`}
          body={[removing.db === here?.db && ready && `${counts()}。`, removing.kind === "remote" && "所有成員都會失去這個工作區。"].filter(Boolean).join("")}
          label="輸入名稱確認"
          note={removing.kind === "remote" ? "30 天內可以復原。" : "只存在這台裝置，30 天後永久刪除。"}
          must={removing.name}
          confirm="刪除"
          danger
          onClose={() => setRemoving(null)}
          onSubmit={() => remove(removing)}
        />
      )}
      {question && (
        <ConfirmDialog
          opts={question.opts}
          onClose={(ok) => {
            question.resolve(ok);
            setQuestion(null);
          }}
        />
      )}
      {notice && (
        <div className="toast root">
          {notice.msg}
          {notice.action && <button onClick={notice.action.run}>{notice.action.label}</button>}
        </div>
      )}
    </>
  );
}

/** 第一次打開工作區：等同步完成；連不上就說一聲 */
function Waiting({ sync }: { sync: Sync | null }) {
  const status = useSyncExternalStore(sync?.subscribe ?? (() => () => {}), () => sync?.status);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 4000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="workspace">
          <WorkspaceMenu />
        </div>
      </aside>
      <main className="main waiting">
        {(late || status === "offline") && status !== "syncing" && (
          <>
            <Icon name="cloudOff" size={28} />
            需要連線
          </>
        )}
      </main>
    </div>
  );
}
