/**
 * 示範儲存庫（網頁 Demo 與開發中的瀏覽器預覽）：在記憶體裡模擬 `src-tauri/src/git.rs` 的指令，
 * 回傳和 git 一樣格式的文字，所以畫面與解析走的是同一條路。網路操作只是假裝成功。
 */

interface DemoCommit {
  sha: string;
  parents: string[];
  author: string;
  time: number;
  subject: string;
  body?: string;
  files: [string, string][];
}

interface DemoFile {
  path: string;
  staged: boolean;
  unstaged: boolean;
  untracked?: boolean;
}

const sha = (n: number) => (n.toString(16).padStart(4, "0") + "d3a0c0ffee").repeat(3).slice(0, 40);
const H = 3600;
const now = Math.floor(Date.now() / 1000);

const commits: DemoCommit[] = [
  { sha: sha(9), parents: [sha(8)], author: "Ada Lin", time: now - 2 * H, subject: "Polish the toolbar", body: "Refs T-1", files: [["M", "src/toolbar.tsx"]] },
  { sha: sha(7), parents: [sha(5)], author: "Kai Chen", time: now - 5 * H, subject: "Color the graph lanes (T-3)", files: [["M", "src/graph.ts"]] },
  { sha: sha(8), parents: [sha(6), sha(4)], author: "Ada Lin", time: now - 9 * H, subject: "Merge branch 'feature/history'", files: [["A", "src/history.ts"]] },
  { sha: sha(4), parents: [sha(3)], author: "Mei Wu", time: now - 26 * H, subject: "Add the history list", body: "Shows commits with authors and dates.\n\nFixes T-2", files: [["A", "src/history.ts"]] },
  { sha: sha(6), parents: [sha(3)], author: "Ada Lin", time: now - 30 * H, subject: "Fix the sidebar width", files: [["M", "src/sidebar.css"]] },
  { sha: sha(5), parents: [sha(3)], author: "Kai Chen", time: now - 50 * H, subject: "Draft the commit graph", files: [["A", "src/graph.ts"]] },
  { sha: sha(3), parents: [sha(2)], author: "Ada Lin", time: now - 80 * H, subject: "Set up the desktop shell", files: [["A", "src/toolbar.tsx"], ["A", "src/sidebar.css"]] },
  { sha: sha(2), parents: [sha(1)], author: "Mei Wu", time: now - 120 * H, subject: "Add the journal parser", files: [["A", "src/journal.ts"]] },
  { sha: sha(1), parents: [], author: "Ada Lin", time: now - 200 * H, subject: "Initial commit", files: [["A", "README.md"]] },
];

const branches: Record<string, string> = { main: sha(9), "feature/graph": sha(7), "feature/history": sha(4) };
const remotes: Record<string, string> = { "origin/main": sha(8), "origin/feature/graph": sha(7) };
const tags: Record<string, string> = { "v0.1": sha(2) };
let current: string | null = "main";
let detached: string | null = null;
let seq = 20;
let state = "";

/* ─── 提交筆記（History 的 Note 分頁） ─── */

/** Banyan 資料夾的 `git/notes/`（遠端）與 `git/notes/local/`（沒有遠端的儲存庫） */
const noteFiles: { remote: Record<string, string>; local: Record<string, string> } = { remote: {}, local: {} };

/** App 設定資料夾的 `git-notes.json`：示範的是舊版（筆記都在這裡），打開時會搬到資料夾 */
let notesFile = JSON.stringify({
  repos: {
    "c:/demo/banyan": {
      [sha(8)]: {
        text: "## Why we merged early\n\nThe history list was ready before the graph colors, so we merged it to unblock **T-3**.\n\n- [x] Check the list on a 1,000-commit repo\n- [ ] Ask Mei about lazy loading the authors\n",
        updated: (now - 8 * H) * 1000,
      },
      [sha(7)]: [
        {
          id: "n1",
          title: "Lane colors",
          text: "Lanes reuse the palette in order; see [`src/graph.ts:3-6`](code:src/graph.ts#L3-L6).\n\nThe toolbar still uses the old accent: [`src/toolbar.tsx:11-15`](code:src/toolbar.tsx#L11-L15)\n",
          updated: (now - 4 * H) * 1000,
        },
      ],
      [sha(9)]: [
        {
          id: "n1",
          title: "Toolbar review",
          text: "- [ ] Rename `size` — [`src/toolbar.tsx:4-7`](code:src/toolbar.tsx#L4-L7)\n- [x] Keep the gap at 4px\n",
          updated: (now - 1 * H) * 1000,
        },
        { id: "n2", title: "Questions", text: "Should the toolbar wrap on narrow windows?\n", updated: (now - 1 * H) * 1000 },
      ],
    },
  },
});

