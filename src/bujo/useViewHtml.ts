import { useMemo, useSyncExternalStore } from "react";
import { citeStamp, subscribeCites } from "../drawer/citeRef";
import { viewHtml } from "../editor/wysiwyg";

/** 唯讀清單裡一行內容的 HTML（`viewHtml`）；文獻庫或連結清單改變時重算，文中引用才會出現。 */
export function useViewHtml(content: string): string {
  const ver = useSyncExternalStore(subscribeCites, citeStamp);
  // ver 不在函式裡用到，只是文獻庫改變時讓它重算
  return useMemo(() => viewHtml(content), [content, ver]);
}
