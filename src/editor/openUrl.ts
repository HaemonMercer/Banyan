// 用外部瀏覽器打開連結：桌面版走 Tauri 的 opener 外掛，網頁版開新分頁。
export function openUrl(href: string) {
  const url = /^[a-z][\w+.-]*:/i.test(href) ? href : `https://${href}`;
  if ("__TAURI_INTERNALS__" in window) {
    import("@tauri-apps/plugin-opener").then((m) => m.openUrl(url)).catch(() => {});
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
