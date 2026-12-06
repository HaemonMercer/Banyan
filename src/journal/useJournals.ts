import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isBlank } from "./journal";

/** 一組 Markdown 文件的儲存（日記：鍵是日期；頁面：鍵是頁面名稱）。 */
export interface DocStore {
  /** 有內容的文件 */
  list(): Promise<string[]>;
  /** 一份文件的內容（沒有就是空字串） */
  read(key: string): Promise<string>;
  /** 寫入；只有空白就刪掉 */
  write(key: string, content: string): Promise<void>;
  /** 改名（有的話 `Docs.rename` 用它；沒有就寫新的、刪舊的） */
  rename?(from: string, to: string): Promise<void>;
  /**
   * 用到才下載（登入 Vault 的 Notion 模式，`drawer/vault.ts` 的 `vaultDocStore`）：啟動時只拿清單，不讀全部內容；
   * `digests` 是 Vault 索引裡每一份的摘要（還沒拿到索引是 null），改變時呼叫 `subscribe` 的函式。
   * 這種來源的 `read` 拿不到（離線、Vault 沒回應）要丟出錯誤，不能回傳空字串（空白＝刪掉）。
   */
  lazy?: {
    digests(): Record<string, string> | null;
    subscribe(cb: () => void): () => void;
    /** Vault 的索引說這份已經刪掉了（清單更新時拿掉；索引裡完全沒有的才是這台新增、還沒送上去的） */
    deleted(key: string): boolean;
    /**
     * 只讀本機資料夾的那一份（沒有就是空字串，不去 Vault 下載）。`refresh` 用它：資料夾改了是本機的事，
     * 這台剛刪掉的文件（檔案不見了）不能被 `read` 從 Vault 下載回來、再寫回資料夾。
     */
    local?(key: string): Promise<string>;
  };
}

export interface Docs {
  /** 有內容的文件（還沒讀完清單時是 null） */
  dates: Set<string> | null;
  /** 已讀進來的內容（完整的；編輯、改寫一律用它或 `modify`） */
  contents: Record<string, string>;
  /**
   * 看全部文件的功能用的內容（反向連結清單、行事曆、Card Library、Tasks、關聯圖…，唯讀）：
   * 讀進來的是完整內容，還沒下載的是 Vault 索引裡的摘要（`vault/docMeta.ts`）。本機模式就是 `contents`。
   * 不要把它的內容寫回去（摘要不完整）；要改就用 `modify`（會先下載完整的）。
   */
  view: Record<string, string>;
  /** 清單裡的文件都讀進來了（反向連結、任務總覽要等它） */
  ready: boolean;
  /** 讀一份（已經讀過就不再讀） */
  load: (key: string) => void;
  /** 改一份的內容（稍後自動寫入） */
  update: (key: string, content: string) => void;
  /** 依目前（最新）的內容修改一份；還沒讀進來時先讀 */
  modify: (key: string, fn: (content: string) => string) => void;
  /** 改名：先把沒寫入的修改寫掉，再搬檔案，記憶體裡的內容跟著換鍵（失敗會丟出錯誤） */
  rename: (from: string, to: string) => Promise<void>;
  /**
   * 磁碟上的這份被別人改了（另一個 App、同步資料夾；`shell/dataWatch.ts`）：重新讀。
   * 自己剛寫的（內容一樣）略過；自己也改了、還沒存的用 `merge` 合併（沒給就留自己的）。
   * 用到才下載、還沒讀進來的不讀（Vault 的索引會更新清單）。
   */
  refresh: (key: string) => void;
  /** 還有沒寫入的修改 */
  saving: boolean;
  /**
   * 這份是不是被改成空白的（刪除、改名、清空）；讀進來就是空白的不算。
   * 用到才下載的同步只把「被改成空白」的當成刪除，讀的時候出了什麼差錯都不會刪掉 Vault 上的。
   */
  cleared: (key: string) => boolean;
}

/** 舊名稱：日記用的就是一般的文件組 */
export type Journals = Docs;

const SAVE_DELAY = 400;

/**
 * 文件的讀寫：啟動時讀清單並把全部內容讀進記憶體（反向連結、任務總覽要看全部），
 * 修改後延遲一下才寫入（連續打字只寫一次）。
 */
/** 讀不到的文件，修改隔多久再試（毫秒） */
const MODIFY_RETRY = 5_000;

