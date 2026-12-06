import { serverFetch, WrongServer } from "./vaultServer";

/**
 * Vault 即時連線（多人同時編輯）：伺服器的 `GET /api/v1/events`（Server-Sent Events，用 fetch 讀才能帶 Authorization）。
 *
 * - `change`：別台裝置推了修改 → 叫同步馬上跑一輪（`onRemoteChange`），不用等每分鐘一次。
 * - `presence`：現在誰在線上、各自在看哪一份文件（`subscribePeople`／`vaultPeople`），畫面用來顯示「誰也在這一頁」。
 * - `setVaultDoc`：告訴伺服器這台裝置正在看哪一份文件（換頁時呼叫）。
 *
 * 斷線就每隔一段時間重連（指數退避，最長 30 秒）。純粹是加速與顯示：沒連上時同步照舊每分鐘一次。
 */

export interface VaultPerson {
  user: string;
  device: string;
  /** 裝置名稱（Desktop · Windows、Web (…) · Android…） */
  name: string;
  /** 正在看的文件：`journals/2026-11-30`、`pages/名稱`、`desk/檔名`、`drawer`…，空的是沒在看特定文件 */
  doc: string;
  since: number;
}

export interface LiveTarget {
  /** 伺服器網址（共用空間是 `https://主機/s/<id>`） */
  url: string;
  token: string;
  device: string;
  name: string;
}

let target: LiveTarget | null = null;
let ctl: AbortController | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let backoff = 1000;
let doc = "";
let people: VaultPerson[] = [];
let connected = false;
let onRemote: (() => void) | null = null;
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((l) => l());

export const subscribePeople = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const vaultPeople = () => people;
export const liveConnected = () => connected;

/** 這台以外還有沒有別的裝置在線上（有的話修改要快一點送出） */
export function othersOnline(): boolean {
  return connected && people.some((p) => p.device !== target?.device);
}

/** 拆 SSE：回傳完整的事件與剩下還沒完整的部分 */
export function parseSse(buffer: string): { events: { event: string; data: string }[]; rest: string } {
  const events: { event: string; data: string }[] = [];
  const parts = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    let event = "message";
    const data: string[] = [];
    for (const line of part.split("\n")) {
      if (line.startsWith(":")) continue; // keep-alive 註解
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) events.push({ event, data: data.join("\n") });
  }
  return { events, rest };
}

function handle(event: string, data: string) {
  try {
    const v = JSON.parse(data);
    if (event === "presence" && Array.isArray(v.people)) {
      people = v.people;
      notify();
    } else if (event === "change" && v.device !== target?.device) {
      onRemote?.();
    }
  } catch {
    /* 看不懂的事件略過 */
  }
}

async function connect() {
  const t = target;
  if (!t) return;
  ctl = new AbortController();
  let refused = false;
  const q = new URLSearchParams({ device: t.device, name: t.name, doc });
  try {
    const res = await serverFetch(`${t.url}/api/v1/events?${q}`, { headers: { Authorization: `Bearer ${t.token}` }, signal: ctl.signal });
    // 登出了（token 被撤銷、換了密碼）：不要一直重連；同步那邊會發現並顯示要重新登入
    refused = res.status === 401 || res.status === 403;
    if (!res.ok || !res.body) throw new Error(`events ${res.status}`);
    connected = true;
    backoff = 1000;
    notify();
    // 連上時可能錯過了修改：同步一輪
    onRemote?.();
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const r = parseSse(buf + value);
      buf = r.rest;
      for (const e of r.events) handle(e.event, e.data);
    }
  } catch (e) {
    // 測試版連到正式的伺服器（或反過來）：不重連
    if (e instanceof WrongServer) refused = true;
    /* 斷線、伺服器重啟、登出：下面重連 */
  }
  connected = false;
  people = [];
  notify();
  if (refused && target === t) {
    stopLive();
    return;
  }
  if (target === t && !ctl?.signal.aborted) {
    retry = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  }
}

/** 開始（或換成新的伺服器／token）；`remote` 是別台裝置改了東西時要做的事 */
export function startLive(t: LiveTarget, remote: () => void) {
  onRemote = remote;
  if (target && target.url === t.url && target.token === t.token && (ctl && !ctl.signal.aborted)) return;
  stopLive();
  target = t;
  void connect();
}

export function stopLive() {
  target = null;
  ctl?.abort();
  ctl = null;
  if (retry) clearTimeout(retry);
  retry = null;
  if (connected || people.length) {
    connected = false;
    people = [];
    notify();
  }
}

/** 這台裝置正在看哪一份文件（換頁時呼叫；沒連上就等連上時一起送） */
export function setVaultDoc(next: string) {
  if (next === doc) return;
  doc = next;
  const t = target;
  if (!t || !connected) return;
  void serverFetch(`${t.url}/api/v1/presence`, {
    method: "POST",
    headers: { Authorization: `Bearer ${t.token}`, "content-type": "application/json" },
    body: JSON.stringify({ device: t.device, doc }),
  }).catch(() => {});
}
