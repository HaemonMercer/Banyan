// 卡片的內容 ↔ Word 的段落（Design/office-spec.md「和白板上的東西結合」）。用檔案自己的樣式，不留下 Banyan 的標記。
import type { JSONContent } from "@tiptap/core";
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import type { Picture } from "../use";
import { plain, type WordFile } from "./file";
import { bodyH, bodyW, rprOf, type PageSetup } from "./schema";
import { changePara, changeRun, CODE_BG, type RunChange } from "./styles";
import { boxOf, CODE_RUN, doneRun, isCode, isRule, LINK_RUN, listOf, MONO, quoteId, todoInd, todoLevel } from "./blocks";

export interface CardEnv {
  /** 媒體庫的圖片；拿不到是 null */
  picture(id: string): Promise<Picture | null>;
  cardName(id: string): string;
  mediaName(id: string): string;
}
const indent = (twips: number) => `<w:pPr><w:ind w:left="${twips}"/></w:pPr>`;

/** 卡片的區塊 → 段落 */
export async function toWord(f: WordFile, blocks: JSONContent[], page: PageSetup, env: CardEnv): Promise<PMNode[]> {
  const { nodes, marks } = f.schema;
  const { styles } = f.look;
  const out: PMNode[] = [];
  const quote = quoteId(styles);

  const picture = async (p: Picture): Promise<PMNode> => {
    const k = Math.min(1, bodyW(page) / p.w, bodyH(page) / p.h);
    return f.image(p.blob, Math.max(1, Math.round(p.w * k)), Math.max(1, Math.round(p.h * k)));
  };
  const inline = async (list: JSONContent[] | undefined, base: RunChange = {}): Promise<PMNode[]> => {
    const row: PMNode[] = [];
    for (const n of list ?? []) {
      const c: RunChange = { ...base };
      const own: Mark[] = [];
      for (const m of n.marks ?? []) {
        if (m.type === "bold") c.b = true;
        else if (m.type === "italic") c.i = true;
        else if (m.type === "underline") c.u = true;
        else if (m.type === "strike") c.strike = true;
        else if (m.type === "code") Object.assign(c, CODE_RUN);
        else if (m.type === "link" && /^(https?|mailto):/i.test((m.attrs?.href as string) ?? "")) {
          const href = m.attrs!.href as string;
          own.push(marks.link.create({ href, open: JSON.stringify({ "r:id": await f.pkg.addRel(f.pkg.main, "hyperlink", href, true) }) }));
          Object.assign(c, LINK_RUN);
        }
      }
      const rpr = Object.keys(c).length ? changeRun(styles, null, c) : null;
      const all = rpr ? [...own, marks.r.create({ rpr })] : own;
      if (n.type === "hardBreak") row.push(nodes.br.create(null, undefined, all));
      else {
        const text = n.type === "cardLink" ? env.cardName((n.attrs?.id as string) ?? "") : (n.text ?? "");
        if (text) row.push(f.schema.text(text, all));
      }
    }
    return row;
  };
  const para = (ppr: string | null, kids: PMNode[]) => void out.push(nodes.paragraph.create({ ppr }, kids));

  const list = async (n: JSONContent, lvl: number, above: { kind: string; id: string } | null) => {
    const kind = n.type === "orderedList" ? "number" : "bullet";
    const id = n.type === "taskList" ? "" : above?.kind === kind ? above.id : f.numbering.create(kind === "bullet", (n.attrs?.start as number) ?? 1);
    for (const item of n.content ?? []) {
      let first = true;
      for (const b of item.content ?? []) {
        if (b.type?.endsWith("List")) await list(b, Math.min(8, lvl + 1), id ? { kind, id } : null);
        else if (b.type === "paragraph" && first) {
          const done = !id && !!item.attrs?.checked;
          const kids = await inline(b.content, done ? doneRun(styles, null, true) : {});
          if (id) para(changePara(styles, null, { num: { id, lvl } }), kids);
          else para(changePara(styles, null, { ind: todoInd(lvl) }), [f.schema.text(done ? "☑ " : "☐ "), ...kids]);
        } else await block(b, indent(480 * (lvl + 1)));
        first = false;
      }
    }
  };
  const block = async (b: JSONContent, ppr: string | null = null): Promise<void> => {
    switch (b.type) {
      case "heading": {
        const n = (b.attrs?.level as number) ?? 1;
        const id = styles.headingId(n);
        // 檔案裡沒有這一級標題的樣式：用粗體代替
        return id ? para(changePara(styles, null, { style: id }), await inline(b.content)) : para(ppr, await inline(b.content, { b: true }));
      }
      case "bulletList":
      case "orderedList":
      case "taskList":
        return list(b, 0, null);
      case "blockquote":
        for (const k of b.content ?? []) await block(k, quote ? changePara(styles, null, { style: quote }) : indent(480));
        return;
      case "codeBlock": {
        const r = [marks.r.create({ rpr: changeRun(styles, null, { font: MONO })! })];
        const kids = (b.content ?? []).map((t) => t.text ?? "").join("").split("\n").flatMap((t, i) => [...(i ? [nodes.br.create(null, undefined, r)] : []), ...(t ? [f.schema.text(t, r)] : [])]);
        return para(changePara(styles, null, { code: true }), kids);
      }
      case "horizontalRule":
        return para(changePara(styles, null, { rule: true }), []);
      case "image": {
        const id = (b.attrs?.media as string) ?? "";
        const p = await env.picture(id);
        const name = env.mediaName(id);
        if (p) para(ppr, [await picture(p)]);
        else if (name) para(ppr, [f.schema.text(name)]);
        return;
      }
      default:
        para(ppr, await inline(b.content));
    }
  };
  for (const b of blocks) await block(b);
  return out;
}

