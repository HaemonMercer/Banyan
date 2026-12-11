import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { isDesktop } from "./sync/server";
import { Root } from "./sync/Root";
import "./styles.css";

/** 伺服器的控制臺，打開才下載 */
const Admin = lazy(() => import("./admin/Admin").then((m) => ({ default: m.Admin })));
const admin = !isDesktop && /^\/admin(\/|$)/.test(location.pathname);

createRoot(document.getElementById("root")!).render(
  <StrictMode>{admin ? <Suspense><Admin /></Suspense> : <Root />}</StrictMode>,
);
