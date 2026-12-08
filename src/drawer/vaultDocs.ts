import { keyOf, merge3, same, type Op, type Rec, type ServerRecord, type SyncState } from "./vaultSync";

/**
 * Vault 同步的文件部分（純函式；I/O 在 `vault.ts`）：日記、頁面、每天的白板、Desk 檔案與範本、樣式、Git 的提交筆記。
 * 伺服器上一份文件是一筆紀錄 `{ id, text }`（id 是日期、頁面名稱、檔名…），基準版和 Drawer 共用 `SyncState.base`。
 *
 * - 推：本機和基準版不同的送出（`prev` 是基準版）；本機變空白而基準版有內容＝刪除。
 * - 拉：本機沒改就換成伺服器的；兩邊都改了就三方合併（Markdown 照行、JSON 照最上層的欄位），合併的結果下一輪送出。
 * - 第一次碰到（沒有基準版，本機和伺服器各有不同的內容）：留本機的、不記基準版，推上去時伺服器把它的版本記成衝突
 *   （設定畫面 Restore 救得回來），兩邊的內容都不會不見。
 */

export type DocKind = "journals" | "pages" | "dayboards" | "desk" | "templates" | "styles" | "gitnotes" | "itemboards" | "catalogboards";
export const DOC_KINDS: DocKind[] = ["journals", "pages", "dayboards", "desk", "templates", "styles", "gitnotes", "itemboards", "catalogboards"];

/**
 * 舊的伺服器不認得的種類（Banyan Git 的提交筆記 `gitnotes`，`git/notes.ts`；Drawer 條目的白板 `itemboards`，`drawer/itemBoards.ts`；
 * 日記白板的 Catalog `catalogboards`，`journal/catalogs.ts`）：伺服器的 `/api/v1/hello` 列了才送，
 * 拉的時候用 `with=` 要（伺服器不會給沒要的用戶端，舊版 Banyan 拿到不認得的種類會出錯）。
 */
export const OPT_IN_KINDS: DocKind[] = ["gitnotes", "itemboards", "catalogboards"];

/** 內容是 JSON 的種類（照欄位合併） */
const JSON_KINDS = new Set<DocKind>(["dayboards", "desk", "templates", "styles", "gitnotes", "itemboards", "catalogboards"]);

export const isDocKind = (k: string): k is DocKind => (DOC_KINDS as string[]).includes(k);

const blank = (s: string | undefined) => !s || !s.trim();

/* ─── 三方合併 ─── */

/** LCS 對齊：a 的每一行對到 b 的第幾行（沒對到是 -1）。太大就放棄（回傳 null） */
function align(a: string[], b: string[]): Int32Array | null {
  const n = a.length;
  const m = b.length;
  const out = new Int32Array(n).fill(-1);
  if (!n || !m) return out;
  if (n * m > 6_000_000) return null;
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) out[i++] = j++;
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
    else j++;
  }
  return out;
}

const eq = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);

/** 一邊對基準版改了哪一段：[開頭, 基準版裡的結尾, 新的內容] */
function changedSpan(base: string, s: string): [number, number, string] {
  let p = 0;
  while (p < base.length && p < s.length && base[p] === s[p]) p++;
  let q = 0;
  while (q < base.length - p && q < s.length - p && base[base.length - 1 - q] === s[s.length - 1 - q]) q++;
  return [p, base.length - q, s.slice(p, s.length - q)];
}

/**
 * 同一行兩邊都改了：各自只改了一段、而且兩段不重疊（也不相鄰到分不出先後）就合成一行
 * （「I like tea」→ 一邊改成「We like tea」、一邊改成「I like green tea」→「We like green tea」）；否則 null。
 */
export function mergeLine(base: string, a: string, b: string): string | null {
  if (a === b) return a;
  const [as, ae, at] = changedSpan(base, a);
  const [bs, be, bt] = changedSpan(base, b);
  if (ae < bs) return base.slice(0, as) + at + base.slice(ae, bs) + bt + base.slice(be);
  if (be < as) return base.slice(0, bs) + bt + base.slice(be, as) + at + base.slice(ae);
  return null;
}

/**
 * 照行的三方合併（diff3）：只有一邊改的段落用改的那邊；兩邊改成一樣的用其中一個；
 * 兩邊改得不一樣的段落兩個都留（先本機、再伺服器），不丟任何人寫的字。
 */
