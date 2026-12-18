// 投影片裡的東西：複製、貼到別張或別份簡報。圖片先讀出來，原本那一份關掉了也貼得到。
import { attr, isEl, textOf, walk, withKids, type El, type Kid } from "../xml";
import { drop, lift, relsIn } from "./arrange";
import { addRelTo, type Slide, type SlideFile } from "./file";

type Rel = Slide["rels"][number];
interface Clip {
  list: El[];
  rels: Rel[];
  blobs: Map<string, Promise<Blob | null>>;
  file: SlideFile;
  /** 每一張貼過幾次：再貼就再往右下移一點 */
  times: Map<string, number>;
}
let clip: Clip | null = null;

export const hasClip = () => !!clip;
/** 白板上複製了資料庫：⌘V 貼資料庫，不貼之前複製的圖形 */
export const dropClip = () => void (clip = null);
export const takeOf = (file: SlideFile, s: Slide, ids: string[]): Clip => {
  const list = lift(s, ids, file.layoutOf(s));
  const used = relsIn(list);
  const rels = s.rels.filter((r) => used.includes(r.id));
  return { list, rels, file, times: new Map([[s.key, 1]]), blobs: new Map(rels.filter((r) => r.type === "image" && !r.external).map((r) => [r.target, file.pkg.imageBlob(r.target)])) };
};
export function copyShapes(file: SlideFile, s: Slide, ids: string[]) {
  const next = takeOf(file, s, ids);
  if (!next.list.length) return false;
  clip = next;
  // 系統的剪貼簿放文字，貼到別的地方也有東西
  const words: string[] = [];
  next.list.forEach((e) => walk(e, (k) => void (k.name === "a:p" && words.push(textOf(k)))));
  void navigator.clipboard?.writeText(words.join("\n")).catch(() => {});
  return true;
}

/** 連到別張投影片的連結，換一份簡報就沒有意義了 */
const unlinked = (e: El, gone: Set<string>): El => withKids(e, e.kids.flatMap((k): Kid[] => (!isEl(k) ? [k] : /^a:hlink(Click|Hover|MouseOver)$/.test(k.name) && gone.has(attr(k, "r:id") ?? "") ? [] : [unlinked(k, gone)])));

/** 準備好要貼的東西；放上去要等 ready，那時投影片可能又改過了 */
export async function prepare(file: SlideFile, c: Clip | null = clip) {
  if (!c) return null;
  const same = c.file === file;
  const targets = new Map<string, Rel>();
  const gone = new Set<string>();
  for (const r of c.rels) {
    if (same || r.external) targets.set(r.id, r);
    else {
      const blob = await c.blobs.get(r.target);
      if (blob) targets.set(r.id, { ...r, target: await file.pkg.addImage("ppt", blob) });
      else gone.add(r.id);
    }
  }
  const list = c.list.map((e) => (gone.size ? unlinked(e, gone) : e)).filter((e) => !relsIn([e]).some((id) => gone.has(id)));
  return {
    lost: c.list.length - list.length,
    put(s: Slide): { slide: Slide; ids: string[] } {
      const n = c.times.get(s.key) ?? 0;
      c.times.set(s.key, n + 1);
      const map = new Map<string, string>();
      let next = s;
      for (const id of relsIn(list)) {
        const r = targets.get(id);
        if (!r) continue;
        const had = next.rels.find((x) => x.type === r.type && x.target === r.target && x.external === r.external);
        if (had) {
          map.set(id, had.id);
          continue;
        }
        const add = addRelTo(next, r.type, r.target);
        next = { ...add.slide, rels: add.slide.rels.map((x) => (x.id === add.id ? { ...r, id: add.id } : x)) };
        map.set(id, add.id);
      }
      const d = drop(next.root, list, map, n * 20, file.layoutOf(next));
      return { slide: { ...next, root: d.root }, ids: d.ids };
    },
  };
}
