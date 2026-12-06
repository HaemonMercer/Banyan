import { CODE_LANGUAGES, codeFence, normLang } from "../editor/codeHighlight";
import { ghRepoOf } from "./github";

/**
 * 筆記裡的程式碼引用（Git 的提交筆記用）：一般的 Markdown 連結，網址是 `code:` 開頭，
 * `` [`src/graph.ts:12-20`](code:src/graph.ts#L12-L20) ``。路徑相對於儲存庫、照段落 URL 編碼，
 * 行號照 GitHub 的寫法；指的是筆記所在那個提交裡的檔案。純函式。
 *
 * 不加 markdown-it 規則（規格測試）：連結本來就會渲染，`media.ts` 的 `PURIFY` 讓 `code:` 留下來，
 * 點了由 `CommitNotes.tsx` 在捕捉階段攔下來打開檔案。
 */

export interface CodeRef {
  /** 相對於儲存庫、正斜線 */
  path: string;
  /** 第一行（1 起算）；沒有＝整個檔案 */
  start?: number;
  /** 最後一行（含）；沒有或等於 start＝一行 */
  end?: number;
}

export const CODE_SCHEME = "code:";

const posInt = (s: string | undefined) => {
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/** 整理行號：end 比 start 小就對調，同一行拿掉 end */
export function normRef(r: CodeRef): CodeRef {
  const path = r.path.replace(/\\/g, "/").replace(/^\.?\/+/, "");
  let start = r.start && r.start > 0 ? Math.floor(r.start) : undefined;
  let end = r.end && r.end > 0 ? Math.floor(r.end) : undefined;
  if (!start && end) [start, end] = [end, undefined];
  if (start && end && end < start) [start, end] = [end, start];
  if (end === start) end = undefined;
  return { path, ...(start ? { start } : {}), ...(start && end ? { end } : {}) };
}

/** 連結的網址 */
export function codeHref(ref: CodeRef): string {
  const r = normRef(ref);
  const path = r.path.split("/").map(encodeURIComponent).join("/");
  return `${CODE_SCHEME}${path}${r.start ? `#L${r.start}${r.end ? `-L${r.end}` : ""}` : ""}`;
}

/** 從連結的網址讀回來；不是 `code:` 或壞掉的是 null */
export function parseCodeHref(href: string | null | undefined): CodeRef | null {
  if (!href?.toLowerCase().startsWith(CODE_SCHEME)) return null;
  const rest = href.slice(CODE_SCHEME.length);
  const hash = rest.indexOf("#");
  let path: string;
  try {
    path = decodeURIComponent(hash < 0 ? rest : rest.slice(0, hash));
  } catch {
    return null;
  }
  if (!path.trim()) return null;
  const m = hash < 0 ? null : /^L(\d+)(?:-L?(\d+))?$/i.exec(rest.slice(hash + 1));
  return normRef({ path, start: posInt(m?.[1]), end: posInt(m?.[2]) });
}

/** 顯示的文字：`src/graph.ts:12-20` */
export function codeLabel(ref: CodeRef): string {
  const r = normRef(ref);
  return `${r.path}${r.start ? `:${r.start}${r.end ? `-${r.end}` : ""}` : ""}`;
}

/** 行內程式碼（反引號比內容裡最長的一串多一個；開頭結尾是反引號時加空白） */
function inlineCode(s: string): string {
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));
  const ticks = "`".repeat(longest + 1);
  const pad = s.startsWith("`") || s.endsWith("`") ? " " : "";
  return `${ticks}${pad}${s}${pad}${ticks}`;
}

/** 引用的 Markdown（連結文字是行內程式碼，路徑裡的 `_`、`*` 不會變成強調） */
export const codeLink = (ref: CodeRef) => `[${inlineCode(codeLabel(ref))}](${codeHref(ref)})`;

/** 依副檔名猜程式碼區塊的語言（編輯器認得的才寫，其他是純文字） */
export function langOf(path: string): string {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  const lang = normLang(name.slice(dot + 1));
  return CODE_LANGUAGES.some((l) => l.id === lang && lang) ? lang : "";
}

/** 引用＋（有給程式碼時）下面一個程式碼區塊 */
export function codeRefMarkdown(ref: CodeRef, code?: string): string {
  const link = codeLink(ref);
  if (code === undefined) return link;
  return `${link}\n\n${codeFence(code.replace(/\n+$/, ""), langOf(ref.path))}`;
}

/** 從一段行（1 起算的行號）拿 start..end 那幾行；超出範圍的部分略過 */
export function sliceLines(text: string, start?: number, end?: number): string {
  if (!start) return text;
  const lines = text.split("\n");
  return lines.slice(start - 1, end ?? start).join("\n");
}

/**
 * 網頁上的永久連結（固定在這個提交，分享給沒有 Banyan 的人）：依遠端的主機用 GitHub、GitLab、Bitbucket 的寫法，
 * 其他主機當成 GitHub 的寫法（GitHub Enterprise、Gitea 都是 `/blob/`）。遠端不是網路上的儲存庫是 null。
 */
export function webLink(remoteUrl: string, sha: string, ref: CodeRef): { url: string; site: string } | null {
  const repo = ghRepoOf(remoteUrl);
  if (!repo || !/^[0-9a-f]{7,64}$/i.test(sha)) return null;
  const r = normRef(ref);
  const path = r.path.split("/").map(encodeURIComponent).join("/");
  const base = `https://${repo.host}/${repo.owner}/${repo.repo}`;
  const { start, end } = r;
  if (/gitlab/i.test(repo.host)) return { url: `${base}/-/blob/${sha}/${path}${start ? `#L${start}${end ? `-${end}` : ""}` : ""}`, site: "GitLab" };
  if (/bitbucket/i.test(repo.host)) return { url: `${base}/src/${sha}/${path}${start ? `#lines-${start}${end ? `:${end}` : ""}` : ""}`, site: "Bitbucket" };
  return { url: `${base}/blob/${sha}/${path}${start ? `#L${start}${end ? `-L${end}` : ""}` : ""}`, site: /github/i.test(repo.host) ? "GitHub" : "web" };
}
