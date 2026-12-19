// 白板的資料型別。這些是從 Yjs 讀出來的快照，畫面只讀這些，修改一律走 actions.ts。
import type { PageSetup } from "./paper";
import type { Csl } from "../refs/csl";

export type Color = "default" | "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";

/** 卡片、文字、區塊可以用的顏色（照設計圖 00 視覺規範的順序） */
export const COLORS: Color[] = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

/** 連線可以用的顏色 */
export const EDGE_COLORS: Color[] = ["default", "blue", "green", "red"];

export interface Card {
  id: string;
  /** 名字：內容的第一個標題，沒有標題時是第一個非空白行（spec「卡片名字改成內容的第一個標題」） */
  name: string;
  /** 純文字的全部內容（搜尋用） */
  body: string;
  /** 名字那一行之後的純文字（摘要用） */
  rest: string;
  createdAt: number;
  updatedAt: number;
  /** 有「想法」標籤（spec「文獻庫與想法」的「想法」）；沒有標籤時不放這個欄位 */
  idea?: true;
  /** 書目資料（CSL-JSON）：有這個欄位的是文獻（spec「文獻庫與想法」的「文獻庫」） */
  ref?: Csl;
  /** 文獻的附件（媒體 id，照顯示的順序；第一個是主要附件）；沒有附件時不放這個欄位 */
  attach?: string[];
  /** 附件裡有 PDF */
  attachPdf?: true;
  /** 文獻：按過「不是重複」的另一篇文獻（卡片 id） */
  notDup?: string[];
  /** 合併到這一篇的文獻（原本的卡片 id） */
  merged?: string[];
  /** 在資料庫裡填的屬性的值：屬性 id → 值。彙總、公式算出來的值也放在這裡（只在算過的快照副本裡） */
  props?: Record<string, PropValue>;
  /** 彙總、公式算出來的結果（compute.ts） */
  calc?: Record<string, Calc>;
  /** 標註卡片：這張卡片是哪一則標註（spec「標註就是卡片」）；標註的位置、顏色、原文都在這裡 */
  anno?: CardAnno;
}

/** 標註卡片的標註資料；卡片 id 就是標註 id */
export interface CardAnno {
  media: string;
  kind: "highlight" | "underline" | "note" | "area";
  color: "yellow" | "green" | "blue" | "pink" | "purple";
  /** 依檔案種類不同（PDF：{ page, rects, text? }） */
  anchor: { page: number; rects: { p: number; x: number; y: number; w: number; h: number }[]; text?: { exact: string; prefix: string; suffix: string } };
  /** 框到的字；區域、單獨的附註是空字串 */
  quote: string;
  /** 區域的截圖（媒體 id） */
  shot?: string;
  author: string;
  /** 名字是自己取的（內文有標題），不是照原文 */
  named?: true;
}

/** 彙總、公式算出來的值 */
export type Calc =
  | { t: "num"; v: number; pct?: boolean }
  | { t: "text"; v: string }
  | { t: "date"; v: string }
  | { t: "range"; a: string; b: string }
  | { t: "bool"; v: boolean }
  | { t: "list"; prop: PropDef | null; values: PropValue[] }
  | { t: "err"; v: string; msg?: string }
  | { t: "empty" };

export interface Board {
  id: string;
  title: string;
  /** 上層白板；null 是最上層 */
  parentId: string | null;
  /** 同一層裡的排序位置，數字小的在前 */
  order: number;
  createdAt: number;
  updatedAt: number;
  /** 不給 AI 讀（spec「AI 管理資料（MCP）」），底下的子白板也一樣 */
  aiHidden?: boolean;
}

interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  /** null：高度跟著內容（只有卡片、文字、文件可以） */
  h: number | null;
  color: Color;
  /** 堆疊順序，數字大的在上面 */
  z: number;
  /** 心智圖：接在哪個節點底下；沒有就是中心主題或不在心智圖裡。下層的 x、y 不算數，位置由 mind.ts 排 */
  mindParent?: string | null;
  mindOrder?: number;
  /** 左右兩邊排列時在哪一邊（只有第一層用到） */
  mindSide?: "left" | "right";
  mindCollapsed?: boolean;
  /** 排列方向，存在中心主題上 */
  mindLayout?: MindLayout;
  /** 配色，存在中心主題上；沒有就是繽紛 */
  mindPalette?: MindPalette;
  /** 第一層分支用配色裡的第幾個顏色（存下來，調換順序時才不會換色） */
  mindHue?: number;
}

export type MindPalette = "vivid" | "soft" | "cool" | "warm" | "gray";
export type MindLayout = "right" | "both";

