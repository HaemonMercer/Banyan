import { useCallback, useEffect, useRef, useState } from "react";
import { alertDialog } from "../ui/dialogs";
import { errText, gitApi } from "./api";
import { parseRefs, parseRemotes, parseSnapshots, parseStashes, parseStatus, type GitRef, type Remote, type RepoStatus, type Snapshot, type Stash } from "./model";

/** 一個儲存庫目前的樣子（狀態、參照、stash、遠端）；每次 reload 換一個物件 */
export interface RepoData {
  status: RepoStatus | null;
  /** 進行中的操作：merge、cherry-pick、revert、rebase */
  op: string | null;
  mergeMsg: string | null;
  refs: GitRef[];
  stashes: Stash[];
  /** 本機快照（新的在前） */
  snapshots: Snapshot[];
  remotes: Remote[];
  /** git config 的 user.name、user.email（沒選 Banyan 帳號時提交用這個） */
  identity: [string, string];
  error: string | null;
  /** 參照有沒有變（歷史要不要重新讀）：所有參照與 HEAD 的指紋 */
  refsKey: string;
}

const EMPTY: RepoData = { status: null, op: null, mergeMsg: null, refs: [], stashes: [], snapshots: [], remotes: [], identity: ["", ""], error: null, refsKey: "" };

/**
 * 讀儲存庫的資料；視窗拿到焦點時、每 5 秒（只看狀態）重新讀，所以在別的程式改了檔案也會跟上。
 * `reload()` 在每個操作之後呼叫。
 */
export function useRepo(path: string) {
  const [data, setData] = useState<RepoData>(EMPTY);
  const alive = useRef(true);
  const busy = useRef(false);

  const reload = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const [st, refs, stashes, snaps, remotes, identity] = await Promise.all([
        gitApi.status(path),
        gitApi.refs(path),
        gitApi.stashes(path).catch(() => ""),
        gitApi.snapshots(path).catch(() => ""),
        gitApi.remotes(path).catch(() => ""),
        gitApi.identity(path).catch((): [string, string] => ["", ""]),
      ]);
      if (!alive.current) return;
      const status = parseStatus(st.porcelain);
      const r = parseRefs(refs);
      const s = parseStashes(stashes);
      const key = [status.branch.oid, status.branch.branch, ...r.map((x) => `${x.full}=${x.sha}`), ...s.map((x) => x.sha)].join("|");
      setData((prev) => {
        const next: RepoData = { status, op: st.op, mergeMsg: st.mergeMsg, refs: r, stashes: s, snapshots: parseSnapshots(snaps), remotes: parseRemotes(remotes), identity, error: null, refsKey: key };
        // 沒變就沿用舊的物件，畫面不重畫
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    } catch (e) {
      if (alive.current) setData((d) => ({ ...d, error: errText(e) }));
    } finally {
      busy.current = false;
    }
  }, [path]);

  useEffect(() => {
    alive.current = true;
    setData(EMPTY);
    void reload();
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible" && document.hasFocus()) void reload();
    }, 5000);
    return () => {
      alive.current = false;
      window.removeEventListener("focus", onFocus);
      window.clearInterval(t);
    };
  }, [reload]);

  return { data, reload };
}

/**
 * 執行一個 git 操作：失敗時用對話框顯示 git 的訊息（「發生什麼＋能怎麼做」交給 git 自己的提示），
 * 結束後重新讀儲存庫。回傳結果（沒有回傳值的操作成功時是 true）；失敗是 undefined。
 */
export async function runOp<T>(title: string, fn: () => Promise<T>, reload: () => Promise<void>): Promise<([T] extends [void] ? true : T) | undefined> {
  try {
    const v = await fn();
    return (v === undefined ? true : v) as [T] extends [void] ? true : T;
  } catch (e) {
    await alertDialog({ title, message: errText(e) });
    return undefined;
  } finally {
    await reload();
  }
}
