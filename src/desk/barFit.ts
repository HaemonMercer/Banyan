import { useLayoutEffect } from "react";

/**
 * 樣式列放不下時一層一層精簡（`data-tight`）：0 藏起只是說明的 `bar-opt0`（Excel 選了什麼），1 再藏 `bar-opt1`，2 再藏 `bar-opt2`，3 再藏 `bar-opt3`（Excel 資料格式的設定，最後才藏）。
 * 精簡掉的設定都還在樣式列的面板（Styles、Layout、Cell、Text…）裡，面板本身不能藏。Excel 的 `CellStyleBar` 也用。
 *
 * 寬度只量樣式列自己的項目（`barWidth`），不用 scrollWidth：打開的選單、面板（`.mmb-pop`，絕對定位）超出樣式列時
 * scrollWidth 會變大，樣式列就跟著精簡、按鈕移位，剛放好的選單跑到文件區外面被裁掉。選單裡的變動也不重新量。
 */
export function useBarFit(bar: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const el = bar.current;
    const host = el?.parentElement;
    if (!el || !host) return;
    const fit = () => {
      for (const level of ["", "0", "1", "2", "3"]) {
        if (level) el.dataset.tight = level;
        else delete el.dataset.tight;
        if (barWidth(el) <= host.clientWidth - 24) return;
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    // 內容換了（例如從紙張換成文字）也重新量；只是選單裡面變了不算
    const mo = new MutationObserver((records) => {
      if (records.every((r) => inPopover(r.target))) return;
      fit();
    });
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [bar]);
}

const inPopover = (n: Node) => !!(n instanceof Element ? n : n.parentElement)?.closest(".mmb-pop");

/** 樣式列需要的寬度：看得到的項目寬度＋間距＋左右內距與框線（不含絕對定位的選單） */
export function barWidth(el: HTMLElement): number {
  const cs = getComputedStyle(el);
  const kids = [...el.children].filter((k): k is HTMLElement => k instanceof HTMLElement && getComputedStyle(k).display !== "none" && getComputedStyle(k).position !== "absolute");
  const gap = parseFloat(cs.columnGap) || 0;
  const edge = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce((a, k) => a + (parseFloat(cs[k as "paddingLeft"]) || 0), 0);
  const items = kids.reduce((a, k) => a + k.getBoundingClientRect().width + (parseFloat(getComputedStyle(k).marginLeft) || 0) + (parseFloat(getComputedStyle(k).marginRight) || 0), 0);
  return items + gap * Math.max(0, kids.length - 1) + edge;
}