export interface CardItem extends Box {
  type: "card";
  cardId: string;
  /** 摺疊成只剩標題一列（存在白板上的物件，各白板各自設定） */
  collapsed?: boolean;
  /** 放在哪個資料庫裡（資料庫物件的 id）。在裡面時 x、y、大小、顏色先留著，拿出來才用 */
  dbId?: string;
  /** 放進資料庫的先後，數字小的在前 */
  dbOrder?: number;
}

// ---------- 資料庫（spec「資料庫（看板與表格）」） ----------

export type PropType = "select" | "multi" | "text" | "number" | "date" | "check" | "url" | "created" | "updated" | "relation" | "rollup" | "formula";
/** 單選是選項 id，多選是選項 id 的陣列，日期是 YYYY-MM-DD，關係是卡片 id 的陣列 */
export type PropValue = string | number | boolean | string[];

export interface PropOption {
  id: string;
  name: string;
  color: Color;
}

export interface PropDef {
  id: string;
  name: string;
  type: PropType;
  options: PropOption[];
  order: number;
  /** 日期、建立時間、最後修改的顯示格式；沒有就是簡短 */
  dateFormat?: DateFormat;
  /** 日期後面加星期 */
  weekday?: boolean;
  /** 時間用 12 小時制（下午 2:00）；沒有就是 24 小時 */
  hour12?: boolean;
  /** 建立時間、最後修改：顯示時間 */
  showTime?: boolean;
  /** 關係：連到哪個資料庫（來源） */
  target?: DbRef;
  /** 關係：雙向時，對面那個關係屬性的 id */
  twin?: string;
  /** 彙總的設定 */
  rollup?: RollupDef;
  /** 公式（存的寫法，屬性引用是 [#id]） */
  formula?: string;
  /** 數字的顯示格式（公式、彙總） */
  numFormat?: NumFormat;
  /** 文獻庫的內建屬性：不能刪、不能換類型 */
  locked?: true;
  /** 文獻庫讀書目資料的欄（和建立時間一樣是算出來的，不另外存） */
  ref?: RefField;
}

/** 文獻庫的內建欄：類型、作者、年份、出處、識別碼、附件、其他名字 */
export type RefField = "names" | "type" | "author" | "year" | "source" | "ident" | "attach";

/** 文獻庫的收藏集（spec「文獻庫頁的版面」）：樹狀，一篇文獻可以在好幾個 */
export interface Collection {
  id: string;
  name: string;
  /** 上層；null 是最上層 */
  parentId: string | null;
  order: number;
  createdAt: number;
}

export type RollupFn =
  | "show" | "count" | "filled" | "empty" | "unique"
  | "sum" | "avg" | "min" | "max" | "range"
  | "checked" | "checkedPct"
  | "optPct" | "optCount"
  | "earliest" | "latest" | "dateRange";

export interface RollupDef {
  /** 這個資料庫的關係屬性 */
  rel: string;
  /** 對面的屬性；name 是卡片名稱 */
  prop: string;
  fn: RollupFn;
  /** 選項的比例、有幾張：算哪些選項 */
  options?: string[];
  /** 比例顯示成進度條或數字；沒有就是進度條 */
  show?: "bar" | "num";
}

export interface NumFormat {
  decimals?: number;
  thousands?: boolean;
  percent?: boolean;
  currency?: "NT$" | "$" | "";
}

export type DateFormat = "short" | "ymd" | "full" | "mdy" | "dmy" | "relative";

export type FilterOp =
  | "contains" | "notContains" | "eq" | "gt" | "lt" | "any" | "yes" | "no" | "empty" | "filled"
  | "today" | "7d" | "30d" | "year" | "after" | "before";

export interface DbFilter {
  id: string;
  /** 屬性 id；name 是卡片的名稱 */
  prop: string;
  op: FilterOp;
  value?: string | string[];
}

export interface DbSort {
  prop: string;
  dir: "asc" | "desc";
}

export type CalcKind =
  | "count" | "filled" | "empty" | "filledPct" | "emptyPct" | "unique"
  | "sum" | "avg" | "median" | "min" | "max" | "range"
  | "checkedCount" | "uncheckedCount" | "checked" | "uncheckedPct"
  | "optCount" | "optPct"
  | "earliest" | "latest" | "dateRange" | "span"
  | "links";

/** 計算的設定（spec「計算列與資訊列」）：某個選項的張數／比例選了哪些選項；比例要不要畫進度條 */
export interface CalcOpt {
  opts?: string[];
  bar?: boolean;
}

export type ViewKind = "board" | "table" | "list" | "gallery" | "calendar" | "timeline" | "chart";

