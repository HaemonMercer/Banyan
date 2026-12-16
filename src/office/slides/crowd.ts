// 給觀眾看的視窗：另外開一個（桌面版是 Tauri 的視窗，網頁是彈出視窗），用 BroadcastChannel 說話。
import { isDesktop } from "../../sync/server";
import type { At } from "./Show";

export type ToCrowd = { t: "deck"; data: ArrayBuffer } | { t: "at"; at: At; black: boolean } | { t: "end" };
export type FromCrowd = { t: "hello" } | { t: "key"; key: string } | { t: "full" } | { t: "bye" };

export const channelOf = (id: string) => new BroadcastChannel(`banyan-show-${id}`);
export interface Crowd {
  id: string;
  /** 視窗關掉了（或開不起來）；回傳取消的函式 */
  onGone(fn: () => void): () => void;
  /** 桌面版：切換整個螢幕 */
  full(): void;
  close(): void;
}

/** 要在按下去的當下呼叫，不然瀏覽器會擋。擋住了是 null */
export function openCrowd(): Crowd | null {
  const id = crypto.randomUUID();
  const url = `${import.meta.env.BASE_URL}?audience=${id}`;
  let gone = false;
  const subs = new Set<() => void>();
  const left = () => {
    if (gone) return;
    gone = true;
    subs.forEach((f) => f());
  };
  const onGone = (fn: () => void) => {
    if (gone) queueMicrotask(fn);
    subs.add(fn);
    return () => void subs.delete(fn);
  };
  if (!isDesktop) {
    const w = window.open(url, "_blank", "popup,width=1280,height=720");
    if (!w) return null;
    const t = setInterval(() => w.closed && (clearInterval(t), left()), 400);
    return { id, onGone, full: () => {}, close: () => (clearInterval(t), w.close()) };
  }
  const win = (async () => {
    const [{ WebviewWindow }, { availableMonitors, currentMonitor }] = await Promise.all([import("@tauri-apps/api/webviewWindow"), import("@tauri-apps/api/window")]);
    const [all, mine] = await Promise.all([availableMonitors(), currentMonitor()]);
    const other = all.find((m) => m.position.x !== mine?.position.x || m.position.y !== mine?.position.y);
    const k = other?.scaleFactor ?? 1;
    const w = new WebviewWindow(`audience-${id}`, {
      url,
      title: "Banyan 播放",
      width: 1280,
      height: 720,
      // 有第二個螢幕就放過去，佔滿
      ...(other ? { x: other.position.x / k + 40, y: other.position.y / k + 40, fullscreen: true } : { center: true }),
    });
    void w.once("tauri://error", left);
    void w.once("tauri://destroyed", left);
    return w;
  })();
  win.catch(left);
  return {
    id,
    onGone,
    full: () => void win.then(async (w) => w.setFullscreen(!(await w.isFullscreen()))).catch(() => {}),
    close: () => void win.then((w) => w.close()).catch(() => {}),
  };
}
