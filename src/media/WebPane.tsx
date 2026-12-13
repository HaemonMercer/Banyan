// 網頁的卡片狀態（設計圖 81b）：雙擊網頁書籤，右欄打開一個瀏覽器看網頁本身。
// 桌面版用 Tauri 的子 WebView（不會被網站擋住嵌入）；網頁版只能用 iframe，網站不讓嵌入時改成提示。
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { isDesktop } from "../sync/server";
import { Icon } from "../ui/Icon";
import { META, mediaHub, openExternal } from "./hub";
import { hostOf } from "./kinds";
import { asUrl } from "./links";
import { SiteIcon, useMediaMeta } from "./MediaBody";

let shown: string | null = null;
const listeners = new Set<() => void>();
export function openWebPane(id: string | null) {
  shown = id;
  listeners.forEach((l) => l());
}
export const useWebPane = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => shown,
  );

const WIDTH_KEY = "banyan.webPaneWidth";
const MIN_W = 360;

export function WebPane() {
  const id = useWebPane();
  if (!id) return null;
  return createPortal(<Pane key={id} id={id} onClose={() => openWebPane(null)} />, document.body);
}

let seq = 0;

function Pane({ id, onClose }: { id: string; onClose(): void }) {
  const m = useMediaMeta(id);
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 560);
  const [full, setFull] = useState(false);
  const [menu, setMenu] = useState(false);
  const [addr, setAddr] = useState(m?.url ?? "");
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState(m?.url ?? "");
  const [frameKey, setFrameKey] = useState(0);
  const [frameSrc, setFrameSrc] = useState(m?.url ?? "");
  const [copied, setCopied] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const label = useRef(`web-${++seq}-${Date.now()}`);
  const wv = useRef<{ setPosition(p: unknown): Promise<void>; setSize(s: unknown): Promise<void>; hide(): Promise<void>; show(): Promise<void>; close(): Promise<void> } | null>(null);

  // Esc 關閉
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || editing) return;
      if (menu) setMenu(false);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, editing, onClose]);

  // 桌面版：子 WebView 疊在內容區上，跟著大小與位置走
  useEffect(() => {
    if (!isDesktop || !m?.url) return;
    let live = true;
    let ro: ResizeObserver | null = null;
    const place = async () => {
      const el = content.current;
      const w = wv.current;
      if (!el || !w) return;
      const { LogicalPosition, LogicalSize } = await import("@tauri-apps/api/dpi");
      const r = el.getBoundingClientRect();
      await w.setPosition(new LogicalPosition(Math.round(r.left), Math.round(r.top)));
      await w.setSize(new LogicalSize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height))));
    };
    void (async () => {
      const [{ Webview }, { getCurrentWindow }] = await Promise.all([import("@tauri-apps/api/webview"), import("@tauri-apps/api/window")]);
      const el = content.current;
      if (!live || !el) return;
      const r = el.getBoundingClientRect();
      const w = new Webview(getCurrentWindow(), label.current, { url: m.url!, x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
      wv.current = w;
      ro = new ResizeObserver(() => void place());
      ro.observe(el);
      window.addEventListener("resize", place);
    })();
    return () => {
      live = false;
      ro?.disconnect();
      window.removeEventListener("resize", place);
      void wv.current?.close().catch(() => {});
      wv.current = null;
    };
    // 只在打開時建立；換網址用 go
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 位置跟著寬度、全螢幕變
  useEffect(() => {
    const el = content.current;
    const w = wv.current;
    if (!el || !w) return;
    void (async () => {
      const { LogicalPosition, LogicalSize } = await import("@tauri-apps/api/dpi");
      const r = el.getBoundingClientRect();
      await w.setPosition(new LogicalPosition(Math.round(r.left), Math.round(r.top)));
      await w.setSize(new LogicalSize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height))));
    })();
  }, [width, full]);

  // 子 WebView 蓋在所有畫面上面：選單打開時先藏起來
  useEffect(() => {
    void (menu ? wv.current?.hide() : wv.current?.show())?.catch(() => {});
  }, [menu]);

  // 桌面版：讀目前的網址（點連結換了頁）
  useEffect(() => {
    if (!isDesktop) return;
    const t = setInterval(async () => {
      if (!wv.current) return;
      const { invoke } = await import("@tauri-apps/api/core");
      const u = await invoke<string | null>("web_cmd", { label: label.current, cmd: "url" }).catch(() => null);
      if (u && u !== "about:blank") {
        setCurrent(u);
        if (!editing) setAddr(u);
      }
    }, 800);
    return () => clearInterval(t);
  }, [editing]);

  const cmd = async (c: "back" | "forward" | "reload" | "go", url?: string) => {
    if (isDesktop) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("web_cmd", { label: label.current, cmd: c, url }).catch(() => {});
    } else if (c === "reload") setFrameKey((k) => k + 1);
    else if (c === "go" && url) {
      setFrameSrc(url);
      setCurrent(url);
      setFrameKey((k) => k + 1);
    }
  };

  const go = () => {
    const raw = addr.trim();
    const u = asUrl(raw) ?? asUrl(`https://${raw}`);
    if (u) void cmd("go", u);
    setEditing(false);
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const start = e.clientX;
    const from = width;
    const move = (ev: PointerEvent) => setWidth(Math.min(window.innerWidth - 200, Math.max(MIN_W, from + start - ev.clientX)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setWidth((w) => (localStorage.setItem(WIDTH_KEY, String(w)), w));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (!m?.url) return null;
  const hub = mediaHub();
  const canEdit = !!hub && !hub.store.readOnly;
  const moved = current && current !== m.url;
  const blocked = !isDesktop && m.frame === false;

  const items: [string, () => void, boolean?][] = [
    ...(isDesktop && moved && canEdit
      ? ([
          [
            "把書籤改成這一頁",
            () => {
              const y = hub?.store.media.get(id);
              if (!y) return;
              hub!.store.doc.transact(() => {
                y.set("url", current);
                y.set("name", hostOf(current));
                y.set("fetchedAt", 0);
              }, META);
              void hub!.refetch(id);
            },
          ],
          ["把這一頁存成新的書籤", () => void hub?.addLink(current)],
        ] as [string, () => void][])
      : []),
    [
      "複製網址",
      () => {
        void navigator.clipboard.writeText(current || m.url!);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
    ],
    ...(canEdit ? ([["重新抓取標題和封面", () => void hub?.refetch(id)]] as [string, () => void][]) : []),
  ];

  return (
    <div className={`web-pane ${full ? "full" : ""}`} style={full ? undefined : { width }} role="complementary" aria-label={m.name}>
      {!full && <div className="web-pane-edge" onPointerDown={startResize} />}
      <div className="web-bar">
        <button className="icon-btn" aria-label="上一頁" title="上一頁" disabled={!isDesktop} onClick={() => void cmd("back")}>
          <Icon name="arrowL" size={16} />
        </button>
        <button className="icon-btn" aria-label="下一頁" title="下一頁" disabled={!isDesktop} onClick={() => void cmd("forward")}>
          <Icon name="arrowR" size={16} />
        </button>
        <button className="icon-btn" aria-label="重新整理" title="重新整理" onClick={() => void cmd("reload")}>
          <Icon name="reload" size={16} />
        </button>
        <div className="web-addr">
          {(current || m.url).startsWith("https:") ? <Icon name="lock" size={12} /> : <SiteIcon m={m} size={13} />}
          <input
            value={editing ? addr : current || m.url}
            aria-label="網址"
            spellCheck={false}
            onFocus={(e) => {
              setEditing(true);
              setAddr(current || m.url!);
              requestAnimationFrame(() => e.target.select());
            }}
            onBlur={() => setEditing(false)}
            onChange={(e) => setAddr(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                go();
                e.currentTarget.blur();
              } else if (e.key === "Escape") e.currentTarget.blur();
            }}
          />
        </div>
        <button className="icon-btn" aria-label="用瀏覽器開啟" title="用瀏覽器開啟" onClick={() => void openExternal(current || m.url!)}>
          <Icon name="external" size={16} />
        </button>
        <div className="web-more">
          <button className={`icon-btn ${menu ? "on" : ""}`} aria-label="更多" title="更多" onClick={() => setMenu(!menu)}>
            <Icon name="more" size={16} />
          </button>
          {menu && (
            <>
              <div className="web-menu-scrim" onPointerDown={() => setMenu(false)} />
              <div className="menu web-menu" role="menu">
                {items.map(([label, run], i) => (
                  <button
                    key={label}
                    role="menuitem"
                    className={`menu-item ${i === 2 && isDesktop && moved ? "sep" : ""}`}
                    onClick={() => {
                      setMenu(false);
                      run();
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button className="icon-btn" aria-label={full ? "結束全螢幕" : "全螢幕"} title={full ? "結束全螢幕" : "全螢幕"} onClick={() => setFull(!full)}>
          <Icon name="expand" size={15} />
        </button>
        <button className="icon-btn" aria-label="關閉" title="關閉（Esc）" onClick={onClose}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {copied && <div className="web-copied">已複製網址</div>}
      <div className="web-content" ref={content}>
        {isDesktop ? null : blocked ? (
          <div className="web-blocked">
            <span className="web-blocked-icon">
              <SiteIcon m={m} size={28} />
            </span>
            <div className="web-blocked-title">
              {m.name}
              {m.site && m.site !== m.name ? `・${m.site}` : ""}
            </div>
            <div className="web-blocked-text">這個網站不讓別的網頁嵌入它</div>
            <button className="btn primary" onClick={() => void openExternal(m.url!)}>
              用瀏覽器開啟
            </button>
          </div>
        ) : (
          <>
            <iframe
              key={frameKey}
              className="web-frame"
              src={frameSrc || m.url}
              title={m.name}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
              referrerPolicy="strict-origin-when-cross-origin"
            />
            {m.frame === undefined && (
              <div className="web-hint">
                看不到內容？
                <button onClick={() => void openExternal(m.url!)}>用瀏覽器開啟</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