export interface DbView {
  id: string;
  name: string;
  kind: ViewKind;
  /** 分頁的順序 */
  pos: number;
  /** 照哪個屬性分欄、分組；沒有就是 null */
  group: string | null;
  filters: DbFilter[];
  sorts: DbSort[];
  /** 看板：打開來顯示的屬性 */
  shown: string[];
  /** 表格：關掉的屬性 */
  hidden: string[];
  /** 表格欄的順序；沒列到的接在後面 */
  cols: string[];
  widths: Record<string, number>;
  /** 最下面的計算：屬性 id（name 是名稱）→ 計算；順序就是計算列裡排的順序 */
  calcs: Record<string, CalcKind>;
  calcOpts?: Record<string, CalcOpt>;
  /** 看板、清單、圖庫、時間軸：關掉計算列 */
  noCalcs?: boolean;
  /** 關掉資料庫框最下面的資訊列 */
  noInfo?: boolean;
  /** 手動排的順序：卡片 id → 位置 */
  order: Record<string, number>;
  /** 日曆用哪個日期；時間軸的開始 */
  date?: string | null;
  /** 時間軸的結束 */
  end?: string | null;
  /** 日曆：照哪個單選屬性上色 */
  colorBy?: string | null;
  scale?: "week" | "month" | "quarter";
  chart?: "bar" | "donut" | "line";
  /** 圖表照哪個屬性分 */
  by?: string | null;
  /** 圖表算哪個數字屬性；沒有就是張數 */
  measure?: string | null;
  agg?: "sum" | "avg";
}

export interface DatabaseItem extends Box {
  type: "database";
  title: string;
  props: PropDef[];
  views: DbView[];
  /** 連結：卡片、名稱、屬性都是那個資料庫（來源）的，只有檢視是自己的。沒有就是來源 */
  source?: DbRef;
  /** 快照算的：來源已經不在了 */
  lost?: boolean;
  /** 屬於哪個專案（spec「資料庫的專案」）；連結沒有，跟著來源 */
  project?: string;
}

/** 資料庫的專案：只用來分組 */
export interface Project {
  id: string;
  name: string;
  order: number;
  archived: boolean;
  createdAt: number;
}

/** 一個資料庫在哪裡 */
export interface DbRef {
  boardId: string;
  dbId: string;
}

export interface TextItem extends Box {
  type: "text";
  /** 純文字（快照用）；內容本身存在 Yjs 的 doc。新增時給的是 Markdown。 */
  text: string;
}

export interface SectionItem extends Box {
  type: "section";
  title: string;
}

/** 白板表格：欄與列照順序；w 是各欄的總和 */
export interface TableItem extends Box {
  type: "table";
  cols: { id: string; w: number }[];
  rows: { id: string }[];
  /** "列 id:欄 id" → 純文字（快照用）；內容本身在 Yjs */
  cells: Record<string, string>;
  headRow: boolean;
  headCol: boolean;
}

/** 心智圖的文字節點 */
export interface NodeItem extends Box {
  type: "node";
  text: string;
}

export interface BoardItem extends Box {
  type: "board";
  boardId: string;
}

/** 文件：內容另外存在 docs，物件只記 id */
export interface DocItem extends Box {
  type: "doc";
  docId: string;
  collapsed?: boolean;
}

export interface Doc {
  id: string;
  /** 文件名稱，和章名分開；沒取名是空字串 */
  name: string;
  updatedAt: number;
  page: PageSetup;
  /** 收起來的章、子章節（spec「章節和子章節摺疊」），見 docs.ts 的 yKey */
  folds: string[];
}

/** 模板（spec「模板」）；內容在 Yjs，見 templates.ts */
export interface Template {
  id: string;
  kind: "card" | "doc" | "board";
  name: string;
  createdAt: number;
  updatedAt: number;
  /** 文件模板的紙張設定 */
  page: PageSetup;
}

/** 簡報的主題：顏色是 6 位的 hex（沒有 #），字型是 [英文, 中文] */
export interface SlideThemeData {
  name: string;
  bg: string;
  text: string;
  bg2: string;
  text2: string;
  /** 六個，第一個是主色 */
  accents: string[];
  major: [string, string];
  minor: [string, string];
  /** 版面存成的檔案（內容的雜湊）和有幾個版面；只有顏色和字型的沒有 */
  sheet?: string;
  layouts?: number;
}
/** 「我的主題」（Design/office-spec.md 第 7 節「C. 自訂主題」） */
export interface SlideTheme extends SlideThemeData {
  id: string;
  createdAt: number;
}

