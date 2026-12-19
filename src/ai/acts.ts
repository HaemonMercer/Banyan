// 「AI 的修改」裡一列一列的說明（spec「伺服器的 MCP 第三批起」設計圖 98j、98k）：
// 從 changes.ts 記下的欄位修改整理出「新增區塊「…」」「移動 11 張卡片」「刪除白板「…」」，每一列可以單獨還原。
// 在伺服器上改完時就算好存進批次：刪掉的東西之後就查不到名字了。
import type { JSONContent } from "@tiptap/core";

import { isLoose, type Store } from "../store/doc";
import { isBox, type BoxItem, type Item } from "../store/model";
import { nameOf } from "../store/versions";
import { keyOf, type Change } from "./changes";

export type ActIcon = "section" | "card" | "link" | "board" | "table" | "text" | "mindmap" | "move" | "pencil" | "trash" | "doc" | "media" | "folder" | "ref" | "template" | "note" | "project";

export interface Act {
  key: string;
  icon: ActIcon;
  text: string;
  note: string;
  /** 在哪個白板（或資料庫、其他）；同一組排在一起 */
  group: { id: string; name: string; board?: string };
  /** 這一列包含哪些修改（Change 的位置） */
  paths: string[];
  /** 刪掉的東西（98k） */
  gone?: true;
}

type J = Record<string, unknown>;
const mapOf = (v: unknown): J => ((v as { $map?: J } | undefined)?.$map ?? {}) as J;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const cut = (t: string, n = 30) => (t.length > n ? `${t.slice(0, n)}…` : t);
const q = (t: string) => `「${cut(t)}」`;

/** 一段內容（JSON）的純文字，不用先放進文件 */
function plainOf(v: unknown): string {
  const x = (v as { $xml?: JSONContent } | undefined)?.$xml;
  if (!x) return str(v);
  const walk = (n: JSONContent): string => n.text ?? (n.content ?? []).map(walk).join(["doc", "bulletList", "orderedList", "listItem"].includes(n.type ?? "") ? "\n" : "");
  return walk(x).trim();
}

const firstLine = (t: string) => t.split("\n").find((l) => l.trim())?.trim() ?? "";
/** 卡片（JSON）的名字 */
function cardTitle(v: unknown): string {
  const m = mapOf(v);
  const ref = mapOf(m.ref);
  return str(ref.title) || firstLine(plainOf(m.body)) || "未命名卡片";
}

const ROOT_WORD: Record<string, [string, ActIcon]> = {
  cards: ["卡片", "card"],
  docs: ["文件", "doc"],
  media: ["媒體", "media"],
  mediaFolders: ["資料夾", "folder"],
  collections: ["收藏集", "ref"],
  templates: ["模板", "template"],
  slideThemes: ["簡報主題", "media"],
  projects: ["專案", "project"],
  annotations: ["標註", "note"],
};

const GEO = new Set(["x", "y", "w", "h", "z"]);
const MIND = (k: string) => k.startsWith("mind");

export interface ActInput {
  changes: Change[];
  /** 已經用卡片的樣子顯示的（改內文、填格子、新增），不重複列 */
  shown: Set<string>;
  /** 已經用表格顯示的資料庫 */
  tables: Set<string>;
}

