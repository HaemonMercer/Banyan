import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { isDemo } from "./demo/mode";
import { isDesktop } from "./sync/server";
import { Root } from "./sync/Root";
import { blockStrayKeys } from "./ui/strayKeys";
import { startAiBridge } from "./ai/bridge";
import "./styles.css";

/** 伺服器的控制臺，打開才下載 */
const Admin = lazy(() => import("./admin/Admin").then((m) => ({ default: m.Admin })));
// 試用版沒有伺服器，也就沒有控制臺
const admin = !isDemo && !isDesktop && /^\/admin(\/|$)/.test(location.pathname);

/** 播放簡報時，給觀眾看的那個視窗 */
const Audience = lazy(() => import("./office/slides/Audience"));
const show = new URLSearchParams(location.search).get("audience");

blockStrayKeys(window);
// 桌面版的主視窗才接 AI 的訊息（簡報給觀眾看的視窗不接）
if (isDesktop && !show && !admin) void startAiBridge();

createRoot(document.getElementById("root")!).render(
  <StrictMode>{show ? <Suspense><Audience id={show} /></Suspense> : admin ? <Suspense><Admin /></Suspense> : <Root />}</StrictMode>,
);
