// 打開 PDF 閱讀器（和標註連結）：只放狀態，編輯器、媒體區塊都可以用，不會把閱讀器整個帶進來。
import { parseAnnoHref } from "../store/annotations";

export interface ReaderTarget {
  id: string;
  /** 打開後跳到這則標註 */
  anno?: string;
  /** 同一則再點一次也要跳 */
  n: number;
}

let shown: ReaderTarget | null = null;
let count = 0;
const listeners = new Set<() => void>();

export function openPdfReader(id: string | null, anno?: string) {
  shown = id ? { id, anno, n: ++count } : null;
  listeners.forEach((l) => l());
}

export const readerTarget = () => shown;
export const onReader = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/** 點標註連結（banyan:anno/<媒體>/<標註>）：打開檔案、跳到那則標註。不是標註連結回傳 false */
export function openAnnoLink(href: string | null | undefined): boolean {
  const t = parseAnnoHref(href);
  if (!t) return false;
  openPdfReader(t.media, t.id);
  return true;
}
