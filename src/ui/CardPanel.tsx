// 卡片面板（設計圖 02、11b、12c）與專注編輯畫面（設計圖 16）：像打開一頁筆記，大標題、寬鬆的內文；上方是「出現在」哪些白板。
// 在卡片庫頁是右側面板（可以關閉、放寬）；在白板上放在卡片庫右欄裡，上方是「← 卡片庫」。
import { useMemo, useState } from "react";
import * as A from "../store/actions";
import { ASK_DELETE_CARD, loadLocal, saveLocal, useApp, useSnapshot, type AppState } from "./app-state";
import { RichEditor } from "../editor/RichEditor";
import { CardProps } from "./database/props";
import { BUILTIN_PROPS, CitedIn, RefHead, RelatedIdeas } from "./refs/RefPanel";
import { citedIn } from "../store/media";
import { unmakeRefs } from "../store/refs";
import { CalendarRow } from "./CalendarPage";
import { Icon } from "./Icon";
import { EdgeLinks } from "./EdgeLinks";
import { MoreMenu, Tip, type MenuItem } from "./Menu";
import { useFocusKeys } from "./focusKeys";
import { AnnoHead, isAnnoCard } from "../media/AnnoSource";

type DeleteApp = Pick<AppState, "store" | "confirm" | "toast">;

/** 永久刪除卡片：先提示它出現在幾個白板上；勾過「不再詢問」就直接刪，通知上可以復原 */
export async function confirmDeleteCard(app: DeleteApp, cardId: string): Promise<boolean> {
  return confirmDeleteCards(app, [cardId]);
}

export async function confirmDeleteCards(app: DeleteApp, ids: string[]): Promise<boolean> {
  const { store } = app;
  if (!ids.length) return false;
  const one = ids.length === 1;
  const title = store.getSnapshot().cards[ids[0]]?.name || "未命名卡片";
  // 放在分享的白板上：別人也會看不到，就算勾過「不再詢問」也問（spec「權限」）
  const shared = new Set(ids.flatMap((id) => A.boardsWithCard(store, id)).filter((b) => store.isSharedBoard(b))).size;
  if (shared || loadLocal(ASK_DELETE_CARD, true)) {
    const n = new Set(ids.flatMap((id) => A.boardsWithCard(store, id))).size;
    // 一起刪掉的卡片之間的連結不算
    const links = new Set(ids.flatMap((id) => A.backlinksOf(store, id).filter((l) => l.boardId || !ids.includes(l.id)).map((l) => l.id))).size;
    const cited = citedIn(store.getSnapshot(), ids).length;
    const where = [links && `有 ${links} 個地方連到${one ? "它" : "它們"}。`, cited && `有 ${cited} 份 Word 檔引用${one ? "它" : "它們"}，檔案裡的引用會留著。`].filter(Boolean).join("");
    const ok = await app.confirm({
      title: one ? `永久刪除卡片「${title}」？` : `永久刪除 ${ids.length} 張卡片？`,
      body: one
        ? n ? `它出現在 ${n} 個白板上，會從這些白板一起移除。` : "它不在任何白板上。"
        : n ? `它們出現在 ${n} 個白板上，會從這些白板一起移除。` : "它們不在任何白板上。",
      detail: [shared && `${one ? `「${title}」` : "它們"}放在 ${shared} 個分享的白板上，刪除後其他人也看不到。`, where].filter(Boolean).join("") || undefined,
      // 文獻的附件留在媒體庫（spec「文獻的附件」）
      note: ids.some((id) => store.getSnapshot().cards[id]?.attach) ? "附件會留在媒體庫。刪除後可以用 ⌘Z 復原。" : "刪除後可以用 ⌘Z 復原。",
      confirmLabel: "刪除",
      danger: true,
      dontAsk: shared ? undefined : () => saveLocal(ASK_DELETE_CARD, false),
    });
    if (!ok) return false;
    store.undo.stopCapturing();
    A.deleteCards(store, ids);
    store.undo.stopCapturing();
    return true;
  }
  store.undo.stopCapturing();
  A.deleteCards(store, ids);
  store.undo.stopCapturing();
  app.toast(one ? `已永久刪除「${title}」` : `已永久刪除 ${ids.length} 張卡片`, { label: "復原", run: () => store.undo.undo() });
  return true;
}

