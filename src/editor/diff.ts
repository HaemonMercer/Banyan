// 歷史的「顯示修改」（spec「本地歷史」）：兩份內容合成一份，只有這個版本有的標 add、只有目前有的標 del。
// 先一段一段對，像的兩段再逐字對。
import { Extension, getSchema, Mark, type JSONContent } from "@tiptap/core";
import { syntaxExtensions } from "./extensions";
import { docExtensions } from "./markdown";
import { CHAPTER, flatten } from "./chapters";
import { stable } from "../store/versions";

export type Side = "add" | "del";
export const DIFF = "diff";

const DiffMark = Mark.create({
  name: DIFF,
  addAttributes: () => ({ side: { default: "add", renderHTML: (a) => ({ "data-diff": a.side }) } }),
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
});
const DiffBlock = Extension.create({
  name: "diffBlock",
  addGlobalAttributes: () => [
    {
      types: ["paragraph", "heading", "blockquote", "codeBlock", "listItem", "taskItem", "horizontalRule", "image"],
      attributes: { [DIFF]: { default: null, renderHTML: (a) => (a[DIFF] ? { "data-diff": a[DIFF] } : {}) } },
    },
  ],
});
export const diffSchema = getSchema([...syntaxExtensions, DiffMark, DiffBlock]);
export const docDiffSchema = getSchema([...docExtensions, DiffMark, DiffBlock]);

/** 兩串裡對得起來的：[a 的位置, b 的位置]；太長就只對頭尾一樣的 */
export function common(a: string[], b: string[]): [number, number][] {
  const out: [number, number][] = [];
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) out.push([s, s++]);
  let ea = a.length;
  let eb = b.length;
  const tail: [number, number][] = [];
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) tail.push([--ea, --eb]);
  const n = ea - s;
  const m = eb - s;
  if (n && m && n * m <= 4_000_000) {
    const w = m + 1;
    const t = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) t[i * w + j] = a[s + i] === b[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[s + i] === b[s + j]) out.push([s + i++, s + j++]);
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
      else j++;
    }
  }
  return out.concat(tail.reverse());
}

const CONTAINERS = new Set(["bulletList", "orderedList", "taskList", "listItem", "taskItem", "blockquote"]);
const TEXT = new Set(["paragraph", "heading", "codeBlock"]);

/** 整塊都是新的（或都不見了） */
function whole(n: JSONContent, side: Side): JSONContent {
  if (["bulletList", "orderedList", "taskList"].includes(n.type ?? "")) return { ...n, content: n.content?.map((c) => whole(c, side)) };
  return { ...n, attrs: { ...n.attrs, [DIFF]: side } };
}

/** 一段文字切成可以比的小塊：英文數字一個字、其他一個字元；連結、換行是一塊 */
function tokens(content: JSONContent[] = []): JSONContent[] {
  return content.flatMap((n) =>
    n.type === "text" ? (n.text!.match(/[A-Za-z0-9À-ɏ]+|\s+|[\s\S]/gu) ?? []).map((text) => ({ ...n, text })) : [n],
  );
}
const weigh = (n: JSONContent) => (n.type === "text" ? (n.text!.trim() ? n.text!.length : 0) : 1);

function inline(a: JSONContent, b: JSONContent): JSONContent {
  const ta = tokens(a.content);
  const tb = tokens(b.content);
  const out: JSONContent[] = [];
  const push = (n: JSONContent, side?: Side) => {
    const x = side ? { ...n, marks: [...(n.marks ?? []), { type: DIFF, attrs: { side } }] } : n;
    const last = out[out.length - 1];
    if (x.type === "text" && last?.type === "text" && stable(last.marks ?? []) === stable(x.marks ?? [])) out[out.length - 1] = { ...last, text: last.text! + x.text };
    else out.push(x);
  };
  let i = 0;
  let j = 0;
  for (const [x, y] of [...common(ta.map(stable), tb.map(stable)), [ta.length, tb.length]]) {
    while (j < y) push(tb[j++], "del");
    while (i < x) push(ta[i++], "add");
    if (x < ta.length) push(ta[x]);
    i = x + 1;
    j = y + 1;
  }
  return { ...a, content: out };
}

const textOf = (n: JSONContent): string => n.text ?? (n.content ?? []).map(textOf).join("");
/** 兩塊有多像：0 到 1 */
function alike(a: JSONContent, b: JSONContent): number {
  if (a.type !== b.type) return 0;
  if (!TEXT.has(a.type!) && !CONTAINERS.has(a.type!)) return 0;
  if (["bulletList", "orderedList", "taskList"].includes(a.type!)) return 1;
  const ta = tokens([{ type: "text", text: textOf(a) || " " }]);
  const tb = tokens([{ type: "text", text: textOf(b) || " " }]);
  const total = [...ta, ...tb].reduce((n, t) => n + weigh(t), 0);
  if (!total) return 1;
  return (2 * common(ta.map((t) => t.text!), tb.map((t) => t.text!)).reduce((n, [i]) => n + weigh(ta[i]), 0)) / total;
}

function blocks(a: JSONContent[], b: JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...common(a.map(stable), b.map(stable)), [a.length, b.length]]) {
    // 兩段一樣的中間：像的兩塊合起來逐字比，其他的整塊標
    while (i < x || j < y) {
      let hit = -1;
      if (i < x) for (let k = j; k < y && hit < 0; k++) if (alike(a[i], b[k]) >= 0.5) hit = k;
      if (i < x && hit < 0) {
        // 這個版本才有；先放它前面、已經不會再對到的
        if (j < y && !a.slice(i + 1, x).some((n) => alike(n, b[j]) >= 0.5)) out.push(whole(b[j++], "del"));
        out.push(whole(a[i++], "add"));
        continue;
      }
      const stop = hit < 0 ? y : hit;
      while (j < stop) out.push(whole(b[j++], "del"));
      if (hit >= 0) {
        out.push(CONTAINERS.has(a[i].type!) ? { ...a[i], content: blocks(a[i].content ?? [], b[j].content ?? []) } : inline(a[i], b[j]));
        i++;
        j++;
      }
    }
    if (x < a.length) out.push(a[x]);
    i = x + 1;
    j = y + 1;
  }
  return out;
}

/** 這個版本 was 和目前 now 的差別，合成一份內容 */
export function diff(was: JSONContent, now: JSONContent): JSONContent {
  const doc = was.content?.[0]?.type === CHAPTER;
  const content = blocks(flatten(was.content), flatten(now.content));
  return { type: "doc", content: doc ? [{ type: CHAPTER, content }] : content };
}
