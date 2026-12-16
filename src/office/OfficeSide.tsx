// 白板的右欄換成註解：位置留在這裡，內容由那一份 Word 自己畫進來。
import { useEffect, useRef } from "react";
import { useApp, useSnapshot } from "../ui/app-state";
import { openSide, setSlot, useSide } from "./ui";

export function OfficeSide() {
  const { store, boardId, openCard, libOpen } = useApp();
  const it = useSnapshot(store).items[boardId]?.[useSide().id ?? ""];
  const ok = it?.type === "image" && it.collapsed === false;
  useEffect(() => {
    if (!ok) openSide(null);
  }, [ok]);
  // 打開卡片、卡片庫：換回原本的右欄
  const was = useRef({ openCard, libOpen });
  useEffect(() => {
    const w = was.current;
    was.current = { openCard, libOpen };
    if ((openCard && openCard !== w.openCard) || (libOpen && !w.libOpen)) openSide(null);
  }, [openCard, libOpen]);
  return <div className="lib-col of-side" ref={setSlot} />;
}
