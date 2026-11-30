import { useCallback, useEffect, useState } from "react";
import { today } from "../journal/journal";
import { loadView, sameView, type View } from "./views";

/** 畫面切換，加上上一頁／下一頁（App 內的瀏覽紀錄，最多 50 筆）。 */
export function useHistoryNav() {
  const [nav, setNav] = useState<{ view: View; back: View[]; forward: View[] }>(() => ({
    view: loadView(today()),
    back: [],
    forward: [],
  }));
  const go = useCallback(
    (v: View) => setNav((n) => (sameView(n.view, v) ? n : { view: v, back: [...n.back, n.view].slice(-50), forward: [] })),
    [],
  );
  const back = useCallback(
    () =>
      setNav((n) =>
        n.back.length ? { view: n.back[n.back.length - 1], back: n.back.slice(0, -1), forward: [n.view, ...n.forward] } : n,
      ),
    [],
  );
  const forward = useCallback(
    () => setNav((n) => (n.forward.length ? { view: n.forward[0], back: [...n.back, n.view], forward: n.forward.slice(1) } : n)),
    [],
  );
  /** 改寫目前與上一頁／下一頁裡的畫面（Desk 檔案改名時） */
  const mapViews = useCallback(
    (fn: (v: View) => View) => setNav((n) => ({ view: fn(n.view), back: n.back.map(fn), forward: n.forward.map(fn) })),
    [],
  );
  return { view: nav.view, canBack: nav.back.length > 0, canForward: nav.forward.length > 0, go, back, forward, mapViews };
}

/** 今天的日期鍵；跨過午夜時自動換成新的一天。 */
export function useToday(): string {
  const [now, setNow] = useState(today);
  useEffect(() => {
    const tick = () => setNow(today());
    const t = setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return now;
}
