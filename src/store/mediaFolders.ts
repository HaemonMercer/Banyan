// 媒體庫的資料夾（spec「媒體庫的資料夾」）：資料夾是個人的，一份媒體只在一個資料夾（媒體的 folder），沒有就是最上層。
// 資料夾可以有子資料夾；同一層不同名；刪資料夾不刪媒體，裡面的東西移到上一層。
import * as Y from "yjs";
import type { Snapshot, Store } from "./doc";
import type { Media, MediaFolder } from "./model";

export const UNNAMED_FOLDER = "未命名資料夾";
/** 資料夾樹裡的兩個固定項目；頁面上沒有指定資料夾就是「全部媒體」 */
export const UNFILED = "unfiled";

type Folders = Snapshot["mediaFolders"];

/**
 * 真正的上層：上層不在了（被刪掉、另一台同時刪）當作最上層；
 * 兩台同時把 A 搬進 B、B 搬進 A 形成迴圈時，迴圈裡 id 最大的那個當作最上層（每台裝置算出來一樣）。
 */
export function parentOf(all: Folders, id: string): string | null {
  const p = all[id]?.parentId ?? null;
  if (!p || !all[p]) return null;
  const loop = loopOf(all, id);
  if (loop && loop.reduce((a, b) => (a > b ? a : b)) === id) return null;
  return p;
}

/** id 往上走會繞回來時，回傳那個迴圈 */
function loopOf(all: Folders, id: string): string[] | null {
  const seen: string[] = [];
  for (let x: string | null = id; x && all[x]; x = all[x].parentId) {
    const i = seen.indexOf(x);
    if (i >= 0) return seen.slice(i);
    seen.push(x);
  }
  return null;
}

/** 媒體所在的資料夾；資料夾不在了當作最上層 */
export const folderOf = (all: Folders, m: Pick<Media, "folder"> | undefined): string | null => (m?.folder && all[m.folder] ? m.folder : null);

/** 同一層的資料夾，照順序：有人手動拖過就照 order，沒有就照名字 */
export function childFolders(all: Folders, parent: string | null): MediaFolder[] {
  const list = Object.values(all).filter((f) => parentOf(all, f.id) === parent);
  const manual = list.some((f) => f.order !== undefined);
  return list.sort((a, b) => {
    if (manual) {
      const d = (a.order ?? Infinity) - (b.order ?? Infinity);
      if (d && !Number.isNaN(d)) return d;
    }
    return a.name.localeCompare(b.name, "zh-Hant", { numeric: true }) || a.createdAt - b.createdAt;
  });
}

/** 這個資料夾和它底下所有的資料夾 */
export function folderAndBelow(all: Folders, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const f of Object.values(all)) if (!out.includes(f.id) && parentOf(all, f.id) === out[i]) out.push(f.id);
  return out;
}

/** 從最上層到這個資料夾 */
export function folderPath(all: Folders, id: string | null): MediaFolder[] {
  const out: MediaFolder[] = [];
  for (let x = id; x && all[x] && out.length < 100; x = parentOf(all, x)) out.unshift(all[x]);
  return out;
}

export const folderName = (f: MediaFolder | undefined) => f?.name || UNNAMED_FOLDER;
export const pathText = (all: Folders, id: string | null) => folderPath(all, id).map(folderName).join(" › ");

/** 名字在這一層有沒有被別的資料夾用了 */
export const nameTaken = (all: Folders, parent: string | null, name: string, except?: string) =>
  childFolders(all, parent).some((f) => f.id !== except && f.name.trim() === name.trim());

/** 這一層沒用過的名字：「未命名資料夾」「未命名資料夾 2」… */
export function freeName(all: Folders, parent: string | null, base: string, except?: string): string {
  if (!nameTaken(all, parent, base, except)) return base;
  for (let i = 2; ; i++) if (!nameTaken(all, parent, `${base} ${i}`, except)) return `${base} ${i}`;
}

export function createFolder(s: Store, parent: string | null = null, name = UNNAMED_FOLDER): string {
  const all = s.getSnapshot().mediaFolders;
  const id = crypto.randomUUID();
  const p = parent && all[parent] ? parent : null;
  const siblings = childFolders(all, p);
  const manual = siblings.some((f) => f.order !== undefined);
  s.undo.stopCapturing();
  s.transact(() => {
    const m = new Y.Map<unknown>();
    m.set("name", freeName(all, p, name));
    m.set("parent", p);
    m.set("createdAt", Date.now());
    // 手動排過的一層：新的放最後
    if (manual) m.set("order", Math.max(-1, ...siblings.map((f) => f.order ?? -1)) + 1);
    s.mediaFolders.set(id, m);
  });
  return id;
}

