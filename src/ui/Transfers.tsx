import { useSyncExternalStore } from "react";
import { subscribeTransfers, transfers, type TransferKind } from "../editor/transfers";

const VERB: Record<TransferKind, string> = { save: "Adding", upload: "Uploading to Vault", download: "Downloading from Vault" };

const mb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`);

/** 大檔案的傳輸進度（存進 media/、上傳到 Vault、從 Vault 下載），左下角；`UiHost` 放一個 */
export function Transfers() {
  const list = useSyncExternalStore(subscribeTransfers, transfers);
  if (!list.length) return null;
  return (
    <div className="ui-transfers" role="status" aria-live="polite">
      {list.map((t) => {
        const pct = t.total ? Math.min(100, Math.round((t.done / t.total) * 100)) : 0;
        return (
          <div key={t.id} className="ui-transfer" title={t.name}>
            <div className="ui-transfer-text">
              <span>{VERB[t.kind]}</span>
              <span className="ui-transfer-size">
                {mb(t.done)} / {mb(t.total)}
              </span>
            </div>
            <div className="ui-transfer-bar">
              <div style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
