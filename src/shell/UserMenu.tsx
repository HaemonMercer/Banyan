import { useRef, useState, useSyncExternalStore } from "react";
import { disconnectVault, loadVaultConfig, subscribeVault, syncVaultNow, vaultDeviceName, vaultStatus, type VaultStatus } from "../drawer/vault";
import { SettingsIcon } from "../editor/icons";
import { usePopoverClose } from "../ui/popover";
import { appTitle } from "./apps";

/** 頭像上的字：帳號的第一個字（沒登入是 Banyan 的 B） */
const initial = (name: string) => (name.trim()[0] ?? "B").toUpperCase();

function statusLine(s: VaultStatus): string {
  if (s.phase === "syncing") return "Syncing…";
  if (s.phase === "error") return s.error ? `Sync error: ${s.error}` : "Sync error";
  if (s.last) return `Synced at ${new Date(s.last).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
  return "Waiting to sync";
}

/**
 * 側邊欄上方的使用者（取代原本的 App 名稱）：登入 Vault 顯示帳號，沒登入是「Local」。
 * 點了打開使用者資料：帳號、Vault 位址、同步狀態、這台裝置、這個 App，以及 Sync now／Settings／Sign out／Sign out & clear data（沒登入是 Sign in，打開設定）。
 */
export function UserMenu(props: { onSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const status = useSyncExternalStore(subscribeVault, vaultStatus);
  const cfg = loadVaultConfig();
  const signedIn = cfg.on && !!cfg.token;
  const name = signedIn ? cfg.user || "Vault user" : "Local";
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  usePopoverClose(pop, () => setOpen(false), { open, anchor: btn });

  const settings = () => {
    setOpen(false);
    props.onSettings();
  };
  // 登出就換回本機模式（Vault 的網頁版是回到登入頁）：重新載入換模式
  const signOut = () => void disconnectVault().then(() => location.reload());
  // 登出並清除這台下載過的資料（設定畫面的模組用到才載入）
  const signOutClear = () => {
    setOpen(false);
    void import("../drawer/VaultSettings").then((m) => m.signOutAndClearData());
  };

  return (
    <div className="um">
      <button ref={btn} className={`um-btn${open ? " on" : ""}`} onClick={() => setOpen((v) => !v)} aria-haspopup="dialog" aria-expanded={open} title="Account">
        <span className={`um-avatar${signedIn ? "" : " local"}`} aria-hidden>
          {signedIn ? initial(name) : "B"}
        </span>
        <span className="um-name">{name}</span>
        {signedIn && <span className={`um-dot ${status.phase}`} aria-hidden />}
      </button>
      {open && (
        <div ref={pop} className="popover um-pop" role="dialog" aria-label="Account">
          <div className="um-head">
            <span className={`um-avatar big${signedIn ? "" : " local"}`} aria-hidden>
              {signedIn ? initial(name) : "B"}
            </span>
            <div className="um-who">
              <b>{name}</b>
              <span>{signedIn ? "Signed in to Banyan Vault" : "Not signed in · data stays on this device"}</span>
            </div>
          </div>
          <dl className="um-info">
            {signedIn && (
              <>
                <dt>Vault</dt>
                <dd title={cfg.url}>{cfg.url}</dd>
                <dt>Sync</dt>
                <dd className={status.phase === "error" ? "err" : ""}>{statusLine(status)}</dd>
              </>
            )}
            <dt>Device</dt>
            <dd>{vaultDeviceName()}</dd>
            <dt>App</dt>
            <dd>{appTitle()}</dd>
          </dl>
          <div className="um-actions">
            {signedIn ? (
              <>
                <button className="um-act" disabled={status.phase === "syncing"} onClick={syncVaultNow}>
                  Sync now
                </button>
                <button className="um-act" onClick={settings}>
                  <SettingsIcon /> Settings
                </button>
                <button className="um-act danger" onClick={signOut}>
                  Sign out
                </button>
                <button className="um-act danger" onClick={signOutClear}>
                  Sign out &amp; clear data
                </button>
              </>
            ) : (
              <>
                <button className="um-act primary" onClick={settings}>
                  Sign in to Vault
                </button>
                <button className="um-act" onClick={settings}>
                  <SettingsIcon /> Settings
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
