import { createPortal } from "react-dom";
import type { Card } from "../desk/board";
import { CloseIcon } from "../editor/icons";
import { CardLibrary, type CardPicks } from "./CardLibrary";
import type { Docs } from "./useJournals";

export type { CardPicks };

/**
 * 白板上按 J（或工具列的按鈕）打開的對話框：就是 Card Library 的挑選模式（`CardLibrary` 的 `pick`），
 * 外觀、搜尋、篩選、排序都和 Card Library 一樣；點卡片勾選（可以跨好幾天），Add 放進這張白板。
 */
export function CardsDialog(props: {
  boards: Docs;
  pages: Docs;
  journals: Docs;
  now: string;
  /** 不列出的日子（日記的白板自己那天） */
  exclude?: string;
  /** 這張卡片已經在這張白板上了 */
  onBoard: (date: string, card: Card) => boolean;
  onAdd: (picks: CardPicks) => void;
  onClose: () => void;
}) {
  return createPortal(
    <div
      className="modal-backdrop cards-dialog-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
      // portal 裡的事件照 React 元件樹冒泡：不要讓白板收到（貼上、雙擊、拖曳、右鍵、按鍵）
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onWheel={stop}
      onCopy={stop}
      onCut={stop}
      onPaste={stop}
      onDragOver={stop}
      onDrop={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        // 先關篩選的下拉選單、字預測，再按一次才關對話框
        if (e.key === "Escape" && !e.defaultPrevented && !e.currentTarget.querySelector(".cl-pop")) props.onClose();
      }}
    >
      <div className="modal cards-dialog" role="dialog" aria-modal="true" aria-label="Add journal cards">
        <div className="modal-head">
          <span className="modal-title">Add journal cards</span>
          <button className="icon-btn" onClick={props.onClose} title="Close (Esc)">
            <CloseIcon />
          </button>
        </div>
        <CardLibrary
          boards={props.boards}
          pages={props.pages}
          journals={props.journals}
          now={props.now}
          pick={{ exclude: props.exclude, onBoard: props.onBoard, onAdd: props.onAdd, onClose: props.onClose }}
        />
      </div>
    </div>,
    document.body,
  );
}

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
