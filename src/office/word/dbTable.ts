// 資料庫 → Word 的表格（Design/office-spec.md「資料庫放進 Word 和 PowerPoint」）：
// 傳統的表格樣式，標題列每頁重複，分組是合併的一列，計算是合計列。
import type { Node as PMNode } from "@tiptap/pm/model";
import type { DbCell, DbTable } from "../dbTable";
import { el } from "../xml";
import type { WordFile } from "./file";
import { bodyW, type PageSetup } from "./schema";
import { changePara, changeRun } from "./styles";
import { withTr } from "./tableEdit";
import { dbTablePr } from "./tableStyle";
import { LINK_RUN } from "./blocks";

/** 欄寬：照內容分，加起來是內文寬度；每欄至少放得下兩個字 */
export function colWidths(t: DbTable, total: number): number[] {
  const min = 2.5;
  const want = t.widths.map((w) => Math.max(min, w) + 1.2);
  const sum = want.reduce((a, b) => a + b, 0);
  const ws = want.map((w) => Math.floor((w / sum) * total));
  ws[0] += total - ws.reduce((a, b) => a + b, 0);
  return ws;
}

export async function wordTable(f: WordFile, doc: PMNode, t: DbTable, page: PageSetup): Promise<PMNode> {
  const { nodes, marks } = f.schema;
  const { styles } = f.look;
  const n = t.head.length;
  const ws = colWidths(t, bodyW(page));
  const right = changePara(styles, null, { align: "right" });
  const bold = changeRun(styles, null, { b: true });
  const links = new Map<string, string>();
  for (const r of t.rows) if (r.kind === "row") for (const c of r.cells) if (c.href && !links.has(c.href)) links.set(c.href, await f.pkg.addRel(f.pkg.main, "hyperlink", c.href, true));
  const para = (c: DbCell, i: number, b = false) => {
    const all = [];
    if (c.href) all.push(marks.link.create({ href: c.href, open: JSON.stringify({ "r:id": links.get(c.href) }) }), marks.r.create({ rpr: changeRun(styles, null, LINK_RUN) }));
    else if (b) all.push(marks.r.create({ rpr: bold }));
    return nodes.paragraph.create({ ppr: t.right[i] ? right : null }, c.text ? f.schema.text(c.text, all) : undefined);
  };
  const cell = (c: DbCell, i: number, b = false) => nodes.table_cell.create({ colwidth: [ws[i]] }, para(c, i, b));
  const head = nodes.table_row.create({ pr: withTr("", "w:tblHeader", el("w:tblHeader")) }, t.head.map((h, i) => cell({ text: h }, i)));
  const rows = t.rows.map((r) =>
    r.kind === "group"
      ? nodes.table_row.create(null, nodes.table_cell.create({ colspan: n, colwidth: ws }, para({ text: r.text }, 0, true)))
      : nodes.table_row.create(null, r.cells.map((c, i) => cell(c, i))),
  );
  const foot = t.rows[rows.length - 1]?.kind === "total";
  return nodes.table.create({ pr: dbTablePr(f, doc, foot) }, [head, ...rows]);
}