/* ─── 任務與 GitHub issues（Tasks 分頁） ─── */

let tasksFile = JSON.stringify({
  repos: {
    "c:/demo/banyan": {
      board: {
        lists: [
          { id: "l1", title: "To do" },
          { id: "l2", title: "Doing" },
          { id: "l3", title: "Done" },
        ],
        labels: [
          { id: "green", color: "green", name: "" },
          { id: "yellow", color: "yellow", name: "" },
          { id: "orange", color: "orange", name: "" },
          { id: "red", color: "red", name: "Bug" },
          { id: "purple", color: "purple", name: "" },
          { id: "blue", color: "blue", name: "Feature" },
        ],
        cards: [
          { id: "c4", list: "l1", title: "Dark mode for the diff view", labels: ["blue"] },
          { id: "c5", list: "l1", title: "Write the README", desc: "Install, accounts, multi-account tips." },
          { id: "c1", list: "l2", title: "Polish the toolbar icons", labels: ["blue"] },
          { id: "c3", list: "l2", title: "Color the graph lanes", labels: ["blue"] },
          { id: "c2", list: "l3", title: "Show the commit history", done: true },
        ],
      },
      seq: 5,
      links: { c1: { num: 1 }, c2: { num: 2 }, c3: { num: 3, branch: "feature/graph", issue: 12 }, c4: { num: 4, issue: 15 }, c5: { num: 5 } },
    },
  },
});

interface DemoIssue {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  user: string;
  labels: { name: string; color: string }[];
  created: number;
  updated: number;
  comments: { id: number; user: string; body: string; created: number }[];
  pr?: boolean;
}
const D = 86400_000;
const nowMs = Date.now();
const issues: DemoIssue[] = [
  { number: 18, title: "Crash when the repository folder is renamed", body: "Steps:\n1. Open a repository\n2. Rename its folder in Explorer\n3. Switch back to Banyan Git", state: "open", user: "kai-chen", labels: [{ name: "bug", color: "d73a4a" }], created: nowMs - 2 * D, updated: nowMs - 3 * 3600_000, comments: [{ id: 1, user: "ada-lin", body: "Reproduced on Windows 11. It should show “Folder not found” instead.", created: nowMs - 1 * D }] },
  { number: 17, title: "Add a Fetch button to the home page", body: "", state: "open", user: "mei-wu", labels: [{ name: "enhancement", color: "a2eeef" }], created: nowMs - 4 * D, updated: nowMs - 2 * D, comments: [] },
  { number: 16, title: "Update the toolbar icons", body: "", state: "open", user: "ada-lin", labels: [], created: nowMs - 5 * D, updated: nowMs - 5 * D, comments: [], pr: true },
  { number: 15, title: "Dark mode for the diff view", body: "Added and removed lines are too bright in dark mode.", state: "open", user: "ada-lin", labels: [{ name: "enhancement", color: "a2eeef" }], created: nowMs - 8 * D, updated: nowMs - 6 * D, comments: [] },
  { number: 12, title: "Graph lanes should have colors", body: "Like Fork: every lane its own color.", state: "open", user: "kai-chen", labels: [{ name: "enhancement", color: "a2eeef" }, { name: "graph", color: "0e8a16" }], created: nowMs - 12 * D, updated: nowMs - 1 * D, comments: [{ id: 2, user: "ada-lin", body: "On it — see branch feature/graph.", created: nowMs - 1 * D }] },
  { number: 9, title: "Commit history is empty on a new repository", body: "", state: "closed", user: "mei-wu", labels: [{ name: "bug", color: "d73a4a" }], created: nowMs - 30 * D, updated: nowMs - 20 * D, comments: [] },
];
let commentSeq = 10;

