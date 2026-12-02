import { BanyanMark } from "../editor/icons";
import { skipVaultGate } from "./vault";
import { VaultSignIn } from "./VaultSettings";
// 登入畫面的樣式（`.vault-gate`、`.vault-form`、`.set-*`）在設定的 CSS；設定畫面是動態載入的，這裡要自己載入
import "../shell/settings.css";

/**
 * 啟動時先登入：還沒登入 Vault、也沒選「不用 Vault」的時候蓋在整個 App 上面（桌面版；網頁版有 Vault 自己的登入頁）。
 * 登入後重新載入，換成用到才下載（Notion 模式）：啟動時只拿清單與索引，打開哪份才下載哪份。
 */
export function VaultGate(props: { onDone: () => void }) {
  return (
    <div className="vault-gate" role="dialog" aria-modal="true" aria-labelledby="vault-gate-title">
      <div className="vault-gate-card">
        <BanyanMark size={40} className="vault-gate-mark" />
        <h1 id="vault-gate-title">Sign in to Banyan</h1>
        <p className="set-note">Sign in to your Vault to use your journals, pages, Desk and Drawer here. Notes and files download when you open them.</p>
        <VaultSignIn autoFocus onSignedIn={props.onDone} />
        <button
          className="set-link vault-gate-skip"
          onClick={() => {
            skipVaultGate();
            props.onDone();
          }}
        >
          Use Banyan without a Vault
        </button>
      </div>
    </div>
  );
}
