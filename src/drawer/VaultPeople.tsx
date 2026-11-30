import { useEffect, useSyncExternalStore, type CSSProperties } from "react";
import { vaultDeviceId } from "./vault";
import { setVaultDoc, subscribePeople, vaultPeople, type VaultPerson } from "./vaultLive";

/**
 * 頂端列的「誰也在這裡」（多人同時編輯）：和這台同一份資料（個人或共用空間）、現在在線上的其他裝置，
 * 正在看同一份文件的排前面、圖示是實心的。`doc` 是這台正在看的文件（`journals/日期`、`pages/名稱`、`desk/檔名`…），
 * 換了就告訴伺服器（`setVaultDoc`）。沒有別人時什麼都不畫。
 */
export function VaultPeople(props: { doc: string; describe: (doc: string) => string }) {
  const people = useSyncExternalStore(subscribePeople, vaultPeople);
  useEffect(() => setVaultDoc(props.doc), [props.doc]);
  const me = vaultDeviceId();
  const others = people.filter((p) => p.device !== me);
  if (!others.length) return null;
  const here = others.filter((p) => p.doc && p.doc === props.doc);
  const elsewhere = others.filter((p) => !(p.doc && p.doc === props.doc));
  const line = (p: VaultPerson) => `${p.user}${p.name ? ` (${p.name})` : ""} — ${p.doc ? props.describe(p.doc) : "online"}`;
  const title = [here.length ? `On this page:\n${here.map(line).join("\n")}` : "", elsewhere.length ? `Elsewhere:\n${elsewhere.map(line).join("\n")}` : ""]
    .filter(Boolean)
    .join("\n\n");
  const shown = [...here, ...elsewhere].slice(0, 4);
  return (
    <div className="vault-people" title={title} aria-label={`${here.length} on this page, ${elsewhere.length} elsewhere`} role="status">
      {shown.map((p) => (
        <span key={`${p.user}/${p.device}`} className={`vault-person${here.includes(p) ? " here" : ""}`} style={{ "--who": hue(p.user) } as CSSProperties}>
          {initials(p.user)}
        </span>
      ))}
      {others.length > shown.length && <span className="vault-person more">+{others.length - shown.length}</span>}
    </div>
  );
}

/** 帳號名稱 → 一或兩個字母 */
export function initials(user: string): string {
  const parts = user.split(/[._\-\s]+/).filter(Boolean);
  const s = parts.length > 1 ? parts[0][0] + parts[1][0] : user.slice(0, 2);
  return s.toUpperCase();
}

/** 每個帳號固定一個顏色（色相） */
export function hue(user: string): number {
  let h = 0;
  for (const c of user) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
