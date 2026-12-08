/**
 * 進階表格（HTML 表格）的公式：借用 Excel 的公式引擎（`src/sheet/formula.ts`、`calc.ts`），
 * 規則、函式、錯誤碼都和 Excel 文件一樣。Markdown 表格（簡單表格）沒有公式，`=` 開頭只是文字。
 *
 * - 參照照編輯時欄名列、列號欄的 A1（第一列是 1，標題列也算），只能參照同一個表格。
 * - 存檔時公式寫在 `data-f`、格子裡寫算好的值（`table.ts` 的 `tableHtml`），
 *   所以其他 CommonMark 渲染器、匯出 Word 看到的是值；Banyan 讀回來時拿 `data-f`。
 */
import { Calc, isFormula, show } from "../sheet/calc";
import { mapRefs, type Ref } from "../sheet/formula";
import { key, newTable, shiftFormula, type Cell, type Workbook } from "../sheet/model";

export { isFormula };

/** 每一格顯示的文字：公式格是算好的值（錯誤是 `#DIV/0!` 這類），其他格是 null（照原本的文字） */
export function tableValues(rows: string[][], header: boolean): (string | null)[][] {
  if (!rows.some((r) => r.some(isFormula))) return rows.map((r) => r.map(() => null));
  const nr = rows.length;
  const nc = Math.max(1, ...rows.map((r) => r.length));
  const t = newTable("Table 1", 0, 0, nr, nc, header ? 1 : 0, 0);
  const cells: Record<string, Cell> = {};
  rows.forEach((row, r) => row.forEach((v, c) => v && (cells[key(r, c)] = { v })));
  t.cells = cells;
  const wb: Workbook = { sheets: [{ id: "s", name: "Sheet 1", tables: [t], charts: [] }] };
  const calc = new Calc(wb);
  return rows.map((row, r) => row.map((v, c) => (isFormula(v) ? show(calc.value(t.id, r, c)).text : null)));
}

/** 複製、填滿：公式的相對參照位移 dr 列、dc 欄（`$` 的不動）；不是公式原樣回傳 */
export function shiftCell(v: string, dr: number, dc: number): string {
  return isFormula(v) ? "=" + shiftFormula(v.slice(1), dr, dc) : v;
}

/**
 * 插入（n > 0，在 at 之前）或刪除（n < 0，刪 [at, at−n)）列或欄之後，改寫所有公式的參照：
 * 後面的往後（前）移，指向被刪的格子變成 #REF!，範圍跟著縮小（和 Excel 文件的 `shiftRefs` 一樣）。
 */
export function shiftLines(rows: string[][], axis: "row" | "col", at: number, n: number): string[][] {
  if (!n || !rows.some((r) => r.some(isFormula))) return rows;
  const pick = (r: Ref) => (axis === "row" ? r.row : r.col);
  const put = (r: Ref, i: number): Ref => (axis === "row" ? { ...r, row: i } : { ...r, col: i });
  const move = (i: number): number | null => (n > 0 ? (i >= at ? i + n : i) : i < at ? i : i < at - n ? null : i + n);
  const fix = (src: string) =>
    "=" +
    mapRefs(
      src.slice(1),
      (ref) => {
        // 別的表格的參照不是這個表格的格子
        if (ref.table || ref.sheet) return null;
        const i = pick(ref);
        if (i === null) return null;
        const j = move(i);
        return j === null ? "#REF!" : j === i ? null : put(ref, j);
      },
      (a, b) => {
        if (a.table || a.sheet) return null;
        const ia = pick(a);
        const ib = pick(b);
        if (ia === null || ib === null) return null;
        let ja: number, jb: number;
        if (n > 0) {
          ja = ia >= at ? ia + n : ia;
          jb = ib >= at ? ib + n : ib;
        } else {
          const end = at - n;
          ja = ia < at ? ia : ia < end ? at : ia + n;
          jb = ib < at ? ib : ib < end ? at - 1 : ib + n;
          if (jb < ja) return "#REF!";
        }
        return ja === ia && jb === ib ? null : [put(a, ja), put(b, jb)];
      },
    );
  return rows.map((row) => row.map((v) => (isFormula(v) ? fix(v) : v)));
}