const issueJson = (i: DemoIssue) => ({
  number: i.number,
  title: i.title,
  body: i.body,
  state: i.state,
  user: { login: i.user },
  labels: i.labels,
  comments: i.comments.length,
  created_at: new Date(i.created).toISOString(),
  updated_at: new Date(i.updated).toISOString(),
  html_url: `https://github.com/ada-lin/banyan/${i.pr ? "pull" : "issues"}/${i.number}`,
  ...(i.pr ? { pull_request: {} } : {}),
});

/** git_github 的示範：只有 ada-lin/banyan 的 issues */
function demoGitHub(method: string, path: string, body: string | null): { status: number; body: string } {
  const [p, q = ""] = path.split("?");
  const params = new URLSearchParams(q);
  const m = /^\/repos\/[^/]+\/[^/]+\/issues(?:\/(\d+)(\/comments)?)?$/.exec(p);
  const ok = (v: unknown, status = 200) => ({ status, body: JSON.stringify(v) });
  if (!m) return ok([]);
  const data = body ? (JSON.parse(body) as Record<string, string>) : {};
  if (!m[1]) {
    if (method === "POST") {
      const i: DemoIssue = { number: Math.max(...issues.map((x) => x.number)) + 1, title: data.title, body: data.body ?? "", state: "open", user: "ada-lin", labels: [], created: Date.now(), updated: Date.now(), comments: [] };
      issues.unshift(i);
      return ok(issueJson(i), 201);
    }
    const st = params.get("state") ?? "open";
    const page = Number(params.get("page") ?? 1);
    const list = issues.filter((i) => st === "all" || i.state === st).sort((a, b) => b.updated - a.updated);
    return ok(list.slice((page - 1) * 50, page * 50).map(issueJson));
  }
  const i = issues.find((x) => x.number === Number(m[1]));
  if (!i) return Promise.reject("GitHub 404: Not Found") as never;
  if (m[2]) {
    if (method === "POST") {
      const c = { id: ++commentSeq, user: "ada-lin", body: data.body, created: Date.now() };
      i.comments.push(c);
      i.updated = Date.now();
      return ok({ id: c.id, user: { login: c.user }, body: c.body, created_at: new Date(c.created).toISOString() }, 201);
    }
    return ok(i.comments.map((c) => ({ id: c.id, user: { login: c.user }, body: c.body, created_at: new Date(c.created).toISOString() })));
  }
  if (method === "PATCH") {
    if (data.state === "open" || data.state === "closed") i.state = data.state;
    i.updated = Date.now();
  }
  return ok(issueJson(i));
}

const files: DemoFile[] = [
  { path: "src/toolbar.tsx", staged: false, unstaged: true },
  { path: "README.md", staged: true, unstaged: false },
  { path: "notes/新想法.md", staged: false, unstaged: true, untracked: true },
];

/** 本機快照：提交物件不在分支上（git_commit_info 找得到，歷史清單裡沒有） */
const snapCommits: DemoCommit[] = [
  {
    sha: sha(16),
    parents: [sha(8)],
    author: "Ada Lin",
    time: now - 6 * H,
    subject: "Before trying the new layout",
    files: [["M", "src/toolbar.tsx"], ["A", "notes/新想法.md"]],
  },
];
const snaps: { id: string; sha: string }[] = [{ id: String((now - 6 * H) * 1000), sha: sha(16) }];

function takeSnap(message: string): string {
  const c: DemoCommit = {
    sha: sha(++seq),
    parents: head() ? [head()!] : [],
    author: "Ada Lin",
    time: Math.floor(Date.now() / 1000),
    subject: message || "Snapshot",
    files: files.map((f) => [f.untracked ? "A" : "M", f.path] as [string, string]),
  };
  snapCommits.push(c);
  snaps.unshift({ id: String(Date.now() + seq), sha: c.sha });
  return c.sha;
}

/** 示範儲存庫的 .gitignore、.gitattributes */
const repoFiles: Record<string, string> = {
  ".gitignore": "# Build\n/dist/\nnode_modules/\n\n# Logs\n*.log\n#off *.tmp\n",
  ".gitattributes": "*.psd filter=lfs diff=lfs merge=lfs -text\n",
};

const findCommit = (s: string) => {
  const hit = (x: { sha: string }) => x.sha === s || (s.length >= 4 && x.sha.startsWith(s.toLowerCase()));
  return commits.find(hit) ?? snapCommits.find(hit);
};

