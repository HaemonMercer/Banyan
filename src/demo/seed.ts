import { addDays, today } from "../journal/journal";
import { addCard, addEdge } from "../desk/board";
import { FILE_TEMPLATES } from "../desk/deskTemplates";
import { serializeFile, type DeskFile } from "../desk/file";
import { addCard as addTask, addCheck, starterTasks, type TaskBoard } from "../desk/tasks";
import { addItems, blankItem, emptyLibrary, serializeLibrary, type Item } from "../drawer/model";

/**
 * 網頁 Demo 的示範資料（`npm run build:demo`，`VITE_DEMO=1`）：第一次打開時寫進 localStorage，
 * 讓沒有安裝 App 的人一打開就看得到日記、頁面、Desk、Drawer 的樣子。
 * 這裡是純函式：回傳「localStorage 鍵 → 內容」，鍵和各個 store 的 localStorage 實作一樣。
 */

const template = (id: string): DeskFile => FILE_TEMPLATES.find((t) => t.id === id)!.make();

function journalEntries(now: string): Record<string, string> {
  const y = addDays(now, -1);
  const t = addDays(now, 1);
  return {
    [now]: `Welcome to the **Banyan** web demo. Everything here is stored in this browser only.

- { } 09:30 Try typing \`/\` on an empty line for the block menu
- { } Open [[Getting started]] and follow the links
- {x} Read [[@ahrens2017]] notes
- { } Plan the demo [[${t}]]

## Notes

Blocks are **Markdown** underneath — select some text to format it, or drag a block by its handle.

> Tip: press **Alt + Shift + 2** for Desk and **Alt + Shift + 3** for Drawer.
`,
    [y]: `- {x} 14:00-15:00 Weekly sync with the team
- {x} Sketch the [[Project ideas]] whiteboard
- { } Reply to emails

Wrote down a few thoughts in [[Project ideas]].
`,
  };
}

const PAGES: Record<string, string> = {
  "Getting started": `# Getting started

Banyan is a desktop app for notes, journals and documents. This web demo runs the same interface in your browser.

## What to try

1. **Journal** — today's page is on the home screen. Tasks use \`{ }\` and can be scheduled to another day.
2. **Pages** — type \`[[\` to link a page. Backlinks show at the bottom of each page.
3. **Desk** — whiteboards, Word documents, slides, spreadsheets and a task board in one file.
4. **Drawer** — a reference library with citations like [[@ahrens2017]].

## Formatting

- **Bold**, *italic*, ~~strikethrough~~ and \`code\`
- [ ] Checklists
- [x] Done items

\`\`\`ts
function hello(name: string) {
  return \`Hello, \${name}!\`;
}
\`\`\`

See also [[Project ideas]].
`,
  "Project ideas": `# Project ideas

- A reading tracker that links books to journal entries
- A garden planner with a whiteboard per season
- Weekly review template

Related: [[Getting started]]
`,
  "@ahrens2017": `# How to Take Smart Notes

- Write notes in your own words.
- Link each new note to existing ones.
- Notes are building blocks for writing.
`,
};

function projectTasks(now: string): TaskBoard {
  let b = starterTasks();
  const [todo, doing, done] = b.lists.map((l) => l.id);
  const add = (list: string, title: string, patch: Parameters<typeof addTask>[3] = {}) => {
    const r = addTask(b, list, title, patch);
    b = r.board;
    return r.id;
  };
  const plan = add(todo, "Plan the milestones", { due: addDays(now, 2), labels: ["blue"] });
  b = addCheck(addCheck(b, plan, "Define scope"), plan, "Set dates");
  add(todo, "Find the people", { due: addDays(now, 5) });
  add(doing, "Write the project brief", { due: now, time: "16:00", labels: ["orange"] });
  add(done, "Kick-off meeting", { done: true, due: addDays(now, -1), labels: ["green"] });
  return b;
}

function demoFiles(now: string): Record<string, string> {
  const project = template("project");
  let board = project.board;
  const card = addCard(board, { kind: "page", name: "Project ideas" }, 960, 0);
  board = card.board;
  const first = board.cards.find((c) => c.ref.kind === "note");
  if (first) board = addEdge(board, first.id, card.id).board;
  return {
    "Demo project": serializeFile({ ...project, board, tasks: projectTasks(now) }),
    "Research notes": serializeFile(template("research")),
    "Pitch deck": serializeFile(template("presentation")),
  };
}

function demoLibrary(): string {
  const item = (patch: Partial<Item>): Item => ({ ...blankItem(patch.type ?? "book"), ...patch });
  const lib = addItems(emptyLibrary(), [
    item({
      type: "book",
      title: "How to Take Smart Notes",
      creators: [{ family: "Ahrens", given: "Sönke", role: "author" }],
      date: "2017",
      publisher: "CreateSpace",
      key: "ahrens2017",
      tags: ["notes", "writing"],
    }),
    item({
      type: "article",
      title: "As We May Think",
      creators: [{ family: "Bush", given: "Vannevar", role: "author" }],
      date: "1945-07",
      container: "The Atlantic Monthly",
      volume: "176",
      issue: "1",
      pages: "101-108",
      key: "bush1945",
      tags: ["history"],
    }),
  ]);
  return serializeLibrary(lib);
}

/** 示範資料：localStorage 鍵 → 內容 */
export function demoSeed(now = today()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [d, v] of Object.entries(journalEntries(now))) out[`banyan.journal.${d}`] = v;
  for (const [n, v] of Object.entries(PAGES)) out[`banyan.page.${n}`] = v;
  for (const [n, v] of Object.entries(demoFiles(now))) out[`banyan.desk.${n}`] = v;
  out["banyan.drawer"] = demoLibrary();
  return out;
}

export const DEMO_FLAG = "banyan.demoSeeded";

/** 第一次打開 Demo 時寫入示範資料（已經寫過就不動，使用者改過的內容保留） */
export function seedDemo(storage: Storage): void {
  try {
    if (storage.getItem(DEMO_FLAG)) return;
    for (const [k, v] of Object.entries(demoSeed())) if (storage.getItem(k) === null) storage.setItem(k, v);
    storage.setItem(DEMO_FLAG, "1");
  } catch {
    // 私密視窗或封鎖網站資料：沒有示範資料也能用
  }
}

/** 清掉所有 Banyan 的資料，重新寫入示範資料 */
export function resetDemo(storage: Storage): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith("banyan.")) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    /* 同上 */
  }
  seedDemo(storage);
}
