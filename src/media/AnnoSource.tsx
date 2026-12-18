// 標註卡片的來源列與原文區塊（spec「標註就是卡片」，設計圖 104h、104i）。
// 卡片面板：「標註」標籤、名字、來源列（點了回到檔案的那一則）、@ 文獻、原文區塊或截圖。
// 卡片庫、白板上的卡片：名字與一行灰色的來源。原文不放在卡片內文裡，所以這些地方另外畫。
import type { Card, CardAnno } from "../store/model";
import { annoPlace, refsWith } from "../store/annotations";
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon } from "../ui/Icon";
import { MediaImage } from "./MediaImage";
import { openPdfReader } from "./readerNav";
import "./annotate.css";

type AnnoCard = Card & { anno: CardAnno };
export const isAnnoCard = (c: Card | undefined): c is AnnoCard => !!c?.anno;

/** 「📄 Sirois 2013.pdf・第 3 頁」 */
export function useSourceLabel(a: CardAnno, full = true): string {
  const { store } = useApp();
  const m = useSnapshot(store).media[a.media];
  const name = m ? (full && m.kind === "pdf" && !/\.pdf$/i.test(m.name) ? `${m.name}.pdf` : m.name) : "已刪除的檔案";
  return `${name}・${annoPlace(a)}`;
}

const openSource = (card: AnnoCard) => (e: React.MouseEvent) => {
  e.stopPropagation();
  openPdfReader(card.anno.media, card.id);
};

/** 卡片面板最上面（設計圖 104h 右） */
export function AnnoHead({ card }: { card: AnnoCard }) {
  const { store, openLink } = useApp();
  const snap = useSnapshot(store);
  const a = card.anno;
  const label = useSourceLabel(a);
  const refs = refsWith(store, a.media);
  return (
    <div className={`anno-head anno-scope c-${a.color}`}>
      <span className="anno-head-tag">
        <Icon name="pencil" size={12} />
        標註
      </span>
      {!a.named && <div className="anno-head-name">{card.name}</div>}
      <div className="anno-head-src">
        <span className="anno-head-bar" />
        <button className="anno-src-chip" onClick={openSource(card)} title="打開檔案，跳到這則標註">
          <Icon name="filePdf" size={13} />
          {label}
        </button>
        {refs.map((r) => (
          <button key={r} className="anno-ref-chip" onClick={() => openLink(r)}>
            @{snap.cards[r]?.name || "未命名文獻"}
          </button>
        ))}
      </div>
      {a.kind === "area" && a.shot ? (
        <div className="anno-head-shot">
          <MediaImage id={a.shot} />
        </div>
      ) : (
        a.quote && <blockquote className="anno-head-quote">{a.quote}</blockquote>
      )}
    </div>
  );
}

/** 卡片庫、白板上：名字下面一行灰色的來源（設計圖 104i）；withName 時也畫名字 */
export function AnnoLine({ card, withName = false }: { card: AnnoCard; withName?: boolean }) {
  const a = card.anno;
  const label = useSourceLabel(a, false);
  return (
    <div className={`anno-line anno-scope c-${a.color}`}>
      {withName && !a.named && <div className="anno-line-name">{card.name}</div>}
      <button className="anno-line-src" onClick={openSource(card)} onPointerDown={(e) => e.stopPropagation()} title="打開檔案，跳到這則標註">
        <Icon name="filePdf" size={12} />
        {label}
      </button>
      {a.kind === "area" && a.shot && (
        <div className="anno-line-shot">
          <MediaImage id={a.shot} thumb />
        </div>
      )}
    </div>
  );
}
