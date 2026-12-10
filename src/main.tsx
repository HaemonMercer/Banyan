import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { IndexeddbPersistence } from "y-indexeddb";
import { App } from "./App";
import { createBoard, migrateBoardTree, migrateCardTitles, migrateRichText } from "./store/actions";
import { Store } from "./store/doc";
import "./styles.css";

const store = new Store();
// 第一版資料存在本機的 IndexedDB；桌面版（Tauri）和網頁版都能用。
const persistence = new IndexeddbPersistence("banyan", store.doc);

persistence.whenSynced.then(() => {
  migrateBoardTree(store);
  migrateRichText(store);
  migrateCardTitles(store);
  if (store.boards.size === 0) {
    createBoard(store, "我的白板");
    store.undo.clear();
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App store={store} />
    </StrictMode>,
  );
});
