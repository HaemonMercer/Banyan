import { useCallback, useEffect, useMemo, useRef } from "react";
import { Whiteboard } from "../desk/Whiteboard";
import { parseBoard, removeItems, serializeBoard, type CardRef } from "../desk/board";
import { dayBoardContent } from "../journal/dayBoards";
import { toast } from "../ui/dialogs";
import type { Docs } from "../journal/useJournals";
import type { Item } from "./model";
import { fileSections, filedSections, itemBoardContent, itemBoardName, parseItemBoard, removedSources, restoreCards, type DaySource } from "./itemBoards";

/**
 * Drawer 條目的白板（文獻庫連按兩下條目，App 的畫面 `{ kind: "drawer", item }`）：就是日記的白板，沒有 Dock、Tasks。
 * 每天的白板上引用這個條目的文獻區段（`Section.cite`），裡面的卡片打開時一張一張自動放上來（`fileSections`，參照、不複製）。
 * 別處的卡片看起來和原本一模一樣，只有選取時才標出來自哪一天（`quietRefs`）。
 */
export function ItemBoardView(props: {
  id: string;
  /** 條目（找不到＝已經刪掉） */
  item: Item | undefined;
  boards: Docs;
  dayBoards: Docs;
  pages: Docs;
  journals: Docs;
  pageNames: string[];
  now: string;
  focus?: string;
  onOpen: (ref: CardRef) => void;
  onDeleteRef?: (ref: CardRef) => boolean | Promise<boolean>;
}) {
  const { id, boards, item } = props;
  const { update, modify, load } = boards;
  const has = !!boards.dates?.has(id);
  useEffect(() => {
    if (has) load(id);
  }, [has, id, load]);
  const stored = boards.dates === null ? undefined : has ? boards.contents[id] : (boards.contents[id] ?? "");
  const parsed = useMemo(() => (stored === undefined ? null : parseItemBoard(stored)), [stored]);
  const json = useMemo(() => (parsed ? serializeBoard(parsed.board) : undefined), [parsed]);

  // 每天白板上文獻區段裡新的卡片放上來（白板讀好、每天的白板也讀好才做，不然會漏掉或重複）
  const key = item?.key ?? "";
  const view = props.dayBoards.view;
  const filed = useMemo(() => (key && props.dayBoards.ready ? filedSections(view, key) : null), [key, props.dayBoards.ready, view]);
  // 參照的那天整個白板都沒了（清單讀好了、不在清單裡）：當成空白板，上面自動放的卡片才會拿掉
  const dayList = props.dayBoards.dates;
  useEffect(() => {
    if (!parsed || !filed) return;
    let days = view;
    for (const c of parsed.board.cards) {
      if (c.ref.kind === "daycard" && days[c.ref.date] === undefined && dayList && !dayList.has(c.ref.date)) days = { ...days, [c.ref.date]: "" };
    }
    const next = fileSections(parsed, filed, days);
    if (next) update(id, itemBoardContent(next.board, next.filed));
  }, [parsed, filed, view, dayList, id, update]);
  // 白板上參照的那幾天要讀進來（用到才下載時，索引只有摘要）
  const { load: loadDay, dates: dayDates } = props.dayBoards;
  useEffect(() => {
    if (!parsed) return;
    for (const c of parsed.board.cards) {
      if ((c.ref.kind === "daysection" || c.ref.kind === "daycard") && dayDates?.has(c.ref.date)) loadDay(c.ref.date);
    }
  }, [parsed, dayDates, loadDay]);

  // 白板改了：留著 filed（白板的 JSON 不知道它）。明確刪掉（`onDeleteCards`：Delete 鍵、垃圾桶、右鍵 Remove）自動放上來的卡片
  // ＝連那天白板上原本那張一起刪（`removedSources`），給 Undo；剪下、刪頁面時拿掉的卡片只拿掉參照。
  // 在這裡按 Ctrl＋Z 把卡片放回來，那天的也復原（每一次刪除都記著，`deletions`）。
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const daysRef = useRef(view);
  daysRef.current = view;
  const deletions = useRef<{ ids: Set<string>; undo: () => void; close?: () => void }[]>([]);
  /** 下一次 onWrite 是使用者明確刪卡片（Whiteboard 在 apply 之前呼叫 `onDeleteCards`） */
  const deleting = useRef(false);
  const onDeleteCards = useCallback(() => {
    deleting.current = true;
    // apply 是同步寫的；沒改到東西（沒有 onWrite）也不要留到下一次不相干的修改
    queueMicrotask(() => (deleting.current = false));
  }, []);
  const { modify: modifyDay } = props.dayBoards;
  const onWrite = useCallback(
    (j: string) => {
      const next = parseBoard(j);
      const cur = parseItemBoard(storedRef.current ?? "");
      const explicit = deleting.current;
      deleting.current = false;
      for (const d of deletions.current.filter((d) => next.cards.some((c) => d.ids.has(c.id)))) {
        deletions.current = deletions.current.filter((x) => x !== d);
        d.undo();
        d.close?.();
      }
      if (!explicit) return modify(id, (t) => itemBoardContent(j, parseItemBoard(t).filed));
      const { sources, drop } = removedSources(cur.board, next, cur.filed, daysRef.current);
      const dropped = new Set(drop);
      modify(id, (t) => itemBoardContent(j, parseItemBoard(t).filed.filter((k) => !dropped.has(k))));
      if (!sources.length) return;
      const restoreDays = deleteFromDays(modifyDay, sources);
      // 條目白板上拿掉的、對到那天原本那張的卡片
      const left = new Set(next.cards.map((c) => c.id));
      const removed = cur.board.cards.filter((c) => !left.has(c.id));
      const removedEdges = cur.board.edges.filter((e) => !left.has(e.from) || !left.has(e.to));
      const mark = { ids: new Set(removed.map((c) => c.id)), undo: restoreDays, close: undefined as (() => void) | undefined };
      deletions.current = [...deletions.current, mark];
      const n = sources.length;
      mark.close = toast({
        text: n === 1 ? "Deleted the card from its journal whiteboard too" : `Deleted ${n} cards from their journal whiteboards too`,
        action: {
          label: "Undo",
          run: () => {
            deletions.current = deletions.current.filter((x) => x !== mark);
            restoreDays();
            modify(id, (t) => {
              const ib = parseItemBoard(t);
              return itemBoardContent(restoreCards(ib.board, removed, removedEdges), [...new Set([...ib.filed, ...drop])]);
            });
          },
        },
      });
    },
    [modify, modifyDay, id],
  );

  if (!item) return <div className="journal-loading">This item isn't in your Drawer anymore.</div>;
  if (json === undefined) return <div className="journal-loading">Loading…</div>;
  return (
    <Whiteboard
      key={id}
      name={itemBoardName(id)}
      json={json}
      onWrite={onWrite}
      pages={props.pages}
      journals={props.journals}
      pageNames={props.pageNames}
      now={props.now}
      onOpen={props.onOpen}
      onDeleteRef={props.onDeleteRef}
      onDeleteCards={onDeleteCards}
      dayBoards={props.dayBoards}
      focus={props.focus}
      quietRefs
    />
  );
}

/** 刪掉那幾天白板上的卡片（連同連線）；回傳復原的函式（放回原本的卡片與連線，不蓋掉之後的其他修改） */
function deleteFromDays(modifyDay: Docs["modify"], sources: DaySource[]): () => void {
  const byDate = new Map<string, string[]>();
  for (const s of sources) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s.card]);
  const saved: { date: string; cards: ReturnType<typeof parseBoard>["cards"]; edges: ReturnType<typeof parseBoard>["edges"] }[] = [];
  for (const [date, ids] of byDate) {
    modifyDay(date, (t) => {
      const b = parseBoard(t || "{}");
      const set = new Set(ids);
      saved.push({ date, cards: b.cards.filter((c) => set.has(c.id)), edges: b.edges.filter((e) => set.has(e.from) || set.has(e.to)) });
      return dayBoardContent(serializeBoard(removeItems(b, ids)));
    });
  }
  return () => {
    for (const s of saved) modifyDay(s.date, (t) => dayBoardContent(serializeBoard(restoreCards(parseBoard(t || "{}"), s.cards, s.edges))));
  };
}

