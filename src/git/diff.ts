/**
 * unified diff 的解析與 patch 的組合（純函式）。逐段、逐行暫存（參考 Fork、GitHub Desktop）：
 * 從差異裡挑出要的那一段或那幾行，組成 patch 交給 `git apply`（Rust 的 `git_apply`，加 `--recount`）。
 *
 * - 暫存（unstaged 的差異，正著套到索引）：沒選的 `+` 拿掉、沒選的 `-` 變成前後文。
 * - 取消暫存、捨棄（staged／unstaged 的差異，反著套，`reverse`）：沒選的 `-` 拿掉、沒選的 `+` 變成前後文。
 */

export type LineKind = "ctx" | "add" | "del" | "meta";

export interface DiffLine {
  kind: LineKind;
  text: string;
  /** 舊檔的行號 */
  old?: number;
  /** 新檔的行號 */
  new?: number;
}

export interface Hunk {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

export interface DiffFile {
  /** 第一段之前的檔頭（diff --git、index、---、+++…），組 patch 時原樣放回去 */
  header: string[];
  oldPath: string | null;
  newPath: string | null;
  binary: boolean;
  hunks: Hunk[];
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

const stripPrefix = (p: string) => (p === "/dev/null" ? null : p.replace(/^[ab]\//, ""));

export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (line.startsWith("diff --git ") || (!file && (line.startsWith("--- ") || line.startsWith("Binary files")))) {
      file = { header: [line], oldPath: null, newPath: null, binary: false, hunks: [] };
      files.push(file);
      hunk = null;
      if (line.startsWith("Binary files")) file.binary = true;
      if (line.startsWith("--- ")) file.oldPath = stripPrefix(line.slice(4));
      continue;
    }
    if (!file) continue;
    const m = HUNK.exec(line);
    if (m) {
      hunk = {
        header: line,
        oldStart: Number(m[1]),
        oldCount: m[2] === undefined ? 1 : Number(m[2]),
        newStart: Number(m[3]),
        newCount: m[4] === undefined ? 1 : Number(m[4]),
        lines: [],
      };
      file.hunks.push(hunk);
      oldNo = hunk.oldStart;
      newNo = hunk.newStart;
      continue;
    }
    if (!hunk) {
      file.header.push(line);
      if (line.startsWith("--- ")) file.oldPath = stripPrefix(line.slice(4));
      else if (line.startsWith("+++ ")) file.newPath = stripPrefix(line.slice(4));
      else if (line.startsWith("Binary files") || line === "GIT binary patch") file.binary = true;
      continue;
    }
    const c = line[0];
    if (c === "+") hunk.lines.push({ kind: "add", text: line.slice(1), new: newNo++ });
    else if (c === "-") hunk.lines.push({ kind: "del", text: line.slice(1), old: oldNo++ });
    else if (c === "\\") hunk.lines.push({ kind: "meta", text: line });
    else hunk.lines.push({ kind: "ctx", text: line.slice(1), old: oldNo++, new: newNo++ });
  }
  for (const f of files) {
    // diff --git a/x b/x 但沒有 ---／+++（只改權限、空檔案）：從第一行拿路徑
    if (f.oldPath === null && f.newPath === null) {
      const m = /^diff --git a\/(.*) b\/(.*)$/.exec(f.header[0]);
      if (m) [f.oldPath, f.newPath] = [m[1], m[2]];
    }
  }
  return files;
}

/** 有改變的行（可以選的） */
export const isChange = (l: DiffLine) => l.kind === "add" || l.kind === "del";

/**
 * 一段裡選了幾行（`picked`：那一段 lines 的索引；沒給＝整段）→ patch 文字；選的行都沒有改變就是 null。
 * reverse：要反著套（取消暫存、捨棄）。
 */
export function hunkPatch(file: DiffFile, hunkIndex: number, picked?: ReadonlySet<number>, reverse = false): string | null {
  const h = file.hunks[hunkIndex];
  if (!h) return null;
  const out: string[] = [];
  let oldCount = 0;
  let newCount = 0;
  let any = false;
  let lastKept = false;
  h.lines.forEach((l, i) => {
    const on = !picked || picked.has(i);
    if (l.kind === "meta") {
      // 「\ No newline at end of file」跟著前一行
      if (lastKept) out.push(l.text);
      return;
    }
    if (l.kind === "ctx") {
      out.push(` ${l.text}`);
      oldCount++;
      newCount++;
      lastKept = true;
      return;
    }
    if (on) {
      any = true;
      out.push(`${l.kind === "add" ? "+" : "-"}${l.text}`);
      if (l.kind === "add") newCount++;
      else oldCount++;
      lastKept = true;
      return;
    }
    // 沒選的行：要保留在目的地的變成前後文，不在目的地的拿掉
    const keepAsContext = reverse ? l.kind === "add" : l.kind === "del";
    if (keepAsContext) {
      out.push(` ${l.text}`);
      oldCount++;
      newCount++;
      lastKept = true;
    } else {
      lastKept = false;
    }
  });
  if (!any) return null;
  const head = `@@ -${h.oldStart},${oldCount} +${h.newStart},${newCount} @@`;
  return [...file.header, head, ...out].join("\n") + "\n";
}

/** 整個檔案的 patch（每段都整段） */
export function filePatch(file: DiffFile): string {
  return [...file.header, ...file.hunks.flatMap((h) => [h.header, ...h.lines.map((l) => (l.kind === "meta" ? l.text : `${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}${l.text}`))])].join("\n") + "\n";
}

/** 差異的統計（+n −m） */
export function diffStat(files: DiffFile[]): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const f of files) for (const h of f.hunks) for (const l of h.lines) l.kind === "add" ? add++ : l.kind === "del" ? del++ : 0;
  return { add, del };
}
