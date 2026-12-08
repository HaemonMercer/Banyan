/**
 * 父區塊自己設定它的子區塊之間的間距（使用者：「父物件 可以調整其子物件們之間的間距」）。
 *
 * 存在父區塊最後一行的行尾：`1. 項目 <!-- gap: 6pt -->`。HTML 註解在 CommonMark 是行內的原始 HTML，
 * 畫面、GitHub 都不顯示；跟著父區塊走（搬移、複製、縮排都不用另外處理）。
 * 清單項目沒有可以加屬性的容器，所以不能像區塊樣式一樣包一層。
 *
 * - 編輯時這段算區塊語法（`wysiwyg.ts` 的 `decompose` 放進 `Shape.suffix`），打字碰不到
 * - 按 Enter 切開時跟著「接著子區塊的那一段」（`ops.ts` 的 `splitBlock`：項目的子項目本來就歸新的那一項）
 * - 子區塊：清單項目裡的子項目與段落（往右一層的），或緊接在區塊後面的縮排區裡的區塊；
 *   第二個子區塊起上面空這段距離（`gapsAbove`，Editor 寫成列的 `data-gap`＋`--gap-above`）
 * - 父區塊只能調整它自己的子區塊之間，孫區塊之間歸子區塊自己設（使用者：「父物件只能調整其子物件之間的間距 不能編輯孫物件之間的間距」）
 */
import { childrenOf } from "./layout";
import type { ParsedDoc, TreeNode, Unit } from "./markdown";

/** 行尾的間距註解 */
const MARK = /[ \t]*<!--[ \t]*gap:[ \t]*(\d+(?:\.\d+)?)pt[ \t]*-->[ \t]*$/;
/** 最大的間距（pt） */
export const MAX_CHILD_GAP = 200;

const fmt = (n: number) => String(Math.round(n * 100) / 100);

/** 文字（最後一行的行尾）的間距；沒有是 undefined */
export function gapOf(text: string): number | undefined {
  const m = MARK.exec(text);
  return m ? Math.min(Number(m[1]), MAX_CHILD_GAP) : undefined;
}

/** 拿掉行尾的間距註解：剩下的文字與註解本身（沒有是空字串，前面的空白不算） */
export function splitGap(text: string): { bare: string; mark: string } {
  const m = MARK.exec(text);
  return m ? { bare: text.slice(0, m.index), mark: m[0].trim() } : { bare: text, mark: "" };
}

/** 行尾的間距註解連同前面的空白（編輯時當區塊語法的結尾）；沒有是空字串 */
export function gapTail(text: string): string {
  const m = MARK.exec(text);
  return m ? text.slice(m.index) : "";
}

/** 把間距註解接回文字後面（有文字就空一格；只有縮排、清單標記的照樣接在後面） */
export function joinGap(text: string, mark: string): string {
  if (!mark) return text;
  return text.trim() ? `${text.replace(/[ \t]+$/, "")} ${mark}` : text + mark;
}

/** 設定（或拿掉：undefined、0）文字行尾的間距 */
export function withGap(text: string, pt: number | undefined): string {
  const { bare } = splitGap(text);
  return pt ? joinGap(bare, `<!-- gap: ${fmt(Math.min(Math.max(pt, 0), MAX_CHILD_GAP))}pt -->`) : bare;
}

/** 區塊有沒有子區塊（清單項目裡的東西，或後面的縮排區） */
export function hasChildren(doc: ParsedDoc, u: Unit): boolean {
  return (!!u.list && u.list.group > u.end) || !!childrenOf(doc, u);
}

/** 父區塊的間距（看它最後一行） */
export const unitGap = (doc: ParsedDoc, u: Unit) => gapOf(doc.lines[u.end - 1] ?? "");

/** 父區塊設的間距改成 pt（undefined、0 是拿掉）：只改它的最後一行 */
export function setChildGap(source: string, u: Unit, pt: number | undefined): string {
  const lines = source.split("\n");
  const i = u.end - 1;
  if (i < 0 || i >= lines.length) return source;
  lines[i] = withGap(lines[i], pt);
  return lines.join("\n");
}

const firstUnit = (n: TreeNode): Unit | undefined => (n.type === "leaf" ? n.unit : n.children.map(firstUnit).find(Boolean));
const lastUnit = (n: TreeNode): Unit | undefined => (n.type === "leaf" ? n.unit : [...n.children].reverse().map(lastUnit).find(Boolean));

/** 每一列上面要空多少（pt）：父區塊設了間距的第二個子區塊起。鍵是列（區塊）的開頭行 */
export function gapsAbove(doc: ParsedDoc): Map<number, number> {
  const out = new Map<number, number>();
  // 清單項目：往右一層的子項目、段落
  for (const p of doc.units) {
    if (!p.list || p.list.group <= p.end) continue;
    const gap = unitGap(doc, p);
    if (!gap) continue;
    const level = (p.nest ?? 0) + 1;
    const kids = doc.blocks.filter((b) => b.start >= p.end && b.start < p.list!.group && (b.nest ?? 0) === level);
    for (const k of kids.slice(1)) out.set(k.start, gap);
  }
  // 縮排區：前面那個區塊是父區塊（背景色、區塊樣式包著的看裡面最後一個）
  const walk = (nodes: TreeNode[]) => {
    nodes.forEach((n, i) => {
      if (n.type !== "container") return;
      walk(n.children);
      if (n.kind !== "indent" || i === 0) return;
      const parent = lastUnit(nodes[i - 1]);
      const gap = parent && unitGap(doc, parent);
      if (!gap) return;
      // 父區塊只管自己的子區塊：子區塊後面的縮排區是孫區塊（歸那個子區塊自己設），不算
      const kids = n.children.filter((c) => !(c.type === "container" && c.kind === "indent"));
      for (const c of kids.slice(1)) {
        const u = firstUnit(c);
        if (u) out.set(u.start, gap);
      }
    });
  };
  walk(doc.tree);
  return out;
}
