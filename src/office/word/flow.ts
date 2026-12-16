// 多欄的排法（Design/office-spec.md「多欄排版」）：內容先排成一長條，量出每一行在哪裡，再算每一頁每一欄放哪幾行。
// 這裡只有計算；量和移動在 pages.ts。

/** 不能再拆的一塊：一行字、表格的一列、整個區塊。top、bottom 是在長條上的位置 */
export interface Unit {
  top: number;
  bottom: number;
  /** 前面一定要換 */
  force?: "page" | "column";
  /** 要和下一塊在一起（標題） */
  keep?: boolean;
  /** 區塊自己的上距：換頁之後還留著 */
  mt: number;
  /** 區塊自己的下距 */
  mb?: number;
}
export interface Zone {
  from: number;
  to: number;
  n: number;
  /** 接在上一塊的同一頁 */
  cont: boolean;
}
export interface Slot {
  zone: number;
  page: number;
  col: number;
  /** 離內文上緣多少；第一塊就放在這裡 */
  y: number;
  from: number;
  to: number;
  h: number;
}

interface Filled {
  slots: Omit<Slot, "zone" | "page" | "y">[];
  /** 放到哪一塊為止 */
  next: number;
  h: number;
  /** 第一欄最上面留多少 */
  lead: number;
  /** 其他欄最上面留多少：和上一段的間距 */
  gap: number;
}

export function place(units: Unit[], zones: Zone[], H: number): { slots: Slot[]; pages: number } {
  const out: Slot[] = [];
  let page = 0;
  let y = 0;
  const turn = () => {
    page++;
    y = 0;
  };
  /** 把 from 之後的放進 n 欄、每欄高 h。must：整頁都給它了，放不下也要放一塊 */
  const fill = (from: number, z: Zone, h: number, lead: number, gap: number, must: boolean): Filled => {
    const slots: Filled["slots"] = [];
    let i = from;
    let tall = 0;
    for (let col = 0; col < z.n && i < z.to; col++) {
      if (i > from && units[i].force === "page") break;
      const start = i;
      const over = col ? Math.max(gap, units[i].force ? units[i].mt : 0) : lead;
      const base = units[start].top - over;
      while (i < z.to) {
        const u = units[i];
        if (i > start && u.force) break;
        if (u.bottom - base > h + 0.5 && (i > start || !must)) break;
        i++;
      }
      // 標題不要留在一欄的最下面
      if (i < z.to && !units[i].force) {
        let k = i;
        while (k > start && units[k - 1].keep) k--;
        if (k > start) i = k;
        else if (i > start && !must && col === 0) i = start;
      }
      if (i === start) break;
      const used = units[i - 1].bottom - base;
      slots.push({ col, from: start, to: i, h: used });
      tall = Math.max(tall, used);
    }
    return { slots, next: i, h: tall, lead, gap };
  };
  zones.forEach((z, zi) => {
    if (z.from >= z.to) return;
    const first = units[z.from];
    if (zi && (!z.cont || first.force === "page") && (y > 0 || out.length)) turn();
    let i = z.from;
    while (i < z.to) {
      const lead = i === z.from && y > 0 ? Math.max(0, units[i].top - units[i - 1].bottom) : (i === z.from && (!zi || !z.cont)) || units[i].force ? units[i].mt : 0;
      const gap = i === z.from && y > 0 ? Math.min(lead, units[i - 1].mb ?? 0) : 0;
      let f = fill(i, z, H - y, lead, gap, y === 0);
      if (!f.slots.length) {
        turn();
        continue;
      }
      // 下面接著別的排法：每一欄排得差不多高
      if (f.next === z.to && z.n > 1 && zones[zi + 1]?.cont) {
        let [lo, hi] = [0, H - y];
        while (hi - lo > 0.5) {
          const mid = (lo + hi) / 2;
          const t = fill(i, z, mid, lead, gap, false);
          if (t.next === z.to) hi = mid;
          else lo = mid;
        }
        const t = fill(i, z, hi, lead, gap, false);
        if (t.next === z.to) f = t;
      }
      const dy = (s: Filled["slots"][number]) => y + (s.col ? Math.max(f.gap, units[s.from].force ? units[s.from].mt : 0) : f.lead);
      for (const s of f.slots) out.push({ ...s, zone: zi, page, y: dy(s) });
      i = f.next;
      if (i < z.to) turn();
      else y += f.h;
    }
  });
  return { slots: out, pages: page + 1 };
}