export type Arrow = "none" | "end" | "start" | "both";
/** 走法：直線、曲線、折線 */
export type EdgeStyle = "straight" | "curve" | "elbow";
export type EdgeDash = "solid" | "dash" | "dot";
export type EdgeWeight = "thin" | "medium" | "thick";
/** 各種粗細的線寬與箭頭大小 */
export const EDGE_WIDTH: Record<EdgeWeight, number> = { thin: 1.5, medium: 3, thick: 5 };
export const EDGE_HEAD: Record<EdgeWeight, number> = { thin: 10, medium: 14, thick: 18 };
/** 線型的 stroke-dasharray（點線配圓頭） */
export const edgeDashArray = (dash: EdgeDash, w: number): string | undefined =>
  dash === "dash" ? `${w * 3 + 3} ${w * 2 + 3}` : dash === "dot" ? `0.01 ${w * 2.5}` : undefined;

/** 物件的四邊；連線接在這一邊的正中間 */
export type Side = "left" | "right" | "top" | "bottom";

export interface EdgeItem {
  id: string;
  type: "edge";
  from: string;
  to: string;
  /** 接在哪一邊；舊的連線沒有，依位置自動決定 */
  fromSide?: Side;
  toSide?: Side;
  label: string;
  arrow: Arrow;
  style: EdgeStyle;
  /** 沒有就是實線 */
  dash?: EdgeDash;
  /** 沒有就是細 */
  weight?: EdgeWeight;
  color: Color;
}

/** 白板上的圖片：引用媒體庫的一份媒體（spec「媒體庫（Drawer）與貼上圖片」） */
export interface ImageItem extends Box {
  type: "image";
  /** 媒體 id（內容的 SHA-256） */
  media: string;
  /** Word、PowerPoint：false 是攤開；沒有或 true 是摺疊（spec office-spec.md「白板物件」） */
  collapsed?: boolean;
}

/** 媒體的類型（spec「媒體庫：影片、嵌入影片、PDF、網頁與其他檔案」）；舊資料沒有記的是 image */
export type MediaKind = "image" | "video" | "embed" | "pdf" | "web" | "audio" | "file";

/** 媒體庫裡的一份媒體；檔案本身另外存（media/files.ts） */
export interface Media {
  /** 檔案：內容的 SHA-256；網頁書籤、嵌入影片：正規化網址的 SHA-256 */
  id: string;
  kind: MediaKind;
  /** 名字；網頁書籤、嵌入影片是標題 */
  name: string;
  mime: string;
  /** 位元組（網頁書籤、嵌入影片是 0） */
  size: number;
  /** 圖片、影片、PDF 第一頁、封面的寬高；沒有是 0 */
  w: number;
  h: number;
  createdAt: number;
  /** 加入的人（伺服器的使用者 id）；本機工作區是空字串 */
  createdBy: string;
  /** 影片、音訊的長度（秒） */
  duration?: number;
  /** PDF 的頁數 */
  pages?: number;
  /** 網頁書籤、嵌入影片的網址 */
  url?: string;
  /** 摘要（嵌入影片是頻道） */
  desc?: string;
  /** 網站名稱或平台 */
  site?: string;
  /** 網站圖示（小的 data URL） */
  icon?: string;
  /** 有封面（存成檔案的縮圖） */
  cover?: boolean;
  /** 網頁能不能放進 iframe；不知道是 undefined */
  frame?: boolean;
  /** 抓過標題、封面的時間；0 是還沒抓到 */
  fetchedAt?: number;
  /** 抓不到的原因 */
  fetchError?: string;
  /** 附件、音訊、影片的副檔名（名字裡已經去掉了） */
  ext?: string;
  /** Word、PowerPoint 改過之後，目前內容的 SHA-256；沒有時等於 id */
  content?: string;
  /** Word 檔引用的文獻：卡片 id → 幾處 */
  cites?: Record<string, number>;
  /** 放在哪個資料夾（spec「媒體庫的資料夾」）；沒有是最上層 */
  folder?: string;
}

/** 媒體庫的資料夾（spec「媒體庫的資料夾」）；個人的 */
export interface MediaFolder {
  id: string;
  name: string;
  /** 上層；null 是最上層 */
  parentId: string | null;
  /** 手動拖過的順序；同一層都沒有時照名字 */
  order?: number;
  createdAt: number;
}

/** Office 檔的一個版本；id 是版本的 key */
export interface MediaRev {
  id: string;
  content: string;
  /** 從哪個內容改來的 */
  base: string;
  size: number;
  at: number;
  by: string;
}

export type BoxItem = ImageItem | CardItem | TextItem | SectionItem | NodeItem | BoardItem | DatabaseItem | TableItem | DocItem;
export type Item = BoxItem | EdgeItem;

export const isBox = (i: Item): i is BoxItem => i.type !== "edge";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