export function mergeLines(base: string, local: string, server: string): string {
  if (local === server) return local;
  if (local === base) return server;
  if (server === base) return local;
  const o = base.split("\n");
  const a = local.split("\n");
  const b = server.split("\n");
  // 先去掉三邊共同的開頭與結尾，對齊的範圍小很多
  let head = 0;
  while (head < o.length && head < a.length && head < b.length && o[head] === a[head] && o[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < o.length - head &&
    tail < a.length - head &&
    tail < b.length - head &&
    o[o.length - 1 - tail] === a[a.length - 1 - tail] &&
    o[o.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const om = o.slice(head, o.length - tail);
  const am = a.slice(head, a.length - tail);
  const bm = b.slice(head, b.length - tail);
  const ma = align(om, am);
  const mb = align(om, bm);
  const mid: string[] = [];
  const chunk = (oc: string[], ac: string[], bc: string[]) => {
    if (eq(ac, oc)) mid.push(...bc);
    else if (eq(bc, oc) || eq(ac, bc)) mid.push(...ac);
    else if (ac.length === oc.length && bc.length === oc.length) {
      // 兩邊都是逐行修改（行數沒變）：一行一行合併，相鄰的兩行各改各的也不算衝突
      oc.forEach((line, i) => {
        if (ac[i] === line || ac[i] === bc[i]) mid.push(bc[i]);
        else if (bc[i] === line) mid.push(ac[i]);
        else {
          // 同一行兩邊都改了（多人同時編輯同一段）：改的地方不重疊就合成一行，重疊才兩行都留
          const one = mergeLine(line, ac[i], bc[i]);
          if (one !== null) mid.push(one);
          else mid.push(ac[i], bc[i]);
        }
      });
    } else mid.push(...ac, ...bc);
  };
  if (!ma || !mb) chunk(om, am, bm);
  else {
    let i = 0;
    let ja = 0;
    let jb = 0;
    for (let k = 0; k < om.length; k++) {
      if (ma[k] < 0 || mb[k] < 0) continue;
      chunk(om.slice(i, k), am.slice(ja, ma[k]), bm.slice(jb, mb[k]));
      mid.push(om[k]);
      i = k + 1;
      ja = ma[k] + 1;
      jb = mb[k] + 1;
    }
    chunk(om.slice(i), am.slice(ja), bm.slice(jb));
  }
  return [...o.slice(0, head), ...mid, ...o.slice(o.length - tail)].join("\n");
}

function parseObj(s: string): Rec | null {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** 兩邊都改了的一份文件：JSON 照最上層欄位合併（兩邊改同一個欄位用本機的），其他照行合併 */
export function mergeDoc(kind: DocKind, base: string, local: string, server: string): string {
  if (JSON_KINDS.has(kind)) {
    const [o, a, b] = [parseObj(base), parseObj(local), parseObj(server)];
    if (o && a && b) return JSON.stringify(merge3(o, a, b));
  }
  return mergeLines(base, local, server);
}

/**
 * 第一次碰到（沒有基準版）時兩邊的 Git 提交筆記合在一起（`gitnotes`：`{ SHA: [{ id, title, text, updated }] }`）：
 * 兩台電腦在第一次同步前都寫了同一個儲存庫的筆記，誰也不蓋掉誰。同一個提交的筆記都留著，一模一樣的只留一份，
 * id 撞了換一個（和 `git/notes.ts` 的 `mergeRepoNotes` 同樣的規則；這裡不 import Git 的模組，啟動時不載入它們）。
 * 不是物件就是 null（照一般的第一次碰到處理）。
 */
export function unionNotesText(local: string, server: string): string | null {
  type Note = { id: string; title: string; text: string };
  const [a, b] = [parseObj(local), parseObj(server)];
  if (!a || !b) return null;
  const out: Record<string, unknown> = { ...b };
  for (const [sha, list] of Object.entries(a)) {
    const theirs = Array.isArray(b[sha]) ? (b[sha] as Note[]) : null;
    if (!theirs || !Array.isArray(list)) {
      if (!theirs) out[sha] = list;
      continue;
    }
    const cur = [...theirs];
    for (const n of list as Note[]) {
      if (cur.some((m) => m.title === n.title && m.text === n.text)) continue;
      if (cur.some((m) => m.id === n.id)) {
        const max = Math.max(0, ...cur.map((m) => Number(/^n(\d+)$/.exec(m.id)?.[1] ?? 0)));
        cur.push({ ...n, id: `n${max + 1}` });
      } else cur.push(n);
    }
    out[sha] = cur;
  }
  return JSON.stringify(Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]])));
}

