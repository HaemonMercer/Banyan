import { useEffect, useRef } from "react";
import { importMediaPath, saveMedia } from "../editor/media";
import { isDesktop } from "./platform";

/**
 * 從檔案總管拖進來的檔案，每個平台都一樣處理（重構盤點 3.1）：
 * 桌面版是 Tauri 的原生拖放（給路徑，HTML5 的 drop 收不到），網頁版是 HTML5 的 drop（給 File）。
 * 兩邊都變成 `DroppedFile`，`save()` 存到 media/ 並回傳 Markdown 裡要寫的位置。
 *
 * 跟原本一樣掛在整個視窗上：每個使用的元件自己依放開的位置（視窗座標）判斷是不是給它的。
 */
export interface DroppedFile {
  name: string;
  /** MIME 類型（桌面版給的是路徑，沒有類型，是空字串；判斷種類用 `kindOf(name, type)`） */
  type: string;
  save(): Promise<string>;
}

export type DropHandler = (files: DroppedFile[], x: number, y: number) => void;

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export const pathFile = (path: string): DroppedFile => ({ name: baseName(path), type: "", save: () => importMediaPath(path) });
export const webFile = (file: File): DroppedFile => ({ name: file.name, type: file.type, save: () => saveMedia(file) });

const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

let guarded = false;
/** 網頁版：檔案放在沒有人接的地方時，瀏覽器會離開 App 去打開那個檔案；整個視窗擋掉。 */
export function installDropGuard() {
  if (guarded || isDesktop() || typeof window === "undefined") return;
  guarded = true;
  const stop = (e: DragEvent) => {
    if (hasFiles(e)) e.preventDefault();
  };
  window.addEventListener("dragover", stop);
  window.addEventListener("drop", stop);
}

/** 接住拖進視窗的檔案；handler 每次 render 都可以換（用 ref 拿最新的）。 */
export function useFileDrop(handler: DropHandler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!isDesktop()) {
      installDropGuard();
      const over = (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer!.dropEffect = "copy";
      };
      const drop = (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        const files = [...(e.dataTransfer?.files ?? [])];
        if (files.length) ref.current(files.map(webFile), e.clientX, e.clientY);
      };
      window.addEventListener("dragover", over);
      window.addEventListener("drop", drop);
      return () => {
        window.removeEventListener("dragover", over);
        window.removeEventListener("drop", drop);
      };
    }
    let off: (() => void) | undefined;
    let alive = true;
    void import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
      getCurrentWebview()
        .onDragDropEvent((ev) => {
          if (ev.payload.type !== "drop") return;
          const r = window.devicePixelRatio;
          ref.current(ev.payload.paths.map(pathFile), ev.payload.position.x / r, ev.payload.position.y / r);
        })
        .then((fn) => {
          if (alive) off = fn;
          else fn();
        }),
    );
    return () => {
      alive = false;
      off?.();
    };
  }, []);
}