/** 卡片內容：「出現在」、內文、反向連結。右側面板和專注編輯畫面共用。 */
export function CardBody({ cardId, autoFocus }: { cardId: string; autoFocus?: boolean }) {
  const { store, openBoard, closeFocus, focusCard } = useApp();
  const snap = useSnapshot(store);
  const card = snap.cards[cardId];
  const links = useMemo(() => A.backlinksOf(store, cardId), [store, snap, cardId]);
  if (!card) return null;
  const body = A.cardBody(store, cardId);
  const boards = A.boardsWithCard(store, cardId).map((id) => snap.boards[id]).filter(Boolean);
  return (
    <>
      {card.ref && (
        <RefHead
          cardId={cardId}
          props={
            <CardProps
              cardId={cardId}
              hide={BUILTIN_PROPS}
              onJump={(boardId, itemId) => {
                if (focusCard) closeFocus();
                openBoard(boardId, { focusItem: itemId });
              }}
            />
          }
        />
      )}
      {(boards.length > 0 || card.idea) && (
      <div className="appears">
        {card.idea && (
          <span className="chip idea-chip">
            <Icon name="idea" size={14} />
            想法
          </span>
        )}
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
      {/* 沒有另外的標題欄：內容的第一個標題就是名字，用大字顯示（設計圖 22b） */}
      {card.ref && <div className="ref-notes-head">筆記</div>}
      {/* 標註卡片：來源與原文在內文上面，內文就是附註（spec「標註就是卡片」） */}
      {isAnnoCard(card) && <AnnoHead card={card} />}
      {body && (
        <div className={`card-doc${links.length ? " linked" : ""}${card.ref ? " ref-notes" : ""}`}>
          <RichEditor key={cardId} docId={cardId} fragment={body} className="panel-text" autoFocus={autoFocus} onChange={() => A.touchCard(store, cardId)}
            placeholder={card.ref ? "寫下讀書筆記…" : card.anno ? "寫下附註…" : undefined}
            below={
              // 文獻的屬性放在書目資料下面（RefHead），內文全部是筆記
              card.ref ? undefined : (
              <CardProps
                cardId={cardId}
                onJump={(boardId, itemId) => {
                  if (focusCard) closeFocus();
                  openBoard(boardId, { focusItem: itemId });
                }}
              />
              )
            }
          />
        </div>
      )}
      <RelatedIdeas cardId={cardId} links={links} />
      <CitedIn cardId={cardId} />
      {links.length > 0 && <Backlinks links={links} />}
      <EdgeLinks cardId={cardId} />
    </>
  );
}

/** 反向連結：哪些地方連到這張卡片（spec「雙向連結（@）」，設計圖 25c） */
function Backlinks({ links }: { links: A.Backlink[] }) {
  const { store, openLink, openBoard } = useApp();
  const snap = useSnapshot(store);
  return (
    <section className="backlinks">
      <h4>
        反向連結<span>{links.length}</span>
      </h4>
      {links.map((l) => (
        <button key={l.id} onClick={() => (l.boardId ? openBoard(l.boardId, { focusItem: l.id }) : openLink(l.id))}>
          <Icon name={l.boardId ? "board" : "card"} size={16} />
          <span className="bl-name">{l.boardId ? snap.boards[l.boardId]?.title || "未命名白板" : snap.cards[l.id]?.name || "未命名卡片"}</span>
          <span className="bl-text">{l.text}</span>
        </button>
      ))}
    </section>
  );
}

function cardMenu(app: AppState, cardId: string, after: () => void): MenuItem[] {
  const { store } = app;
  const card = store.getSnapshot().cards[cardId];
  const idea = !!card?.idea;
  const history: MenuItem = { label: "歷史", icon: "clock", onSelect: () => app.openHistory("card", cardId) };
  // 檢視者只能看歷史
  if (store.readOnly) return [history];
  const template: MenuItem = { label: "存成模板", icon: "template", onSelect: () => app.saveTemplate("card", cardId) };
  // 文獻不能同時是想法（spec 待確認 9）；可以移出文獻庫
  if (card?.ref)
    return [
      {
        label: "移出文獻庫",
        icon: "out",
        onSelect: async () => {
          const ok = await app.confirm({ title: `把「${card.name || "未命名文獻"}」移出文獻庫？`, body: "書目資料會刪除，卡片和筆記留在卡片庫。", note: "可以用 ⌘Z 復原。", confirmLabel: "移出", danger: true });
          if (ok) unmakeRefs(store, [cardId]);
        },
      },
      history,
      template,
      {
        label: "永久刪除文獻",
        icon: "trash",
        sep: true,
        danger: true,
        onSelect: async () => {
          if (await confirmDeleteCard(app, cardId)) after();
        },
      },
    ];
  return [
    {
      label: idea ? "不是想法" : "標成想法",
      icon: "idea",
      onSelect: () => {
        store.undo.stopCapturing();
        A.setIdea(store, [cardId], !idea);
        store.undo.stopCapturing();
      },
    },
    history,
    template,
    {
      label: "永久刪除卡片",
      icon: "trash",
      sep: true,
      danger: true,
      onSelect: async () => {
        if (await confirmDeleteCard(app, cardId)) after();
      },
    },
  ];
}

export function CardPanel({ cardId, inColumn }: { cardId: string; inColumn?: boolean }) {
  const app = useApp();
  const { store, setOpenCard, openFocus, layout, setLibOpen } = app;
  const snap = useSnapshot(store);
  const [wide, setWide] = useState(false);
  if (!snap.cards[cardId]) return null;

  return (
    <aside className={`panel${wide ? " wide" : ""}${inColumn ? " in-column" : layout === "narrow" ? " over" : ""}`}>
      <div className="panel-head">
        {inColumn ? (
          <Tip label="回到卡片庫">
            <button
              className="icon-btn"
              onClick={() => {
                setOpenCard(null);
                if (layout === "narrow") setLibOpen(true);
              }}
            >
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
      <div className="panel-body" key={cardId}>
        {app.page.kind === "calendar" && <CalendarRow cardId={cardId} />}
        <CardBody cardId={cardId} />
      </div>
    </aside>
  );
}

/** 專注編輯畫面（設計圖 16）：整個視窗只有這張卡片 */
export function CardFocus({ cardId, backLabel }: { cardId: string; backLabel: string }) {
  const app = useApp();
  const { closeFocus } = app;
  useFocusKeys(closeFocus);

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