/* ─── 推與拉 ─── */

const baseText = (state: SyncState, key: string): string | undefined => {
  const d = state.base[key]?.data;
  return typeof d?.text === "string" ? d.text : undefined;
};

/** 這一種文件要送出的操作。`docs` 是本機的全部文件（空白＝沒有） */
export function planDocPush(kind: DocKind, docs: Record<string, string>, state: SyncState): Op[] {
  const ops: Op[] = [];
  const prefix = `${kind}/`;
  for (const [id, text] of Object.entries(docs)) {
    if (blank(text)) continue;
    const b = baseText(state, keyOf(kind, id));
    if (b === text) continue;
    ops.push({ op: "upsert", kind, id, data: { id, text }, prev: b === undefined ? null : { id, text: b } });
  }
  for (const key of Object.keys(state.base)) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    if (blank(docs[id]) && !blank(baseText(state, key))) ops.push({ op: "delete", kind, id, base: state.base[key].rev });
  }
  return ops;
}

/**
 * 套用伺服器的變更（這一種文件的）：回傳要寫回本機的文件（空字串＝刪掉）與新的狀態。
 * `sent`：剛推上去的內容（推完套用結果時用），推送途中又改的文件照三方合併。
 */
export function applyDocChanges(
  kind: DocKind,
  docs: Record<string, string>,
  state: SyncState,
  changes: ServerRecord[],
  sent?: Map<string, string>,
): { set: Map<string, string>; state: SyncState } {
  const set = new Map<string, string>();
  const next: SyncState = { since: state.since, base: { ...state.base } };
  for (const c of changes) {
    if ((c.kind as string) !== kind) continue;
    const key = keyOf(kind, c.id);
    const server = c.deleted ? "" : typeof c.data?.text === "string" ? c.data.text : "";
    const local = docs[c.id] ?? "";
    const b = baseText(state, key) ?? sent?.get(key);
    const record = () => {
      if (c.deleted) delete next.base[key];
      else next.base[key] = { rev: c.rev, data: { id: c.id, text: server } };
    };
    if (local === server) {
      record();
    } else if (b === undefined) {
      // 第一次碰到：本機沒有就用伺服器的；兩邊都有、不一樣就留本機的、不記基準版（推上去時伺服器記成衝突）
      if (blank(local)) {
        set.set(c.id, server);
        record();
      } else if (kind === "gitnotes" && !blank(server)) {
        // 提交筆記：兩邊合在一起、記基準版，下一輪把合好的送上去（伺服器那份已經在裡面，不會蓋掉別台的）
        const merged = unionNotesText(local, server);
        if (merged !== null) {
          set.set(c.id, merged);
          record();
        }
      }
    } else if (local === b) {
      set.set(c.id, server);
      record();
    } else if (server === b) {
      record();
    } else if (blank(server)) {
      // 伺服器刪了、本機改過：留本機的（下一輪重新建立）
      delete next.base[key];
    } else if (blank(local)) {
      // 本機刪了、伺服器改過：維持刪掉（下一輪推刪除）
      record();
    } else {
      set.set(c.id, mergeDoc(kind, b, local, server));
      record();
    }
  }
  return { set, state: next };
}

/** 推完的結果 → 只取這一種文件的（給 `applyDocChanges`） */
export const sentTexts = (ops: Op[]) =>
  new Map(ops.flatMap((o) => (o.op === "upsert" && isDocKind(o.kind) && typeof o.data.text === "string" ? [[keyOf(o.kind, o.id), o.data.text as string] as const] : [])));

/** 文件與文獻庫裡用到的媒體檔名（`media/檔名`） */
export function mediaRefs(texts: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(/\bmedia\/([\w][\w.-]*)/g)) out.add(m[1].replace(/\.+$/, ""));
  return out;
}

export { same };
