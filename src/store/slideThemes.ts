// 簡報的「我的主題」（Design/office-spec.md 第 7 節「C. 自訂主題」）：存在工作區，每份簡報都能用。
// 用到簡報上時整份抄進檔案，之後改了這裡，用過的簡報不會自己變。
import { toYMap, uid } from "./actions";
import type { Snapshot, Store } from "./doc";
import type { SlideTheme, SlideThemeData } from "./model";
import { THEME_NAME_MAX } from "./themeData";

export const slideThemeList = (snap: Snapshot): SlideTheme[] => Object.values(snap.slideThemes).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

/** 沒有用過的名字：我的主題、我的主題 2… */
export function freshName(snap: Snapshot, base = "我的主題"): string {
  const used = new Set(slideThemeList(snap).map((t) => t.name));
  let n = 1;
  while (used.has(n === 1 ? base : `${base} ${n}`)) n++;
  return n === 1 ? base : `${base} ${n}`;
}

/** 存一個主題；id 有給就是改原本的。回傳 id */
export function saveSlideTheme(s: Store, data: SlideThemeData, id: string = uid()): string {
  const t = { ...data, name: data.name.trim().slice(0, THEME_NAME_MAX) || "未命名主題" };
  s.undo.stopCapturing();
  s.transact(() => {
    const m = s.slideThemes.get(id);
    if (!m) return void s.slideThemes.set(id, toYMap({ ...t, createdAt: Date.now() }));
    for (const [k, v] of Object.entries(t)) if (JSON.stringify(m.get(k)) !== JSON.stringify(v)) m.set(k, v);
  });
  s.undo.stopCapturing();
  return id;
}

export function renameSlideTheme(s: Store, id: string, name: string) {
  const n = name.trim().slice(0, THEME_NAME_MAX);
  if (!n || s.slideThemes.get(id)?.get("name") === n) return;
  s.undo.stopCapturing();
  s.transact(() => s.slideThemes.get(id)?.set("name", n));
  s.undo.stopCapturing();
}

/** 用過的簡報不受影響 */
export function deleteSlideTheme(s: Store, id: string) {
  s.undo.stopCapturing();
  s.transact(() => s.slideThemes.delete(id));
  s.undo.stopCapturing();
}
