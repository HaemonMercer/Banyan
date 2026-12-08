import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  connectVault,
  disconnectVault,
  flushVault,
  forgetVaultDevice,
  listConflicts,
  loadVaultConfig,
  clearVaultCache,
  resolveConflict,
  setVaultOffline,
  subscribeVault,
  syncVaultNow,
  uploadAllToVault,
  vaultLazy,
  vaultScope,
  vaultStatus,
  type VaultConflict,
  type VaultStatus,
  VaultNotFound,
} from "./vault";
import { WEB } from "../shell/backend";
import { idbDocStore } from "../vault/idbDocs";
import { persistStorage, storageUse, type StorageUse } from "../vault/idb";
import { defaultStore } from "../journal/journal";
import { defaultPageStore } from "../pages/pages";
import { defaultDeskStore } from "../desk/store";
import { defaultDayBoardStore } from "../journal/dayBoards";
import { storageInfo } from "../shell/storage";
import { alertDialog, confirmDialog, toast } from "../ui/dialogs";

/** 設定畫面的 Vault 區塊：登入（伺服器網址＋密碼）、同步狀態、衝突 */
export function VaultSection() {
  const status = useSyncExternalStore(subscribeVault, vaultStatus);
  const [tick, rerender] = useState(0);
  // 同步途中可能被登出（伺服器換了密碼），狀態一變就重新讀設定
  const cfg = useMemo(loadVaultConfig, [status, tick]);
  // Vault 提供的網頁版：登出 Vault 就是登出這個網站，重新載入回到登入頁
  // 桌面版：登出就回到本機模式（資料夾裡是下載過的文件），重新載入換模式
  const signedOut = () => (!WEB || cfg.url === location.origin ? location.reload() : rerender((n) => n + 1));

  const shownError = status.phase === "error" || !cfg.on ? status.error : "";

  return (
    <section className="set-section">
      <h2>Vault</h2>
      <div className="set-row">
        <div className="set-label">
          <span>Sync with Banyan Vault</span>
          <small>Keep journals, pages, Desk files, Drawer and media on your own server and use them on every device</small>
        </div>
      </div>

      {cfg.on ? (
        <>
          <div className="vault-who">
            <span className={`vault-dot ${status.phase}`} aria-hidden />
            <span>
              Signed in as <b>{cfg.user || "you"}</b> · <code>{cfg.url}</code>
            </span>
          </div>
          <p className="set-note" role="status">
            {statusText(status)}
          </p>
          <div className="set-actions">
            <button className="set-btn primary" disabled={status.phase === "syncing"} onClick={syncVaultNow}>
              Sync now
            </button>
            <button className="set-btn" onClick={() => void disconnectVault().then(signedOut)}>
              Sign out
            </button>
            <button className="set-btn danger" onClick={() => void signOutAndClearData()}>
              Sign out &amp; clear data
            </button>
          </div>
          {!WEB && (
            <>
              <label className="set-row set-toggle">
                <div className="set-label">
                  <span>Make everything available offline</span>
                  <small>
                    Off: journals, pages, Desk files, images and attachments download the first time you open them, and stay on this device. On:
                    download everything, to use it all without a connection.
                  </small>
                </div>
                <input type="checkbox" role="switch" checked={!!cfg.keepAll} onChange={(e) => setVaultOffline(e.target.checked)} />
              </label>
              {vaultLazy() && <UploadAll />}
              <ClearCopies />
            </>
          )}
          {status.conflicts > 0 && <Conflicts count={status.conflicts} />}
        </>
      ) : (
        <>
          <VaultSignIn onSignedIn={() => rerender((n) => n + 1)} />
          <p className="set-note">
            When this device first connects, everything only on this device is uploaded. Drawer items the Vault already has take the Vault's
            version; a journal, page or Desk file that differs on both sides keeps this device's version, and the Vault's is listed below to restore.
          </p>
        </>
      )}
      {shownError && (
        <p className="set-error" role="alert">
          {shownError}
        </p>
      )}
    </section>
  );
}

