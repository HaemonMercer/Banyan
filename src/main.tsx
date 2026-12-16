import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { isDemo } from "./demo/mode";
import { isDesktop } from "./sync/server";
import { Root } from "./sync/Root";
import { blockStrayKeys } from "./ui/strayKeys";
import "./styles.css";

/** 伺服器的控制臺，打開才下載 */
const Admin = lazy(() => import("./admin/Admin").then((m) => ({ default: m.Admin })));
// 試用版沒有伺服器，也就沒有控制臺
const admin = !isDemo && !isDesktop && /^\/admin(\/|$)/.test(location.pathname);

blockStrayKeys(window);

createRoot(document.getElementById("root")!).render(
  <StrictMode>{admin ? <Suspense><Admin /></Suspense> : <Root />}</StrictMode>,
);
