// 「我的主題」的版面：主題檔打開一次就留著，選單的卡片和套用共用（設計圖 98b）。
import { useEffect, useState } from "react";
import { mediaHub } from "../../media/hub";
import { SlideFile } from "./file";
import { Thumb } from "./LayoutMenu";

const sheets = new Map<string, Promise<SlideFile | null>>();
/** 拿不到（離線又還沒下載）是 null */
export function openSheet(hash: string): Promise<SlideFile | null> {
  let p = sheets.get(hash);
  if (!p) {
    p = (async () => {
      const b = await mediaHub()?.contentBlob(hash);
      return b ? SlideFile.open(b) : null;
    })().catch((e) => (console.error(e), null));
    sheets.set(hash, p);
    void p.then((f) => !f && sheets.delete(hash));
  }
  return p;
}
/** 第一個版面的縮圖；還沒讀到時是 fallback */
export function SheetThumb({ hash, w, fallback }: { hash: string; w: number; fallback: React.ReactNode }) {
  const [f, setF] = useState<SlideFile | null>(null);
  useEffect(() => {
    let alive = true;
    void openSheet(hash).then((x) => alive && setF(x));
    return () => {
      alive = false;
    };
  }, [hash]);
  const first = f && [...f.layouts.values()][0];
  return first ? <Thumb file={f} layout={first} w={w} /> : fallback;
}
