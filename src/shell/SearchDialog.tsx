import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SearchIcon } from "../editor/icons";
import { localSearch, mergeHits, vaultHit, type SearchHit, type SearchSources, type SearchTarget } from "./search";

/**
 * 搜尋（Alt＋F，參考 Notion 的 Search）：打字就找名稱與內容，↑↓ 選、Enter 打開、Esc 關閉。
 * 登入 Vault 時（`vault` 有給）另外問 Vault 的全文搜尋，沒下載的文件也找得到。
 */
export function SearchDialog(props: {
  sources: SearchSources;
  vault?: (q: string) => Promise<{ kind: string; id: string; snippet: string }[]>;
  onOpen: (t: SearchTarget) => void;
  onClose: () => void;
}) {
  const { sources, vault, onOpen, onClose } = props;
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<SearchHit[]>([]);
  const [waiting, setWaiting] = useState(false);
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const local = useMemo(() => localSearch(query, sources), [query, sources]);
  const hits = useMemo(() => mergeHits(local, remote), [local, remote]);

  // Vault 的全文搜尋：停止打字一下下才問
  useEffect(() => {
    setRemote([]);
    if (!vault || !query.trim()) return setWaiting(false);
    setWaiting(true);
    let live = true;
    const t = setTimeout(() => {
      void vault(query).then((list) => {
        if (!live) return;
        setRemote(list.flatMap((h) => vaultHit(h, sources.dayTitle) ?? []));
        setWaiting(false);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, vault, sources.dayTitle]);

  useEffect(() => setSel(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const open = (h: SearchHit | undefined) => {
    if (!h) return;
    onClose();
    onOpen(h.target);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((i) => Math.min(hits.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      open(hits[sel]);
    }
  };

  return createPortal(
    <div className="modal-backdrop search-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal search-dialog" role="dialog" aria-modal="true" aria-label="Search">
        <div className="search-field">
          <SearchIcon className="search-icon" />
          <input
            autoFocus
            value={query}
            placeholder="Search pages, journals and Desk"
            spellCheck={false}
            data-no-assist
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            aria-controls="search-results"
          />
        </div>
        <div className="search-results" id="search-results" ref={listRef} role="listbox">
          {hits.map((h, i) => (
            <button
              key={h.key}
              data-i={i}
              role="option"
              aria-selected={i === sel}
              className={`search-hit${i === sel ? " sel" : ""}`}
              onMouseMove={() => setSel(i)}
              onClick={() => open(h)}
            >
              <span className="search-kind">{kindLabel(h.target)}</span>
              <span className="search-text">
                <span className="search-title">{h.title}</span>
                {h.snippet && <Highlight text={h.snippet} query={query} />}
              </span>
            </button>
          ))}
          {query.trim() && !hits.length && <p className="search-empty">{waiting ? "Searching…" : "No results"}</p>}
          {query.trim() && hits.length > 0 && waiting && <p className="search-more">Searching your Vault…</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

const kindLabel = (t: SearchTarget) =>
  ({ page: "Page", day: "Journal", dayboard: "Whiteboard", file: "Desk", doc: "Doc" })[t.kind];

/** 摘要裡標出查詢的字 */
function Highlight(props: { text: string; query: string }) {
  const q = props.query.trim().toLowerCase();
  const i = q ? props.text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return <span className="search-snippet">{props.text}</span>;
  return (
    <span className="search-snippet">
      {props.text.slice(0, i)}
      <mark>{props.text.slice(i, i + q.length)}</mark>
      {props.text.slice(i + q.length)}
    </span>
  );
}
