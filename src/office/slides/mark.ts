// 版面和母片上的記號（Design/office-spec.md 第 7 節 D「連版面一起存」）：從「我的主題」的哪一個版面來的、之後改過沒有。
// 寫在檔案的擴充欄位，改了名字或換了順序還認得；PowerPoint 會原樣留著。
import { attr, child, el, els, setChild, withKids, xmlText, type El } from "../xml";
import { crc32 } from "../zip";

export interface Mark {
  id: string;
  /** 套用或存起來時的內容；不一樣就是之後改過 */
  sum: string;
  /** 換主題時沒有對應的，留下來的舊版面 */
  kept?: boolean;
}
const URI = "{3F7C2A10-6D54-4B0E-8E57-91C4D2A6B7E3}";
const NS = "https://banyan.app/pptx/theme";
const ours = (root: El) => els(child(root, "p:extLst")).find((x) => attr(x, "uri") === URI);

export function markOf(root: El): Mark | null {
  const m = child(ours(root), "bn:layout");
  const id = attr(m, "id");
  return id ? { id, sum: attr(m, "sum") ?? "", ...(attr(m, "kept") === "1" && { kept: true }) } : null;
}
/** 加上記號；null 是拿掉 */
export function withMark(root: El, m: Mark | null): El {
  const had = child(root, "p:extLst");
  if (!m && !ours(root)) return root;
  const rest = els(had).filter((x) => attr(x, "uri") !== URI);
  const list = m ? [...rest, el("p:ext", { uri: URI }, [el("bn:layout", { "xmlns:bn": NS, id: m.id, sum: m.sum, kept: m.kept ? 1 : undefined })])] : rest;
  // 擴充欄位一定在最後
  return setChild(root, "p:extLst", list.length ? (had ? withKids(had, list) : el("p:extLst", {}, list)) : null);
}

const sums = new WeakMap<El, string>();
/** 內容的指紋；記號和母片的版面清單不算，存檔時會重寫 */
export function sumOf(root: El): string {
  let s = sums.get(root);
  if (!s) {
    const x = setChild(withMark(root, null), "p:sldLayoutIdLst", null);
    sums.set(root, (s = crc32(new TextEncoder().encode(xmlText(withKids(x, x.kids)))).toString(16)));
  }
  return s;
}
export const signed = (root: El, id: string, kept = false): El => withMark(root, { id, sum: sumOf(root), kept });
