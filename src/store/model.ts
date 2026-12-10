// 白板的資料型別。這些是從 Yjs 讀出來的快照，畫面只讀這些，修改一律走 actions.ts。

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
}

export interface Board {
  id: string;
  title: string;
  /** 上層白板；null 是最上層 */
  parentId: string | null;
  /** 同一層裡的排序位置，數字小的在前 */
  order: number;
  createdAt: number;
  updatedAt: number;
}

interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  /** null：高度跟著內容（只有卡片與文字可以） */
  h: number | null;
  color: Color;
  /** 堆疊順序，數字大的在上面 */
  z: number;
}

export interface CardItem extends Box {
  type: "card";
  cardId: string;
  /** 摺疊成只剩標題一列（存在白板上的物件，各白板各自設定） */
  collapsed?: boolean;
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

export interface BoardItem extends Box {
  type: "board";
  boardId: string;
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

export type BoxItem = CardItem | TextItem | SectionItem | BoardItem;
export type Item = BoxItem | EdgeItem;

export const isBox = (i: Item): i is BoxItem => i.type !== "edge";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
