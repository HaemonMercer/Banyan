import { loadStyles, setRewriteDocs, setStylesText, stylesText, subscribeStyles } from "./desk/styleLibrary";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countWords } from "./editor/words";
import { CalendarButton, JournalDay } from "./journal/Journals";
import { TasksButton } from "./bujo/TasksButton";
import type { WidgetOrigin } from "./bujo/allTasks";
import { CardsSwitch, DaySwitch, DeskSwitch, DrawerSwitch, drawerTabOf, FileTitle, GitSwitch, nextCardsTab, nextDayTab, nextDeskTab, nextDrawerTab, nextGitTab, type DayTab, type DeskTab, type DrawerFocus } from "./shell/viewTabs";
import { CalendarView, CardLibrary, CatalogBoardView, CatalogsPage, DayBoardView, DeskView, DrawerView, FileView, GitView, ImagePicker, ItemBoardView, SettingsView, SheetPicker, VersionHistory } from "./shell/lazyViews";
import { defaultItemBoardStore, ITEM_BOARD_EVENT } from "./drawer/itemBoards";
import { CATALOG_EVENT, catalogNamed, cleanCatalogName, defaultCatalogBoardStore, listCatalogs, newCatalogContent, newCatalogId, renameCatalogText, type CatalogHost } from "./journal/catalogs";
import type { CardPicks } from "./journal/CardLibrary";
import { defaultDayBoardStore, pickFromDay, placeDayCards, placeJournalCards } from "./journal/dayBoards";
import { addNote, boundsOf, cardRect, parseBoard, placeAnnots, removeItems, serializeBoard, type CardRef } from "./desk/board";
import { dayBoardContent } from "./journal/dayBoards";
import type { DeskTarget } from "./desk/Whiteboard";
import { addDays, dayTitle, defaultStore, isDateKey } from "./journal/journal";
import {
  applyTheme,
  FAVORITES_KEY,
  DESK_LAST_KEY,
  GIT_LAST_KEY,
  DRAWER_TAB_KEY,
  forgetFileTargets,
  renameFileTargets,
  forgetTarget,
  isFavorite,
  loadJson,
  loadTargets,
  loadTheme,
  pushRecent,
  RECENTS_KEY,
  saveJson,
  sameTarget,
  SIDEBAR_KEY,
  targetKey,
  THEME_KEY,
  toggleFavorite,
  type NavTarget,
  type ThemePref,
} from "./shell/nav";
import { matchShortcut, type ShortcutAction } from "./shell/shortcuts";
import { Sidebar } from "./shell/Sidebar";
import { ShortcutHelp } from "./shell/ShortcutHelp";
import { setDrawerLibrary, setImagePicker, type PickedImage, type PickOptions } from "./drawer/drawerImages";
import { useDocs } from "./journal/useJournals";
import { APPEND_EVENT, appendItems, type AppendRequest } from "./bujo/tasks";
import { allPages, type Source } from "./pages/refIndex";
import { Backlinks } from "./pages/Backlinks";
import { OPEN_PAGE_EVENT, openPage, setPageNames } from "./pages/pageRef";
import { setEmbedSources, setSheetSources } from "./pages/embeds";
import type { SheetBook } from "./sheet/SheetPicker";
import { setSheetPicker } from "./sheet/pickSheet";
import { setSheetWriter } from "./sheet/embedEdit";
import { InputModeBadge, PredictBar } from "./editor/PredictBar";
import { setPredictCorpus, switchInputScheme } from "./editor/predict";
import { loadFolderNgram } from "./editor/predictLearn";
import { installFieldPrediction } from "./editor/fieldPredict";
import { collectDocLinks, docLinkOf, objectRef, docRenames, linkKey, renameDocInLinks, renameFileInLinks, setDocLinks, type DocLink } from "./desk/docLinks";
import { loadDockDoc, renameFileState, saveDockDoc } from "./desk/store";
import { hasBackend, WEB } from "./shell/backend";
import { defaultHistoryFiles, VersionLog } from "./history/store";
import { copyName } from "./history/versions";
import { defaultPageStore, resolveTarget } from "./pages/pages";
import { PageView } from "./pages/PagesView";
import { pageKey } from "./pages/pageRef";
import { collectTemplates, expandTemplate, findTemplate, JOURNAL_TEMPLATE, setTemplates } from "./pages/templates";
import { isBlank } from "./journal/journal";
import { defaultDeskStore, defaultDeskTemplateStore, forgetFile } from "./desk/store";
import { appendMarkdown, cleanFolders, dockOrder, emptyFile, freeTitle, isDataKind, keepFolder, parseFile, serializeFile, updateDoc, type DeskFile } from "./desk/file";
import { parseWorkbook, serializeWorkbook } from "./sheet/model";
import { newId } from "./desk/board";
import type { DeskPlace } from "./drawer/Annotations";
import { type GraphTarget } from "./drawer/graph";
import { defaultDrawerStore, LIBRARY, loadUi as loadDrawerUi } from "./drawer/store";
import { citeItem, citeRemark, setCiteLibrary, setCiteStyle } from "./drawer/citeRef";
import { notePage, parseLibrary, serializeLibrary, type Item, type Library } from "./drawer/model";
import { initVaultIndex, needsVaultGate, searchVault, startVaultSync, useDocSource, vaultDataChanged, vaultDocStore, vaultLazy, vaultScope } from "./drawer/vault";
import { idbDocStore } from "./vault/idbDocs";
import { startCleanup } from "./shell/cleanup";
import { SearchDialog } from "./shell/SearchDialog";
import { TabBar } from "./shell/TabBar";
import { KeyboardBar } from "./editor/KeyboardBar";
import { PageBar } from "./shell/PageBar";
import { TopBar } from "./shell/TopBar";
import { installLongPress } from "./shell/longPress";
import { alertDialog, confirmDialog, toast, UiHost } from "./ui/dialogs";
import { APP, APP_NAMES, appKey, appOfView, appTitle, foreignApp, openInApp } from "./shell/apps";
import { installAppLinks } from "./shell/appLink";
import { onDataChanged } from "./shell/dataWatch";
import { installSharedPrefs, PREFS_EVENT, reloadSharedPrefs } from "./shell/sharedPrefs";
import { mergeDoc } from "./drawer/vaultDocs";
import { reloadStyles } from "./desk/styleLibrary";
import { installDropGuard } from "./shell/fileDrop";
import type { SearchSources, SearchTarget } from "./shell/search";
import { VaultGate } from "./drawer/VaultGate";
import { storageInfo } from "./shell/storage";
import { isDesktop } from "./shell/platform";
import { VaultPeople } from "./drawer/VaultPeople";
import { noteTemplate } from "./drawer/cite";
import { useHistoryNav, useToday } from "./shell/useHistoryNav";
import {
  describeVaultDoc,
  mainOf,
  pageClass,
  parseView,
  savedView,
  targetOf,
  vaultDocOf,
  viewOfCardRef,
  viewOfDay,
  viewOfDayCard,
  viewOfGraph,
  viewOfItemBoard,
  viewOfCatalog,
  viewOfSearch,
  viewOfTarget,
  viewOfWidget,
  viewTitle,
  VIEW_KEY,
  type View,
} from "./shell/views";
import "./App.css";
import "./shell/shell.css";

const NARROW = 760;
const isNarrow = () => window.innerWidth < NARROW;

/** 別的 App 改了檔案、這裡也還有沒存的修改時怎麼合併（`Docs.refresh`；規則和 Vault 同步一樣） */
const MERGE = {
  journals: { merge: (b: string, l: string, d: string) => mergeDoc("journals", b, l, d) },
  pages: { merge: (b: string, l: string, d: string) => mergeDoc("pages", b, l, d) },
  dayboards: { merge: (b: string, l: string, d: string) => mergeDoc("dayboards", b, l, d) },
  itemboards: { merge: (b: string, l: string, d: string) => mergeDoc("itemboards", b, l, d) },
  catalogboards: { merge: (b: string, l: string, d: string) => mergeDoc("catalogboards", b, l, d) },
  desk: { merge: (b: string, l: string, d: string) => mergeDoc("desk", b, l, d) },
  // 文獻庫是 JSON，照最上層欄位合併
  drawer: { merge: (b: string, l: string, d: string) => mergeDoc("desk", b, l, d) },
};