const stashes: { sha: string; message: string; time: number }[] = [{ sha: sha(15), message: "On main: try a darker theme", time: now - 40 * H }];

const DIFFS: Record<string, string> = {
  "src/toolbar.tsx": [
    "diff --git a/src/toolbar.tsx b/src/toolbar.tsx",
    "index 3b18e51..a1f2c0d 100644",
    "--- a/src/toolbar.tsx",
    "+++ b/src/toolbar.tsx",
    "@@ -1,9 +1,10 @@",
    ' import { Button } from "./ui";',
    " ",
    " export function Toolbar(props: { onSync: () => void }) {",
    "   return (",
    '-    <div className="toolbar">',
    '+    <div className="toolbar" role="toolbar">',
    "       <Button onClick={props.onSync}>Sync</Button>",
    '+      <Button onClick={props.onSync}>Fetch</Button>',
    "     </div>",
    "   );",
    " }",
    "@@ -20,4 +21,4 @@ export function Spacer() {",
    " ",
    " export const SIZES = {",
    "-  compact: 28,",
    "+  compact: 30,",
    " };",
  ].join("\n"),
  "README.md": [
    "diff --git a/README.md b/README.md",
    "index 1111111..2222222 100644",
    "--- a/README.md",
    "+++ b/README.md",
    "@@ -1,3 +1,5 @@",
    " # Banyan demo",
    " ",
    "-A sample repository.",
    "+A sample repository for Banyan Git.",
    "+",
    "+Try staging single lines from the diff.",
  ].join("\n"),
  "notes/新想法.md": ["diff --git a/notes/新想法.md b/notes/新想法.md", "new file mode 100644", "--- /dev/null", "+++ b/notes/新想法.md", "@@ -0,0 +1,2 @@", "+# 新想法", "+- 分支圖可以摺疊"].join("\n"),
};

const head = () => detached ?? (current ? branches[current] : null);
const byShaMap = () => new Map(commits.map((c) => [c.sha, c]));

function ancestors(start: string[]): Set<string> {
  const map = byShaMap();
  const seen = new Set<string>();
  const stack = [...start];
  while (stack.length) {
    const s = stack.pop()!;
    if (seen.has(s) || !map.has(s)) continue;
    seen.add(s);
    stack.push(...map.get(s)!.parents);
  }
  return seen;
}

function decorations(s: string): string {
  const out: string[] = [];
  if (detached === s) out.push("HEAD");
  for (const [b, at] of Object.entries(branches)) if (at === s) out.push(b === current && !detached ? `HEAD -> refs/heads/${b}` : `refs/heads/${b}`);
  for (const [r, at] of Object.entries(remotes)) if (at === s) out.push(`refs/remotes/${r}`);
  for (const [t, at] of Object.entries(tags)) if (at === s) out.push(`tag: refs/tags/${t}`);
  return out.join(", ");
}

function resolve(ref: string): string | undefined {
  return branches[ref] ?? remotes[ref] ?? tags[ref] ?? commits.find((c) => c.sha.startsWith(ref))?.sha;
}

function count(from: string | undefined, to: string | undefined): number {
  if (!from || !to) return 0;
  const a = ancestors([from]);
  const b = ancestors([to]);
  return [...a].filter((x) => !b.has(x)).length;
}

function porcelain(): string {
  const lines = [`# branch.oid ${head() ?? "(initial)"}`, `# branch.head ${detached ? "(detached)" : current}`];
  const up = current && remotes[`origin/${current}`];
  if (up && !detached) {
    lines.push(`# branch.upstream origin/${current}`, `# branch.ab +${count(head()!, up)} -${count(up, head()!)}`);
  }
  for (const f of files) {
    if (f.untracked && !f.staged) lines.push(`? ${f.path}`);
    else lines.push(`1 ${f.staged ? (f.untracked ? "A" : "M") : "."}${f.unstaged && !f.untracked ? "M" : "."} N... 100644 100644 100644 aaa bbb ${f.path}`);
  }
  return lines.join("\0") + "\0";
}

const fail = (msg = "This isn't available in the demo. Install Banyan Git on Windows to use it.") => Promise.reject(msg);

