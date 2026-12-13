// 控制臺 API 的資料，和數字、時間的寫法。
import { call, type Role } from "../sync/server";

export const adminCall = <T,>(method: string, path: string, body?: unknown) => call<T>(location.origin, method, `/api/admin/${path}`, body);

export type Range = "1h" | "24h" | "7d";
export interface Overview {
  now: number;
  started: number;
  online: number;
  windows: number;
  dataSize: number;
  disk: { free: number; total: number } | null;
  backup: { last: number; failed: boolean };
  cpu: number | null;
  edits: number | null;
  memory: number;
  workspaces: { id: string; name: string; members: number; online: number; size: number; edited: number; mediaUsed: number; mediaQuota: number; mediaDefault: boolean }[];
  /** 伺服器預設的媒體空間上限 */
  mediaQuota: number;
  problems: { level: "warn" | "bad"; text: string; note?: string; at?: number }[];
}
export interface History {
  span: number;
  step: number;
  /** [時間, CPU, 記憶體, 在線, 修改] */
  points: number[][];
}
export interface EventPage {
  events: { id: number; t: number; level: "ok" | "info" | "warn" | "bad"; text: string; n: number }[];
  more: boolean;
}
export interface AdminUser {
  id: string;
  name: string;
  email: string;
  admin: boolean;
  disabled: boolean;
  /** 還沒設定密碼 */
  pending: boolean;
  online: boolean;
  color: string;
  /** sole：唯一的擁有者 */
  workspaces: { id: string; name: string; role: Role; sole: boolean }[];
}

export function bytes(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

const two = (n: number) => String(n).padStart(2, "0");
export const clock = (t: number) => `${two(new Date(t).getHours())}:${two(new Date(t).getMinutes())}`;
const dayDiff = (t: number) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400_000);
export function when(t: number): string {
  const d = dayDiff(t);
  const day = d === 0 ? "今天" : d === 1 ? "昨天" : `${new Date(t).getMonth() + 1}月${new Date(t).getDate()}日`;
  return `${day} ${clock(t)}`;
}
export function ago(t: number): string {
  const m = Math.floor((Date.now() - t) / 60_000);
  return m < 1 ? "剛剛" : m < 60 ? `${m} 分鐘前` : when(t);
}
export function uptime(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "不到 1 分鐘";
  if (m < 60) return `${m} 分鐘`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小時`;
  return h % 24 ? `${Math.floor(h / 24)} 天 ${h % 24} 小時` : `${h / 24} 天`;
}
