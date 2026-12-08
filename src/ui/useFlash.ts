import { useCallback, useEffect, useState } from "react";

/**
 * 一下子就消失的提示（匯入失敗、「已複製」、「Sent to …」）：設了值之後 `ms` 毫秒自動清掉，
 * 再設一次（同樣的文字也算）就重新計時。回傳和 `useState` 一樣的 [值, 設定]。
 */
export function useFlash<T>(ms: number, empty: T): [T, (v: T) => void];
export function useFlash<T>(ms: number): [T | null, (v: T | null) => void];
export function useFlash<T>(ms: number, empty: T | null = null) {
  // n：每設一次加一，同樣的值也會讓計時重來
  const [state, setState] = useState<{ v: T | null; n: number }>({ v: empty, n: 0 });
  useEffect(() => {
    if (!state.v) return;
    const t = window.setTimeout(() => setState((s) => ({ v: empty, n: s.n + 1 })), ms);
    return () => window.clearTimeout(t);
  }, [state, ms, empty]);
  const set = useCallback((v: T | null) => setState((s) => ({ v, n: s.n + 1 })), []);
  return [state.v, set] as const;
}