/** 登入表單（帳號、密碼，找不到伺服器才要網址）：設定畫面和啟動時的登入畫面（`VaultGate.tsx`）共用 */
export function VaultSignIn(props: { onSignedIn: () => void; autoFocus?: boolean }) {
  const cfg = useMemo(loadVaultConfig, []);
  const [user, setUser] = useState(cfg.user || "admin");
  const [password, setPassword] = useState("");
  // 網址平常不用填（自動找），找不到或使用者要指定別的伺服器才出現
  const [manual, setManual] = useState(false);
  const [url, setUrl] = useState(cfg.url);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const connect = async () => {
    if (busy || !password) return;
    setBusy(true);
    setError("");
    try {
      await connectVault(user, password, manual && url.trim() ? url : undefined);
      setPassword("");
      // 登入就換成用到才下載（Notion 模式），重新載入換模式
      location.reload();
      props.onSignedIn();
    } catch (e) {
      if (e instanceof VaultNotFound) setManual(true);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const enter = (e: { key: string }) => e.key === "Enter" && void connect();

  return (
    <>
      <div className="vault-form">
        <label>
          <span>Username</span>
          <input
            className="set-input"
            value={user}
            autoComplete="username"
            autoFocus={props.autoFocus}
            data-no-predict
            data-no-assist
            spellCheck={false}
            onChange={(e) => setUser(e.target.value)}
            onKeyDown={enter}
          />
        </label>
        <label>
          <span>Password</span>
          <input
            className="set-input"
            type="password"
            value={password}
            data-no-predict
            data-no-assist
            autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={enter}
          />
        </label>
        {manual && (
          <label>
            <span>Server</span>
            <input
              className="set-input"
              value={url}
              placeholder="https://vault.example.ts.net"
              data-no-predict
              data-no-assist
              spellCheck={false}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={enter}
            />
          </label>
        )}
      </div>
      <p className="set-note">
        Banyan finds your Vault on this computer, on the server this page comes from, or on your Tailscale network. This device keeps only a sign-in
        token, not the password.{" "}
        {!manual && (
          <button className="set-link" onClick={() => setManual(true)}>
            Use a different server
          </button>
        )}
      </p>
      <div className="set-actions">
        <button className="set-btn primary" disabled={busy || !password} onClick={connect}>
          {busy ? (manual && url.trim() ? "Signing in…" : "Looking for your Vault…") : "Sign in"}
        </button>
      </div>
      {error && (
        <p className="set-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** 把這台資料夾裡、Vault 上沒有的文件全部送上去（平常只送打開過的；只加、只改，不刪） */
function UploadAll() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const upload = async () => {
    setBusy(true);
    setNote("");
    try {
      const r = await uploadAllToVault();
      const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
      const parts = [r.uploaded ? `Uploaded ${plural(r.uploaded, "note")}.` : "Nothing new to upload."];
      if (r.onVault) parts.push(`${plural(r.onVault, "note")} already on the Vault; open one that differs to merge it.`);
      if (r.deleted) parts.push(`${plural(r.deleted, "note")} deleted on the Vault were left alone.`);
      setNote(parts.join(" "));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="set-row">
      <div className="set-label">
        <span>Notes on this device</span>
        <small>
          Only notes you open are synced. Upload every journal, page, whiteboard and Desk file in this folder that your Vault doesn&apos;t have yet.
          Nothing is deleted.
          {note && (
            <>
              <br />
              <span role="status">{note}</span>
            </>
          )}
        </small>
      </div>
      <button className="set-btn" disabled={busy} onClick={() => void upload()}>
        {busy ? "Uploading…" : "Upload everything on this device"}
      </button>
    </div>
  );
}

/** 清掉下載過的文件（只清和 Vault 一樣的；還沒送上去的修改留著），清完重新載入 */
/** 下載過的文件在哪裡：和 App 用的快取一樣，網頁版是瀏覽器的 IndexedDB，桌面版是資料夾 */
async function cacheStores() {
  const dir = (await storageInfo().catch(() => null))?.dir ?? "";
  const scope = vaultScope();
  const locals = WEB
    ? { journals: idbDocStore("journals", scope), pages: idbDocStore("pages", scope), desk: idbDocStore("desk", scope), dayboards: idbDocStore("dayboards", scope) }
    : { journals: defaultStore(), pages: defaultPageStore(), desk: defaultDeskStore(), dayboards: defaultDayBoardStore() };
  return { dir, locals };
}

/**
 * 登出並清除這台的資料（Notion 的 Log out：共用的電腦用）：先同步一輪把修改送上去，登出，再刪掉下載過的日記、頁面、白板、
 * Desk 檔案與這台的同步資料（基準版、索引）。和 Vault 上一樣的才刪，送不上去的修改留著（告訴使用者），下次登入再送。
 * 不碰 Vault；Drawer 與媒體檔照舊（桌面版登出後它們是本機模式的資料）。最後重新載入。UserMenu 動態載入這個模組來用。
 */
export async function signOutAndClearData(): Promise<void> {
  const ok = await confirmDialog({
    title: "Sign out and clear data?",
    message:
      "Your changes are sent to the Vault first. Then the journals, pages, whiteboards and Desk files downloaded to this device are removed. Nothing is removed from your Vault.",
    ok: "Sign out & clear",
    danger: true,
  });
  if (!ok) return;
  const done = toast({ text: "Sending your changes to the Vault…", ms: 60_000 });
  try {
    await flushVault();
    await disconnectVault();
    const { dir, locals } = await cacheStores();
    const { kept } = await clearVaultCache(locals, dir);
    await forgetVaultDevice(dir);
    done();
    if (kept)
      await alertDialog({
        title: "Some notes were kept",
        message: `${kept} ${kept === 1 ? "note has" : "notes have"} changes that couldn't be sent to the Vault, so ${kept === 1 ? "it stays" : "they stay"} on this device. ${kept === 1 ? "It's" : "They're"} sent the next time you sign in.`,
      });
  } catch (e) {
    done();
    await alertDialog({ title: "Couldn't clear all data", message: e instanceof Error ? e.message : String(e) });
  }
  location.reload();
}

function ClearCopies() {
  const [busy, setBusy] = useState(false);
  // 網頁版的快取在瀏覽器裡：顯示用了多少、空間不夠時會不會被清掉（桌面版的快取在資料夾，這個數字不準）
  const [use, setUse] = useState<StorageUse | null>(null);
  useEffect(() => {
    if (!WEB) return;
    let alive = true;
    void persistStorage()
      .then(() => storageUse())
      .then((u) => alive && setUse(u));
    return () => {
      alive = false;
    };
  }, []);
  const clear = async () => {
    if (!(await confirmDialog({ message: "Remove the notes downloaded to this device? They stay in your Vault and download again when you open them. Changes not yet synced are kept.", ok: "Remove" }))) return;
    setBusy(true);
    try {
      const { dir, locals } = await cacheStores();
      await clearVaultCache(locals, dir);
      location.reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="set-row">
      <div className="set-label">
        <span>Downloaded notes</span>
        <small>
          Free up space on this device. Nothing is removed from your Vault.
          {use && ` Using ${formatBytes(use.used)}${use.quota ? ` of ${formatBytes(use.quota)}` : ""}${use.persisted ? "." : "; the browser may clear it when space runs low."}`}
        </small>
      </div>
      <button className="set-btn" disabled={busy} onClick={() => void clear()}>
        {busy ? "Clearing…" : "Clear downloaded copies"}
      </button>
    </div>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

function ago(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function statusText(s: VaultStatus): string {
  if (s.phase === "syncing") return "Syncing…";
  if (!s.last) return s.phase === "error" ? "Couldn't sync." : "Waiting to sync…";
  const parts = [`Synced ${ago(s.last)}`];
  const moved = [
    s.pushed && `${s.pushed} sent`,
    s.pulled && `${s.pulled} received`,
    s.uploaded && `${s.uploaded} file${s.uploaded > 1 ? "s" : ""} uploaded`,
    s.downloaded && `${s.downloaded} file${s.downloaded > 1 ? "s" : ""} downloaded`,
  ].filter(Boolean);
  if (moved.length) parts.push(moved.join(", "));
  const failed = s.mediaFailed?.length ?? 0;
  if (failed) parts.push(`${failed} file${failed > 1 ? "s" : ""} couldn't be synced, trying again next time (${s.mediaFailed![0].error})`);
  return parts.join(" · ");
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "(empty)";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

/** 被別台裝置蓋掉的值：留現在的（Keep）或改回被蓋掉的（Restore） */
function Conflicts(props: { count: number }) {
  const [list, setList] = useState<VaultConflict[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    listConflicts()
      .then(setList)
      .catch((e) => setError(String(e?.message ?? e)));
  }, [props.count]);

  const resolve = async (c: VaultConflict, restore: boolean) => {
    try {
      await resolveConflict(c, restore);
      setList((l) => l?.filter((x) => x.cid !== c.cid) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="vault-conflicts">
      <h3 className="set-sub">Changed on two devices</h3>
      <p className="set-note">The later change was kept. Restore puts back the value it replaced.</p>
      {list?.map((c) => (
        <div className="vault-conflict" key={c.cid}>
          <div className="vault-conflict-text">
            <span>
              {kindLabel(c.kind)} {c.kind !== "styles" && c.id} · {c.field === "*" ? "deleted after an edit" : c.field === "text" ? "content" : c.field}
            </span>
            <small>
              Replaced:{" "}
              {c.field === "*"
                ? show((c.lost as Record<string, unknown> | null)?.title ?? (c.lost as Record<string, unknown> | null)?.name ?? (c.lost as Record<string, unknown> | null)?.text)
                : show(c.lost)}
            </small>
          </div>
          <div className="set-actions">
            <button className="set-btn" onClick={() => resolve(c, false)}>
              Keep
            </button>
            <button className="set-btn" onClick={() => resolve(c, true)}>
              Restore
            </button>
          </div>
        </div>
      ))}
      {error && <p className="set-error">{error}</p>}
    </div>
  );
}

const kindLabel = (k: string) =>
  (
    ({
      items: "Item",
      collections: "Collection",
      folders: "Folder",
      files: "File",
      journals: "Journal",
      pages: "Page",
      dayboards: "Day board",
      desk: "Desk file",
      templates: "Desk template",
      styles: "Styles",
      gitnotes: "Git notes",
      itemboards: "Item board",
      catalogboards: "Catalog",
    }) as Record<string, string>
  )[k] ?? k;
