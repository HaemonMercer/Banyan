/**
 * 嵌入頁面的內容來源：`![[名稱]]`（Obsidian 的寫法）。
 *
 * App 把所有頁面與日記的內容交給 `setEmbedSources`；編輯器顯示嵌入時用 `embedSource` 查。
 * 只有「被嵌入過」的頁面內容改變時才通知編輯器重畫（`refsChanged`），在別的頁面打字不會讓每個編輯器重畫。
 */
import { refsChanged } from "../drawer/citeRef";
import { pageKey } from "./pageRef";

/**
 * 一種嵌入的內容來源：App 給全部（`set`），編輯器顯示時查（`get`）；
 * 只有顯示過的那幾份內容改變時才讓編輯器重畫。鍵一律經過 `pageKey`。
 */
function embedSources() {
  let all = new Map<string, string>();
  /** 顯示過的：鍵 → 當時的內容 */
  const used = new Map<string, string | undefined>();
  return {
    set(entries: Iterable<[string, string]>): void {
      const next = new Map<string, string>();
      for (const [name, content] of entries) next.set(pageKey(name), content);
      all = next;
      let changed = false;
      for (const [k, v] of used) if (next.get(k) !== v) changed = true;
      if (changed) {
        used.clear();
        refsChanged();
      }
    },
    get(name: string): string | undefined {
      const k = pageKey(name);
      const v = all.get(k);
      used.set(k, v);
      return v;
    },
  };
}

const pages = embedSources();
const sheets = embedSources();

/** 設定可以嵌入的內容（鍵是頁面名稱或日記日期 `YYYY-MM-DD`）。 */
export const setEmbedSources = pages.set;

/** 頁面或日記的原始碼（沒有這一頁就是 undefined）。 */
export const embedSource = pages.get;

// ─── Excel 活頁簿（嵌入表格、圖表 `![[檔案/標題#^id]]` 用） ───

/** App 設定 Excel 文件的內容（鍵是 `檔案/標題`，值是活頁簿的 JSON）；顯示過的改了才通知編輯器重畫。 */
export const setSheetSources = sheets.set;

/** Excel 文件的活頁簿 JSON（沒有就是 undefined）。 */
export const sheetSource = sheets.get;
