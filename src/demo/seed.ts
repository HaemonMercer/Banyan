// 試用版的示範內容（spec「網頁試用版」的「示範內容」）：第一次打開試用工作區時寫進去，之後不再動。
// 一律用 store 的操作建立，不直接改 Yjs。
import type { JSONContent } from "@tiptap/core";
import * as A from "../store/actions";
import { addDays, joinDate } from "../store/database";
import * as D from "../store/dbActions";
import type { Store } from "../store/doc";
import { createDoc, renameDoc } from "../store/docs";
import { boardSize } from "../store/media";
import type { Color, EdgeItem } from "../store/model";
import { addRefs, ensureRefs } from "../store/refs";
import type { MediaHub } from "../media/hub";
import { addCalendar } from "../store/calendar";
import { setCal } from "../ui/calendarSettings";

/** 放圖片、PDF 的白板（seedMedia 用） */
export const START = "從這裡開始";
const TASKS = "待辦";

const W = 280;

/** 今天（本地時間的 YYYY-MM-DD） */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function card(s: Store, boardId: string, md: string, x: number, y: number, opts: { w?: number; color?: Color; idea?: boolean } = {}) {
  const cardId = A.createCard(s, md, { idea: opts.idea });
  const id = A.addItem(s, boardId, { type: "card", cardId, x, y, w: opts.w ?? W, h: null, color: opts.color ?? "default" }).id;
  return { cardId, id };
}

function edge(s: Store, boardId: string, from: string, to: string, label = "", more: Partial<EdgeItem> = {}) {
  A.addItem(s, boardId, { type: "edge", from, to, label, arrow: "end", style: "curve", color: "default", ...more });
}

const p = (text: string): JSONContent => ({ type: "paragraph", content: [{ type: "text", text }] });
const h = (level: number, text: string): JSONContent => ({ type: "heading", attrs: { level }, content: [{ type: "text", text }] });

