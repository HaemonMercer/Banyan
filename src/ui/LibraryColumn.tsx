// 白板上的卡片庫右欄（設計圖 12b、12c、27；內容和卡片庫頁共用）：可以摺疊；打開卡片時換成卡片面板，上方「← 卡片庫」回來。
// 視窗窄的時候只留一條窄邊，展開時浮在畫布上面（設計圖 31c）。
import { useState } from "react";
import { useApp, useSnapshot } from "./app-state";
import { CardPanel } from "./CardPanel";
import { CardLibrary } from "./CardsPage";
import { Icon } from "./Icon";
import { Tip } from "./Menu";
import { MediaColumn } from "../media/MediaColumn";

export function LibraryColumn({ away }: { away: boolean }) {
  const { store, openCard, libOpen, setLibOpen, layout } = useApp();
  const snap = useSnapshot(store);
  // 放在這裡，打開卡片再回來時搜尋字還在
  const [query, setQuery] = useState("");
  // 右欄的分頁：卡片｜媒體（設計圖 78b）
  const [tab, setTab] = useState<"cards" | "media">("cards");
  const card = openCard && snap.cards[openCard] ? openCard : null;
  const open = !!card || libOpen;
  const over = layout === "narrow";

  // 外層的結構不隨版面改變，視窗跨過界線時正在打的字和游標才會留著
  return (
    <>
      {(!open || over) && (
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
      )}
      {open && (
        <div className={`lib-col${card ? " with-card" : ""}${over ? " over" : ""}${over && away ? " away" : ""}`}>
          {card ? (
            <CardPanel cardId={card} inColumn />
          ) : (
            <>
              <div className="lib-head">
                <Tip label="摺疊" shortcut="L">
                  <button className="icon-btn" onClick={() => setLibOpen(false)}>
                    <Icon name="dblR" size={16} />
                  </button>
                </Tip>
                <span className="lib-tabs">
                  <button className={`lib-tab${tab === "cards" ? " on" : ""}`} onClick={() => setTab("cards")}>
                    卡片
                  </button>
                  <button className={`lib-tab${tab === "media" ? " on" : ""}`} onClick={() => setTab("media")}>
                    媒體
                  </button>
                </span>
              </div>
              {tab === "cards" ? <CardLibrary column query={query} setQuery={setQuery} /> : <MediaColumn />}
            </>
          )}
        </div>
      )}
    </>
  );
}