export function actsOf(s: Store, { changes, shown, tables }: ActInput): Act[] {
  const snap = s.getSnapshot();
  const out: Act[] = [];
  const used = new Set<Change>();
  const boardTitle = (id: string) => snap.boards[id]?.title || str(mapOf(changes.find((c) => c.p[0] === "boards" && c.p[1] === id && c.p.length === 2)?.b).title) || (isLoose(id) ? "資料庫" : "未命名白板");
  const add = (icon: ActIcon, text: string, note: string, group: Act["group"], cs: Change[], gone = false) => {
    if (!cs.length) return;
    cs.forEach((c) => used.add(c));
    out.push({ key: `row:${keyOf(cs[0].p)}`, icon, text, note, group, paths: cs.map((c) => keyOf(c.p)), ...(gone && { gone: true as const }) });
  };
  const boardGroup = (id: string): Act["group"] => (isLoose(id) ? { id: "db", name: "資料庫" } : { id, name: boardTitle(id), ...(snap.boards[id] && { board: id }) });
  const other: Act["group"] = { id: "", name: "其他" };
  const trash: Act["group"] = { id: "trash", name: "刪掉的" };
  const live = changes.filter((c) => c.p.length >= 2);
  const isWhole = (c: Change) => c.p.length === 2;
  const itemChange = (c: Change) => c.p[0] === "boards" && c.p[2] === "items" && c.p.length >= 4;

  // ---------- 刪掉的 ----------
  const goneBoards = live.filter((c) => c.p[0] === "boards" && isWhole(c) && c.a === undefined);
  const goneIds = new Set(goneBoards.map((c) => c.p[1]));
  const under = (c: Change): string => {
    let id = c.p[1];
    for (let n = 0; n < 50; n++) {
      const up = str(mapOf(goneBoards.find((x) => x.p[1] === id)?.b).parent);
      if (!up || !goneIds.has(up)) return id;
      id = up;
    }
    return id;
  };
  const docsIn = (b: unknown) => new Set(Object.values(mapOf(mapOf(b).items)).flatMap((i) => (mapOf(i).type === "doc" ? [str(mapOf(i).docId)] : [])));
  for (const c of goneBoards) {
    if (under(c) !== c.p[1]) continue;
    const all = goneBoards.filter((x) => under(x) === c.p[1]);
    const ids = new Set(all.map((x) => x.p[1]));
    const docs = new Set(all.flatMap((x) => [...docsIn(x.b)]));
    const props = new Set(all.flatMap((x) => Object.values(mapOf(mapOf(x.b).items)).flatMap((i) => Object.keys(mapOf(mapOf(i).props)))));
    const more = live.filter(
      (x) =>
        (x.p[0] === "docs" && isWhole(x) && x.a === undefined && docs.has(x.p[1])) ||
        (itemChange(x) && x.p.length === 4 && x.a === undefined && mapOf(x.b).type === "board" && ids.has(str(mapOf(x.b).boardId))) ||
        (x.p[0] === "cards" && x.p.length === 3 && x.p[2].startsWith("p:") && props.has(x.p[2].slice(2))),
    );
    const m = mapOf(c.b);
    const up = str(m.parent);
    const n = Object.keys(mapOf(m.items)).length;
    const db = isLoose(c.p[1]) ? Object.values(mapOf(m.items)).find((i) => mapOf(i).type === "database") : undefined;
    if (db) add("table", `資料庫${q(str(mapOf(db).title) || "未命名資料庫")}`, `${Math.max(0, n - 1)} 列`, trash, [...all, ...more], true);
    else add("board", `白板${q(str(m.title) || "未命名白板")}`, [up ? boardTitle(up) : "最上層", [`${n} 個物件`, all.length > 1 && `${all.length - 1} 個子白板`].filter(Boolean).join("、")].join("・"), trash, [...all, ...more], true);
  }
  for (const c of live) {
    if (used.has(c) || !isWhole(c) || c.a !== undefined || c.p[0] === "boards") continue;
    const [word, icon] = ROOT_WORD[c.p[0]] ?? ["項目", "pencil"];
    const m = mapOf(c.b);
    if (c.p[0] === "cards") {
      const places = live.filter((x) => itemChange(x) && x.p.length === 4 && x.a === undefined && mapOf(x.b).cardId === c.p[1]);
      const ends = new Set(places.map((x) => x.p[3]));
      const lines = live.filter((x) => itemChange(x) && x.p.length === 4 && x.a === undefined && mapOf(x.b).type === "edge" && (ends.has(str(mapOf(x.b).from)) || ends.has(str(mapOf(x.b).to))) && !used.has(x));
      const where = [...new Set(places.map((x) => boardTitle(x.p[1])))];
      add(m.ref ? "ref" : "card", cardTitle(c.b), where.length ? where.join("、") : "沒有放在白板上", trash, [c, ...places, ...lines], true);
    } else add(icon, `${word}${q(str(m.name) || str(m.title) || "未命名")}`, "", trash, [c], true);
  }

  // ---------- 白板與上面的物件 ----------
  const itemName = (b: string, id: string): string => {
    const it: Item | undefined = snap.items[b]?.[id];
    const old = mapOf(live.find((c) => itemChange(c) && c.p.length === 4 && c.p[1] === b && c.p[3] === id)?.b);
    if (!it) return str(old.title) || firstLine(plainOf(old.doc) || str(old.text)) || (old.cardId ? nameOf(s, "card", str(old.cardId)) : "") || "已刪除的物件";
    if (it.type === "card") return snap.cards[it.cardId]?.name || "未命名卡片";
    if (it.type === "section" || it.type === "database") return it.title || (it.type === "section" ? "未命名區塊" : "未命名資料庫");
    if (it.type === "text" || it.type === "node") return firstLine(it.text) || "空白";
    if (it.type === "board") return boardTitle(it.boardId);
    if (it.type === "doc") return snap.docs[it.docId]?.name || "未命名文件";
    if (it.type === "image") return snap.media[it.media]?.name || "未命名媒體";
    return it.type === "table" ? "表格" : "連線";
  };
  const inside = (b: string, sec: Item): number => {
    if (!isBox(sec)) return 0;
    const all = Object.values(snap.items[b] ?? {}).filter((x): x is BoxItem => isBox(x) && x.type === "card" && !x.dbId);
    const h = sec.h ?? 0;
    return all.filter((x) => x.x + x.w / 2 >= sec.x && x.x + x.w / 2 <= sec.x + sec.w && x.y + 40 >= sec.y && x.y + 40 <= sec.y + h).length;
  };
  const boards = [...new Set(live.filter((c) => c.p[0] === "boards" && !goneIds.has(c.p[1])).map((c) => c.p[1]))];
  for (const b of boards) {
    const g = boardGroup(b);
    const mine = live.filter((c) => c.p[0] === "boards" && c.p[1] === b && !used.has(c));
    const made = mine.find(isWhole);
    if (made) {
      const items = Object.values(snap.items[b] ?? {});
      const count = (t: Item["type"], w: string) => {
        const n = items.filter((i) => i.type === t).length;
        return n ? `${n} ${w}` : "";
      };
      const db = isLoose(b) ? items.find((i) => i.type === "database") : undefined;
      if (db) add("table", `建立資料庫${q(itemName(b, db.id))}`, count("card", "列") || "還沒有列", g, [made]);
      else {
        const up = snap.boards[b]?.parentId;
        const entry = live.filter((c) => itemChange(c) && c.p.length === 4 && c.b === undefined && mapOf(c.a).boardId === b);
        const note = [count("section", "個區塊"), count("card", "張卡片"), count("node", "個節點"), count("edge", "條連線"), count("image", "個媒體"), count("doc", "份文件"), count("table", "個表格"), count("text", "個文字")].filter(Boolean).join("、");
        add("board", `建立${up ? "子" : ""}白板${q(boardTitle(b))}`, [up ? `放在「${boardTitle(up)}」裡` : "", note].filter(Boolean).join("・") || "空白", g, [made, ...entry]);
      }
      continue;
    }
    const title = mine.filter((c) => c.p[2] === "title");
    add("pencil", `改名為${q(boardTitle(b))}`, title[0] ? `原本是「${str(title[0].b)}」` : "", g, title);
    const moved = mine.filter((c) => c.p[2] === "parent" || c.p[2] === "order");
    if (moved.some((c) => c.p[2] === "parent")) {
      const up = snap.boards[b]?.parentId;
      const entry = live.filter((c) => itemChange(c) && c.p.length === 4 && mapOf(c.a ?? c.b).boardId === b);
      add("board", `移動白板${q(boardTitle(b))}`, up ? `放到「${boardTitle(up)}」裡` : "放到最上層", g, [...moved, ...entry]);
    }
    const items = mine.filter((c) => itemChange(c) && !used.has(c));
    const byItem = new Map<string, Change[]>();
    for (const c of items) byItem.set(c.p[3], [...(byItem.get(c.p[3]) ?? []), c]);
    const bag = new Map<string, { icon: ActIcon; text: (n: number) => string; note: string; cs: Change[]; n: number }>();
    const put = (k: string, icon: ActIcon, text: (n: number) => string, cs: Change[], note = "") => {
      const x = bag.get(k) ?? { icon, text, note, cs: [], n: 0 };
      x.cs.push(...cs);
      x.n++;
      bag.set(k, x);
    };
    for (const [id, cs] of byItem) {
      const one = cs.find((c) => c.p.length === 4);
      const it = snap.items[b]?.[id];
      if (one && one.b === undefined) {
        const m = mapOf(one.a);
        // 新增的卡片放進資料庫、填格子：表格裡已經有了
        if (m.type === "card" && m.dbId && shown.has(str(m.cardId))) {
          used.add(one);
          continue;
        }
        if (m.type === "section") add("section", `新增區塊${q(str(m.title) || "未命名區塊")}`, it ? `${inside(b, it)} 張卡片` : "", g, cs);
        else if (m.type === "edge") add("link", `「${cut(itemName(b, str(m.from)), 20)}」→「${cut(itemName(b, str(m.to)), 20)}」`, `新增連線${m.label ? `：${cut(str(m.label))}` : ""}`, g, cs);
        else if (m.type === "database") add("table", `${m.source ? "放上" : "建立"}資料庫${q(itemName(b, id))}`, "", g, cs);
        else if (m.type === "doc") add("doc", `新增文件${q(itemName(b, id))}`, "", g, [...cs, ...live.filter((c) => c.p[0] === "docs" && isWhole(c) && c.p[1] === m.docId)]);
        else if (m.type === "table") add("table", "新增表格", "", g, cs);
        else if (m.type === "card" && m.dbId) put("rows", "table", (n) => `把 ${n} 張卡片放進資料庫${q(itemName(b, str(m.dbId)))}`, cs);
        else if (m.type === "card") put("card", "card", (n) => `放進 ${n} 張卡片`, cs);
        else if (m.type === "node") put("node", "mindmap", (n) => `新增 ${n} 個心智圖節點`, cs);
        else if (m.type === "text") put("text", "text", (n) => `新增 ${n} 個文字`, cs);
        else if (m.type === "image") put("image", "media", (n) => `放進 ${n} 個媒體`, cs);
        else put("new", "pencil", (n) => `新增 ${n} 個物件`, cs);
        continue;
      }
      if (one && one.a === undefined) {
        const m = mapOf(one.b);
        if (m.type === "database") add("table", `資料庫${q(str(m.title) || "未命名資料庫")}`, g.name, trash, cs, true);
        else if (m.type === "edge") put("-edge", "link", (n) => `拿掉 ${n} 條連線`, cs);
        else if (m.type === "card" && m.dbId) put("-rows", "table", (n) => `從資料庫拿出 ${n} 張卡片`, cs, "卡片還在卡片庫");
        else if (m.type === "card") put("-card", "card", (n) => `從白板拿掉 ${n} 張卡片`, cs, "卡片還在卡片庫");
        else put("-other", "pencil", (n) => `從白板拿掉 ${n} 個物件`, cs);
        continue;
      }
      if (it?.type === "database") {
        dbActs(b, id, it.title || "未命名資料庫", cs);
        continue;
      }
      const keys = cs.map((c) => c.p[4]);
      if (keys.some(MIND)) put("mind", "mindmap", (n) => `調整 ${n} 個心智圖節點`, cs);
      else if (keys.some((k) => k === "dbId")) put("db", "table", (n) => `${n} 張卡片放進或拿出資料庫`, cs);
      else if (keys.every((k) => GEO.has(k))) it?.type === "card" ? put("move", "move", (n) => `移動 ${n} 張卡片`, cs) : put("geo", "move", (n) => `移動 ${n} 個物件`, cs);
      else if (it && ["text", "node", "section", "edge"].includes(it.type) && keys.some((k) => ["doc", "text", "title", "label"].includes(k)))
        add(it.type === "edge" ? "link" : "pencil", `改了${q(itemName(b, id))}`, it.type === "edge" ? "連線的文字" : "文字", g, cs);
      else put("look", "pencil", (n) => `改了 ${n} 個物件`, cs);
    }
    bag.forEach((x) => add(x.icon, x.text(x.n), x.note, g, x.cs));
    // 剩下的（順序等）
    add("move", "調整白板的順序", "", g, mine.filter((c) => !used.has(c)));
  }

  function dbActs(b: string, id: string, name: string, cs: Change[]) {
    const g = { id: `db:${id}`, name: `資料庫「${cut(name)}」`, ...(snap.boards[b] && { board: b }) };
    const db = snap.items[b]?.[id];
    if (db?.type !== "database") return;
    for (const c of cs) {
      if (used.has(c)) continue;
      const k = c.p[4];
      if (k === "props") {
        const was = c.b as { name?: string; options?: unknown[] } | undefined;
        const now = c.a as { name?: string; options?: unknown[] } | undefined;
        // 填格子時順便加的選項：表格裡看得出來
        if (was && now && tables.has(id) && was.name === now.name && (now.options?.length ?? 0) > (was.options?.length ?? 0)) {
          used.add(c);
          continue;
        }
        const values = live.filter((x) => x.p[0] === "cards" && x.p.length === 3 && x.p[2] === `p:${c.p[5]}`);
        if (!was) add("table", `新增欄位${q(now?.name ?? "")}`, "", g, [c]);
        else if (!now) add("table", `欄位${q(was.name ?? "")}`, `${name}・${values.length} 格`, trash, [c, ...values], true);
        else add("table", `改了欄位${q(now.name ?? "")}`, was.name !== now.name ? `原本是「${was.name}」` : "", g, [c]);
      }
    }
    const views = new Map<string, Change[]>();
    for (const c of cs) if (!used.has(c) && c.p[4] === "views" && c.p[5]) views.set(c.p[5], [...(views.get(c.p[5]) ?? []), c]);
    views.forEach((v, vid) => {
      const whole = v.find((c) => c.p.length === 6);
      const label = db.views.find((x) => x.id === vid)?.name || str(mapOf(whole?.b).name) || "未命名";
      add("table", `${!whole ? "改了" : whole.b === undefined ? "新增" : "拿掉"}檢視${q(label)}`, "", g, v);
    });
    const title = cs.filter((c) => c.p[4] === "title");
    add("pencil", `改名為${q(name)}`, title[0] ? `原本是「${str(title[0].b)}」` : "", g, title);
    add("table", "改了資料庫的設定", "", g, cs.filter((c) => !used.has(c)));
  }

  // ---------- 其他 ----------
  const tops = new Map<string, Change[]>();
  for (const c of live) if (!used.has(c) && c.p[0] !== "boards" && !(c.p[0] === "cards" && shown.has(c.p[1]))) tops.set(keyOf(c.p.slice(0, 2)), [...(tops.get(keyOf(c.p.slice(0, 2))) ?? []), c]);
  for (const cs of tops.values()) {
    const [root, id] = cs[0].p;
    const [word, icon] = ROOT_WORD[root] ?? ["項目", "pencil"];
    const m = s[root as "cards"].get(id);
    const name = root === "cards" ? snap.cards[id]?.name || "未命名卡片" : str(m?.get("name")) || str(m?.get("title")) || "未命名";
    const fresh = cs.find(isWhole)?.b === undefined && cs.some(isWhole);
    const keys = new Set(cs.map((c) => c.p[2]));
    const note =
      root === "cards" ? (keys.has("ref") ? "書目" : keys.has("attach") ? "附件" : [...keys].every((k) => k?.startsWith("p:")) ? "資料庫的格子" : keys.has("anno") ? "標註" : "")
      : root === "media" ? (keys.has("content") ? "檔案內容" : keys.has("folder") ? "換資料夾" : keys.has("name") ? "名稱" : "")
      : "";
    add(root === "cards" && snap.cards[id]?.ref ? "ref" : root === "cards" && snap.cards[id]?.anno ? "note" : icon, `${fresh ? "新增" : "改了"}${word}${q(name)}`, note, other, cs);
  }
  return out;
}