/** 寫進示範內容；回傳「從這裡開始」白板的 id。整個工作區要是空的 */
export function seedStore(s: Store): string {
  const day = today();
  // 分開好幾步做：資料庫的設定要從快照讀，一個大交易裡讀不到剛建立的
  // ---------- 從這裡開始 ----------
  const start = A.createBoard(s, START);
  {
    const welcome = card(s, start, "# 歡迎使用 Banyan\n\n這是網頁試用版，裡面的東西都可以隨意改、隨意刪。\n\n- 雙擊空白處新增卡片\n- 拖曳卡片調整位置\n- 從卡片邊緣拖出連線", 0, 0, { color: "yellow", w: 320 });
    const cards = card(s, start, "# 卡片庫\n\n每張卡片都收在左側欄的「卡片庫」。同一張卡片可以放在好幾個白板上，改一個地方，其他地方跟著變。", 420, 0);
    const link = card(s, start, "# 把想法連起來\n\n選一張卡片，從邊緣的小圓點拖到另一張，就是一條連線。點連線可以加文字、換箭頭和樣式。", 420, 220, { color: "blue" });
    const md = card(s, start, "# Markdown 也可以\n\n打 `#` 加空白變成標題，`-` 變成清單，`/` 叫出指令選單。\n\n> 引言、**粗體**、*斜體*、`程式碼` 都支援。", 0, 300);
    edge(s, start, welcome.id, cards.id);
    edge(s, start, welcome.id, link.id, "接著看");
    edge(s, start, link.id, md.id, "", { style: "straight", dash: "dash", arrow: "none" });
    A.addItem(s, start, { type: "text", text: "**試試看**：雙擊下面的白板入口，進到下一層。", x: 0, y: 600, w: 320, h: null, color: "default" });

    // 子白板
    const sub = A.createBoardIn(s, "認識白板", { parent: start, at: { x: 130, y: 700 } }).id;
    const s1 = card(s, sub, "# 這是子白板\n\n白板可以一層一層往下開。左上角的路徑可以回到上一層。", 0, 0, { color: "green" });
    const s2 = card(s, sub, "# 心智圖\n\n選一張卡片按 Tab，就會長出下一個節點。", 380, -20);
    const s3 = card(s, sub, "# 區塊與表格\n\n工具列還有區塊、表格、文件和資料庫，都能放在白板上。", 380, 160);
    edge(s, sub, s1.id, s2.id);
    edge(s, sub, s1.id, s3.id);
    A.addItem(s, sub, { type: "section", title: "整理一下", x: -40, y: 380, w: 760, h: 260, color: "gray" });
    card(s, sub, "# 區塊\n\n把相關的東西圈在一起，拖動區塊時裡面的會一起動。", 0, 440, { w: 300 });

    // 文件
    const doc = createDoc(s, start, { x: 820, y: 0, w: 420, h: null }, [
      h(1, "寫作草稿"),
      p("文件是一份可以分章的長文，適合把白板上的想法寫成文章。"),
      h(2, "從白板到文件"),
      p("在白板上選好幾張卡片，按右鍵選「寫成文件」，卡片會依照位置排成段落。"),
      h(2, "匯出"),
      p("文件可以匯出成 Markdown，或是印出來。"),
    ]);
    const docItem = s.getSnapshot().items[start][doc];
    if (docItem?.type === "doc") renameDoc(s, docItem.docId, "寫作草稿");

    // 資料庫：閱讀清單
    const list = D.createDatabase(s, start, { x: 0, y: 860 }, "table");
    D.renameDatabase(s, start, list, "閱讀清單");
    const author = D.addProp(s, start, list, "作者", "text");
    const done = D.addProp(s, start, list, "讀完", "date");
    const db = D.getDb(s, start, list)!;
    const status = db.props.find((x) => x.type === "select")!;
    const [todo, doing, finished] = status.options.map((o) => o.id);
    const books: [string, string, string, string?][] = [
      ["深度工作力", "Cal Newport", finished, addDays(day, -12)],
      ["原子習慣", "James Clear", doing],
      ["卡片盒筆記", "Sönke Ahrens", doing],
      ["思考的框架", "Kenneth Cukier 等", todo],
      ["寫作是最好的自我投資", "Ann Handley", todo],
    ];
    const view = db.views[0].id;
    for (const [name, who, st, at] of books) {
      const id = A.createNamedCard(s, name);
      D.putInDb(s, start, [id], { dbId: list, viewId: view });
      D.setValues(s, id, { [status.id]: st, [author]: who, ...(at ? { [done]: at } : {}) });
    }

    // ---------- 專案規劃：看板與日曆 ----------
    const plan = A.createBoard(s, "專案規劃");
    card(s, plan, "# 專案規劃\n\n這個白板示範資料庫的看板與日曆。拖卡片到另一欄就會改狀態；有日期的卡片也會出現在左側欄的「行事曆」。", 0, 0, { w: 340, color: "purple" });
    const tasks = D.createDatabase(s, plan, { x: 0, y: 220 }, "board");
    D.renameDatabase(s, plan, tasks, TASKS);
    const due = D.addProp(s, plan, tasks, "日期", "date");
    D.addView(s, plan, tasks, "calendar");
    const tdb = D.getDb(s, plan, tasks)!;
    const tst = tdb.props.find((x) => x.type === "select")!;
    const [t0, t1, t2] = tst.options.map((o) => o.id);
    const items: [string, string, string][] = [
      ["整理上週的筆記", t2, addDays(day, -2)],
      ["讀完第三章", t1, day],
      ["和小組討論大綱", t1, joinDate(`${addDays(day, 1)}T14:00`, `${addDays(day, 1)}T15:30`)],
      ["寫第一版草稿", t0, joinDate(addDays(day, 2), addDays(day, 4))],
      ["準備簡報", t0, addDays(day, 6)],
    ];
    for (const [name, st, at] of items) {
      const id = A.createNamedCard(s, name);
      D.putInDb(s, plan, [id], { dbId: tasks, viewId: tdb.views[0].id });
      D.setValues(s, id, { [tst.id]: st, [due]: at });
    }

    // ---------- 只在卡片庫的卡片與想法 ----------
    const loose: [string, boolean][] = [
      ["# 好的筆記是寫給未來的自己\n\n三個月後再看，還看得懂嗎？", true],
      ["# 一張卡片一個想法\n\n想法拆小，才容易重新組合。", true],
      ["# 想法：把讀書心得畫成白板\n\n每本書一個子白板，重點用卡片，彼此的關係用連線。", true],
      ["# 會議紀錄範本\n\n- 日期\n- 出席\n- 決定\n- 待辦", false],
      ["# 每週回顧\n\n1. 這週完成了什麼\n2. 卡在哪裡\n3. 下週最重要的三件事", false],
      ["# 名詞：Zettelkasten\n\n德文的「卡片盒」，一種用卡片互相連結來累積知識的筆記方法。", false],
    ];
    for (const [md, idea] of loose) A.createCard(s, md, { idea });

    // ---------- 文獻庫 ----------
    ensureRefs(s);
    addRefs(s, [
      { csl: { type: "book", title: "How to Take Smart Notes", author: [{ family: "Ahrens", given: "Sönke" }], issued: { "date-parts": [[2017]] }, publisher: "CreateSpace", ISBN: "9781542866507" }, tags: ["筆記"] },
      { csl: { type: "book", title: "Deep Work", author: [{ family: "Newport", given: "Cal" }], issued: { "date-parts": [[2016]] }, publisher: "Grand Central Publishing" }, tags: ["專注"] },
      { csl: { type: "article-journal", title: "As We May Think", author: [{ family: "Bush", given: "Vannevar" }], issued: { "date-parts": [[1945, 7]] }, "container-title": "The Atlantic Monthly", volume: "176", issue: "1", page: "101-108" }, notes: "提出 Memex 的構想，常被視為超文本的起點。" },
      { csl: { type: "webpage", title: "Zettelkasten", "container-title": "Wikipedia", URL: "https://en.wikipedia.org/wiki/Zettelkasten", issued: { "date-parts": [[2024]] } } },
    ]);
  }
  s.undo.clear();
  return start;
}

