// AI 正在改的時候畫面上的提示（spec「伺服器的 MCP 第二批」設計圖 98e）：伺服器改完一次就送來 {type:"ai"}，
// 被改到的卡片、區塊、文字、連線亮起紫色外框 2 秒，上方中間出現「陳柏宇的 Claude 正在修改「第二章」」，最後一次修改 3 秒後消失。
// 也負責「打開 AI 的修改」這個要求（設定頁、選單、提示的「查看」都會發）。
import { useContext, useSyncExternalStore } from "react";
import { SyncCtx } from "../sync/ctx";
import type { IconName } from "../ui/Icon";

export const GLOW_MS = 2000;
export const TOAST_MS = 3000;

/** 提示用的短名字：「Claude」 */
export const clientShort = (c: string | null | undefined) => (c && /claude/i.test(c) ? "Claude" : c || "AI");

/** 伺服器送來的一次修改 */
export interface AiMessage {
  batch: string;
  user: string;
  userName: string;
  client: string;
  cards: string[];
  /** 改到的白板物件（區塊、文字、連線等） */
  items?: string[];
  /** 刪掉了什麼，例如「3 張卡片」 */
  gone?: string;
}

export interface Activity {
  /** 「Claude」或「陳柏宇的 Claude」 */
  who: string;
  batch: string;
  /** 這一批到目前為止改到的卡片 */
  cards: string[];
  items: string[];
  /** 最後一次是刪除 */
  gone: string;
  at: number;
}

let glow = new Set<string>();
let current: Activity | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** 一次工具呼叫改完了；me 是這台裝置登入的人 */
export function noteActivity(m: AiMessage, me: string) {
  const ids = [...(m.cards ?? []), ...(m.items ?? [])];
  const at = Date.now();
  const short = clientShort(m.client);
  const who = m.user === me || !m.userName ? short : `${m.userName}的 ${short}`;
  const prev = current?.batch === m.batch ? current : null;
  current = { who, batch: m.batch, cards: [...new Set([...(prev?.cards ?? []), ...(m.cards ?? [])])], items: [...new Set([...(prev?.items ?? []), ...(m.items ?? [])])], gone: m.gone ?? "", at };
  glow = new Set([...glow, ...ids]);
  emit();
  setTimeout(() => {
    glow = new Set([...glow].filter((id) => !ids.includes(id) || (current?.at ?? 0) > at));
    emit();
  }, GLOW_MS);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    current = null;
    emit();
  }, TOAST_MS);
}

/** 這張卡片或這個物件正亮著（只有它變了才重畫） */
export const useAiGlow = (cardId: string | undefined, itemId?: string) => useSyncExternalStore(subscribe, () => (!!cardId && glow.has(cardId)) || (!!itemId && glow.has(itemId)));
/** 正亮著的全部（白板的連線用） */
export const useAiGlowing = () => useSyncExternalStore(subscribe, () => glow);
/** 進行中的提示 */
export const useAiActivity = () => useSyncExternalStore(subscribe, () => current);

// ---------- 打開「AI 的修改」 ----------

type Opener = (batch?: string) => void;
let opener: { db: string; f: Opener } | null = null;
let pending: { db?: string; batch?: string } | null = null;

/** App 登記怎麼打開（db 是它開著的工作區）；登記前就有人要求的（例如從設定頁換了工作區），登記時補做 */
export function onOpenAiChanges(db: string, f: Opener): () => void {
  const me = { db, f };
  opener = me;
  if (pending && (!pending.db || pending.db === db)) {
    const p = pending;
    pending = null;
    f(p.batch);
  }
  return () => void (opener === me && (opener = null));
}

/** 打開「AI 的修改」；給 db 的話等那個工作區開好才打開 */
export function openAiChanges(batch?: string, db?: string) {
  if (opener && (!db || opener.db === db)) opener.f(batch);
  else pending = { db, batch };
}

/** 開著的是伺服器上的工作區（只有那裡有「AI 的修改」） */
export const useRemote = () => useContext(SyncCtx)?.ws.kind === "remote";

/** 卡片庫頁、白板頁「⋯」選單裡「最近刪除」下面的那一項（設計圖 98f-C） */
export const aiMenu = (remote: boolean) => (remote ? [{ label: "AI 的修改", icon: "sparkle" as IconName, onSelect: () => openAiChanges() }] : []);
