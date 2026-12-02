import { useEffect, useRef, useState } from "react";
// Plyr 的圖示（plyr 3.8.5 的 dist/plyr.svg，套件沒有匯出這個檔案，所以複製一份；升級 Plyr 時一起換）
import iconUrl from "./plyr-icons.svg?url";
import "plyr/dist/plyr.css";
import "./video.css";

/**
 * 影片、音訊播放器：開源的 Plyr（MIT），包住瀏覽器原生的 `<video>`／`<audio>`，所以格式支援和原生一樣，
 * 另外有一致的控制列、播放速度、子母畫面、全螢幕與鍵盤操作（空白鍵、←→ 跳 5 秒、↑↓ 音量、F 全螢幕、M 靜音）。
 *
 * - 大檔案：`preload="metadata"`，只讀開頭；播放、跳著看都是 Range 請求（本機 asset protocol、Vault 的串流連結都支援），
 *   不會先把整個檔案讀進來。本機沒有的檔案由 `editor/media.ts` 的 `installMediaFallback` 換成 Vault 的串流連結。
 * - `<video>` 由這裡自己建立（Plyr 會在它外面包幾層 DOM，不能交給 React 管）；Plyr 動態載入，不拖慢啟動。
 * - Plyr 預設從它的 CDN 拿圖示與空白影片，這裡都換成本機的（App 離線也要能用）。
 */
export function VideoPlayer(props: { src: string; kind?: "video" | "audio"; title?: string }) {
  const { src, kind = "video", title } = props;
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const box = host.current;
    if (!box) return;
    setFailed(false);
    const el = document.createElement(kind);
    el.src = src;
    el.preload = "metadata";
    el.controls = true; // Plyr 載入前（或載入失敗時）照樣能播
    if (el instanceof HTMLVideoElement) el.playsInline = true;
    if (title) el.title = title;
    box.appendChild(el);

    // 不支援的格式（例如某些 .mkv、.avi）：等一下看還是錯誤才說（本機沒有的檔案會先換成串流連結再試）
    let timer = 0;
    const onError = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => el.error && setFailed(true), 4000);
    };
    const onOk = () => {
      clearTimeout(timer);
      setFailed(false);
    };
    el.addEventListener("error", onError);
    el.addEventListener("loadedmetadata", onOk);

    let player: { destroy(): void } | null = null;
    let alive = true;
    void import("plyr").then(({ default: Plyr }) => {
      if (!alive) return;
      player = new Plyr(el, {
        iconUrl,
        blankVideo: "",
        controls: ["play-large", "play", "progress", "current-time", "duration", "mute", "volume", "settings", "pip", "fullscreen"],
        settings: ["speed"],
        speed: { selected: 1, options: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] },
        seekTime: 5,
        keyboard: { focused: true, global: false },
        tooltips: { controls: true, seek: true },
        invertTime: false,
        fullscreen: { enabled: true, fallback: true, iosNative: true },
      });
    });

    return () => {
      alive = false;
      clearTimeout(timer);
      el.removeEventListener("error", onError);
      el.removeEventListener("loadedmetadata", onOk);
      try {
        player?.destroy();
      } catch {
        /* 已經拿掉了 */
      }
      el.removeAttribute("src");
      el.load(); // 停止下載
      box.replaceChildren();
    };
  }, [src, kind, title]);

  return (
    <div className={`video-player${kind === "audio" ? " audio" : ""}`}>
      <div ref={host} className="video-player-host" />
      {failed && (
        <div className="video-player-error">
          <strong>Can't play this {kind}</strong>
          This format isn't supported here. MP4 (H.264), WebM and MOV usually work; try converting it, or open it in another app.
        </div>
      )}
    </div>
  );
}
