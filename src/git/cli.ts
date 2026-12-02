/**
 * 儲存庫右邊命令列（`GitTerminal.tsx`）的純函式：拆指令、接輸出、歷史。
 * 只執行 git：開頭的 `git` 可以省略（`status` 就是 `git status`）。
 */

export type Parsed = { kind: "git"; args: string[] } | { kind: "clear" } | { kind: "error"; message: string } | { kind: "empty" };

/** 像 shell 一樣拆參數：空白分開，`"..."`（裡面 `\"`、`\\` 跳脫）與 `'...'`（照原樣）包住的是一個 */
export function splitArgs(line: string): string[] | { error: string } {
  const out: string[] = [];
  let cur = "";
  let has = false;
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (/\s/.test(c)) {
      if (has) out.push(cur);
      cur = "";
      has = false;
      i++;
    } else if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) return { error: "Missing closing ' quote" };
      cur += line.slice(i + 1, end);
      has = true;
      i = end + 1;
    } else if (c === '"') {
      i++;
      let closed = false;
      while (i < line.length) {
        const d = line[i];
        if (d === "\\" && (line[i + 1] === '"' || line[i + 1] === "\\")) {
          cur += line[i + 1];
          i += 2;
        } else if (d === '"') {
          closed = true;
          i++;
          break;
        } else {
          cur += d;
          i++;
        }
      }
      if (!closed) return { error: 'Missing closing " quote' };
      has = true;
    } else {
      cur += c;
      has = true;
      i++;
    }
  }
  if (has) out.push(cur);
  return out;
}

/** 一行指令 → 要做什麼 */
export function parseCommand(line: string): Parsed {
  const t = line.trim();
  if (!t) return { kind: "empty" };
  if (/^(clear|cls)$/i.test(t)) return { kind: "clear" };
  const a = splitArgs(t);
  if (!Array.isArray(a)) return { kind: "error", message: a.error };
  const args = a[0] === "git" || a[0] === "git.exe" ? a.slice(1) : a;
  if (!args.length) return { kind: "error", message: "Type a git command, for example: status" };
  return { kind: "git", args };
}

/** 輸出最多留這麼多字（超過從前面丟掉） */
export const MAX_OUTPUT = 200_000;
export const TRIMMED = "… (earlier output trimmed)\n";

/**
 * 接一段輸出：`\r\n` 當換行；單獨的 `\r` 是 git 的進度（「Receiving objects: 45%」）——回到這一行開頭、蓋掉它。
 * 段落結尾的 `\r` 先留著（可能是被切開的 `\r\n`），下一段來了再決定。
 */
export function appendOutput(prev: string, chunk: string): string {
  let s = prev;
  let c = chunk;
  if (s.endsWith("\r")) {
    s = s.slice(0, -1);
    c = "\r" + c;
  }
  let tail = "";
  if (c.endsWith("\r")) {
    c = c.slice(0, -1);
    tail = "\r";
  }
  c.replace(/\r\n/g, "\n")
    .split("\r")
    .forEach((p, i) => {
      if (i > 0) s = s.slice(0, s.lastIndexOf("\n") + 1);
      s += p;
    });
  s += tail;
  if (s.length > MAX_OUTPUT) {
    const cut = s.indexOf("\n", s.length - MAX_OUTPUT);
    s = TRIMMED + s.slice(cut < 0 ? s.length - MAX_OUTPUT : cut + 1);
  }
  return s;
}

/** 失敗時補一句：命令列不能開編輯器、不能問帳密 */
export function cliHint(output: string): string | null {
  if (/problem with the editor|editor .*false|Waiting for your editor/i.test(output)) {
    return 'This command line can\'t open an editor. Pass the message with -m "…" (or use the Changes tab); interactive rebase isn\'t supported here.';
  }
  if (/terminal prompts disabled|could not read (Username|Password)/i.test(output)) {
    return "This command line can't ask for a password. Add a token to the repository's account in Accounts.";
  }
  return null;
}

/** 歷史：最新的在最後，不重複連續的同一行，最多 100 筆 */
export function pushHistory(list: string[], line: string): string[] {
  const t = line.trim();
  if (!t) return list;
  const next = list[list.length - 1] === t ? list : [...list, t];
  return next.slice(-100);
}

/** 會改變儲存庫的指令跑完要重讀狀態（看的不用；不確定的一律重讀） */
const READ_ONLY = new Set(["status", "log", "show", "diff", "blame", "shortlog", "describe", "help", "version", "ls-files", "ls-tree", "ls-remote", "cat-file", "rev-parse", "rev-list", "grep", "reflog", "whatchanged", "count-objects"]);
export const changesRepo = (args: string[]) => {
  const sub = args.find((a) => !a.startsWith("-"));
  return !sub || !READ_ONLY.has(sub);
};
