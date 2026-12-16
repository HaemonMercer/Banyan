// 專注編輯畫面共用的按鍵：先攔下，不讓底下的畫布收到（例如 Delete 刪掉選取的物件）；Esc 先離開打字區，再按才返回。
import { useEffect } from "react";

const editable = (t: HTMLElement) => t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable;

export function useFocusKeys(close: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && ["z", "y"].includes(e.key.toLowerCase())) return; // 復原交給 App
      // 對話框、選模板的視窗開著：交給它們
      if (document.querySelector(".dialog-mask")) return;
      // 打字的地方要自己收到按鍵（編輯器的快捷鍵、斜線選單）；畫布本來就不處理打字區的按鍵
      if (editable(e.target as HTMLElement)) return;
      e.stopPropagation();
      if (e.key === "Escape") close();
    };
    // Esc 離開打字區（斜線選單開著時，編輯器會自己攔下 Esc）
    const onEsc = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "Escape" && editable(t)) t.blur();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", onEsc);
    };
  }, [close]);
}
