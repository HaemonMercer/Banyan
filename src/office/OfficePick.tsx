// 用 Office 工具點白板之後的選單：新的 Word、PowerPoint，或媒體庫裡現有的（設計圖 93）。
import { useState } from "react";
import { mediaHub } from "../media/hub";
import { officeKind } from "../store/media";
import type { Media } from "../store/model";
import { useApp, useSnapshot } from "../ui/app-state";
import { Icon } from "../ui/Icon";

export const OFFICE_NEW = [
  { kind: "word", mark: "W", label: "Word 文件", note: "A4 直式的空白文件" },
  { kind: "slides", mark: "P", label: "PowerPoint 簡報", note: "16:9，一張標題投影片" },
] as const;

/** 新增一份空白的，加進媒體庫 */
export async function newOffice(kind: "word" | "slides"): Promise<Media | null> {
  const blob = kind === "word" ? await (await import("./word/file")).blankWord() : await (await import("./slides/file")).blankSlides();
  const r = await mediaHub()?.add([{ blob, name: kind === "word" ? "未命名文件.docx" : "未命名簡報.pptx" }]);
  return r?.media[0] ?? null;
}

export function OfficePick({ onNew, onPick }: { onNew(kind: "word" | "slides"): void; onPick(m: Media): void }) {
  const { store } = useApp();
  const media = useSnapshot(store).media;
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const q = query.trim().toLowerCase();
  const all = Object.values(media).filter((m) => officeKind(m)).sort((a, b) => b.createdAt - a.createdAt);
  const list = all.filter((m) => m.name.toLowerCase().includes(q));
  const news = q ? [] : OFFICE_NEW;
  const picks = [...news.map((n) => () => onNew(n.kind)), ...list.map((m) => () => onPick(m))];
  return (
    <div
      className="db-pick"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") picks[at]?.();
        else if (e.key === "ArrowDown") setAt(Math.min(at + 1, picks.length - 1));
        else if (e.key === "ArrowUp") setAt(Math.max(at - 1, 0));
        else return;
        e.preventDefault();
      }}
    >
      {news.map((n, i) => (
        <button key={n.kind} className={`db-kind${at === i ? " active" : ""}`} onClick={() => onNew(n.kind)}>
          <span className={`of-mark big ${n.mark}`}>{n.mark}</span>
          <span className="db-kind-text">
            <b>{n.label}</b>
            <small>{n.note}</small>
          </span>
        </button>
      ))}
      {all.length > 0 ? (
        <>
          {!q && <div className="menu-sep" />}
          <label className="db-pick-search">
            <Icon name="search" size={16} />
            <input autoFocus value={query} placeholder="搜尋" onChange={(e) => (setQuery(e.target.value), setAt(0))} />
          </label>
          <div className="db-pick-list">
            {list.map((m, i) => (
              <button key={m.id} className={`of-pick-row${at === i + news.length ? " active" : ""}`} onClick={() => onPick(m)}>
                <span className={`of-mark ${officeKind(m) === "word" ? "W" : "P"}`}>{officeKind(m) === "word" ? "W" : "P"}</span>
                <span>{m.name}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <input className="db-pick-keys" autoFocus readOnly aria-label="選擇類型" />
      )}
    </div>
  );
}