export interface DocsOptions {
  /** 外部修改與自己沒存的修改合併（base：上次讀到或寫入的；local：記憶體裡的；disk：磁碟上新的） */
  merge?: (base: string, local: string, disk: string) => string;
}

export function useDocs(
  store: DocStore,
  onSaved?: (key: string, content: string, prev: string | undefined) => void,
  options?: DocsOptions,
): Docs {
  const [dates, setDates] = useState<Set<string> | null>(null);
  const [contents, setContents] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const contentsRef = useRef(contents);
  contentsRef.current = contents;
  const loading = useRef(new Map<string, Promise<string>>());
  const pending = useRef(new Map<string, string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const storeRef = useRef(store);
  storeRef.current = store;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  /** 磁碟上的內容（讀進來的或最後寫入的；版本歷史要知道存檔前的樣子） */
  const onDisk = useRef(new Map<string, string>());
  /** 正在寫入的內容（寫完前就收到自己的修改通知時，認得出是自己寫的） */
  const inflight = useRef(new Map<string, string>());
  const mergeRef = useRef(options?.merge);
  mergeRef.current = options?.merge;

  const lazy = store.lazy;
  /** 用到才下載：Vault 索引的摘要（`view` 用） */
  const [digests, setDigests] = useState<Record<string, string>>(() => lazy?.digests() ?? {});

  const read = useCallback((key: string): Promise<string> => {
    let p = loading.current.get(key);
    if (!p) {
      const failed = Symbol();
      const raw = storeRef.current.read(key).catch((err) => {
        console.error("Couldn't read the document", key, err);
        return failed;
      });
      // 用到才下載的來源讀不到（離線）：不能當成空白（空白會被當成刪除），reject、留著沒讀，之後再試
      if (storeRef.current.lazy) {
        p = raw.then((s) => (s === failed ? Promise.reject(new Error(`Couldn't read ${key}`)) : (s as string)));
        const mine = p;
        mine.catch(() => loading.current.get(key) === mine && loading.current.delete(key));
      } else p = raw.then((s) => (s === failed ? "" : (s as string)));
      loading.current.set(key, p);
      void p.then(
        (s) => {
          if (!onDisk.current.has(key)) onDisk.current.set(key, s);
        },
        () => {},
      );
      // 讀的時候已經改過（例如還沒讀完就開始打字）就以改過的為準
      void p.then(
        (s) =>
          setContents((c) => {
            if (key in c) return c;
            const next = { ...c, [key]: s };
            contentsRef.current = next;
            return next;
          }),
        () => {},
      );
    }
    return p;
  }, []);

  useEffect(() => {
    let alive = true;
    storeRef.current
      .list()
      .catch((err) => {
        console.error("Couldn't read the document list", err);
        return [] as string[];
      })
      .then(async (keys) => {
        if (!alive) return;
        // 用到才下載：只要清單，內容等打開（`load`）才讀
        if (!storeRef.current.lazy) await Promise.all(keys.map(read));
        if (alive) setDates((ds) => new Set([...keys, ...(ds ?? [])]));
      });
    return () => {
      alive = false;
    };
  }, [read]);

  // 用到才下載：Vault 的索引變了（別台新增、刪除、修改）→ 摘要與清單跟著變（讀進來的以內容為準）
  useEffect(() => {
    if (!lazy) return;
    const refresh = () => {
      const d = lazy.digests();
      if (!d) return;
      setDigests(d);
      setDates((ds) => {
        const out = new Set(Object.keys(d));
        // 這台新增、還沒送上去的
        for (const k of ds ?? []) if (!(k in d) && !lazy.deleted(k) && !(k in contentsRef.current)) out.add(k);
        for (const [k, c] of Object.entries(contentsRef.current)) {
          if (isBlank(c)) out.delete(k);
          else out.add(k);
        }
        return out;
      });
    };
    refresh();
    return lazy.subscribe(refresh);
  }, [lazy]);

  const load = useCallback((key: string) => void read(key), [read]);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const items = [...pending.current];
    pending.current.clear();
    if (!items.length) return Promise.resolve();
    return Promise.all(
      items.map(([key, content]) => {
        inflight.current.set(key, content);
        const done = () => inflight.current.get(key) === content && inflight.current.delete(key);
        return storeRef.current.write(key, content).then(
          () => {
            done();
            const prev = onDisk.current.get(key);
            onDisk.current.set(key, content);
            onSavedRef.current?.(key, content, prev);
          },
          (err) => {
            done();
            console.error("Couldn't save", key, err);
          },
        );
      }),
    ).then(() => {
      if (!pending.current.size) setSaving(false);
    });
  }, []);

  const rename = useCallback(
    async (from: string, to: string) => {
      if (from === to) return;
      await flush();
      const content = contentsRef.current[from] ?? (await read(from));
      const store = storeRef.current;
      if (store.rename) await store.rename(from, to);
      else {
        await store.write(to, content);
        await store.write(from, "");
      }
      const next = { ...contentsRef.current, [to]: content };
      // 用到才下載：舊名稱留一個空白（＝刪掉），同步才會把 Vault 上的舊名稱刪掉（沒讀進來的不會被送出）
      if (storeRef.current.lazy) {
        next[from] = "";
        clearedKeys.current.add(from);
      } else delete next[from];
      contentsRef.current = next;
      setContents(next);
      setDates((ds) => {
        const out = new Set(ds ?? []);
        out.delete(from);
        if (!isBlank(content)) out.add(to);
        return out;
      });
      loading.current.delete(from);
      loading.current.set(to, Promise.resolve(content));
      const disk = onDisk.current.get(from);
      onDisk.current.delete(from);
      if (disk !== undefined) onDisk.current.set(to, disk);
    },
    [flush, read],
  );

  /** 被改成空白的文件（`cleared`） */
  const clearedKeys = useRef(new Set<string>());
  const update = useCallback(
    (key: string, content: string) => {
      if (isBlank(content)) clearedKeys.current.add(key);
      else clearedKeys.current.delete(key);
      if (!loading.current.has(key)) loading.current.set(key, Promise.resolve(content));
      const next = { ...contentsRef.current, [key]: content };
      contentsRef.current = next;
      setContents(next);
      setDates((ds) => {
        const blank = isBlank(content);
        const has = !!ds?.has(key);
        if (has === !blank) return ds;
        const out = new Set(ds ?? []);
        if (blank) out.delete(key);
        else out.add(key);
        return out;
      });
      pending.current.set(key, content);
      setSaving(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY);
    },
    [flush],
  );

  const modify = useCallback(
    (key: string, fn: (content: string) => string) => {
      const attempt = () => {
        if (key in contentsRef.current) update(key, fn(contentsRef.current[key]));
        // 讀不到（用到才下載、離線）：修改先留著，過一會兒再讀再改，不會不見
        else read(key).then(() => update(key, fn(contentsRef.current[key] ?? "")), () => setTimeout(attempt, MODIFY_RETRY));
      };
      attempt();
    },
    [read, update],
  );

  const refresh = useCallback((key: string) => {
    const store = storeRef.current;
    if (store.lazy && !(key in contentsRef.current)) return;
    // 用到才下載：先看本機資料夾；空白而不是這裡刪的（別的程式刪了檔案）才照舊經過 read（Vault 上有就下載）
    const local = store.lazy?.local;
    const read = local
      ? local(key).then((t) => (isBlank(t) && !clearedKeys.current.has(key) ? store.read(key) : t))
      : store.read(key);
    read.then(
      (disk) => {
        if (disk === onDisk.current.get(key) || disk === inflight.current.get(key)) return;
        const mem = contentsRef.current[key];
        let next = disk;
        if (mem !== undefined && pending.current.has(key)) {
          next = mergeRef.current ? mergeRef.current(onDisk.current.get(key) ?? "", mem, disk) : mem;
          pending.current.set(key, next);
        }
        onDisk.current.set(key, disk);
        loading.current.set(key, Promise.resolve(next));
        if (mem === next) return;
        const contents = { ...contentsRef.current, [key]: next };
        contentsRef.current = contents;
        setContents(contents);
        setDates((ds) => {
          const blank = isBlank(next);
          if (!!ds?.has(key) === !blank) return ds;
          const out = new Set(ds ?? []);
          if (blank) out.delete(key);
          else out.add(key);
          return out;
        });
      },
      (err) => console.error("Couldn't re-read", key, err),
    );
  }, []);

  // 關閉視窗、切換畫面時把沒寫入的修改寫掉
  useEffect(() => {
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, [flush]);

  const view = useMemo(() => (lazy ? { ...digests, ...contents } : contents), [lazy, digests, contents]);

  const cleared = useCallback((key: string) => clearedKeys.current.has(key), []);

  return { dates, contents, view, ready: dates !== null, load, update, modify, rename, refresh, saving, cleared };
}

/** 舊名稱 */
export const useJournals = useDocs;