function App() {
  const { view, go, back, forward, canBack, canForward, mapViews } = useHistoryNav();
  const [scrolled, setScrolled] = useState(false);
  const [sidebar, setSidebar] = useState(
    () => !isNarrow() && loadJson(SIDEBAR_KEY, true, (v) => typeof v === "boolean"),
  );
  const [favorites, setFavorites] = useState(() => loadTargets(FAVORITES_KEY));
  const [recents, setRecents] = useState(() => loadTargets(RECENTS_KEY));
  const [theme, setTheme] = useState<ThemePref>(loadTheme);
  const [help, setHelp] = useState(false);
  const [search, setSearch] = useState(false);
  // 啟動時先登入 Vault（`drawer/VaultGate.tsx`）；App 照常在下面讀本機資料
  // Git 不用 Vault 的資料（儲存庫在本機），不擋登入畫面
  const [gate, setGate] = useState(() => APP !== "git" && needsVaultGate());
  const closeGate = useCallback(() => setGate(false), []);
  // 登入 Vault：日記、頁面、每天的白板、Desk 檔案用到才下載（Notion 模式，`drawer/vault.ts` 的 `vaultDocStore`）；
  // 本機的資料夾是快取（Vault 提供的網頁版是瀏覽器的 IndexedDB，不再寫伺服器上的工作資料夾）。
  // 沒登入就是本機模式，照舊整個讀進來。登入、登出會重新載入（換模式）。
  const [lazy] = useState(vaultLazy);
  const localStores = useMemo(() => {
    if (lazy && WEB) {
      const scope = vaultScope();
      return {
        journals: idbDocStore("journals", scope),
        pages: idbDocStore("pages", scope),
        desk: idbDocStore("desk", scope),
        dayboards: idbDocStore("dayboards", scope),
      };
    }
    return { journals: defaultStore(), pages: defaultPageStore(), desk: defaultDeskStore(), dayboards: defaultDayBoardStore() };
  }, [lazy]);
  useEffect(() => {
    if (lazy) void storageInfo().then((s) => initVaultIndex(s?.dir ?? ""), () => initVaultIndex(""));
  }, [lazy]);
  const journalStore = useMemo(() => (lazy ? vaultDocStore("journals", localStores.journals) : localStores.journals), [lazy, localStores]);
  const pageStore = useMemo(() => (lazy ? vaultDocStore("pages", localStores.pages) : localStores.pages), [lazy, localStores]);
  // 版本歷史：每次存檔後記錄（同一段編輯合併成一個版本）
  const logs = useMemo(() => {
    const f = defaultHistoryFiles();
    return { journals: new VersionLog("journals", f), pages: new VersionLog("pages", f), desk: new VersionLog("desk", f) };
  }, []);
  const [history, setHistory] = useState(false);
  const journals = useDocs(journalStore, (k, c, p) => void logs.journals.record(k, c, p), MERGE.journals);
  const pages = useDocs(pageStore, (k, c, p) => void logs.pages.record(k, c, p), MERGE.pages);
  const deskStore = useMemo(() => (lazy ? vaultDocStore("desk", localStores.desk) : localStores.desk), [lazy, localStores]);
  const files = useDocs(deskStore, (k, c, p) => void logs.desk.record(k, c, p), MERGE.desk);
  // 日記每一天的白板（journals/boards/，鍵是日期）
  const dayBoardStore = useMemo(() => (lazy ? vaultDocStore("dayboards", localStores.dayboards) : localStores.dayboards), [lazy, localStores]);
  const dayBoards = useDocs(dayBoardStore, undefined, MERGE.dayboards);
  const drawerStore = useMemo(defaultDrawerStore, []);
  const drawer = useDocs(drawerStore, undefined, MERGE.drawer);
  // Drawer 條目的白板（drawer/boards/，鍵是條目的 id；不多，整份同步）
  const itemBoardStore = useMemo(defaultItemBoardStore, []);
  const itemBoards = useDocs(itemBoardStore, undefined, MERGE.itemboards);
  // 日記白板的 Catalog（journals/catalogs/，鍵是 Catalog 的 id；不多，整份同步）
  const catalogBoardStore = useMemo(defaultCatalogBoardStore, []);
  const catalogBoards = useDocs(catalogBoardStore, undefined, MERGE.catalogboards);
  const now = useToday();
  const pageRef = useRef<HTMLElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(appKey(VIEW_KEY), JSON.stringify(savedView(view)));
    } catch {
      /* 記不住上次的畫面也沒關係 */
    }
    pageRef.current?.scrollTo({ top: 0 });
    setHistory(false);
    // Desk 記住上次停在哪裡（首頁或某個檔案），再按 Desk 時直接回去
    if (view.kind === "desk" || view.kind === "file") saveJson(DESK_LAST_KEY, savedView(view));
    if (view.kind === "drawer") saveJson(DRAWER_TAB_KEY, view.tab);
    if (view.kind === "git") saveJson(GIT_LAST_KEY, view);
  }, [view]);

  useEffect(() => {
    document.title = appTitle();
  }, []);
  useEffect(() => saveJson(RECENTS_KEY, recents), [recents]);
  useEffect(() => saveJson(FAVORITES_KEY, favorites), [favorites]);
  useEffect(() => {
    saveJson(THEME_KEY, theme);
    applyTheme(theme);
  }, [theme]);
  // 窄視窗的側邊欄是蓋在內容上的抽屜，不記住開關
  useEffect(() => {
    if (!isNarrow()) saveJson(SIDEBAR_KEY, sidebar);
  }, [sidebar]);

  /** 切換畫面；窄視窗時順便收起側邊欄抽屜。 */
  const navigate = useCallback(
    (v: View) => {
      if (isNarrow()) setSidebar(false);
      // 別的 App 的畫面交給那個 App 打開（`shell/apps.ts`）
      const other = foreignApp(v);
      if (!other) return go(v);
      void openInApp(other, v).then((ok) => {
        if (!ok) void alertDialog({ title: `Open ${APP_NAMES[other]}`, message: `This is in ${APP_NAMES[other]}. Install or open it to see this.` });
      });
    },
    [go],
  );

  // 三個 App 互相交接（桌面版的深層連結，`shell/appLink.ts`）
  useEffect(() => installAppLinks(navigate), [navigate]);
  // 別的 App 改了資料夾裡的文件：重新讀那幾份（`shell/dataWatch.ts`）
  const watched = useRef({ journals, pages, dayBoards, files, drawer, itemBoards, catalogBoards });
  watched.current = { journals, pages, dayBoards, files, drawer, itemBoards, catalogBoards };
  useEffect(
    () =>
      onDataChanged((docs) => {
        const w = watched.current;
        for (const d of docs) {
          if (d.kind === "journals") w.journals.refresh(d.key);
          else if (d.kind === "pages") w.pages.refresh(d.key);
          else if (d.kind === "dayboards") w.dayBoards.refresh(d.key);
          else if (d.kind === "itemboards") w.itemBoards.refresh(d.key);
          else if (d.kind === "catalogboards") w.catalogBoards.refresh(d.key);
          else if (d.kind === "desk") w.files.refresh(d.key);
          else if (d.kind === "drawer") w.drawer.refresh(LIBRARY);
          else if (d.kind === "styles") reloadStyles();
          else if (d.kind === "prefs") void reloadSharedPrefs();
        }
      }),
    [],
  );
  // 三個 App 共用的設定（`shell/sharedPrefs.ts`）：別的 App 改了主題、收藏、最近，這裡跟著換
  useEffect(() => {
    const stop = installSharedPrefs();
    const onPrefs = (e: Event) => {
      const keys = (e as CustomEvent<string[]>).detail;
      if (keys.includes(THEME_KEY)) setTheme(loadTheme());
      if (keys.includes(FAVORITES_KEY)) setFavorites(loadTargets(FAVORITES_KEY));
      if (keys.includes(RECENTS_KEY)) setRecents(loadTargets(RECENTS_KEY));
    };
    window.addEventListener(PREFS_EVENT, onPrefs);
    return () => {
      stop();
      window.removeEventListener(PREFS_EVENT, onPrefs);
    };
  }, []);

  // 所有可以互相連結的文件（反向連結、頁面清單用）
  const sources = useMemo<Source[]>(
    () => [
      ...Object.entries(journals.view).map(([key, content]) => ({ kind: "day" as const, key, content })),
      ...Object.entries(pages.view).map(([key, content]) => ({ kind: "page" as const, key, content })),
    ],
    [journals.view, pages.view],
  );
  const ready = journals.ready && pages.ready;

  // Drawer 的文獻庫（只有一份；沒有檔案時也先「讀進來」成空的，之後的修改才是同步的）
  const { load: loadDrawer, modify: modifyDrawer } = drawer;
  useEffect(() => loadDrawer(LIBRARY), [loadDrawer]);
  const libraryJson = drawer.contents[LIBRARY];
  const library = useMemo(() => parseLibrary(libraryJson ?? ""), [libraryJson]);
  const libraryItems = library.items;
  // 編輯器、Word、簡報的「插入圖片」對話框（`drawer/drawerImages.ts`、`ImagePicker.tsx`）
  useEffect(() => setDrawerLibrary(library), [library]);
  const [imagePick, setImagePick] = useState<{ opts: PickOptions; done: (list: PickedImage[]) => void } | null>(null);
  useEffect(() => {
    setImagePicker((opts) => new Promise((done) => setImagePick({ opts, done })));
    return () => setImagePicker(null);
  }, []);
  const citeKeys = useMemo(() => libraryItems.filter((i) => !i.trashed && i.key).map((i) => notePage(i)), [libraryItems]);
  // 編輯器把 [[@引用鍵]] 顯示成文中引用（格式跟著 Drawer 上次選的 APA／MLA）
  useEffect(() => setCiteLibrary(libraryItems), [libraryItems]);
  useEffect(() => setCiteStyle(loadDrawerUi().style === "mla" ? "mla" : "apa"), []);
  /** 點了備註的引用：Drawer 要選取的條目與備註 */
  const [drawerFocus, setDrawerFocus] = useState<DrawerFocus | null>(null);
  const onModifyLibrary = useCallback(
    (fn: (lib: Library) => Library) => modifyDrawer(LIBRARY, (j) => serializeLibrary(fn(parseLibrary(j)))),
    [modifyDrawer],
  );
  // Banyan Vault 同步用（下面 fileTemplates 之後開始）：同步過程中連續改好幾次，下一次讀要拿到剛改的，
  // 所以 modify 時同步更新 libraryRef（不等重新 render）
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const libraryLoaded = libraryJson !== undefined;
  // 定期清理不常用的資料（Drawer 垃圾桶、Vault 的下載副本；`shell/cleanup.ts`，設定的 Cleanup）
  useEffect(() => {
    if (!libraryLoaded) return;
    return startCleanup({ getLibrary: () => libraryRef.current, modifyLibrary: onModifyLibrary });
  }, [libraryLoaded, onModifyLibrary]);

  // Dock 文件的連結 [[檔案/標題]]：和既有頁面同名的不算（頁面優先）
  const allDocs = useMemo(() => collectDocLinks(files.dates ?? [], files.view), [files.dates, files.view]);
  const docLinks = useMemo(() => {
    const have = new Set([...(pages.dates ?? [])].map(linkKey));
    return allDocs.filter((l) => !have.has(linkKey(l.name)));
  }, [allDocs, pages.dates]);
  /** 「檔案\0id」→ Dock 文件（側邊欄的收藏、最近用） */
  const docById = useMemo(() => new Map<string, DocLink>(allDocs.map((l) => [`${l.file}\u0000${l.id}`, l])), [allDocs]);
  const docInfo = useCallback(
    (file: string, id: string) => {
      const d = docById.get(`${file}\u0000${id}`);
      if (d) return { title: d.title, kind: d.kind };
      // 檔案還沒讀完時先不要藏起來；讀完了還找不到就是刪掉了
      return files.ready && files.view[file] !== undefined ? null : { title: "Untitled", kind: "note" };
    },
    [docById, files.ready, files.view],
  );
  // 清單變了會通知編輯器重畫（和 Drawer 的引用一樣）
  useEffect(() => setDocLinks(docLinks), [docLinks]);

  // 自動完成用的頁面名稱：有內容的頁面＋被提到的頁面＋ Drawer 條目的筆記頁面（[[@引用鍵]]）；
  // 連到 Dock 文件的 [[檔案/標題]] 不是頁面
  const pageNameList = useMemo(() => {
    const docNames = new Set(docLinks.map((l) => linkKey(l.name)));
    const names = allPages(pages.dates ?? [], sources, isDateKey)
      .map((p) => p.name)
      .filter((n) => !docNames.has(linkKey(objectRef(n)?.doc ?? n)));
    const have = new Set(names.map(pageKey));
    return [...names, ...citeKeys.filter((k) => !have.has(pageKey(k)))];
  }, [pages.dates, sources, citeKeys, docLinks]);
  useEffect(() => setPageNames(pageNameList), [pageNameList]);
  // ![[名稱]] 嵌入的內容：Dock 的 Markdown 文件（Note、Word、簡報）、頁面與日記（同名時頁面優先，放在後面蓋過）
  const docSources = useMemo(() => {
    const parsed = new Map<string, DeskFile>();
    const out: [string, string][] = [];
    const seen = new Set<string>();
    for (const l of docLinks) {
      const k = linkKey(l.name);
      if (seen.has(k) || isDataKind(l.kind)) continue;
      seen.add(k);
      let f = parsed.get(l.file);
      if (!f) parsed.set(l.file, (f = parseFile(files.contents[l.file] ?? "")));
      const doc = f.docs.find((d) => d.id === l.id);
      if (doc) out.push([l.name, doc.content]);
    }
    return out;
  }, [docLinks, files.contents]);
  useEffect(
    () => setEmbedSources([...docSources, ...sources.map((s): [string, string] => [s.key, s.content])]),
    [docSources, sources],
  );
  // ![[檔案/標題#^id]] 嵌入 Excel 的表格、圖表：所有 Excel 文件的活頁簿 JSON（插入的對話框也用）
  const sheetBooks = useMemo(() => {
    const parsed = new Map<string, DeskFile>();
    const out: (SheetBook & { name: string })[] = [];
    const seen = new Set<string>();
    for (const l of allDocs) {
      const k = linkKey(l.name);
      if (seen.has(k) || l.kind !== "sheet") continue;
      seen.add(k);
      let f = parsed.get(l.file);
      if (!f) parsed.set(l.file, (f = parseFile(files.contents[l.file] ?? "")));
      const doc = f.docs.find((d) => d.id === l.id);
      if (doc) out.push({ name: l.name, file: l.file, title: l.title, json: doc.content });
    }
    return out;
  }, [allDocs, files.contents]);
  useEffect(() => setSheetSources(sheetBooks.map((b): [string, string] => [b.name, b.json])), [sheetBooks]);
  const [sheetPick, setSheetPick] = useState<{ done: (md: string | null) => void } | null>(null);
  useEffect(() => {
    setSheetPicker(() => new Promise((done) => setSheetPick({ done })));
    return () => setSheetPicker(null);
  }, []);

  // 字預測：文字框、輸入框（便利貼、格子、標題、搜尋…）也有預測
  useEffect(() => installFieldPrediction(), []);
  // 觸控長按＝右鍵（所有 onContextMenu 的選單）；網頁版擋掉放在空白處的檔案（瀏覽器會離開 App 去打開它）
  useEffect(() => installLongPress(), []);
  useEffect(() => installDropGuard(), []);
  // 字預測：設定裡用使用者的資料夾訓練過的下一個字模型
  useEffect(() => void loadFolderNgram(), []);
  // 字預測：英文補完優先用使用者寫過的字（日記與頁面）
  useEffect(
    () => setPredictCorpus([...Object.values(journals.contents), ...Object.values(pages.contents)]),
    [journals.contents, pages.contents],
  );

  // 用到才下載時，範本頁面（很少、很小）一開始就下載：斜線選單、今天的日記範本要內容
  const { load: loadPage } = pages;
  useEffect(() => {
    for (const n of pages.dates ?? []) if (/^template\//i.test(n)) loadPage(n);
  }, [pages.dates, loadPage]);
  // 頁面範本（名稱 `Template/…` 的頁面）：給編輯器的斜線選單
  const templates = useMemo(() => collectTemplates(pages.contents), [pages.contents]);
  useEffect(() => setTemplates(templates), [templates]);
  // 今天還沒有日記、又有 `Template/Journal`：用它寫上今天的日記（每天只做一次，刪掉今天的日記不會馬上又寫回來）
  const journalFilled = useRef(new Set<string>());
  const { update: updateJournal } = journals;
  useEffect(() => {
    if (!journals.ready || !pages.ready || journalFilled.current.has(now)) return;
    journalFilled.current.add(now);
    const t = findTemplate(JOURNAL_TEMPLATE, templates);
    if (!t || journals.dates?.has(now) || !isBlank(journals.contents[now] ?? "")) return;
    updateJournal(now, expandTemplate(t.content, { date: now }) + "\n");
  }, [journals.ready, pages.ready, now, templates, journals.dates, journals.contents, updateJournal]);

  // Desk 的檔案（名稱不分大小寫）
  const openFile = (name: string, tab: DeskTab = "board") => navigate({ kind: "file", name, tab });
  /** 新增 Desk 檔案；content 是範本產生的內容（`deskTemplates.ts`），沒有就是空白檔案 */
  const createFile = (raw: string, content?: string) => {
    const name = raw.trim();
    if (!name) return;
    const had = [...(files.dates ?? [])].find((n) => pageKey(n) === pageKey(name));
    if (!had) files.update(name, content ?? serializeFile(emptyFile()));
    openFile(had ?? name);
  };
  /**
   * 放東西到 Desk 檔案（白板卡片、Card Library、Drawer 的標註都走這裡）：file 有值就改那個檔案，
   * null 就用 base 新增一個（撞名加「 (2)」）。回傳放進去的檔名。
   */
  const putInDeskFile = (file: string | null, base: string, fn: (f: DeskFile) => DeskFile): string => {
    if (file) {
      changeFile(file, fn);
      return file;
    }
    const taken = (n: string) => [...(files.dates ?? [])].some((x) => pageKey(x) === pageKey(n)) || files.contents[n] !== undefined;
    const name = taken(base) ? copyName(base, taken) : base;
    files.update(name, serializeFile(fn(emptyFile())));
    return name;
  };
  /**
   * 某天白板上的卡片放到 Desk 檔案的白板（參照，`placeDayCards`）；file 是 null 就新增一個檔案「Nov 26 cards」。
   * 回傳放進去的檔名。
   */
  const addDayCardsToDesk = (date: string, ids: string[], file: string | null): string => {
    const day = parseBoard(dayBoards.contents[date] || "{}");
    const pick = new Set(ids);
    const cards = day.cards.filter((c) => pick.has(c.id));
    const edges = day.edges.filter((e) => pick.has(e.from) && pick.has(e.to));
    return putInDeskFile(file, `${dayTitle(date, now)} cards`, (f) => ({ ...f, board: placeDayCards(f.board, date, cards, edges).board }));
  };
  /** 標註可以放到的地方：每個 Desk 檔案的白板與 Markdown 的 Dock 文件（Drawer 的 Add to Desk） */
  const deskPlaces = useMemo<DeskPlace[]>(
    () =>
      [...(files.dates ?? [])]
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({
          name,
          docs: allDocs
            .filter((d) => d.file === name && (d.kind === "note" || d.kind === "word" || d.kind === "slides"))
            .map((d) => ({ id: d.id, title: d.title, kind: d.kind as "note" | "word" | "slides" })),
        })),
    [files.dates, allDocs],
  );
  /**
   * Drawer 的標註（`@引用鍵#a1`）放到 Desk 檔案：doc 是 Dock 的文件就接在最後寫成嵌入 `![[…]]`，
   * null 就放到白板（`placeAnnots`，參照卡片）；file 是 null 就新增一個檔案「Annotations」。回傳檔名。
   */
  const addAnnotsToDesk = (names: string[], file: string | null, doc: string | null): string => {
    const put = (f: DeskFile): DeskFile => {
      const d = doc ? f.docs.find((x) => x.id === doc) : undefined;
      // 簡報另起一張投影片
      if (d) return updateDoc(f, d.id, { content: appendMarkdown(d.content, names.map((n) => `![[${n}]]`).join("\n\n"), d.kind) });
      return { ...f, board: placeAnnots(f.board, names).board };
    };
    return putInDeskFile(file, "Annotations", put);
  };
  /** Card Library 群選後放到 Desk：好幾天的卡片（`placeJournalCards`，一天一組、保持相對位置與連線）；回傳檔名 */
  const addPicksToDesk = (picks: CardPicks, file: string | null): string => {
    const groups = [...picks].map(([date, ids]) => pickFromDay(dayBoards.contents, date, ids));
    const base = picks.size === 1 ? `${dayTitle([...picks.keys()][0], now)} cards` : "Journal cards";
    return putInDeskFile(file, base, (f) => ({ ...f, board: placeJournalCards(f.board, groups).board }));
  };
  /** Card Library 刪掉選取的卡片（連同連線）；回傳復原用的函式（把那幾天的白板寫回去） */
  const deleteDayCards = (picks: CardPicks): (() => void) => {
    const before = new Map<string, string>();
    for (const [date, ids] of picks) {
      before.set(date, dayBoards.contents[date] ?? "");
      dayBoards.modify(date, (j) => dayBoardContent(serializeBoard(removeItems(parseBoard(j || "{}"), ids))));
    }
    return () => before.forEach((j, date) => dayBoards.update(date, j));
  };
  /** Card Library 的「+ Card」：在今天的白板既有內容右邊貼一張便利貼，打開今天的白板並選取它 */
  const newCardToday = (text: string) => {
    const id = newId();
    dayBoards.modify(now, (j) => {
      const b = parseBoard(j || "{}");
      const have = boundsOf(b.cards.map((c) => cardRect(c)));
      const res = addNote(b, have ? have.x + have.w + 40 : 0, have ? have.y : 0, text);
      const next = { ...res.board, cards: res.board.cards.map((c) => (c.id === res.id ? { ...c, id } : c)) };
      return dayBoardContent(serializeBoard(next));
    });
    navigate(viewOfDayCard(now, id));
  };
  const deskTarget = (date: string): DeskTarget => ({
    files: [...(files.dates ?? [])].sort((a, b) => a.localeCompare(b)),
    onAdd: (ids, file) => addDayCardsToDesk(date, ids, file),
    onOpenFile: (name) => openFile(name),
  });
  // 使用者存的 Desk 檔案範本（desk/templates/）
  const deskTemplateStore = useMemo(defaultDeskTemplateStore, []);
  const fileTemplates = useDocs(deskTemplateStore);
  // 和 Banyan Vault 同步所有資料（`drawer/vault.ts`，設定畫面登入後才會動）：每一種都讀完、樣式檔也讀完才開始
  const journalSource = useDocSource(journals);
  const pageSource = useDocSource(pages);
  const dayBoardSource = useDocSource(dayBoards);
  const deskSource = useDocSource(files);
  const templateSource = useDocSource(fileTemplates);
  const itemBoardSource = useDocSource(itemBoards);
  const catalogBoardSource = useDocSource(catalogBoards);
  const allLoaded =
    libraryLoaded && journals.ready && pages.ready && dayBoards.ready && files.ready && fileTemplates.ready && itemBoards.ready && catalogBoards.ready;
  useEffect(() => {
    if (!allLoaded) return;
    let stop: (() => void) | null = null;
    let offNotes: (() => void) | null = null;
    let alive = true;
    // Banyan Git 的提交筆記（只有桌面版有真的儲存庫；用到才載入 Git 的模組）
    const gitNotes = isDesktop()
      ? import("./git/useNotes")
          .then(async (m) => (await m.notesReady(), m))
          .catch(() => null)
      : Promise.resolve(null);
    void Promise.all([loadStyles(), storageInfo().catch(() => null), gitNotes]).then(([, storage, notes]) => {
      if (!alive) return;
      offNotes = notes?.onNotesEdited(vaultDataChanged) ?? null;
      stop = startVaultSync({
        folder: storage?.dir,
        lazy: lazy ? localStores : undefined,
        getLibrary: () => libraryRef.current,
        modify: (fn) => onModifyLibrary((lib) => (libraryRef.current = fn(lib))),
        docs: {
          journals: journalSource,
          pages: pageSource,
          dayboards: dayBoardSource,
          desk: deskSource,
          templates: templateSource,
          itemboards: itemBoardSource,
          catalogboards: catalogBoardSource,
          styles: { get: () => (stylesText() === null ? null : { main: stylesText()! }), set: (_key, text) => setStylesText(text) },
          ...(notes ? { gitnotes: notes.notesSyncSource() } : {}),
        },
      });
    });
    return () => {
      alive = false;
      stop?.();
      offNotes?.();
    };
  }, [allLoaded, onModifyLibrary, journalSource, pageSource, dayBoardSource, deskSource, templateSource, itemBoardSource, catalogBoardSource, lazy, localStores]);
  // 資料改了：幾秒後同步
  useEffect(() => {
    if (allLoaded) vaultDataChanged();
  }, [allLoaded, libraryJson, journals.contents, pages.contents, dayBoards.contents, files.contents, fileTemplates.contents, itemBoards.contents, catalogBoards.contents]);
  useEffect(() => {
    const off = subscribeStyles(vaultDataChanged);
    return () => void off();
  }, []);
  const modifyFile = files.modify;
  const changeFile = useCallback(
    (name: string, fn: (f: DeskFile) => DeskFile) => modifyFile(name, (j) => serializeFile(fn(parseFile(j)))),
    [modifyFile],
  );
  // 文件裡改嵌入的 Excel 表格的格子：改那份 Excel（`sheet/embedEdit.ts`）
  const sheetDocsRef = useRef(allDocs);
  sheetDocsRef.current = allDocs;
  useEffect(() => {
    setSheetWriter((doc, change) => {
      const l = sheetDocsRef.current.find((x) => x.kind === "sheet" && linkKey(x.name) === linkKey(doc));
      if (!l) return false;
      changeFile(l.file, (f) => {
        const x = f.docs.find((d) => d.id === l.id);
        return x ? updateDoc(f, x.id, { content: serializeWorkbook(change(parseWorkbook(x.content))) }) : f;
      });
      return true;
    });
    return () => setSheetWriter(null);
  }, [changeFile]);
  // 已存的樣式（styleLibrary.ts，所有文件共用）：段落樣式的更新、改名、刪除與字元樣式的改名、刪除，
  // 改所有 Desk 檔案裡的 Word、簡報（hint：內容裡沒有這串字的檔案跳過）
  const rewriteDocsRef = useRef<(rewrite: (src: string) => string, hint: string) => void>(() => {});
  rewriteDocsRef.current = (rewrite, hint) => {
    // 還沒下載的檔案看索引（摘要）判斷要不要改；改的時候 changeFile 會先下載完整的
    for (const [k, c] of Object.entries(files.view)) {
      if (!c.includes(hint)) continue;
      changeFile(k, (f) => {
        let changed = false;
        const docs = f.docs.map((d) => {
          if (d.kind !== "word" && d.kind !== "slides") return d;
          const out = rewrite(d.content);
          if (out === d.content) return d;
          changed = true;
          return { ...d, content: out };
        });
        return changed ? { ...f, docs } : f;
      });
    }
  };
  useEffect(() => {
    setRewriteDocs((rewrite, hint) => rewriteDocsRef.current(rewrite, hint));
    // 字元樣式的樣子在共用的樣式表裡：一開始就讀
    void loadStyles();
  }, []);
  const fileName = view.kind === "file" ? view.name : null;
  const onModifyFile = useCallback(
    (fn: (f: DeskFile) => DeskFile) =>
      fileName &&
      changeFile(fileName, (f) => {
        const next = fn(f);
        // 改了文件標題：等這次修改寫進去之後再改寫連結（連結可能在同一個檔案裡）
        const renames = next.docs === f.docs ? [] : docRenames(f, next);
        if (renames.length) queueMicrotask(() => relinkDocs.current(fileName, renames));
        return next;
      }),
    [fileName, changeFile],
  );
  const { load: loadFile } = files;
  useEffect(() => {
    if (fileName && files.dates?.has(fileName)) loadFile(fileName);
  }, [fileName, files.dates, loadFile]);

  // 名稱連到同名頁面（不分大小寫）
  const pageByKey = useMemo(() => new Map([...(pages.dates ?? [])].map((n) => [pageKey(n), n])), [pages.dates]);
  const hasPage = useCallback((t: string) => pageByKey.has(pageKey(t)), [pageByKey]);
  const openPageNamed = (t: string) => navigate({ kind: "page", name: pageByKey.get(pageKey(t)) ?? t });
  /** Drawer 條目的筆記：頁面 `@引用鍵`，第一次打開時寫上參考文獻。 */
  const openNotes = (it: Item) => {
    const name = notePage(it);
    const had = pageByKey.get(pageKey(name));
    if (!had) pages.update(name, noteTemplate(it));
    navigate({ kind: "page", name: had ?? name });
  };
  const openNotesRef = useRef(openNotes);
  openNotesRef.current = openNotes;

  /**
   * 刪除頁面、一天的日記或 Desk 的檔案：內容寫成空的（Rust 端會刪掉檔案），並從收藏、最近拿掉。
   * 連到它的 [[連結]] 保留（再點一次就是新的空白頁）。
   */
  const deleteDoc = (t: NavTarget) => {
    // Dock 的文件在 Dock 裡刪；側邊欄會自動不列出刪掉的文件
    if (t.kind === "doc") return;
    if (t.kind === "file") {
      files.update(t.name, "");
      forgetFile(t.name);
      // 連同它 Dock 裡的文件一起從收藏、最近拿掉
      setFavorites((f) => forgetFileTargets(f, t.name));
      setRecents((r) => forgetFileTargets(r, t.name));
    }
    else if (t.kind === "page") pages.update(t.name, "");
    else journals.update(t.date, "");
    setFavorites((f) => forgetTarget(f, t));
    setRecents((r) => forgetTarget(r, t));
  };
  /** 刪掉之前的內容（Undo 用）；用到才下載、還沒讀進來的拿不到，是 null */
  const snapshotOf = (t: NavTarget): string | null => {
    const c = t.kind === "file" ? files.contents[t.name] : t.kind === "page" ? pages.contents[t.name] : t.kind === "day" ? journals.contents[t.date] : undefined;
    return c ?? null;
  };
  const deleteLabel = (t: NavTarget) => (t.kind === "day" ? `the journal for ${dayTitle(t.date, now)}` : t.kind === "doc" ? "" : `“${t.name}”`);
  /**
   * 刪除日記、頁面或 Desk 檔案（側邊欄、頂端列、白板卡片、Desk 首頁都走這裡，重構盤點 1.3）：
   * 內容都在記憶體裡就直接刪、底部提示給 Undo（寫回原本的內容與收藏、最近）；
   * 有還沒讀進來的（登入 Vault、用到才下載）沒辦法復原，先問。
   * 正開著的就先離開（以免刪完的空白頁又被記進最近）。回傳是否刪了。
   */
  const deleteTargets = async (list: NavTarget[]): Promise<boolean> => {
    const ts = list.filter((t) => t.kind !== "doc");
    if (!ts.length) return false;
    const snaps = ts.map(snapshotOf);
    const undoable = snaps.every((s) => s !== null);
    const files_ = ts.filter((t) => t.kind === "file").length;
    const what = ts.length === 1 ? deleteLabel(ts[0]) : files_ === ts.length ? `${ts.length} files` : `${ts.length} items`;
    if (!undoable) {
      const extra = files_ ? " Pages and journals on the whiteboard are kept." : " Links to it are kept.";
      const ok = await confirmDialog({ message: `Delete ${what}?${extra} This can't be undone.`, ok: "Delete", danger: true });
      if (!ok) return false;
    }
    const open = targetOf(view);
    if (open && ts.some((t) => sameTarget(open, t))) navigate(open.kind === "file" ? { kind: "desk" } : { kind: "bujo" });
    const favs = favorites;
    const recs = recents;
    for (const t of ts) deleteDoc(t);
    if (undoable) {
      toast({
        text: `Deleted ${what}`,
        action: {
          label: "Undo",
          run: () => {
            ts.forEach((t, i) => {
              const c = snaps[i]!;
              if (t.kind === "file") files.update(t.name, c);
              else if (t.kind === "page") pages.update(t.name, c);
              else if (t.kind === "day") journals.update(t.date, c);
            });
            setFavorites(favs);
            setRecents(recs);
          },
        },
      });
    }
    return true;
  };
  const askDelete = (t: NavTarget) => deleteTargets([t]);

  // 點頁面連結、反向連結：開啟日記的某一天或某個頁面
  const pageNames = useRef<Set<string> | null>(null);
  pageNames.current = pages.dates;
  useEffect(() => {
    const open = (e: Event) => {
      // [[@引用鍵#r1]]：在 Drawer 打開條目的那個備註
      const remark = citeRemark(String((e as CustomEvent).detail ?? ""));
      if (remark) {
        setDrawerFocus({ item: remark.item.id, remark: remark.remark.id, stamp: Date.now() });
        navigate({ kind: "drawer", tab: "library" });
        return;
      }
      // [[@引用鍵]]：開啟條目的筆記（第一次打開時寫上參考文獻）
      const cited = citeItem(String((e as CustomEvent).detail ?? ""));
      if (cited) return openNotesRef.current(cited);
      // [[檔案/標題]]：打開那個檔案的 Dock、選取那份文件
      const dock = docLinkOf(String((e as CustomEvent).detail ?? ""));
      if (dock) {
        saveDockDoc(dock.file, dock.id);
        navigate({ kind: "file", name: dock.file, tab: "dock", doc: dock.id });
        return;
      }
      const t = resolveTarget(String((e as CustomEvent).detail ?? ""), pageNames.current ?? []);
      if (!t) return;
      navigate(viewOfTarget(t));
    };
    window.addEventListener(OPEN_PAGE_EVENT, open);
    return () => window.removeEventListener(OPEN_PAGE_EVENT, open);
  }, [navigate]);
  // 每天白板上文獻區段的標籤：打開那個條目的白板（`drawer/itemBoards.ts` 的 `openItemBoard`，detail 是引用鍵）
  useEffect(() => {
    const open = (e: Event) => {
      const key = String((e as CustomEvent).detail ?? "");
      const it = citeItem(`@${key}`);
      if (it && !it.trashed) navigate(viewOfItemBoard(it.id));
      else toast({ text: `@${key} isn't in your Drawer` });
    };
    window.addEventListener(ITEM_BOARD_EVENT, open);
    return () => window.removeEventListener(ITEM_BOARD_EVENT, open);
  }, [navigate]);

  // Catalog（`journal/catalogs.ts`）：每天白板上 Catalog 區段的標籤打開 Catalog 的白板（detail 是 id）
  const { update: updateCatalog, modify: modifyCatalog } = catalogBoards;
  const catalogList = useMemo(() => listCatalogs(catalogBoards.contents), [catalogBoards.contents]);
  const catalogIds = useRef<Set<string>>(new Set());
  catalogIds.current = new Set([...(catalogBoards.dates ?? []), ...Object.keys(catalogBoards.contents)]);
  /** 新增一個 Catalog（同名的就用那個），回傳 id */
  const createCatalog = useCallback(
    (name: string) => {
      const same = catalogNamed(catalogList, name);
      if (same) return same.id;
      const id = newCatalogId(catalogIds.current);
      catalogIds.current.add(id);
      updateCatalog(id, newCatalogContent(name));
      return id;
    },
    [catalogList, updateCatalog],
  );
  const catalogHost = useMemo<CatalogHost>(() => ({ list: catalogList, ready: catalogBoards.ready, create: createCatalog }), [catalogList, catalogBoards.ready, createCatalog]);
  /** 頂端列改 Catalog 的名稱（同名的不行） */
  const renameCatalog = useCallback(
    async (id: string, to: string): Promise<string | null> => {
      const name = cleanCatalogName(to);
      if (!name) return null;
      const same = catalogNamed(catalogList, name);
      if (same && same.id !== id) return `There's already a catalog named “${same.name}”.`;
      modifyCatalog(id, (t) => renameCatalogText(t, name));
      return null;
    },
    [catalogList, modifyCatalog],
  );
  useEffect(() => {
    const open = (e: Event) => {
      const id = String((e as CustomEvent).detail ?? "");
      if (catalogIds.current.has(id)) navigate(viewOfCatalog(id));
      else toast({ text: "This catalog was deleted" });
    };
    window.addEventListener(CATALOG_EVENT, open);
    return () => window.removeEventListener(CATALOG_EVENT, open);
  }, [navigate]);

  // 排程：把任務加到那天日記的最後面
  const { modify } = journals;
  useEffect(() => {
    const append = (e: Event) => {
      const { date, item } = (e as CustomEvent<AppendRequest>).detail;
      if (isDateKey(date)) modify(date, (src) => appendItems(src, [item]));
    };
    window.addEventListener(APPEND_EVENT, append);
    return () => window.removeEventListener(APPEND_EVENT, append);
  }, [modify]);

  /** 打開某一天；在白板分頁時換天也停在白板 */
  const openDay = (date: string) => navigate(viewOfDay(date, view));
  const dayTabOf = (v: View): DayTab => (v.kind === "day" && v.tab ? v.tab : "journal");
  const setDayTab = (date: string, t: DayTab) => navigate(t === "journal" ? { kind: "day", date } : { kind: "day", date, tab: t });
  // 搜尋（Alt＋F，`shell/SearchDialog.tsx`）：讀得到的內容（用到才下載時是讀進來的＋索引的摘要），登入 Vault 時另外問 Vault
  const searchSources = useMemo<SearchSources>(
    () => ({
      journals: journals.view,
      pages: pages.view,
      files: files.view,
      pageNames: pages.dates ?? [],
      dayNames: [...(journals.dates ?? [])].sort().reverse(),
      fileNames: files.dates ?? [],
      dayTitle: (d) => dayTitle(d, now),
    }),
    [journals.view, pages.view, files.view, pages.dates, journals.dates, files.dates, now],
  );
  // 各種「打開」一律先換成畫面（`shell/views.ts` 的 `viewOf…`），再交給 navigate
  const openSearchHit = (t: SearchTarget) => navigate(t.kind === "day" ? viewOfDay(t.date, view) : viewOfSearch(t));
  /** 白板卡片的「打開」：頁面、日記、某天的白板或那上面的卡片 */
  const openCardRef = (r: CardRef) => {
    const v = viewOfCardRef(r);
    if (v) navigate(v);
    // Drawer 的標註：和點 [[@引用鍵#a1]] 一樣，在 Drawer 打開它
    else if (r.kind === "annot") openPage(r.name);
  };
  /** 頂端列 Tasks 視窗：打開 Task 小組件所在的白板，選取它、移到中間 */
  const openTaskWidget = (o: WidgetOrigin) => navigate(viewOfWidget(o));
  const deleteCardRef = (r: CardRef) =>
    r.kind === "page" ? askDelete({ kind: "page", name: r.name }) : r.kind === "day" ? askDelete({ kind: "day", date: r.date }) : false;
  const openTarget = (t: NavTarget) => navigate(viewOfTarget(t));

  /** 側邊欄的 Drawer（Alt+Shift+3）：回到上次看的那一頁（文獻庫、檔案庫或關聯圖） */
  const openDrawer = () => {
    if (view.kind === "drawer" && !view.item) return;
    navigate({ kind: "drawer", tab: drawerTabOf(loadJson<string>(DRAWER_TAB_KEY, "library", (v) => typeof v === "string")) });
  };
  /**
   * 側邊欄、頁面列的 Git（Alt+Shift+5），和 Desk 一樣：在儲存庫裡 → 回到首頁；在首頁 → 不動；
   * 從別的畫面來 → 回到上次停的地方（`GIT_LAST_KEY`）。
   */
  const openGit = () => {
    if (view.kind === "git") return view.repo ? navigate({ kind: "git", tab: "changes" }) : undefined;
    const last = parseView(loadJson<unknown>(GIT_LAST_KEY, null, () => true));
    navigate(last?.kind === "git" ? last : { kind: "git", tab: "changes" });
  };
  /** Drawer 關聯圖上點了文件或卡片 */
  const openGraphTarget = (t: GraphTarget) => {
    const v = viewOfGraph(t);
    if (v) navigate(v);
  };
  /**
   * 側邊欄的 Desk（Alt+Shift+2）：在 Desk 的檔案裡 → 回到首頁；在首頁 → 不動；
   * 從別的畫面來 → 回到上次停的地方（檔案已經刪掉就回首頁）。
   */
  const openDesk = () => {
    if (view.kind === "file") return navigate({ kind: "desk" });
    if (view.kind === "desk") return;
    const last = parseView(loadJson<unknown>(DESK_LAST_KEY, null, () => true));
    if (last?.kind === "file" && (!files.ready || files.dates?.has(last.name))) return navigate(last);
    navigate({ kind: "desk" });
  };

  // 目前畫面的 Markdown（字數用）；日記串、清單類的畫面不顯示字數
  const day = view.kind === "day" ? view.date : null;
  /** 日記分頁（不是白板、卡片）：字數、版本歷史、刪除只對日記 */
  const journalTab = view.kind === "day" && !view.tab;
  const pageName = view.kind === "page" ? view.name : null;
  const current =
    day !== null
      ? journalTab
        ? (journals.contents[day] ?? "")
        : null
      : pageName !== null
        ? (pages.contents[pageName] ?? "")
        : null;
  // Dock 開著的文件：畫面指定的、上次在這個檔案開的，或第一份
  const fileDocs = view.kind === "file" && view.tab === "dock" ? allDocs.filter((d) => d.file === view.name) : [];
  const dockId =
    view.kind === "file" && view.tab === "dock"
      ? ([view.doc, loadDockDoc(view.name)].find((id) => id && fileDocs.some((d) => d.id === id)) ?? fileDocs[0]?.id ?? null)
      : null;
  const target: NavTarget | null =
    view.kind === "file" && dockId
      ? { kind: "doc", file: view.name, id: dockId }
      : view.kind === "file" && view.tab === "dock" && !files.ready
        ? null // 還沒讀完，不知道開的是哪份文件
        : targetOf(view);
  // 最近：日記、頁面、白板，以及 Dock 打開的文件
  const targetId = target ? targetKey(target) : "";
  useEffect(() => {
    if (target) setRecents((r) => pushRecent(r, target));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);
  const starred = !!target && isFavorite(favorites, target);
  // 有內容（存成檔案）的日記才能刪；頁面一律可以（空白頁刪掉就是從收藏、最近拿掉）
  const deletable =
    (day !== null && journalTab && !!journals.dates?.has(day)) ||
    pageName !== null ||
    (view.kind === "file" && !!files.dates?.has(view.name));

  // 版本歷史：存成檔案的日記、頁面、Desk 檔案才有
  const hasHistory =
    (day !== null && journalTab && !!journals.dates?.has(day)) ||
    (pageName !== null && !!pages.dates?.has(pageName)) ||
    (view.kind === "file" && !!files.dates?.has(view.name));
  const historyOf = () =>
    day !== null
      ? { log: logs.journals, docs: journals, key: day }
      : pageName !== null
        ? { log: logs.pages, docs: pages, key: pageName }
        : view.kind === "file"
          ? { log: logs.desk, docs: files, key: view.name }
          : null;
  const historyView = () => {
    const h = historyOf();
    if (!h) return null;
    const content = h.docs.contents[h.key] ?? "";
    // Desk 檔案只看正在處理的部分：Dock 開著的文件、Tasks，或白板
    const deskFile = view.kind === "file" ? parseFile(content) : null;
    const part =
      view.kind === "file" && view.tab === "dock" && deskFile?.docs.length
        ? (deskFile.docs.find((d) => d.id === dockId) ?? dockOrder(deskFile)[0]).id
        : view.kind === "file" && view.tab === "tasks"
          ? "tasks"
          : "board";
    /** 打開 Dock 的某份文件 */
    const showDoc = (file: string, id: string) => {
      saveDockDoc(file, id);
      navigate({ kind: "file", name: file, tab: "dock", doc: id });
    };
    const restore = (text: string, at: number) => {
      h.log.markRestore(h.key, at);
      if (view.kind === "file") {
        // 只放回這一部分，檔案的其他部分維持現在的樣子
        const old = parseFile(text);
        const doc = old.docs.find((d) => d.id === part);
        changeFile(view.name, (f) =>
          part === "board"
            ? { ...f, board: old.board }
            : part === "tasks"
              ? { ...f, tasks: old.tasks }
              : !doc
              ? f
              : f.docs.some((d) => d.id === doc.id)
                ? { ...f, docs: f.docs.map((d) => (d.id === doc.id ? keepFolder(doc, d) : d)) }
                : cleanFolders({ ...f, docs: [...f.docs, doc] }),
        );
      } else h.docs.update(h.key, text);
      setHistory(false);
    };
    // 副本：頁面與日記做成新頁面；Dock 文件在同一個檔案裡多一份；白板做成只有白板的新檔案
    const copy = (text: string) => {
      if (view.kind === "file") {
        const old = parseFile(text);
        const doc = old.docs.find((d) => d.id === part);
        if (part !== "board" && doc) {
          const id = newId();
          changeFile(view.name, (f) => cleanFolders({ ...f, docs: [...f.docs, { ...doc, id, title: freeTitle(f, `${doc.title} (copy)`) }] }));
          setHistory(false);
          showDoc(view.name, id);
          return;
        }
        const taken = (n: string) => [...(files.dates ?? [])].some((x) => pageKey(x) === pageKey(n));
        const name = copyName(view.name, taken);
        files.update(name, serializeFile(part === "tasks" ? { board: emptyFile().board, docs: [], tasks: old.tasks } : { board: old.board, docs: [] }));
        openFile(name, part === "tasks" ? "tasks" : "board");
      } else {
        const base = day !== null ? `Journal ${day}` : (pageName ?? "Untitled");
        const name = copyName(base, hasPage);
        pages.update(name, text);
        navigate({ kind: "page", name });
      }
    };
    return (
      <VersionHistory
        key={h.log.kind + ":" + h.key + ":" + part}
        log={h.log}
        docKey={h.key}
        kind={view.kind === "file" ? "desk" : "markdown"}
        current={content}
        now={now}
        part={view.kind === "file" ? part : undefined}
        title={day !== null || pageName !== null ? viewTitle(view, now) : undefined}
        board={view.kind === "file" ? { name: view.name, pages, journals, pageNames: pageNameList } : undefined}
        onRestore={restore}
        onCopy={copy}
        onClose={() => setHistory(false)}
      />
    );
  };

  // 快捷鍵：監聽器只裝一次，透過 ref 拿到最新的狀態
  const act = useRef<(a: ShortcutAction) => void>(() => {});
  act.current = (a) => {
    switch (a) {
      case "toggle-sidebar":
        return setSidebar((v) => !v);
      case "today":
        return openDay(now);
      case "view-bujo":
        return navigate({ kind: "bujo" });
      case "view-desk":
        return openDesk();
      case "view-drawer":
        return openDrawer();
      case "view-cards":
        return navigate({ kind: "cards" });
      case "view-git":
        return openGit();
      case "back":
        return back();
      case "forward":
        return forward();
      case "newer-day":
        return openDay(day ? addDays(day, 1) : now);
      case "older-day":
        return openDay(addDays(day ?? now, -1));
      case "favorite":
        if (target) setFavorites((f) => toggleFavorite(f, target));
        return;
      case "desk-switch":
        if (view.kind === "file") navigate({ kind: "file", name: view.name, tab: nextDeskTab(view.tab) });
        else if (view.kind === "day") setDayTab(view.date, nextDayTab(dayTabOf(view)));
        else if (view.kind === "drawer") navigate({ kind: "drawer", tab: nextDrawerTab(view.tab) });
        else if (view.kind === "cards") navigate(nextCardsTab(view.tab ?? "cards") === "catalogs" ? { kind: "cards", tab: "catalogs" } : { kind: "cards" });
        else if (view.kind === "git" && view.repo) navigate({ ...view, tab: nextGitTab(view.tab) });
        return;
      case "settings":
        return navigate({ kind: "settings" });
      case "help":
        return setHelp((v) => !v);
      case "search":
        return setSearch((v) => !v);
      case "input-scheme":
        return switchInputScheme();
      case "history":
        if (hasHistory) setHistory((v) => !v);
        return;
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const a = matchShortcut(e);
      if (!a) return;
      e.preventDefault();
      act.current(a);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /**
   * 改寫所有日記、頁面與 Desk 檔案 Markdown 文件（筆記、Word、簡報）裡的連結；rewrite 沒改就回傳原字串。
   * fileName：Desk 檔案目前的名稱（剛改名時舊鍵換成新鍵）。
   */
  const rewriteLinks = (rewrite: (src: string) => string, fileName: (k: string) => string = (k) => k) => {
    for (const docs of [journals, pages]) {
      // 索引（摘要）保留所有 [[連結]] 的行，用它判斷；改的時候 modify 會先下載完整的
      for (const [k, c] of Object.entries(docs.view)) {
        if (rewrite(c) !== c) docs.modify(k, rewrite);
      }
    }
    for (const [k, c] of Object.entries(files.view)) {
      if (!c.includes("[[")) continue;
      changeFile(fileName(k), (f) => {
        let changed = false;
        const docs = f.docs.map((d) => {
          if (isDataKind(d.kind)) return d;
          const out = rewrite(d.content);
          if (out === d.content) return d;
          changed = true;
          return { ...d, content: out };
        });
        return changed ? { ...f, docs } : f;
      });
    }
  };
  // Dock 文件改了標題（Dock 清單、文件標題列、還原版本……）：連到它的 [[檔案/舊標題]] 跟著改
  const relinkDocs = useRef<(file: string, renames: { from: string; to: string }[]) => void>(() => {});
  relinkDocs.current = (file, renames) => rewriteLinks((src) => renameDocInLinks(src, file, renames));

  /**
   * Desk 檔案改名：搬檔案（App 裡連版本歷史一起搬）、改寫連到它文件的 [[舊名/文件]]、
   * 收藏與最近、上一頁／下一頁、Desk 上次的地方與畫面位置等個人狀態。回傳錯誤訊息（成功是 null）。
   */
  const renameFile = async (from: string, raw: string): Promise<string | null> => {
    const to = raw.replace(/[[\]\n\r]/g, "").trim().replace(/\s+/g, " ");
    if (!to || to === from) return null;
    if ([...(files.dates ?? [])].some((n) => n !== from && pageKey(n) === pageKey(to))) return `A file named “${to}” already exists.`;
    const titles = allDocs.filter((d) => d.file === from).map((d) => d.title);
    try {
      await files.rename(from, to);
    } catch (err) {
      return `Couldn't rename “${from}”: ${err instanceof Error ? err.message : String(err)}`;
    }
    // 只差大小寫時 App 裡是同一個資料夾，不用搬
    await logs.desk.move(from, to, !hasBackend()).catch((err) => console.error("Couldn't move the version history", err));
    renameFileState(from, to);
    setFavorites((f) => renameFileTargets(f, from, to));
    setRecents((r) => renameFileTargets(r, from, to));
    const fix = (v: View): View => (v.kind === "file" && v.name === from ? { ...v, name: to } : v);
    mapViews(fix);
    const last = loadJson<View | null>(DESK_LAST_KEY, null, (v) => !!v && typeof v === "object");
    if (last?.kind === "file" && last.name === from) saveJson(DESK_LAST_KEY, fix(last));
    // 日記、頁面、Desk 檔案裡 Markdown 文件的 [[舊名/文件]] 改成新名稱（改過名的檔案自己的文件也可能連到自己）
    if (titles.length) rewriteLinks((src) => renameFileInLinks(src, from, to, titles), (k) => (k === from ? to : k));
    return null;
  };

  const isSaved = !journals.saving && !pages.saving && !files.saving && !drawer.saving && !dayBoards.saving;
  // 月曆的圓點：有寫日記或有白板的日子
  const calendarDates = useMemo(
    () => (journals.dates && dayBoards.dates ? new Set([...journals.dates, ...dayBoards.dates]) : journals.dates),
    [journals.dates, dayBoards.dates],
  );
  return (
    <div className={`app${sidebar ? " with-sidebar" : ""}`}>
      <div className="app-row">
      <Sidebar
        open={sidebar}
        main={target ? null : mainOf(view)}
        current={target}
        isToday={day === now}
        now={now}
        favorites={favorites}
        recents={recents}
        settings={view.kind === "settings"}
        onSettings={() => navigate({ kind: "settings" })}
        onMain={(kind) => (kind === "desk" ? openDesk() : kind === "drawer" ? openDrawer() : kind === "git" ? openGit() : navigate({ kind }))}
        onToday={() => openDay(now)}
        onOpen={openTarget}
        onDelete={askDelete}
        docInfo={docInfo}
        onClose={() => setSidebar(false)}
        onHelp={() => setHelp(true)}
      />
      {sidebar && <div className="sidebar-scrim" onClick={() => setSidebar(false)} />}
      <div className="main-col">
        <TopBar
          view={view}
          now={now}
          scrolled={scrolled}
          sidebar={sidebar}
          onShowSidebar={() => setSidebar(true)}
          canBack={canBack}
          canForward={canForward}
          onBack={back}
          onForward={forward}
          title={
            view.kind === "file" ? (
              <FileTitle key={view.name} name={view.name} onRename={(to) => renameFile(view.name, to)} />
            ) : view.kind === "cards" && view.catalog ? (
              <FileTitle
                key={view.catalog}
                name={catalogList.find((c) => c.id === view.catalog)?.name ?? ""}
                onRename={(to) => renameCatalog(view.catalog!, to)}
              />
            ) : view.kind === "drawer" && view.item ? (
              <span className="doc-title" title="This Drawer item's whiteboard">
                {libraryItems.find((i) => i.id === view.item)?.title.trim() || "Untitled"}
              </span>
            ) : undefined
          }
          star={target ? { on: starred, toggle: () => setFavorites((f) => toggleFavorite(f, target)) } : null}
          tabs={
            view.kind === "file" ? (
              <DeskSwitch tab={view.tab} onTab={(tab) => navigate({ kind: "file", name: view.name, tab })} />
            ) : view.kind === "cards" ? (
              <CardsSwitch tab={view.tab ?? "cards"} onTab={(tab) => navigate(tab === "catalogs" ? { kind: "cards", tab } : { kind: "cards" })} />
            ) : view.kind === "drawer" ? (
              <DrawerSwitch tab={view.tab} onTab={(tab) => navigate({ kind: "drawer", tab })} />
            ) : view.kind === "git" && view.repo ? (
              <GitSwitch tab={view.tab} onTab={(tab) => navigate({ ...view, tab })} />
            ) : view.kind === "day" ? (
              <DaySwitch tab={dayTabOf(view)} onTab={(t) => setDayTab(view.date, t)} />
            ) : null
          }
          saved={isSaved}
          words={current !== null ? countWords(current) : null}
          tools={
            <>
              <VaultPeople doc={vaultDocOf(view)} describe={(d) => describeVaultDoc(d, now)} />
              <CalendarButton dates={calendarDates} now={now} selected={day} onPick={openDay} />
              <TasksButton desks={files} dayBoards={dayBoards} now={now} onOpen={openTaskWidget} />
            </>
          }
          history={hasHistory ? { on: history, toggle: () => setHistory((v) => !v) } : null}
          onDelete={
            deletable
              ? () => {
                  // Desk 檔案：Dock 開著文件時 target 是那份文件，但這個按鈕刪的是整個檔案
                  const t: NavTarget | null = view.kind === "file" ? { kind: "file", name: view.name } : target;
                  if (t) void deleteTargets([t]);
                }
              : null
          }
        />
        <div className="workspace">
          {/* 用到才載入的畫面（`shell/lazyViews.tsx`）：載入中先空著 */}
          <Suspense fallback={null}>
          {history && hasHistory ? historyView() : (
          <main ref={pageRef} className={`page ${pageClass(view)}`.trim()} onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}>
            {view.kind === "day" && view.tab === "board" && (
              <DayBoardView
                date={view.date}
                boards={dayBoards}
                pages={pages}
                journals={journals}
                pageNames={pageNameList}
                now={now}
                focus={view.card}
                desk={deskTarget(view.date)}
                catalogs={catalogHost}
                onOpen={openCardRef}
                onDeleteRef={deleteCardRef}
              />
            )}
            {view.kind === "cards" && view.catalog && (
              <CatalogBoardView
                id={view.catalog}
                boards={catalogBoards}
                dayBoards={dayBoards}
                pages={pages}
                journals={journals}
                pageNames={pageNameList}
                now={now}
                focus={view.card}
                onOpen={openCardRef}
                onDeleteRef={deleteCardRef}
              />
            )}
            {view.kind === "cards" && view.tab === "catalogs" && !view.catalog && (
              <CatalogsPage catalogs={catalogBoards} dayBoards={dayBoards} now={now} onOpen={(id) => navigate(viewOfCatalog(id))} onCreate={createCatalog} />
            )}
            {view.kind === "cards" && !view.tab && (
              <CardLibrary
                boards={dayBoards}
                pages={pages}
                journals={journals}
                now={now}
                deskFiles={deskTarget(now).files}
                onAddToDesk={addPicksToDesk}
                onDelete={deleteDayCards}
                onOpenFile={(name) => openFile(name)}
                onOpenCard={(date, id) => navigate(viewOfDayCard(date, id))}
                onNewCard={newCardToday}
              />
            )}
            {view.kind === "day" && !view.tab && (
              <>
                <JournalDay journals={journals} pages={pages} date={view.date} now={now} onOpenDay={openDay} />
                <div className="journal-backlinks">
                  <Backlinks
                    name={view.date}
                    self={{ kind: "day", key: view.date }}
                    sources={sources}
                    now={now}
                    ready={ready}
                  />
                </div>
              </>
            )}
            {view.kind === "bujo" && (
              <CalendarView journals={journals} now={now} desks={files} onOpenTasks={(name) => openFile(name, "tasks")} />
            )}
            {view.kind === "settings" && <SettingsView theme={theme} onTheme={setTheme} saving={!isSaved} />}
            {view.kind === "page" && (
              <PageView
                name={view.name}
                pages={pages}
                sources={sources}
                now={now}
                ready={ready}
              />
            )}
            {view.kind === "desk" && (
              <DeskView
                files={files}
                templates={fileTemplates}
                onOpen={(n) => openFile(n)}
                onCreate={createFile}
                onDelete={(names) => void deleteTargets(names.map((name) => ({ kind: "file", name })))}
                onRename={renameFile}
              />
            )}
            {view.kind === "drawer" && view.item && (
              <ItemBoardView
                id={view.item}
                item={drawer.ready ? libraryItems.find((i) => i.id === view.item && !i.trashed) : libraryItems.find((i) => i.id === view.item)}
                boards={itemBoards}
                dayBoards={dayBoards}
                pages={pages}
                journals={journals}
                pageNames={pageNameList}
                now={now}
                focus={view.card}
                onOpen={openCardRef}
                onDeleteRef={deleteCardRef}
              />
            )}
            {view.kind === "drawer" && !view.item && (
              <DrawerView
                json={drawer.ready ? (libraryJson ?? "") : undefined}
                onModify={onModifyLibrary}
                sources={sources}
                now={now}
                onOpenNotes={openNotes}
                onOpenSource={(s) => (s.kind === "day" ? openDay(s.key) : navigate({ kind: "page", name: s.key }))}
                focus={drawerFocus}
                tab={view.tab}
                onTab={(tab) => navigate({ kind: "drawer", tab })}
                onOpenBoard={(id) => navigate(viewOfItemBoard(id))}
                deskFiles={files.view}
                dayBoards={dayBoards.view}
                onOpenGraph={openGraphTarget}
                deskPlaces={deskPlaces}
                onAddToDesk={addAnnotsToDesk}
              />
            )}
            {view.kind === "git" && <GitView tab={view.tab} repo={view.repo} onNav={(v) => navigate({ kind: "git", ...v })} />}
            {view.kind === "file" && (
              <FileView
                key={view.name}
                name={view.name}
                json={files.dates?.has(view.name) ? files.contents[view.name] : files.ready ? (files.contents[view.name] ?? "") : undefined}
                tab={view.tab}
                doc={dockId}
                onDoc={(id) => navigate({ kind: "file", name: view.name, tab: "dock", doc: id })}
                onTab={(tab) => navigate({ kind: "file", name: view.name, tab })}
                onModify={onModifyFile}
                pages={pages}
                journals={journals}
                dayBoards={dayBoards}
                pageNames={pageNameList}
                now={now}
                onOpenRef={openCardRef}
                onDeleteRef={deleteCardRef}
                onOpenPage={openPageNamed}
                hasPage={hasPage}
                focus={view.card}
              />
            )}
          </main>
          )}
          </Suspense>
        </div>
        {/* 手機的底部分頁列（560px 以下才顯示） */}
        <TabBar
          main={target ? null : mainOf(view)}
          isToday={view.kind === "day" && day === now}
          more={sidebar}
          onToday={() => openDay(now)}
          onMain={(kind) => (kind === "desk" ? openDesk() : kind === "drawer" ? openDrawer() : kind === "git" ? openGit() : navigate({ kind }))}
          onSearch={() => setSearch(true)}
          onMore={() => setSidebar((v) => !v)}
        />
        {/* 手機的鍵盤工具列：編輯中時貼在螢幕鍵盤上方（560px 以下的觸控裝置） */}
        <KeyboardBar />
      </div>
      </div>
      {/* 桌面版的底部頁面列（DaVinci Resolve 式；560px 以下藏起來，換成 TabBar） */}
      <PageBar
        settings={view.kind === "settings"}
        current={appOfView(view)}
        onApp={(a) => (a === "journal" ? openDay(now) : a === "desk" ? openDesk() : a === "git" ? openGit() : openDrawer())}
        onSearch={() => setSearch(true)}
        onHelp={() => setHelp(true)}
        onSettings={() => navigate({ kind: "settings" })}
      />
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
      {search && <SearchDialog sources={searchSources} vault={lazy ? searchVault : undefined} onOpen={openSearchHit} onClose={() => setSearch(false)} />}
      <Suspense fallback={null}>
        {imagePick && (
          <ImagePicker lib={library} tab={imagePick.opts.tab} multiple={imagePick.opts.multiple} onDone={(list) => (setImagePick(null), imagePick.done(list))} />
        )}
        {sheetPick && <SheetPicker books={sheetBooks} onDone={(md) => (setSheetPick(null), sheetPick.done(md))} />}
      </Suspense>
      <PredictBar />
      <UiHost />
      {gate && <VaultGate onDone={closeGate} />}
      <InputModeBadge />
    </div>
  );
}

export default App;
