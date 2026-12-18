// 打開一份 Office 檔、存草稿、存成新的內容（Design/office-spec.md「存檔與版本」）。
import { useCallback, useEffect, useRef, useState } from "react";
import { mediaHub } from "../media/hub";
import { sha256 } from "../media/ingest";
import { contentOf } from "../store/media";
import type { Media } from "../store/model";
import { useApp } from "../ui/app-state";
import { BadFile } from "./zip";

export type Problem = "loading" | "broken" | "password" | "missing" | null;
const DRAFT_MS = 3000;
const draftKey = (id: string) => `draft:${id}`;
/** 正在存的檔案：白板和全螢幕各開一份，後打開的等前一份存完再讀 */
const saving = new Map<string, Promise<void>>();
/** 等這個檔案存完（下載前先更新同步的表格用） */
export const savingOf = (id: string) => saving.get(id);

export interface Doc<T> {
  /** 媒體 id */
  id: string;
  file: T | null;
  problem: Problem;
  /** 存不進去的原因 */
  unsaved: string | null;
  /** 內容改了：停一下之後存草稿 */
  touch(make: () => Promise<Blob>): void;
  /** 離開編輯：成為目前的內容 */
  commit(make: () => Promise<Blob>): void;
  /** 現在就把改過的存成目前的內容 */
  flush(): Promise<void>;
}

export function useOffice<T extends { close(): void }>(media: Media, open: (b: Blob) => Promise<T>, editing: boolean, active = true): Doc<T> {
  const { store, toast } = useApp();
  const [file, setFile] = useState<T | null>(null);
  const [problem, setProblem] = useState<Problem>("loading");
  const [unsaved, setUnsaved] = useState<string | null>(null);
  /** 畫面上的是哪一個內容；自己存的不用重讀 */
  const shown = useRef<string | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef(false);
  /** 第幾次修改：存檔途中又改了就還不算存完 */
  const rev = useRef(0);
  const last = useRef<(() => Promise<Blob>) | null>(null);
  const name = useRef(media.name);
  name.current = media.name || "未命名";
  const id = media.id;
  const content = media.content ?? id;

  useEffect(() => {
    // 有還沒存的修改就不換掉畫面上的
    if (!active || pending.current || shown.current === content) return;
    let alive = true;
    void (async () => {
      const hub = mediaHub();
      await saving.get(id);
      // 剛存好的是新的內容：換了內容會再跑一次
      if (!alive || contentOf(store, id) !== content) return;
      let blob = await hub?.blobOf(id).catch(() => null);
      let at = content;
      if (!alive || !hub) return;
      // 上次還沒存完就關掉：從草稿接著用
      const draft = store.readOnly ? undefined : await hub.files.get(draftKey(id)).catch(() => undefined);
      if (!alive) return;
      if (draft?.blob) {
        if (draft.mime === content) {
          // 先讀進記憶體：WebKit 刪掉草稿後，從資料庫拿出來的就讀不到了
          blob = new Blob([await draft.blob.arrayBuffer()], { type: draft.blob.type });
          at = await sha256(blob);
          // 存了之後內容會變、這裡會再跑一次：還沒打開就不能先記成已經顯示
          await hub.saveContent(id, blob);
          toast(`「${name.current}」已救回還沒存完的修改`);
        }
        // 先存好才刪草稿
        await hub.files.delete(draftKey(id)).catch(() => {});
      }
      if (!alive) return;
      if (!blob) return setProblem("missing");
      try {
        const next = await open(blob);
        if (!alive) return next.close();
        shown.current = at;
        setProblem(null);
        setFile((old) => {
          // 等新的畫好再收掉舊的圖片
          if (old) setTimeout(() => old.close(), 1000);
          return next;
        });
      } catch (e) {
        console.error(e);
        if (alive) setProblem(e instanceof BadFile ? e.reason : "broken");
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, content, editing, active, open, store, toast]);

  // 還沒存完就關視窗：瀏覽器問一下
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => pending.current && e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, []);

  const touch = useCallback(
    (make: () => Promise<Blob>) => {
      pending.current = true;
      last.current = make;
      rev.current++;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        chain.current = chain.current.then(async () => {
          const hub = mediaHub();
          if (!hub || !pending.current) return;
          await hub.files.put(draftKey(id), { blob: await make(), thumb: null, mime: contentOf(store, id), uploaded: true }).catch(() => {});
        });
      }, DRAFT_MS);
    },
    [id, store],
  );

  const commit = useCallback(
    (make: () => Promise<Blob>) => {
      clearTimeout(timer.current);
      if (!pending.current) return;
      const at = rev.current;
      const job = chain.current.then(async () => {
        const hub = mediaHub();
        try {
          if (!hub || hub.store !== store) return;
          const blob = await make();
          shown.current = await sha256(blob);
          await hub.saveContent(id, blob);
          setUnsaved(null);
          if (rev.current !== at) return;
          pending.current = false;
          await hub.files.delete(draftKey(id)).catch(() => {});
        } catch (e) {
          console.error(e);
          setUnsaved("還沒儲存");
          toast(`「${name.current}」還沒儲存`, { label: "再試一次", run: () => commit(make) }, { icon: "error", stay: true });
        }
      });
      chain.current = job;
      saving.set(id, job);
      void job.then(() => void (saving.get(id) === job && saving.delete(id)));
    },
    [id, store, toast],
  );

  const flush = useCallback(() => {
    if (pending.current && last.current) commit(last.current);
    return chain.current;
  }, [commit]);

  return { id, file, problem, unsaved, touch, commit, flush };
}

export const sizeOfImage = async (b: Blob): Promise<{ w: number; h: number } | null> => {
  const i = await createImageBitmap(b).catch(() => null);
  if (!i) return null;
  const s = { w: i.width, h: i.height };
  i.close();
  return s;
};

const DIRECT = ["image/png", "image/jpeg", "image/gif"];
export interface Picture {
  blob: Blob;
  w: number;
  h: number;
}
/** 放得進 Office 檔的圖片；WebP、SVG 這些先轉成 PNG */
export async function asPicture(b: Blob): Promise<Picture | null> {
  if (DIRECT.includes(b.type)) {
    const s = await sizeOfImage(b);
    return s && { blob: b, ...s };
  }
  const url = URL.createObjectURL(b);
  try {
    const i = new Image();
    i.src = url;
    await i.decode();
    const c = document.createElement("canvas");
    c.width = i.naturalWidth || 800;
    c.height = i.naturalHeight || 600;
    c.getContext("2d")!.drawImage(i, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
    return blob && { blob, w: c.width, h: c.height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** 媒體庫的圖片；不是圖片、還沒下載的是 null */
export async function mediaPicture(id: string): Promise<Picture | null> {
  const b = await mediaHub()?.blobOf(id).catch(() => null);
  return b ? asPicture(b) : null;
}

/** 選一張圖片檔 */
export const pickImage = (): Promise<File | null> =>
  new Promise((resolve) => {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = "image/png,image/jpeg,image/gif";
    i.onchange = () => resolve(i.files?.[0] ?? null);
    i.oncancel = () => resolve(null);
    i.click();
  });