/** 示範提交的差異（每個檔案都是同一個樣子） */
function commitDiff(sha: string, p: string): string {
  const c = findCommit(sha);
  const st = c?.files.find(([, f]) => f === p)?.[0];
  return st === "A"
    ? `diff --git a/${p} b/${p}\nnew file mode 100644\n--- /dev/null\n+++ b/${p}\n@@ -0,0 +1,3 @@\n+// ${c!.subject}\n+export const ready = true;\n+\n`
    : `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1,3 +1,3 @@\n // ${p}\n-export const size = 1;\n+export const size = 2;\n \n`;
}

/** 筆記引用程式碼時看的檔案內容（每個提交都一樣，示範用） */
const SOURCES: Record<string, string> = {
  "README.md": "# Banyan\n\nNotes, journals and a desk for ideas.\n\n## Develop\n\n```bash\nnpm install\nnpm run tauri dev\n```\n",
  "src/toolbar.tsx": [
    "// src/toolbar.tsx",
    "export const size = 2;",
    "",
    "export interface ToolButton {",
    "  id: string;",
    "  label: string;",
    "  onClick: () => void;",
    "}",
    "",
    "/** The buttons along the top of the window */",
    "export function Toolbar(props: { buttons: ToolButton[] }) {",
    "  return (",
    "    <div className=\"toolbar\" style={{ gap: size * 4 }}>",
    "      {props.buttons.map((b) => (",
    "        <button key={b.id} onClick={b.onClick}>",
    "          {b.label}",
    "        </button>",
    "      ))}",
    "    </div>",
    "  );",
    "}",
  ].join("\n") + "\n",
  "src/graph.ts": [
    "// src/graph.ts",
    "export const size = 2;",
    "",
    "/** Lane colors for the commit graph */",
    "export const LANE_COLORS = [\"blue\", \"orange\", \"purple\", \"green\"];",
    "",
    "export function laneColor(lane: number): string {",
    "  return LANE_COLORS[lane % LANE_COLORS.length];",
    "}",
    "",
    "export function laneX(lane: number, width = 12): number {",
    "  return 8 + lane * width;",
    "}",
  ].join("\n") + "\n",
  "src/history.ts": "// Add the history list\nexport const ready = true;\n\nexport interface Row {\n  sha: string;\n  subject: string;\n}\n",
  "src/sidebar.css": "/* src/sidebar.css */\n.sidebar {\n  width: 260px;\n  min-width: 200px;\n}\n",
  "src/journal.ts": "// Add the journal parser\nexport const ready = true;\n\nexport function parseDay(text: string) {\n  return text.split(\"\\n\");\n}\n",
};

