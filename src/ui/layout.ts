// 版面隨視窗寬度改變（spec「排版隨視窗大小改變」）：寬＝三欄並排，中＝左側欄收起，窄＝右欄也浮在上面。
import { useSyncExternalStore } from "react";

export type Layout = "wide" | "mid" | "narrow";

export const layoutFor = (width: number): Layout => (width >= 1100 ? "wide" : width >= 800 ? "mid" : "narrow");

const subscribe = (fn: () => void) => {
  window.addEventListener("resize", fn);
  return () => window.removeEventListener("resize", fn);
};

export function useLayout(): Layout {
  return useSyncExternalStore(subscribe, () => layoutFor(window.innerWidth));
}
