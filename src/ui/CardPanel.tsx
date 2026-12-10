// 卡片面板（設計圖 02、11b、12c）與專注編輯畫面（設計圖 16）：像打開一頁筆記，大標題、寬鬆的內文；上方是「出現在」哪些白板。
// 在卡片庫頁是右側面板（可以關閉、放寬）；在白板上放在卡片庫右欄裡，上方是「← 卡片庫」。
import { useEffect, useState } from "react";
import * as A from "../store/actions";
import { useApp, useSnapshot, type AppState } from "./app-state";
import { RichEditor } from "../editor/RichEditor";
import { Icon } from "./Icon";
import { MoreMenu, Tip } from "./Menu";

/** 刪除卡片前提示它出現在幾個白板上 */
export async function confirmDeleteCard(app: Pick<AppState, "store" | "confirm">, cardId: string): Promise<boolean> {
  const { store } = app;
  const title = (store.cards.get(cardId)?.get("title") as string) || "未命名卡片";
  const n = A.boardsWithCard(store, cardId).length;
  const ok = await app.confirm({
    title: `永久刪除卡片「${title}」？`,
    body: n ? `它出現在 ${n} 個白板上，會從這些白板一起移除。` : "它不在任何白板上。",
    note: "刪除後可以用 ⌘Z 復原。",
    confirmLabel: "刪除",
    danger: true,
  });
  if (!ok) return false;
  store.undo.stopCapturing();
  A.deleteCard(store, cardId);
  return true;
}

/** 卡片內容：「出現在」、標題、內文。右側面板和專注編輯畫面共用。 */
function CardBody({ cardId, autoFocus }: { cardId: string; autoFocus?: boolean }) {
  const { store, openBoard, closeFocus, focusCard } = useApp();
  const snap = useSnapshot(store);
  const card = snap.cards[cardId];
  if (!card) return null;
  const body = A.cardBody(store, cardId);
  const boards = A.boardsWithCard(store, cardId).map((id) => snap.boards[id]).filter(Boolean);
  return (
    <>
      {boards.length > 0 && (
      <div className="appears">
        {boards.map((b) => (
            <button
              key={b.id}
              className="chip"
              onClick={() => {
                if (focusCard) closeFocus();
                openBoard(b.id, { focusCard: cardId });
              }}
            >
              <Icon name="board" size={15} />
              {b.title || "未命名白板"}
            </button>
          ))}
      </div>
      )}
      <input
        className="panel-title"
        value={card.title}
        placeholder="未命名卡片"
        autoFocus={autoFocus && !card.title}
        onChange={(e) => A.setCardTitle(store, cardId, e.target.value)}
      />
      {body && (
        <RichEditor
          key={cardId}
          fragment={body}
          className="panel-text"
          autoFocus={autoFocus && !!card.title}
          onChange={() => A.touchCard(store, cardId)}
        />
      )}
    </>
  );
}

function cardMenu(app: AppState, cardId: string, after: () => void) {
  return [
    {
      label: "永久刪除卡片",
      danger: true,
      onSelect: async () => {
        if (await confirmDeleteCard(app, cardId)) after();
      },
    },
  ];
}

export function CardPanel({ cardId, inColumn }: { cardId: string; inColumn?: boolean }) {
  const app = useApp();
  const { store, setOpenCard, openFocus } = app;
  const snap = useSnapshot(store);
  const [wide, setWide] = useState(false);
  if (!snap.cards[cardId]) return null;

  return (
    <aside className={`panel${wide ? " wide" : ""}${inColumn ? " in-column" : ""}`}>
      <div className="panel-head">
        {inColumn ? (
          <Tip label="回到卡片庫">
            <button className="icon-btn" onClick={() => setOpenCard(null)}>
              <Icon name="chevL" size={16} />
            </button>
          </Tip>
        ) : (
          <button className="icon-btn" title="關閉" onClick={() => setOpenCard(null)}>
            <Icon name="dblR" size={16} />
          </button>
        )}
        <span className="grow" />
        <MoreMenu title="卡片選項" items={cardMenu(app, cardId, () => setOpenCard(null))} />
        {!inColumn && (
          <button className="icon-btn" title={wide ? "縮回" : "放寬面板"} onClick={() => setWide(!wide)}>
            <Icon name="widen" size={16} />
          </button>
        )}
        <Tip label="全螢幕編輯">
          <button className="icon-btn" onClick={() => openFocus(cardId)}>
            <Icon name="expand" size={16} />
          </button>
        </Tip>
      </div>
      <div className="panel-body">
        <CardBody cardId={cardId} />
      </div>
    </aside>
  );
}

/** 專注編輯畫面（設計圖 16）：整個視窗只有這張卡片 */
export function CardFocus({ cardId, backLabel }: { cardId: string; backLabel: string }) {
  const app = useApp();
  const { closeFocus } = app;
  useEffect(() => {
    // 先攔下按鍵，不讓底下的畫布收到（例如 Delete 刪掉選取的物件）
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && ["z", "y"].includes(e.key.toLowerCase())) return; // 復原交給 App
      e.stopPropagation();
      if (e.key !== "Escape") return;
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) t.blur();
      else closeFocus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [closeFocus]);

  return (
    <div className="focus" role="dialog" aria-label="專注編輯卡片">
      <div className="focus-top">
        <Tip label={`返回 ${backLabel}`} shortcut="Esc">
          <button className="icon-btn" onClick={closeFocus}>
            <Icon name="chevL" size={16} />
          </button>
        </Tip>
        <span className="grow" />
        <MoreMenu title="卡片選項" items={cardMenu(app, cardId, closeFocus)} />
      </div>
      <div className="focus-scroll">
        <div className="focus-col">
          <CardBody cardId={cardId} autoFocus />
        </div>
      </div>
    </div>
  );
}
