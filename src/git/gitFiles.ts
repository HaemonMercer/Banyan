/**
 * `.gitignore` 與 `.gitattributes`（Git LFS）的視覺化編輯（純函式）。照行改：只動要改的那幾行，
 * 使用者自己寫的註解、空行、順序、換行（CRLF／LF）都保留（和編輯器的原則一樣）。
 *
 * 停用的規則寫成 `#off 規則`（gitignore 的註解，git 不看），所以能再打開；一般的 `# 文字` 是分段的標題。
 */

const lines = (text: string) => (text === "" ? [] : text.replace(/\r?\n$/, "").split(/\r?\n/));
const eolOf = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");
const join = (ls: string[], eol: string) => (ls.length ? ls.join(eol) + eol : "");

/* ─── .gitignore ─── */

export const OFF = "#off ";

export type IgnoreLine =
  | { line: number; kind: "blank" }
  | { line: number; kind: "heading"; text: string }
  | { line: number; kind: "rule"; pattern: string; negate: boolean; off: boolean };

export function parseIgnore(text: string): IgnoreLine[] {
  return lines(text).map((raw, line): IgnoreLine => {
    const t = raw.trim();
    if (!t) return { line, kind: "blank" };
    if (raw.startsWith(OFF)) {
      const p = raw.slice(OFF.length).trim();
      return { line, kind: "rule", pattern: p.replace(/^!/, ""), negate: p.startsWith("!"), off: true };
    }
    if (t.startsWith("#")) return { line, kind: "heading", text: t.replace(/^#+\s*/, "") };
    return { line, kind: "rule", pattern: t.replace(/^!/, ""), negate: t.startsWith("!"), off: false };
  });
}

const ruleText = (pattern: string, negate: boolean) => `${negate ? "!" : ""}${pattern}`;

/** 已經有這條（啟用中的）規則 */
export function hasIgnore(text: string, pattern: string): boolean {
  return parseIgnore(text).some((l) => l.kind === "rule" && !l.off && !l.negate && l.pattern === pattern.trim());
}

/** 加在檔尾（已經有的略過）；heading 有給、真的加了東西時，前面加一行 `# heading` 分段 */
export function addIgnores(text: string, patterns: string[], heading?: string): string {
  const eol = eolOf(text);
  const ls = lines(text);
  const seen = new Set(parseIgnore(text).flatMap((l) => (l.kind === "rule" && !l.off ? [ruleText(l.pattern, l.negate)] : [])));
  const add = [...new Set(patterns.map((p) => p.trim()).filter((p) => p && !seen.has(p)))];
  if (!add.length) return text;
  // 原本是停用的同一條：打開它就好，不重複
  const offAt = new Map(parseIgnore(text).flatMap((l) => (l.kind === "rule" && l.off ? [[ruleText(l.pattern, l.negate), l.line] as const] : [])));
  const fresh: string[] = [];
  for (const p of add) {
    const at = offAt.get(p);
    if (at !== undefined) ls[at] = p;
    else fresh.push(p);
  }
  if (fresh.length) {
    if (heading) {
      if (ls.length && ls[ls.length - 1].trim()) ls.push("");
      ls.push(`# ${heading}`);
    }
    ls.push(...fresh);
  }
  return join(ls, eol);
}

/** 改一行的規則（pattern 空的＝刪掉那一行） */
export function setIgnoreLine(text: string, line: number, pattern: string, negate = false): string {
  const ls = lines(text);
  if (line < 0 || line >= ls.length) return text;
  const p = pattern.trim().replace(/^!/, "");
  if (!p) ls.splice(line, 1);
  else ls[line] = (ls[line].startsWith(OFF) ? OFF : "") + ruleText(p, negate);
  return join(ls, eolOf(text));
}

export function removeLine(text: string, line: number): string {
  const ls = lines(text);
  if (line < 0 || line >= ls.length) return text;
  ls.splice(line, 1);
  return join(ls, eolOf(text));
}

/** 停用／啟用一條規則（`#off `） */
export function toggleIgnore(text: string, line: number): string {
  const ls = lines(text);
  const l = ls[line];
  if (l === undefined) return text;
  if (l.startsWith(OFF)) ls[line] = l.slice(OFF.length);
  else if (l.trim() && !l.trim().startsWith("#")) ls[line] = OFF + l.trim();
  else return text;
  return join(ls, eolOf(text));
}

/** 從變更清單忽略一個檔案時的選項（以儲存庫最上層為準，前面加 /） */
export function ignoreChoices(path: string): { label: string; pattern: string }[] {
  const out: { label: string; pattern: string }[] = [{ label: "This file", pattern: `/${escapeIgnore(path)}` }];
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  if (dot > 0) out.push({ label: `All ${name.slice(dot)} files`, pattern: `*${escapeIgnore(name.slice(dot))}` });
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (dir) out.push({ label: `Folder ${dir}/`, pattern: `/${escapeIgnore(dir)}/` });
  return out;
}

/** gitignore 的特殊字元（開頭的 #、!，以及 * ? [ 和行尾空白）要跳脫 */
export function escapeIgnore(p: string): string {
  return p.replace(/([*?[\\])/g, "\\$1").replace(/^([#!])/, "\\$1").replace(/ $/, "\\ ");
}

/** `status --ignored` 的「! 路徑」 */
export function parseIgnored(porcelain: string): string[] {
  return porcelain
    .split("\0")
    .filter((p) => p.startsWith("! "))
    .map((p) => p.slice(2))
    .sort();
}

/** `check-ignore -v -n`：「來源:行號:規則<TAB>路徑」 */
export function parseCheckIgnore(out: string): { source: string; line: number; pattern: string } | null {
  const m = /^(.*?):(\d+):([^\t]*)\t/.exec(out.trim() + "\t");
  if (!m || !m[1]) return null;
  return { source: m[1], line: Number(m[2]), pattern: m[3] };
}

export interface Preset {
  name: string;
  patterns: string[];
}

/** 常用的 .gitignore 範本（一次加一組，已經有的略過） */
export const IGNORE_TEMPLATES: Preset[] = [
  {
    name: "Unity",
    patterns: ["/[Ll]ibrary/", "/[Tt]emp/", "/[Oo]bj/", "/[Bb]uild/", "/[Bb]uilds/", "/[Ll]ogs/", "/[Uu]ser[Ss]ettings/", "/[Mm]emoryCaptures/", "*.csproj", "*.sln", "*.suo", "*.user", "*.pidb", "*.booproj", "*.apk", "*.aab", "crashlytics-build.properties", "/[Aa]ssets/[Ss]treamingAssets/aa/*"],
  },
  {
    name: "Unreal Engine",
    patterns: ["Binaries/", "DerivedDataCache/", "Intermediate/", "Saved/", "Build/", ".vs/", "*.VC.db", "*.opensdf", "*.opendb", "*.sdf", "*.sln", "*.suo", "*.xcodeproj", "*.xcworkspace"],
  },
  { name: "Godot", patterns: [".godot/", ".import/", "export.cfg", "export_presets.cfg", "*.translation", ".mono/", "data_*/", "mono_crash.*.json"] },
  { name: "Node", patterns: ["node_modules/", "dist/", "build/", ".env", ".env.local", "npm-debug.log*", "yarn-error.log*", ".cache/", "coverage/"] },
  { name: "Rust", patterns: ["/target/", "**/*.rs.bk", "*.pdb"] },
  { name: "Python", patterns: ["__pycache__/", "*.py[cod]", ".venv/", "venv/", "*.egg-info/", ".pytest_cache/", ".mypy_cache/", "dist/", "build/"] },
  { name: "Visual Studio", patterns: [".vs/", "[Bb]in/", "[Oo]bj/", "*.user", "*.suo", "*.userosscache", "*.sln.docstates", "[Dd]ebug/", "[Rr]elease/", "x64/", "*.log"] },
  { name: "JetBrains", patterns: [".idea/", "*.iml", "out/"] },
  { name: "VS Code", patterns: [".vscode/*", "!.vscode/settings.json", "!.vscode/tasks.json", "!.vscode/launch.json", "!.vscode/extensions.json"] },
  { name: "Windows", patterns: ["Thumbs.db", "ehthumbs.db", "Desktop.ini", "$RECYCLE.BIN/", "*.lnk"] },
  { name: "macOS", patterns: [".DS_Store", ".AppleDouble", ".LSOverride", "._*"] },
];

/* ─── .gitattributes 的 Git LFS 規則 ─── */

export const LFS_ATTRS = "filter=lfs diff=lfs merge=lfs -text";

export interface LfsRule {
  line: number;
  pattern: string;
}

/** 有 filter=lfs 的行 */
export function parseLfsRules(text: string): LfsRule[] {
  return lines(text).flatMap((raw, line) => {
    const t = raw.trim();
    if (!t || t.startsWith("#")) return [];
    const [pattern, ...attrs] = t.split(/\s+/);
    return attrs.includes("filter=lfs") ? [{ line, pattern: unescapeAttr(pattern) }] : [];
  });
}

/** .gitattributes 的規則不能有空白：和 `git lfs track` 一樣寫成 [[:space:]] */
export const escapeAttr = (p: string) => p.trim().replace(/ /g, "[[:space:]]");
export const unescapeAttr = (p: string) => p.replace(/\[\[:space:\]\]/g, " ");

/** 加 LFS 規則（和 `git lfs track` 寫的一樣；已經有的略過） */
export function lfsTrack(text: string, patterns: string[]): string {
  const have = new Set(parseLfsRules(text).map((r) => r.pattern));
  const add = [...new Set(patterns.map((p) => p.trim()).filter((p) => p && !have.has(p)))];
  if (!add.length) return text;
  const ls = lines(text);
  ls.push(...add.map((p) => `${escapeAttr(p)} ${LFS_ATTRS}`));
  return join(ls, eolOf(text));
}

/** LFS 管理的檔案（`git lfs ls-files -l -s`：「oid * 路徑 (大小)」，* 已下載、- 只有指標） */
export interface LfsFile {
  oid: string;
  path: string;
  /** 內容已經在這台（不是只有指標） */
  present: boolean;
  size: string;
}

export function parseLfsFiles(out: string): LfsFile[] {
  return out
    .split(/\r?\n/)
    .flatMap((l) => {
      const m = /^([0-9a-f]{10,64}) ([*-]) (.*?)(?: \(([^)]*)\))?$/.exec(l.trim());
      return m ? [{ oid: m[1], present: m[2] === "*", path: m[3], size: m[4] ?? "" }] : [];
    })
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** 常用的 LFS 規則（遊戲、設計素材） */
export const LFS_PRESETS: Preset[] = [
  { name: "Images", patterns: ["*.psd", "*.png", "*.jpg", "*.jpeg", "*.tga", "*.tif", "*.tiff", "*.exr", "*.hdr", "*.bmp", "*.gif"] },
  { name: "Audio", patterns: ["*.wav", "*.mp3", "*.ogg", "*.flac", "*.aif", "*.aiff"] },
  { name: "Video", patterns: ["*.mp4", "*.mov", "*.avi", "*.webm"] },
  { name: "3D models", patterns: ["*.fbx", "*.obj", "*.blend", "*.max", "*.ma", "*.mb", "*.3ds", "*.glb", "*.gltf"] },
  { name: "Unreal assets", patterns: ["*.uasset", "*.umap"] },
  // .asset、.prefab、.unity 是 Unity 的文字檔（要能合併），不放 LFS
  { name: "Unity packages", patterns: ["*.unitypackage", "*.cubemap"] },
  { name: "Fonts", patterns: ["*.ttf", "*.otf"] },
  { name: "Archives & binaries", patterns: ["*.zip", "*.7z", "*.rar", "*.dll", "*.so", "*.dylib", "*.exe"] },
  { name: "Documents", patterns: ["*.pdf", "*.ai", "*.sketch", "*.fig"] },
];