export function demoCall(cmd: string, a: Record<string, unknown>): unknown {
  const files_ = (a.files as string[]) ?? [];
  switch (cmd) {
    case "git_version":
      return "git version 2.45.1 (demo)";
    case "git_state_read":
      return (
        state ||
        JSON.stringify({
          repos: [
            { path: "C:\\Demo\\banyan", opened: Date.now() },
            { path: "C:\\Demo\\fighter-game", opened: Date.now() - 3 * 86400_000 },
            { path: "C:\\Demo\\notes", opened: Date.now() - 40 * 86400_000, account: "" },
          ],
          accounts: [{ id: "demo", label: "Personal", host: "github.com", username: "ada-lin", name: "Ada Lin", email: "ada@example.com" }],
          last: "C:\\Demo\\banyan",
        })
      );
    case "git_state_write":
      state = a.text as string;
      return undefined;
    case "git_token_has":
      return (a.ids as string[]).map((id) => id === "demo");
    case "git_token_set":
      return undefined;
    case "git_root":
      return a.path;
    case "git_status":
      return { porcelain: porcelain(), op: null, mergeMsg: null };
    case "git_identity":
      return ["Ada Lin", "ada@example.com"];
    case "git_remotes":
      return "origin\thttps://github.com/ada-lin/banyan.git (fetch)\norigin\thttps://github.com/ada-lin/banyan.git (push)\n";
    case "git_refs": {
      const rec = (full: string, at: string, extra: Partial<Record<"up" | "track" | "head", string>> = {}) => {
        const c = commits.find((x) => x.sha === at);
        return [full, at, "", extra.up ?? "", extra.track ?? "", extra.head ?? " ", String(c?.time ?? 0), c?.subject ?? ""].join("\x1f") + "\x1e\n";
      };
      let out = "";
      for (const [b, at] of Object.entries(branches)) {
        const up = remotes[`origin/${b}`];
        const ahead = up ? count(at, up) : 0;
        const behind = up ? count(up, at) : 0;
        const track = ahead || behind ? `[${[ahead && `ahead ${ahead}`, behind && `behind ${behind}`].filter(Boolean).join(", ")}]` : "";
        out += rec(`refs/heads/${b}`, at, { up: up ? `origin/${b}` : "", track, head: b === current && !detached ? "*" : " " });
      }
      for (const [r, at] of Object.entries(remotes)) out += rec(`refs/remotes/${r}`, at);
      for (const [t, at] of Object.entries(tags)) out += rec(`refs/tags/${t}`, at);
      return out;
    }
    case "git_stashes":
      return stashes.map((s, i) => [`stash@{${i}}`, s.sha, s.time, s.message].join("\x1f")).join("\0");
    case "git_log": {
      const refs = a.refs as string[];
      const keep = refs.length ? ancestors(refs.map(resolve).filter((x): x is string => !!x)) : null;
      const only = (a.path as string | null) || null;
      const list = commits.filter((c) => (!keep || keep.has(c.sha)) && (!only || c.files.some(([, f]) => f === only))).slice(a.skip as number, (a.skip as number) + (a.limit as number));
      return list.map((c) => [c.sha, c.parents.join(" "), c.author, `${c.author.split(" ")[0].toLowerCase()}@example.com`, c.time, decorations(c.sha), c.subject].join("\x1f")).join("\0");
    }
    case "git_commit_info": {
      const c = findCommit(a.sha as string);
      if (!c) return fail("Unknown commit");
      const email = `${c.author.split(" ")[0].toLowerCase()}@example.com`;
      return [c.sha, c.parents.join(" "), c.author, email, c.time, c.author, email, c.time, decorations(c.sha), `${c.subject}\n\n${c.body ?? ""}`].join("\x1f");
    }
    case "git_commit_files": {
      const c = findCommit(a.sha as string);
      return (c?.files ?? []).map(([s, p]) => `${s}\0${p}`).join("\0") + "\0";
    }
    case "git_tree_files":
      return Object.keys(SOURCES).sort().join("\0") + "\0";
    case "git_file_at": {
      const text = SOURCES[a.path as string];
      if (text === undefined) throw `fatal: path '${a.path}' does not exist in '${String(a.sha).slice(0, 7)}'`;
      return text;
    }
    case "git_diff": {
      const p = files_[0];
      if (a.kind === "commit") return commitDiff(a.sha as string, p);
      return DIFFS[p] ?? "";
    }
    case "git_stage":
      for (const f of files) if (files_.includes(f.path)) Object.assign(f, { staged: true, unstaged: false });
      return undefined;
    case "git_unstage":
      for (const f of files) if (files_.includes(f.path)) Object.assign(f, { staged: false, unstaged: true });
      return undefined;
    case "git_apply":
      return undefined;
    case "git_discard": {
      const gone = [...((a.tracked as string[]) ?? []), ...((a.untracked as string[]) ?? [])];
      for (let i = files.length - 1; i >= 0; i--) if (gone.includes(files[i].path)) files.splice(i, 1);
      return String(Date.now());
    }
    case "git_discard_undo":
      return fail();
    case "git_commit": {
      const staged = files.filter((f) => f.staged);
      if (!staged.length && !a.amend) return fail("Nothing to commit. Stage some changes first.");
      const parent = head();
      // 修改上一個提交、沒寫訊息：沿用原本的訊息（和 Rust 的 git_commit 一樣是 --no-edit）
      const old = a.amend ? commits.find((x) => x.sha === parent) : undefined;
      const msg = String(a.message ?? "").trim() || (old ? (old.body ? `${old.subject}\n\n${old.body}` : old.subject) : "");
      const nl = msg.indexOf("\n");
      const c: DemoCommit = {
        sha: sha(++seq),
        parents: a.amend ? (commits.find((x) => x.sha === parent)?.parents ?? []) : parent ? [parent] : [],
        author: "Ada Lin",
        time: Math.floor(Date.now() / 1000),
        subject: nl < 0 ? msg : msg.slice(0, nl),
        body: nl < 0 ? "" : msg.slice(nl + 1).trim(),
        files: staged.map((f) => [f.untracked ? "A" : "M", f.path]),
      };
      commits.unshift(c);
      if (current && !detached) branches[current] = c.sha;
      else detached = c.sha;
      for (const f of staged) {
        if (f.unstaged && !f.untracked) f.staged = false;
        else files.splice(files.indexOf(f), 1);
      }
      return undefined;
    }
    case "git_checkout": {
      const t = a.target as string;
      if (a.mode === "track") {
        const local = t.replace(/^[^/]+\//, "");
        branches[local] = remotes[t];
        current = local;
        detached = null;
      } else if (a.mode === "detach") {
        detached = resolve(t) ?? null;
      } else if (branches[t]) {
        current = t;
        detached = null;
      } else return fail(`Unknown branch: ${t}`);
      return undefined;
    }
    case "git_branch_create": {
      const name = a.name as string;
      if (branches[name]) return fail(`A branch named '${name}' already exists.`);
      branches[name] = (a.start ? resolve(a.start as string) : head()) ?? head()!;
      if (a.checkout) [current, detached] = [name, null];
      return undefined;
    }
    case "git_branch_delete":
      if (a.name === current) return fail("Can't delete the branch you're on.");
      delete branches[a.name as string];
      return undefined;
    case "git_branch_rename": {
      const at = branches[a.from as string];
      delete branches[a.from as string];
      branches[a.to as string] = at;
      if (current === a.from) current = a.to as string;
      return undefined;
    }
    case "git_tag_create":
      tags[a.name as string] = resolve(a.target as string) ?? head()!;
      return undefined;
    case "git_tag_delete":
      delete tags[a.name as string];
      return undefined;
    case "git_reset":
      if (current) branches[current] = resolve(a.target as string) ?? commits.find((c) => c.sha === head())?.parents[0] ?? head()!;
      return undefined;
    case "git_fetch":
      return "";
    case "git_pull":
      return { code: 0, stdout: "Already up to date.", stderr: "" };
    case "git_push":
      if (current) remotes[`origin/${current}`] = branches[current];
      return "";
    case "git_repo_file_read":
      return repoFiles[a.name as string] ?? "";
    case "git_repo_file_write":
      repoFiles[a.name as string] = a.text as string;
      return undefined;
    case "git_ignored":
      return "! dist/\0! node_modules/\0! debug.log\0";
    case "git_check_ignore": {
      const p = String(a.path);
      return p.endsWith(".log") ? `.gitignore:6:*.log\t${p}\n` : p.startsWith("dist/") ? `.gitignore:2:/dist/\t${p}\n` : "";
    }
    case "git_tracked_ignored":
      return "";
    case "git_lfs_info":
      return { version: "git-lfs/3.5.1 (demo)", enabled: true, hooks: true };
    case "git_lfs_files":
      return "4d7a2146b9 * art/hero.psd (12 MB)\n9f86d08188 - art/background.psd (48 MB)\n";
    case "git_lfs_install":
    case "git_renormalize":
    case "git_lfs_pull":
      return undefined;
    case "git_snapshots":
      return snaps
        .map((x) => {
          const c = findCommit(x.sha)!;
          return [`refs/banyan/snapshots/${x.id}`, x.sha, c.parents[0] ?? "", c.time, c.subject].join("\x1f") + "\x1e\n";
        })
        .join("");
    case "git_snapshot_create":
      return takeSnap(String(a.message ?? "").trim());
    case "git_snapshot_restore":
      return a.backup ? takeSnap("Before restoring a snapshot") : "";
    case "git_snapshot_ref": {
      const i = snaps.findIndex((x) => x.id === a.id);
      if (a.sha) {
        if (i < 0) snaps.unshift({ id: a.id as string, sha: a.sha as string });
      } else if (i >= 0) snaps.splice(i, 1);
      return undefined;
    }
    case "git_stash_push":
      stashes.unshift({ sha: sha(++seq), message: `On ${current}: ${a.message || "WIP"}`, time: Math.floor(Date.now() / 1000) });
      files.length = 0;
      return undefined;
    case "git_stash_op": {
      const i = Number(/\{(\d+)\}/.exec(a.stash as string)?.[1] ?? -1);
      if (a.op === "store") {
        stashes.unshift({ sha: a.stash as string, message: (a.message as string) ?? "", time: Math.floor(Date.now() / 1000) });
      } else if (a.op === "drop" || a.op === "pop") stashes.splice(i, 1);
      return { code: 0, stdout: "", stderr: "" };
    }
    case "git_tasks_read":
      return tasksFile;
    case "git_notes_read":
      return notesFile;
    case "git_notes_write":
      notesFile = a.text as string;
      return undefined;
    case "git_note_files":
      return { remote: { ...noteFiles.remote }, local: { ...noteFiles.local } };
    case "git_note_write": {
      const box = a.local ? noteFiles.local : noteFiles.remote;
      if (a.content) box[a.key as string] = a.content as string;
      else delete box[a.key as string];
      return undefined;
    }
    case "git_tasks_write":
      tasksFile = a.text as string;
      return undefined;
    case "git_task_commits":
      return commits
        .filter((c) => /\bT-\d+/i.test(`${c.subject}\n${c.body ?? ""}`))
        .map((c) => [c.sha, c.author, c.time, c.subject, c.body ?? ""].join("\x1f"))
        .join("\0");
    case "git_github":
      return demoGitHub(a.method as string, a.path as string, (a.body as string | null) ?? null);
    default:
      return fail();
  }
}

/** 命令列（GitTerminal）的示範：幾個看的指令照 git 的樣子輸出，其他說 Demo 不能用 */
export function demoCli(args: string[]): { code: number; out: [boolean, string][] } {
  const sub = args.find((a) => !a.startsWith("-")) ?? "";
  const ok = (text: string) => ({ code: 0, out: [[false, text]] as [boolean, string][] });
  const shortOf = (s: string) => s.slice(0, 7);
  switch (sub) {
    case "version":
      return ok("git version 2.45.1 (demo)\n");
    case "status": {
      const lines = [`On branch ${current ?? "(detached)"}`];
      const st = files.filter((f) => f.staged);
      const un = files.filter((f) => f.unstaged && !f.untracked);
      const nu = files.filter((f) => f.untracked);
      if (st.length) lines.push("Changes to be committed:", ...st.map((f) => `\tmodified:   ${f.path}`), "");
      if (un.length) lines.push("Changes not staged for commit:", ...un.map((f) => `\tmodified:   ${f.path}`), "");
      if (nu.length) lines.push("Untracked files:", ...nu.map((f) => `\t${f.path}`), "");
      if (!files.length) lines.push("nothing to commit, working tree clean");
      return ok(lines.join("\n") + "\n");
    }
    case "log": {
      const n = Number(args.find((a) => /^-\d+$/.test(a))?.slice(1) ?? (args.includes("-n") ? args[args.indexOf("-n") + 1] : 10)) || 10;
      const list = commits.slice(0, n);
      if (args.includes("--oneline")) return ok(list.map((c) => `${shortOf(c.sha)} ${c.subject}`).join("\n") + "\n");
      return ok(
        list
          .map((c) => `commit ${c.sha}\nAuthor: ${c.author} <${c.author.split(" ")[0].toLowerCase()}@example.com>\nDate:   ${new Date(c.time * 1000).toString()}\n\n    ${c.subject}\n`)
          .join("\n"),
      );
    }
    case "branch":
      return ok(
        Object.keys(branches)
          .sort()
          .map((b) => `${b === current ? "* " : "  "}${b}`)
          .join("\n") + "\n",
      );
    case "remote":
      return ok(args.includes("-v") ? "origin\thttps://github.com/ada-lin/banyan.git (fetch)\norigin\thttps://github.com/ada-lin/banyan.git (push)\n" : "origin\n");
    case "fetch":
      return { code: 0, out: [[true, "remote: Enumerating objects: 5, done.\rReceiving objects:  40% (2/5)\rReceiving objects: 100% (5/5), done.\nFrom https://github.com/ada-lin/banyan\n"]] };
    case "help":
      return ok("usage: git [-v | --version] [-h | --help] <command> [<args>]\n\nIn the demo: status, log, branch, remote -v, fetch, version.\n");
    default:
      return { code: 1, out: [[true, `git ${args.join(" ")}: this command isn't available in the demo. Try status, log --oneline, branch or remote -v.\n`]] };
  }
}