/** 一句話：整批主要做了什麼 */
export function actsText(acts: Act[]): string[] {
  const gone = acts.filter((a) => a.gone).length;
  const rest = acts.filter((a) => !a.gone);
  const groups = [...new Map(rest.map((a) => [a.group.id, a.group])).values()];
  const out: string[] = [];
  const made = rest.filter((a) => a.text.startsWith("建立"));
  if (made.length) out.push(made.length === 1 ? made[0].text : `${made[0].text}等 ${made.length} 個`);
  const boards = groups.filter((g) => g.board && !g.id.startsWith("db:") && rest.some((a) => a.group.id === g.id && !a.text.startsWith("建立")));
  if (boards.length) out.push(boards.length === 1 ? `整理「${cut(boards[0].name)}」白板` : `整理 ${boards.length} 個白板`);
  const dbs = groups.filter((g) => g.id.startsWith("db:"));
  if (dbs.length) out.push(dbs.length === 1 ? `改了${dbs[0].name}` : `改了 ${dbs.length} 個資料庫`);
  const others = rest.filter((a) => a.group.id === "");
  if (others.length) out.push(others.length === 1 ? others[0].text : `${others[0].text}等 ${others.length} 項`);
  if (gone) out.push(`刪除 ${gone} 項`);
  return out;
}

