// 白板上的卡片庫右欄（設計圖 12b、12c、27；內容和卡片庫頁共用）：可以摺疊；打開卡片時換成卡片面板，上方「← 卡片庫」回來。
import { useState } from "react";
import { useApp, useSnapshot } from "./app-state";
import { CardPanel } from "./CardPanel";
import { CardLibrary } from "./CardsPage";
import { Icon } from "./Icon";
import { Tip } from "./Menu";

export function LibraryColumn() {
  const { store, openCard, libOpen, setLibOpen } = useApp();
  const snap = useSnapshot(store);
  // 放在這裡，打開卡片再回來時搜尋字還在
  const [query, setQuery] = useState("");

  if (openCard && snap.cards[openCard]) {
    return (
      <div className="lib-col">
        <CardPanel cardId={openCard} inColumn />
      </div>
    );
  }

  if (!libOpen) {
    return (
      <div className="lib-col collapsed">
        <Tip label="展開卡片庫" shortcut="L">
          <button className="icon-btn" onClick={() => setLibOpen(true)}>
            <Icon name="dblL" size={16} />
          </button>
        </Tip>
        <button className="icon-btn" title="卡片庫" onClick={() => setLibOpen(true)}>
          <Icon name="cards" />
        </button>
      </div>
    );
  }

  return (
    <div className="lib-col">
      <div className="lib-head">
        <Tip label="摺疊" shortcut="L">
          <button className="icon-btn" onClick={() => setLibOpen(false)}>
            <Icon name="dblR" size={16} />
          </button>
        </Tip>
        <Icon name="cards" />
        <span className="lib-title">卡片庫</span>
      </div>
      <CardLibrary column query={query} setQuery={setQuery} />
    </div>
  );
}
