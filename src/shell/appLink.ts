import { call } from "./backend";
import { APP, FIXED_APP, foreignApp, setAppLauncher, type AppId } from "./apps";
import { isNativeApp } from "./platform";
import { parseView, type View } from "./views";

/**
 * 原生 App（桌面版、Android）三個 App 互相交接（`Design/Mobile.md` 第 2 節）：深層連結 `banyan-<app>://open?view=<畫面 JSON>`。
 * 送出是 Rust 的 `open_app`（系統打開那個 App；桌面版已經開著的由 single-instance 交給它、拿到前面，Android 是 intent），
 * 收到是 deep-link 外掛：啟動時的 `getCurrent`、開著時的 `onOpenUrl`。
 * 只有建置時固定了 App 的原生 App 用（`npm run desk -- dev`／`build`、`android dev`）；網頁版與沒固定的換網址（`apps.ts` 的 `openInApp`）。
 */

/** 深層連結 → 畫面；不是這個 App 的、格式不對就是 null */
export function viewOfAppLink(url: string, app: AppId = APP): View | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `banyan-${app}:`) return null;
  const raw = u.searchParams.get("view");
  if (!raw) return null;
  let v: View | null;
  try {
    v = parseView(JSON.parse(raw));
  } catch {
    return null;
  }
  return v && !foreignApp(v, app) ? v : null;
}

/** 登記送出、開始接收；回傳停止的函式。onView：收到要打開的畫面 */
export function installAppLinks(onView: (v: View) => void): () => void {
  if (!FIXED_APP || !isNativeApp()) return () => {};
  setAppLauncher((target, view) =>
    call("open_app", { target, view: JSON.stringify(view) }).then(
      () => true,
      (err) => {
        console.warn("Couldn't open", target, err);
        return false;
      },
    ),
  );
  let stop: (() => void) | null = null;
  let alive = true;
  const take = (urls: string[] | null | undefined) => {
    for (const url of urls ?? []) {
      const v = viewOfAppLink(url);
      if (v) onView(v);
    }
  };
  void import("@tauri-apps/plugin-deep-link").then(async ({ getCurrent, onOpenUrl }) => {
    if (!alive) return;
    take(await getCurrent().catch(() => null));
    const un = await onOpenUrl(take);
    if (alive) stop = un;
    else un();
  });
  return () => {
    alive = false;
    stop?.();
    setAppLauncher(null);
  };
}