/** 圖片自己一段 */
export async function pictureParagraph(f: WordFile, p: Picture, page: PageSetup): Promise<PMNode> {
  const k = Math.min(1, bodyW(page) / p.w, bodyH(page) / p.h);
  return f.schema.nodes.paragraph.create(null, await f.image(p.blob, Math.max(1, Math.round(p.w * k)), Math.max(1, Math.round(p.h * k))));
}

/** Word 的一個段落或表格 → 卡片的區塊；addPicture 把圖片放進媒體庫，回傳 id */
export async function fromWord(f: WordFile, n: PMNode, addPicture: (b: Blob) => Promise<string | null>): Promise<JSONContent[]> {
  const blobs = new Map<PMNode, string>();
  const jobs: Promise<void>[] = [];
  n.descendants((k) => {
    const url = k.type.name === "image" ? f.look.urls.get(k.attrs.rid as string) : undefined;
    if (url) jobs.push(fetch(url).then((r) => r.blob()).then(addPicture).then((id) => void (id && blobs.set(k, id))).catch(() => {}));
  });
  await Promise.all(jobs);
  return blocksOf(f, n, blobs);
}

/** blobs：圖片 → 媒體庫的 id；不在裡面的圖片略過 */
function blocksOf(f: WordFile, n: PMNode, blobs: Map<PMNode, string> = new Map()): JSONContent[] {
  const { styles } = f.look;
  const paragraph = (p: PMNode): JSONContent[] => {
    const pics: JSONContent[] = [];
    const kids: JSONContent[] = [];
    const level = styles.heading(p.attrs.ppr);
    const box = boxOf(p);
    const code = isCode(styles, p);
    if (isRule(styles, p)) return [{ type: "horizontalRule" }];
    p.forEach((k, at) => {
      const media = blobs.get(k);
      if (media) return void pics.push({ type: "image", attrs: { media } });
      if (k.type.name === "br") return void (k.attrs.kind || kids.push({ type: "hardBreak" }));
      if (k.marks.some((m) => m.type.name === "del")) return; // 修訂裡刪掉的字
      if (k.type.name === "raw" && (k.attrs.kind === "note" || String(k.attrs.kind).startsWith("instr"))) return;
      let text = k.type.name === "tab" ? "\t" : k.type.name === "raw" ? (k.attrs.text as string) : (k.text ?? "");
      if (box && at <= box.at + 1) text = at === box.at ? text.slice(2) : at + k.nodeSize > box.at + 1 ? text.slice(box.at + 2 - at) : "";
      if (!text) return;
      if (code) return void kids.push({ type: "text", text });
      const r = styles.runOf(rprOf(k.marks) ?? "");
      const href = k.marks.find((m) => m.type.name === "link")?.attrs.href as string | undefined;
      const link = !!href && /^(https?|mailto):/i.test(href);
      const marks = [...(r.b ? [{ type: "bold" }] : []), ...(r.i ? [{ type: "italic" }] : []), ...(r.u && !link ? [{ type: "underline" }] : []), ...(r.strike && !box?.done ? [{ type: "strike" }] : []), ...(r.latin === MONO && r.hl?.toUpperCase() === CODE_BG ? [{ type: "code" }] : []), ...(link ? [{ type: "link", attrs: { href } }] : [])];
      kids.push({ type: "text", text, ...(marks.length && { marks }) });
    });
    if (code) {
      const text = kids.map((k) => (k.type === "hardBreak" ? "\n" : k.text)).join("");
      return [{ type: "codeBlock", ...(text && { content: [{ type: "text", text }] }) }, ...pics];
    }
    if (!kids.length && pics.length && !box) return pics;
    const content = kids.length ? { content: kids } : {};
    if (level) return [{ type: "heading", attrs: { level: Math.min(3, level) }, ...content }, ...pics];
    if (box) return [{ type: "taskList", content: [{ type: "taskItem", attrs: { checked: box.done }, content: [{ type: "paragraph", ...content }] }] }, ...pics];
    const { p: pr } = styles.paraOf(p.attrs.ppr);
    const body: JSONContent = { type: "paragraph", ...content };
    if (pr.num && pr.num !== "0" && f.numbering.level(pr.num, pr.lvl)) return [{ type: f.numbering.isBullet(pr.num, pr.lvl) ? "bulletList" : "orderedList", content: [{ type: "listItem", content: [body] }] }, ...pics];
    if (/quote|引文/i.test(styles.list.get(pr.style ?? "")?.name ?? "")) return [{ type: "blockquote", content: [body] }, ...pics];
    return [body, ...pics];
  };
  if (n.type.name === "paragraph") return paragraph(n);
  // 卡片裡沒有表格：一列一段，格子用「｜」隔開
  const rows: JSONContent[] = [];
  n.descendants((k) => {
    if (k.type.name !== "table_row") return true;
    const cells: string[] = [];
    k.forEach((c) => cells.push(plain(c).replace(/\s+/g, " ").trim()));
    rows.push({ type: "paragraph", content: cells.some(Boolean) ? [{ type: "text", text: cells.join(" ｜ ") }] : [] });
    return false;
  });
  if (rows.length) return rows;
  const text = n.textContent.trim();
  return text ? [{ type: "paragraph", content: [{ type: "text", text }] }] : [];
}

/** 好幾段接起來：同一種清單合成一個，裡面的層級照縮排 */
export function nested(f: WordFile, list: PMNode[]): JSONContent[] {
  const { styles } = f.look;
  const out: JSONContent[] = [];
  for (const n of list) {
    const blocks = blocksOf(f, n);
    const [first] = blocks;
    if (!first?.type?.endsWith("List")) {
      out.push(...blocks);
      continue;
    }
    const { p } = styles.paraOf(n.attrs.ppr);
    const isNum = !!listOf(f, n.attrs.ppr);
    let into = out;
    for (let k = isNum ? (p.lvl ?? 0) : todoLevel(styles, n); k > 0; k--) {
      const last = into[into.length - 1];
      if (!last?.type?.endsWith("List")) break;
      into = last.content![last.content!.length - 1].content!;
    }
    const last = into[into.length - 1];
    if (last?.type === first.type) last!.content!.push(...first.content!);
    else into.push(first.type === "orderedList" ? { ...first, attrs: { start: f.numbering.level(p.num, p.lvl)?.start ?? 1 } } : first);
    into.push(...blocks.slice(1));
  }
  return out;
}
