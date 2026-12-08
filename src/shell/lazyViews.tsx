import { lazy } from "react";

/**
 * 用到才載入的畫面（`Design/Mobile.md` 第 3 步）：每個 App 的主程式只帶自己一定會用到的（編輯器、日記），
 * Desk、Drawer、白板、行事曆、Card Library、設定、版本歷史、各種挑選對話框都等打開才下載。
 * 屬於別的 App 的畫面在這個 App 裡不會被打開（`apps.ts` 的交接），所以也永遠不會載入。
 * App 用 `<Suspense>` 包住；App 一定要用的小元件（頂端列的分頁切換）在 `viewTabs.tsx`，不要從這些模組直接 import。
 */

export const DayBoardView = lazy(() => import("../journal/DayBoard").then((m) => ({ default: m.DayBoardView })));
export const CardLibrary = lazy(() => import("../journal/CardLibrary").then((m) => ({ default: m.CardLibrary })));
export const CalendarView = lazy(() => import("../bujo/CalendarView").then((m) => ({ default: m.CalendarView })));
export const DeskView = lazy(() => import("../desk/DeskView").then((m) => ({ default: m.DeskView })));
export const FileView = lazy(() => import("../desk/DeskView").then((m) => ({ default: m.FileView })));
export const DrawerView = lazy(() => import("../drawer/DrawerView").then((m) => ({ default: m.DrawerView })));
export const ItemBoardView = lazy(() => import("../drawer/ItemBoard").then((m) => ({ default: m.ItemBoardView })));
export const CatalogBoardView = lazy(() => import("../journal/CatalogBoard").then((m) => ({ default: m.CatalogBoardView })));
export const CatalogsPage = lazy(() => import("../journal/CatalogsPage").then((m) => ({ default: m.CatalogsPage })));
export const GitView = lazy(() => import("../git/GitView").then((m) => ({ default: m.GitView })));
export const SettingsView = lazy(() => import("./Settings").then((m) => ({ default: m.SettingsView })));
export const VersionHistory = lazy(() => import("../history/VersionHistory").then((m) => ({ default: m.VersionHistory })));
export const ImagePicker = lazy(() => import("../drawer/ImagePicker").then((m) => ({ default: m.ImagePicker })));
export const SheetPicker = lazy(() => import("../sheet/SheetPicker").then((m) => ({ default: m.SheetPicker })));
