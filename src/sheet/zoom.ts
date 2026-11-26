import { createContext, useContext } from "react";

/**
 * Excel 畫布目前的縮放（Ctrl＋滾輪，`SheetView`）：畫布用 transform 縮放，
 * 所以拖曳時指標移動的距離（螢幕像素）要除以它才是畫布座標。TableView、ChartView 用 `useSheetZoom` 拿。
 */
export const SheetZoom = createContext(1);
export const useSheetZoom = () => useContext(SheetZoom);
