// 把互動畫布存成檔案：現在這一格的 PNG、程式的 .js。
import type { SketchItem } from "../store/model";
import { loadPoster, sketchHandle } from "./run";

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
const nameOf = (it: SketchItem) => (it.name || "未命名畫布").replace(/[\\/:*?"<>|]/g, "_");

/** 沒有畫面可以存時是 false */
export async function saveSketchImage(it: SketchItem): Promise<boolean> {
  const url = (await sketchHandle(it.id)?.shot()) || (await loadPoster(it.id));
  if (!url) return false;
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d")!;
  if (it.background !== "none") {
    ctx.fillStyle = it.background ?? "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.drawImage(img, 0, 0);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  if (blob) download(blob, `${nameOf(it)}.png`);
  return !!blob;
}

export const saveSketchCode = (it: SketchItem) => download(new Blob([it.code], { type: "text/javascript" }), `${nameOf(it)}.js`);