/** 一打開就看到「從這裡開始」，縮小一點讓卡片都看得到（試用工作區用預設的 banyan 資料庫，存的鍵沒有後綴） */
export function seedView(s: Store, boardId: string) {
  localStorage.setItem("banyan.page", JSON.stringify({ kind: "board", id: boardId }));
  localStorage.setItem(`banyan.cam.${boardId}`, JSON.stringify({ x: 60, y: 90, z: 0.75 }));
  // 「待辦」加進行事曆（行事曆的清單存在這台裝置，從空的開始）
  const tasks = D.allDatabases(s).find(({ db }) => db.title === TASKS);
  if (tasks) setCal((c) => addCalendar(c, tasks.db.id));
}

/** 示範的圖片與 PDF：放進媒體庫，並擺在「從這裡開始」右邊 */
const FILES: { file: string; name: string; x: number; y: number }[] = [
  { file: "banyan-tree.svg", name: "榕樹", x: 1320, y: 0 },
  { file: "workspace.svg", name: "工作桌", x: 1320, y: 300 },
  { file: "banyan-guide.pdf", name: "Banyan 快速上手", x: 1760, y: 0 },
];

export async function seedMedia(s: Store, hub: MediaHub, boardId: string) {
  const base = import.meta.env.BASE_URL;
  const blobs = await Promise.all(FILES.map((f) => fetch(`${base}demo/${f.file}`).then((r) => (r.ok ? r.blob() : null), () => null)));
  for (const [i, f] of FILES.entries()) {
    const blob = blobs[i];
    if (!blob) continue;
    const r = await hub.add([{ blob, name: `${f.name}.${f.file.split(".").pop()}` }]);
    const m = r.media[0];
    if (!m) continue;
    const size = m.kind === "image" ? { w: 380, h: Math.round((380 * m.h) / Math.max(1, m.w)) } : boardSize(m);
    s.transact(() => A.addItem(s, boardId, { type: "image", media: m.id, x: f.x, y: f.y, ...size }));
  }
  s.undo.clear();
}
