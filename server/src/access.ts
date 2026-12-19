// 拆開的工作區誰能看、誰能改（spec「權限：個人的卡片庫與媒體庫、白板分享」）。
//   工作區/u/成員   個人空間：只有本人
//   工作區/b/白板   白板：建立者、分享到的人、整個工作區；子白板預設跟上層
//   工作區/s/id     放上分享白板的卡片、文件組件、媒體：看得到任何一個用到它的白板的人，取比較大的權限
import type { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { tx, type Role } from "./db.ts";
import type { Docs } from "./docs.ts";

export type Access = "editor" | "viewer";
export type Kind = "u" | "b" | "s";
export type Everyone = "none" | Access;

export interface UnitName {
  ws: string;
  kind: Kind;
  key: string;
}

const NAME = /^([\w-]+)\/(u|b|s)\/([\w:.-]{1,200})$/;
export const parseUnit = (name: string): UnitName | null => {
  const m = NAME.exec(name);
  return m ? { ws: m[1], kind: m[2] as Kind, key: m[3] } : null;
};
export const unitName = (ws: string, kind: Kind, key: string) => `${ws}/${kind}/${key}`;

const RANK: Record<Access, number> = { viewer: 1, editor: 2 };
const max = (a: Access | null, b: Access | null): Access | null => (!a ? b : !b ? a : RANK[a] >= RANK[b] ? a : b);
const min = (a: Access | null, b: Access | null): Access | null => (!a || !b ? null : RANK[a] <= RANK[b] ? a : b);

/** 留在個人空間、不另外拆成白板文件的：不屬於白板的資料庫、文獻庫 */
export const isPrivateBoard = (id: string) => id.startsWith("loose:");

export interface UnitRow {
  name: string;
  workspace_id: string;
  kind: Kind;
  key: string;
  owner_id: string;
  parent: string | null;
  follow: number;
  everyone: Everyone;
}

/** 備份時記下的分法（還原時照原樣拆回去） */
export interface Manifest {
  units: { kind: Kind; key: string; owner: string; parent: string | null; follow: number; everyone: Everyone; members: { id: string; role: Access }[]; ids: Record<string, string[]> }[];
}

export interface BoardInfo {
  id: string;
  owner: string;
  /** 我在這個白板的權限：owner 是建立者 */
  role: "owner" | Access;
  /** 除了建立者還有別人看得到 */
  shared: boolean;
  parent: string | null;
  follow: boolean;
  everyone: Everyone;
  members: { id: string; role: Access }[];
}

export class Permissions {
  private db: DatabaseSync;
  private docs: Docs;
  constructor(db: DatabaseSync, docs: Docs) {
    this.db = db;
    this.docs = docs;
  }

  private one<T>(sql: string, ...a: (string | number | null)[]) {
    return this.db.prepare(sql).get(...a) as T | undefined;
  }
  private all<T>(sql: string, ...a: (string | number | null)[]) {
    return this.db.prepare(sql).all(...a) as T[];
  }

  isSplit(ws: string): boolean {
    return !!this.one<{ s: number | null }>("SELECT split_at s FROM workspaces WHERE id = ?", ws)?.s;
  }

  unit(name: string): UnitRow | undefined {
    return this.one<UnitRow>("SELECT * FROM units WHERE name = ?", name);
  }

  private member(ws: string, user: string) {
    return this.one<{ role: Role; archived: number | null }>(
      "SELECT m.role, w.archived_at archived FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.user_id = ? AND w.deleted_at IS NULL",
      ws,
      user,
    );
  }

  /** 工作區的角色限制：檢視者在白板上最多只能檢視；歸檔的全部只能檢視 */
  private caps(ws: string, user: string): { shared: Access; own: Access } | null {
    const m = this.member(ws, user);
    if (!m) return null;
    return { shared: m.role === "viewer" || m.archived ? "viewer" : "editor", own: m.archived ? "viewer" : "editor" };
  }

  /** 白板的權限，還沒算工作區角色的限制 */
  private boardRaw(ws: string, board: string, user: string, depth = 0): Access | null {
    const u = this.unit(unitName(ws, "b", board));
    if (!u) return null;
    if (u.owner_id === user) return "editor";
    if (u.follow && u.parent && depth < 50 && this.unit(unitName(ws, "b", u.parent))) return this.boardRaw(ws, u.parent, user, depth + 1);
    const mine = this.one<{ role: Access }>("SELECT role FROM unit_members WHERE name = ? AND user_id = ?", u.name, user)?.role ?? null;
    return max(mine, u.everyone === "none" ? null : u.everyone);
  }

  private sharedRaw(ws: string, key: string, user: string, depth = 0): Access | null {
    const u = this.unit(unitName(ws, "s", key));
    if (u?.owner_id === user) return "editor";
    let best: Access | null = null;
    for (const { name } of this.all<{ name: string }>("SELECT name FROM unit_refs WHERE ref = ? AND name LIKE ?", key, `${ws}/%`)) {
      const p = parseUnit(name);
      if (!p || p.ws !== ws) continue;
      const r = p.kind === "b" ? this.boardRaw(ws, p.key, user) : p.kind === "s" && depth < 3 ? this.sharedRaw(ws, p.key, user, depth + 1) : null;
      best = max(best, r);
      if (best === "editor") break;
    }
    return best;
  }

  /** 這個人對這份文件的權限；null 是不能連。還沒有的白板、分享的東西：工作區的編輯者可以建立 */
  roleOf(name: string, user: string): Access | null {
    const p = parseUnit(name);
    if (!p || !this.isSplit(p.ws)) return null;
    const caps = this.caps(p.ws, user);
    if (!caps) return null;
    if (p.kind === "u") return p.key === user ? caps.own : null;
    const exists = !!this.unit(name);
    if (!exists) return caps.shared === "editor" && !(p.kind === "b" && isPrivateBoard(p.key)) ? "editor" : null;
    const raw = p.kind === "b" ? this.boardRaw(p.ws, p.key, user) : this.sharedRaw(p.ws, p.key, user);
    return min(raw, caps.shared);
  }

  /** 第一次連到還沒有的文件：連的人是建立者 */
  /** 回傳是不是新建立的 */
  ensure(name: string, user: string): boolean {
    const p = parseUnit(name);
    if (!p || this.unit(name)) return false;
    this.db
      .prepare("INSERT OR IGNORE INTO units (name, workspace_id, kind, key, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(name, p.ws, p.kind, p.key, p.kind === "u" ? p.key : user, Date.now());
    return true;
  }

  /** 文件改了：記下用到的卡片、文件組件、媒體；白板的上層只有建立者改才算數 */
  noteChange(name: string, doc: Y.Doc, by: string | null) {
    const p = parseUnit(name);
    if (!p || p.kind === "u") return;
    const refs = p.kind === "b" ? boardRefs(doc) : sharedRefs(doc);
    const old = new Set(this.all<{ ref: string }>("SELECT ref FROM unit_refs WHERE name = ?", name).map((r) => r.ref));
    const next = new Set(refs);
    const changed = old.size !== next.size || [...next].some((r) => !old.has(r));
    let parentChanged = false;
    tx(this.db, () => {
      if (changed) {
        this.db.prepare("DELETE FROM unit_refs WHERE name = ?").run(name);
        const ins = this.db.prepare("INSERT OR IGNORE INTO unit_refs (name, ref) VALUES (?, ?)");
        for (const r of next) ins.run(name, r);
      }
      if (p.kind === "b") {
        const u = this.unit(name);
        const parent = (doc.getMap("boards").get(p.key) as Y.Map<unknown> | undefined)?.get("parent");
        const want = typeof parent === "string" ? parent : null;
        if (u && u.parent !== want && (by === null || by === u.owner_id)) {
          this.db.prepare("UPDATE units SET parent = ? WHERE name = ?").run(want, name);
          parentChanged = true;
        }
      }
    });
    return changed || parentChanged;
  }

  /** 除了建立者，還有沒有別的成員看得到 */
  private sharedBoard(ws: string, board: string, owner: string): boolean {
    for (const { user_id } of this.all<{ user_id: string }>("SELECT user_id FROM members WHERE workspace_id = ? AND user_id <> ?", ws, owner))
      if (this.boardRaw(ws, board, user_id)) return true;
    return false;
  }

  /** 這個人看得到的白板與分享的東西（打開工作區時要連哪些文件） */
  visible(ws: string, user: string): { boards: BoardInfo[]; shared: { id: string; role: Access; owner: string }[] } {
    const caps = this.caps(ws, user);
    if (!caps || !this.isSplit(ws)) return { boards: [], shared: [] };
    const boards: BoardInfo[] = [];
    for (const u of this.all<UnitRow>("SELECT * FROM units WHERE workspace_id = ? AND kind = 'b' ORDER BY created_at", ws)) {
      const raw = this.boardRaw(ws, u.key, user);
      if (!raw) continue;
      const role = min(raw, caps.shared)!;
      boards.push({
        id: u.key,
        owner: u.owner_id,
        role: u.owner_id === user ? (caps.shared === "editor" ? "owner" : "viewer") : role,
        shared: this.sharedBoard(ws, u.key, u.owner_id),
        parent: u.parent,
        follow: !!u.follow,
        everyone: u.everyone,
        members: this.all<{ id: string; role: Access }>("SELECT user_id id, role FROM unit_members WHERE name = ?", u.name),
      });
    }
    const shared: { id: string; role: Access; owner: string }[] = [];
    for (const u of this.all<UnitRow>("SELECT * FROM units WHERE workspace_id = ? AND kind = 's'", ws)) {
      const r = min(this.sharedRaw(ws, u.key, user), caps.shared);
      if (r) shared.push({ id: u.key, role: r, owner: u.owner_id });
    }
    return { boards, shared };
  }

  /** 建立者改分享設定 */
  share(ws: string, board: string, by: string, o: { everyone?: Everyone; follow?: boolean; members?: Record<string, Access | null>; owner?: string }) {
    const name = unitName(ws, "b", board);
    const u = this.unit(name);
    if (!u) throw new Error("not_found");
    if (u.owner_id !== by) throw new Error("forbidden");
    tx(this.db, () => {
      if (o.everyone) this.db.prepare("UPDATE units SET everyone = ? WHERE name = ?").run(o.everyone, name);
      if (o.follow !== undefined) {
        // 改成自己設定：先照上層現在的樣子抄一份，畫面上看到的不會突然變
        if (!o.follow && u.follow && u.parent) {
          const p = this.unit(unitName(ws, "b", u.parent));
          if (p) {
            this.db.prepare("UPDATE units SET everyone = ? WHERE name = ?").run(p.everyone, name);
            const ins = this.db.prepare("INSERT OR REPLACE INTO unit_members (name, user_id, role) VALUES (?, ?, ?)");
            for (const m of this.all<{ user_id: string; role: Access }>("SELECT user_id, role FROM unit_members WHERE name = ?", p.name)) if (m.user_id !== by) ins.run(name, m.user_id, m.role);
            if (p.owner_id !== by) ins.run(name, p.owner_id, "editor");
          }
        }
        this.db.prepare("UPDATE units SET follow = ? WHERE name = ?").run(o.follow ? 1 : 0, name);
      }
      for (const [user, role] of Object.entries(o.members ?? {})) {
        if (user === u.owner_id) continue;
        if (role) this.db.prepare("INSERT OR REPLACE INTO unit_members (name, user_id, role) VALUES (?, ?, ?)").run(name, user, role);
        else this.db.prepare("DELETE FROM unit_members WHERE name = ? AND user_id = ?").run(name, user);
      }
      if (o.owner && o.owner !== u.owner_id) {
        if (!this.member(ws, o.owner)) throw new Error("not_member");
        this.db.prepare("UPDATE units SET owner_id = ? WHERE name = ?").run(o.owner, name);
        this.db.prepare("DELETE FROM unit_members WHERE name = ? AND user_id = ?").run(name, o.owner);
        // 原本的建立者變成可編輯
        this.db.prepare("INSERT OR REPLACE INTO unit_members (name, user_id, role) VALUES (?, ?, 'editor')").run(name, u.owner_id);
      }
    });
  }

  /** 成員離開：他建立、有分享出去的白板轉給一位擁有者 */
  memberLeft(ws: string, user: string) {
    const heir = this.one<{ id: string }>("SELECT user_id id FROM members WHERE workspace_id = ? AND role = 'owner' AND user_id <> ? ORDER BY joined_at", ws, user)?.id;
    if (!heir) return;
    for (const u of this.all<UnitRow>("SELECT * FROM units WHERE workspace_id = ? AND kind = 'b' AND owner_id = ?", ws, user)) {
      if (!this.sharedBoard(ws, u.key, user)) continue;
      this.db.prepare("UPDATE units SET owner_id = ? WHERE name = ?").run(heir, u.name);
      this.db.prepare("DELETE FROM unit_members WHERE name = ? AND user_id = ?").run(u.name, heir);
    }
  }

  /** 把一整份（還沒拆開的）工作區內容拆成好幾份存起來；owner 拿到全部，白板的「整個工作區」設成 everyone */
  split(ws: string, owner: string, full: Y.Doc, everyone: Everyone) {
    const parts = splitDoc(full, owner, everyone !== "none");
    const now = Date.now();
    tx(this.db, () => {
      for (const [name, doc] of parts) {
        const n = `${ws}/${name}`;
        const p = parseUnit(n)!;
        const parent = p.kind === "b" ? (doc.getMap("boards").get(p.key) as Y.Map<unknown> | undefined)?.get("parent") : null;
        this.db
          .prepare("INSERT OR REPLACE INTO units (name, workspace_id, kind, key, owner_id, parent, follow, everyone, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)")
          .run(n, ws, p.kind, p.key, owner, typeof parent === "string" ? parent : null, p.kind === "b" ? everyone : "none", now);
        this.docs.replaceIn(n, Y.encodeStateAsUpdate(doc));
        const ins = this.db.prepare("INSERT OR IGNORE INTO unit_refs (name, ref) VALUES (?, ?)");
        if (p.kind !== "u") for (const r of p.kind === "b" ? boardRefs(doc) : sharedRefs(doc)) ins.run(n, r);
      }
      this.db.prepare("UPDATE workspaces SET split_at = ? WHERE id = ?").run(now, ws);
    });
  }

  manifest(ws: string): Manifest {
    const units = this.all<UnitRow>("SELECT * FROM units WHERE workspace_id = ? ORDER BY created_at, name", ws).map((u) => {
      const d = this.docs.load(u.name);
      const ids: Record<string, string[]> = {};
      for (const r of ROOTS) {
        const keys = [...d.getMap(r).keys()];
        if (keys.length) ids[r] = keys;
      }
      d.destroy();
      return {
        kind: u.kind,
        key: u.key,
        owner: u.owner_id,
        parent: u.parent,
        follow: u.follow,
        everyone: u.everyone,
        members: this.all<{ id: string; role: Access }>("SELECT user_id id, role FROM unit_members WHERE name = ?", u.name),
        ids,
      };
    });
    return { units };
  }

  /** 照備份的分法，把合成一份的內容拆回新的工作區；已經不是成員的人的東西給 fallback */
  restore(ws: string, full: Y.Doc, m: Manifest, fallback: string) {
    const isMember = (u: string) => !!this.one("SELECT 1 FROM members WHERE workspace_id = ? AND user_id = ?", ws, u);
    const now = Date.now();
    tx(this.db, () => {
      for (const u of m.units) {
        const owner = isMember(u.owner) ? u.owner : fallback;
        const key = u.kind === "u" ? owner : u.key;
        const name = unitName(ws, u.kind, key);
        const doc = u.kind === "u" && this.unit(name) ? this.docs.load(name) : new Y.Doc();
        doc.transact(() => {
          for (const [r, ids] of Object.entries(u.ids)) for (const id of ids) {
            const v = full.getMap(r).get(id);
            if (v !== undefined) doc.getMap(r).set(id, clone(v));
          }
        });
        this.db
          .prepare("INSERT OR REPLACE INTO units (name, workspace_id, kind, key, owner_id, parent, follow, everyone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(name, ws, u.kind, key, owner, u.parent, u.follow, u.everyone, now);
        const ins = this.db.prepare("INSERT OR REPLACE INTO unit_members (name, user_id, role) VALUES (?, ?, ?)");
        for (const x of u.members) if (isMember(x.id) && x.id !== owner) ins.run(name, x.id, x.role);
        this.docs.replaceIn(name, Y.encodeStateAsUpdate(doc));
        const refs = this.db.prepare("INSERT OR IGNORE INTO unit_refs (name, ref) VALUES (?, ?)");
        if (u.kind !== "u") for (const r of u.kind === "b" ? boardRefs(doc) : sharedRefs(doc)) refs.run(name, r);
      }
      this.db.prepare("UPDATE workspaces SET split_at = ? WHERE id = ?").run(now, ws);
    });
  }

  /** 整個工作區合成一份（備份、找還在用的媒體） */
  merged(ws: string): Y.Doc {
    if (!this.isSplit(ws)) return this.docs.load(ws);
    const out = new Y.Doc();
    for (const name of this.docs.units(ws)) {
      const d = this.docs.load(name);
      copyInto(d, out);
      d.destroy();
    }
    return out;
  }
}

const ROOTS = ["cards", "boards", "docs", "projects", "media", "mediaFolders", "collections", "templates", "slideThemes", "annotations"];
const clone = (v: unknown) => (v instanceof Y.AbstractType ? v.clone() : v);

/** 把 from 每個最外層 Y.Map 的內容抄到 to（id 不重複） */
export function copyInto(from: Y.Doc, to: Y.Doc) {
  to.transact(() => {
    for (const r of ROOTS) from.getMap(r).forEach((v, k) => to.getMap(r).set(k, clone(v)));
  });
}

/** 一份完整的工作區拆成「u/成員」「b/白板」「s/id」；shared：白板有分享給別人，用到的東西要搬去 s */
export function splitDoc(full: Y.Doc, owner: string, shared: boolean): Map<string, Y.Doc> {
  const out = new Map<string, Y.Doc>();
  const at = (name: string) => {
    let d = out.get(name);
    if (!d) out.set(name, (d = new Y.Doc()));
    return d;
  };
  const personal = at(`u/${owner}`);
  const used = new Set<string>();
  full.getMap("boards").forEach((v, k) => {
    if (isPrivateBoard(k)) {
      personal.getMap("boards").set(k, clone(v));
      return;
    }
    const d = at(`b/${k}`);
    d.getMap("boards").set(k, clone(v));
    if (shared) for (const r of boardRefs(d)) used.add(r);
  });
  // 分享的卡片裡的圖片也要搬
  const extra = (r: string, v: unknown) => {
    if (r === "cards" || r === "docs") for (const m of bodyMedia(v)) used.add(m);
  };
  for (const r of ["cards", "docs"]) full.getMap(r).forEach((v, k) => used.has(k) && extra(r, v));
  for (const r of ROOTS) {
    if (r === "boards") continue;
    full.getMap(r).forEach((v, k) => {
      const shareable = r === "cards" || r === "docs" || r === "media";
      (shareable && used.has(k) ? at(`s/${k}`) : personal).getMap(r).set(k, clone(v));
    });
  }
  return out;
}

/** 白板上用到的卡片、文件組件、媒體 */
export function boardRefs(doc: Y.Doc): string[] {
  const out = new Set<string>();
  doc.getMap("boards").forEach((b) => {
    const items = (b as Y.Map<unknown>).get?.("items");
    if (!(items instanceof Y.Map)) return;
    items.forEach((im) => {
      if (!(im instanceof Y.Map)) return;
      for (const f of ["cardId", "docId", "media"]) {
        const v = im.get(f);
        if (typeof v === "string" && v) out.add(v);
      }
    });
  });
  return [...out];
}

/** 分享的卡片、文件組件裡用到的媒體 */
export function sharedRefs(doc: Y.Doc): string[] {
  const out = new Set<string>();
  for (const r of ["cards", "docs"]) doc.getMap(r).forEach((v) => bodyMedia(v).forEach((m) => out.add(m)));
  doc.getMap("media").forEach((m) => {
    if (!(m instanceof Y.Map)) return;
    const content = m.get("content");
    if (typeof content === "string") out.add(content);
  });
  return [...out];
}

/** 卡片或文件組件內文裡的圖片，和文獻的附件 */
function bodyMedia(v: unknown): string[] {
  const out: string[] = [];
  if (!(v instanceof Y.Map)) return out;
  const walk = (el: Y.XmlFragment | Y.XmlElement) => {
    for (const c of el.toArray()) {
      if (!(c instanceof Y.XmlElement)) continue;
      const m = c.getAttribute("media");
      if (typeof m === "string" && m) out.push(m);
      walk(c);
    }
  };
  const body = v.get("body");
  if (body instanceof Y.XmlFragment) walk(body);
  const at = v.get("attach");
  if (at instanceof Y.Array) for (const x of at.toArray()) if (typeof x === "string") out.push(x);
  return out;
}
