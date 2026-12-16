// 卡片面板的「連線」：白板上用連線和這張卡片連在一起的東西（spec「卡片面板列出白板連線」，設計圖 25e、25g）
import { useMemo, useState } from "react";
import * as A from "../store/actions";
import type { Snapshot } from "../store/doc";
import type { BoxItem } from "../store/model";
import { useApp, useSnapshot } from "./app-state";
import { ContextMenu } from "./ContextMenu";
import { Icon, type IconName } from "./Icon";

const KIND: Record<BoxItem["type"], { icon: IconName; label: string }> = {
  card: { icon: "card", label: "卡片" },
  text: { icon: "text", label: "文字" },
  node: { icon: "mind", label: "節點" },
  section: { icon: "section", label: "區塊" },
  board: { icon: "board", label: "子白板" },
  doc: { icon: "doc", label: "文件" },
  image: { icon: "image", label: "圖片" },
  sketch: { icon: "sketch", label: "互動畫布" },
  database: { icon: "database", label: "資料庫" },
  table: { icon: "table", label: "表格" },
};

const DIR: Record<A.EdgeLink["dir"], { icon: IconName; tip: string }> = {
  out: { icon: "arrowR", tip: "連出去" },
  in: { icon: "arrowL", tip: "連進來" },
  none: { icon: "minus", tip: "沒有方向" },
};

const firstLine = (t: string) => t.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean) ?? "";

/** 對方的名字；沒有名字時是 null，畫成淡色的預設字 */
function nameOf(snap: Snapshot, l: A.EdgeLink): string | null {
  if (l.kind === "card") return snap.cards[l.id]?.name || null;
  const it = l.itemBoard ? snap.items[l.itemBoard]?.[l.id] : undefined;
  if (!it) return null;
  switch (it.type) {
    case "text":
    case "node":
      return firstLine(it.text) || null;
    case "section":
    case "database":
      return it.title || null;
    case "board":
      return snap.boards[it.boardId]?.title || null;
    case "doc":
      return snap.docs[it.docId]?.name || null;
    case "sketch":
      return it.name || null;
    case "image":
      return snap.media[it.media]?.name || null;
    default:
      return null;
  }
}

const fallback = (l: A.EdgeLink) => (l.kind === "card" ? "未命名卡片" : KIND[l.kind].label);

export function EdgeLinks({ cardId }: { cardId: string }) {
  const { store, openLink, openBoard, closeFocus, focusCard } = useApp();
  const snap = useSnapshot(store);
  const links = useMemo(() => A.edgeLinksOf(store, cardId), [store, snap, cardId]);
  const [menu, setMenu] = useState<{ x: number; y: number; link: A.EdgeLink } | null>(null);
  if (!links.length) return null;
  const boardName = (id: string) => snap.boards[id]?.title || "未命名白板";
  const go = (boardId: string, itemId: string) => {
    if (focusCard) closeFocus();
    openBoard(boardId, { focusItem: itemId });
  };
  const boardsText = (ids: string[]) =>
    ids.length > 2 ? `${ids.slice(0, 2).map(boardName).join("、")} 等 ${ids.length} 個白板` : ids.map(boardName).join("、");
  return (
    <section className="backlinks edge-links">
      <h4>
        連線<span>{links.length}</span>
      </h4>
      {links.map((l) => {
        const name = nameOf(snap, l);
        const where = l.kind === "card" ? boardsText(l.boards) : `${KIND[l.kind].label} ・ ${boardName(l.boards[0])}`;
        return (
          <div key={l.key} className="el-row">
            <button
              className="el-main"
              onClick={() => (l.kind === "card" ? openLink(l.id) : go(l.itemBoard!, l.id))}
            >
              <span className="el-dir" title={DIR[l.dir].tip}>
                <Icon name={DIR[l.dir].icon} size={14} />
              </span>
              <Icon name={KIND[l.kind].icon} size={16} />
              <span className={`bl-name${name ? "" : " el-empty"}`}>{name ?? fallback(l)}</span>
              <span className="bl-text">{l.label ? `${l.label} ・ ${where}` : where}</span>
            </button>
            <button
              className="el-jump"
              onClick={(e) => {
                if (l.boards.length === 1) return go(l.boards[0], l.edgeIds[0]);
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.right, y: r.bottom + 4, link: l });
              }}
            >
              <Icon name="board" size={14} />
              在白板上看
            </button>
          </div>
        );
      })}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          alignRight
          items={menu.link.boards.map((b, i) => ({ label: boardName(b), icon: "board" as const, onSelect: () => go(b, menu.link.edgeIds[i]) }))}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  );
}