/** 改名；空白不改。同一層已經有這個名字回傳 false */
export function renameFolder(s: Store, id: string, name: string): boolean {
  const all = s.getSnapshot().mediaFolders;
  const m = s.mediaFolders.get(id);
  const n = name.trim();
  if (!m || !all[id] || !n || all[id].name === n) return true;
  if (nameTaken(all, parentOf(all, id), n, id)) return false;
  s.transact(() => m.set("name", n));
  return true;
}

export type MoveFolder = "ok" | "inside" | "taken";

/**
 * 換上層、排順序。index 是放在新的一層的第幾個；沒給就只換上層（照原本的排法）。
 * 不能放進自己底下；新的一層已經有同名的就不搬。
 */
export function moveFolder(s: Store, id: string, parent: string | null, index?: number): MoveFolder {
  const all = s.getSnapshot().mediaFolders;
  const f = all[id];
  if (!f) return "ok";
  const p = parent && all[parent] ? parent : null;
  if (p && folderAndBelow(all, id).includes(p)) return "inside";
  if (p !== parentOf(all, id) && nameTaken(all, p, f.name, id)) return "taken";
  s.transact(() => {
    const m = s.mediaFolders.get(id)!;
    if (m.get("parent") !== p) m.set("parent", p);
    if (index === undefined) {
      if (childFolders(all, p).some((x) => x.order !== undefined)) m.set("order", Math.max(-1, ...childFolders(all, p).map((x) => x.order ?? -1)) + 1);
      return;
    }
    // 手動排序：這一層全部記下順序
    const list = childFolders(all, p)
      .filter((x) => x.id !== id)
      .map((x) => x.id);
    list.splice(Math.max(0, Math.min(index, list.length)), 0, id);
    list.forEach((x, i) => s.mediaFolders.get(x)?.get("order") !== i && s.mediaFolders.get(x)?.set("order", i));
  });
  return "ok";
}

/** 刪除資料夾：裡面的媒體和子資料夾移到上一層（同名的子資料夾加上編號），不刪媒體。一步復原 */
export function deleteFolder(s: Store, id: string) {
  const snap = s.getSnapshot();
  const all = snap.mediaFolders;
  if (!all[id]) return;
  const up = parentOf(all, id);
  s.undo.stopCapturing();
  s.transact(() => {
    const names = new Set(childFolders(all, up).filter((f) => f.id !== id).map((f) => f.name.trim()));
    for (const f of childFolders(all, id)) {
      const m = s.mediaFolders.get(f.id);
      if (!m) continue;
      m.set("parent", up);
      m.delete("order");
      let name = f.name.trim();
      if (names.has(name)) {
        let i = 2;
        while (names.has(`${f.name} ${i}`)) i++;
        name = `${f.name} ${i}`;
        m.set("name", name);
      }
      names.add(name);
    }
    s.media.forEach((m) => {
      if (m.get("folder") !== id) return;
      if (up) m.set("folder", up);
      else m.delete("folder");
    });
    s.mediaFolders.delete(id);
  });
  s.undo.stopCapturing();
}

/** 把媒體搬到資料夾；null 是最上層（未分類）。回傳真的搬動的數量 */
export function moveMedia(s: Store, ids: string[], folder: string | null): number {
  const all = s.getSnapshot().mediaFolders;
  const to = folder && all[folder] ? folder : null;
  let n = 0;
  s.transact(() =>
    ids.forEach((id) => {
      const m = s.media.get(id);
      if (!m) return;
      const cur = (m.get("folder") as string | undefined) ?? null;
      if ((cur && all[cur] ? cur : null) === to) return;
      if (to) m.set("folder", to);
      else m.delete("folder");
      n++;
    }),
  );
  return n;
}

/** 每個資料夾裡（含子資料夾）有幾項；「未分類」用 UNFILED */
export function folderCounts(all: Folders, list: Media[]): Record<string, number> {
  const out: Record<string, number> = { [UNFILED]: 0 };
  for (const m of list) {
    const f = folderOf(all, m);
    if (!f) {
      out[UNFILED]++;
      continue;
    }
    for (let x: string | null = f; x; x = parentOf(all, x)) out[x] = (out[x] ?? 0) + 1;
  }
  return out;
}

/** 照樹的順序排成一列（給選單、挑選視窗）；depth 是第幾層 */
export function flatFolders(all: Folders): { folder: MediaFolder; depth: number }[] {
  const out: { folder: MediaFolder; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    if (depth > 100) return;
    for (const f of childFolders(all, parent)) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/**
 * 這份媒體在不在這個範圍：null 是全部媒體、UNFILED 是最上層、資料夾 id 是那個資料夾（below：含子資料夾）
 */
export function inScope(all: Folders, m: Pick<Media, "folder">, scope: string | null, below = false): boolean {
  if (!scope) return true;
  const f = folderOf(all, m);
  if (scope === UNFILED) return !f;
  if (!below) return f === scope;
  for (let x = f; x; x = parentOf(all, x)) if (x === scope) return true;
  return false;
}
