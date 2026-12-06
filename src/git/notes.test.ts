import { describe, expect, it } from "vitest";
import {
  addNote,
  appendMarkdown,
  editNote,
  EMPTY_NOTES,
  changedKeys,
  fileOfKey,
  formatNotesConfig,
  notesFromFiles,
  notesToFiles,
  hasNotes,
  insertNote,
  moveNote,
  newNoteId,
  nextTitle,
  notesHint,
  notesOf,
  noteSummary,
  parseNotesFile,
  linkRepo,
  mergeRepoNotes,
  removeNote,
  repoNotes,
  repoSyncId,
  syncDocs,
  syncIdOf,
  withNotes,
  withSyncDoc,
  type NoteDoc,
  type NotesFile,
} from "./notes";

const A = "a".repeat(40);
const B = "b".repeat(40);
const doc = (id: string, title = "", text = "", updated = 1): NoteDoc => ({ id, title, text, updated });
/** 寫成檔案再讀回來 */
const roundTrip = (f: NotesFile) => notesFromFiles(formatNotesConfig(f), notesToFiles(f)).file;

describe("提交筆記：檔案", () => {
  it("寫入後用同一個儲存庫的任何寫法都讀得到（路徑不分大小寫、斜線方向、SHA 大小寫）", () => {
    const f = withNotes(EMPTY_NOTES, "C:\\Code\\Banyan\\", A.toUpperCase(), [doc("n1", "Why", "because")]);
    expect(notesOf(repoNotes(f, "c:/code/banyan"), A)).toEqual([doc("n1", "Why", "because")]);
  });

  it("同一個陣列回傳原本的物件；空陣列拿掉提交，儲存庫沒有筆記了連鍵一起拿掉", () => {
    const list = [doc("n1", "x")];
    let f = withNotes(EMPTY_NOTES, "/r", A, list);
    expect(withNotes(f, "/r", A, list)).toBe(f);
    f = withNotes(f, "/r", B, [doc("n1", "y")]);
    f = withNotes(f, "/r", A, []);
    expect(Object.keys(repoNotes(f, "/r"))).toEqual([B]);
    f = withNotes(f, "/r", B, []);
    expect(f.repos).toEqual({});
    expect(withNotes(f, "/r", A, [])).toBe(f);
  });

  it("存檔再讀回來一樣；沒標題也沒內容的筆記不存", () => {
    const f = withNotes(withNotes(EMPTY_NOTES, "/r", A, [doc("n1", "Plan", "x", 5), doc("n2", "", " \n")]), "/s", B, [doc("n3", "", "y", 6)]);
    expect(roundTrip(f)).toEqual({
      repos: { "/r": { [A]: [doc("n1", "Plan", "x", 5)] }, "/s": { [B]: [doc("n3", "", "y", 6)] } },
      links: {},
    });
  });

  it("讀第一版（一個提交一份 { text, updated }）變成一份叫 Note 的筆記", () => {
    const raw = JSON.stringify({ repos: { "/r": { [A]: { text: "old", updated: 9 }, [B]: { text: "  " } } } });
    expect(parseNotesFile(raw)).toEqual({ repos: { "/r": { [A]: [doc("n1", "Note", "old", 9)] } }, links: {} });
  });

  it("壞掉的檔案、不是 SHA 的鍵略過；重複或沒有的 id 換一個", () => {
    expect(parseNotesFile("{oops")).toEqual(EMPTY_NOTES);
    expect(parseNotesFile("")).toEqual(EMPTY_NOTES);
    const raw = JSON.stringify({ repos: { "/r": { "not-a-sha": [{ text: "x" }], [A]: [{ id: "n1", text: "a" }, { id: "n1", text: "b" }, { text: "c" }] } } });
    expect(notesOf(repoNotes(parseNotesFile(raw), "/r"), A).map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
  });
});

describe("提交筆記：一組筆記", () => {
  it("新筆記的 id 不重複、標題是 Note、Note 2…", () => {
    expect(newNoteId([])).toBe("n1");
    expect(newNoteId([{ id: "n3" }, { id: "x" }])).toBe("n4");
    expect(nextTitle([])).toBe("Note");
    expect(nextTitle([doc("n1", "Note"), doc("n2", "note 2")])).toBe("Note 3");
  });

  it("新增放在最後或指定的那份後面", () => {
    const list = [doc("n1", "A"), doc("n2", "B")];
    const [end, d] = addNote(list, 7);
    expect(end.map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
    expect(d).toEqual(doc("n3", "Note", "", 7));
    const [mid] = addNote(list, 7, { after: "n1", title: "C", text: "t" });
    expect(mid.map((n) => n.title)).toEqual(["A", "C", "B"]);
  });

  it("改標題或內容會更新時間；沒變回傳原本的陣列", () => {
    const list = [doc("n1", "A", "x")];
    expect(editNote(list, "n1", { text: "x" }, 5)).toBe(list);
    expect(editNote(list, "nope", { text: "y" }, 5)).toBe(list);
    expect(editNote(list, "n1", { title: "B" }, 5)).toEqual([doc("n1", "B", "x", 5)]);
  });

  it("刪掉再放回原本的位置；id 被用掉時換一個", () => {
    const list = [doc("n1"), doc("n2"), doc("n3")];
    const [rest, gone, at] = removeNote(list, "n2");
    expect(rest.map((n) => n.id)).toEqual(["n1", "n3"]);
    expect(insertNote(rest, gone!, at).map((n) => n.id)).toEqual(["n1", "n2", "n3"]);
    expect(insertNote(list, doc("n2"), 0).map((n) => n.id)).toEqual(["n4", "n1", "n2", "n3"]);
    expect(removeNote(list, "nope")).toEqual([list, null, -1]);
  });

  it("拖曳搬位置（index 是搬之前的位置）", () => {
    const list = [doc("a"), doc("b"), doc("c")];
    expect(moveNote(list, "a", 3).map((n) => n.id)).toEqual(["b", "c", "a"]);
    expect(moveNote(list, "c", 0).map((n) => n.id)).toEqual(["c", "a", "b"]);
    expect(moveNote(list, "b", 1)).toBe(list);
    expect(moveNote(list, "b", 2)).toBe(list);
  });

  it("接在最後：前面空一行，結尾一個換行", () => {
    expect(appendMarkdown("", "x")).toBe("x\n");
    expect(appendMarkdown("a\n\n\n", "x\n\n")).toBe("a\n\nx\n");
  });

  it("有沒有筆記只看寫了東西的；提示每份一行", () => {
    expect(hasNotes([doc("n1")])).toBe(false);
    expect(hasNotes([doc("n1", "", "x")])).toBe(true);
    expect(notesHint([doc("n1", "Plan", "## Why\nmore"), doc("n2", "", "- [ ] ask"), doc("n3")])).toBe("Plan — Why\nUntitled — ask");
  });

  it("清單的提示是第一行有字的，拿掉 Markdown 前綴", () => {
    expect(noteSummary("\n\n## Why we merged\n\nmore")).toBe("Why we merged");
    expect(noteSummary("- { } call back")).toBe("call back");
    expect(noteSummary("> quoted")).toBe("quoted");
    expect(noteSummary("1. first")).toBe("first");
    expect(noteSummary("x".repeat(100), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("提交筆記：同步到 Vault／Station", () => {
  it("遠端網址變成同步 id（origin 優先，不是網路上的不算）", () => {
    expect(syncIdOf("git@github.com:Ada-Lin/Banyan.git")).toBe("github.com/ada-lin/banyan");
    expect(syncIdOf("https://gitlab.example.com/team/app")).toBe("gitlab.example.com/team/app");
    expect(syncIdOf("/Users/me/repo")).toBeNull();
    expect(repoSyncId([{ name: "upstream", url: "https://github.com/x/y" }, { name: "origin", url: "https://github.com/me/y" }])).toBe("github.com/me/y");
    expect(repoSyncId([{ name: "local", url: "../other" }])).toBeNull();
  });

  it("連上遠端：本機的筆記搬到遠端的鍵，同一個遠端的另一個 clone 也看得到；存檔讀回來一樣", () => {
    let f = withNotes(EMPTY_NOTES, "C:\\Code\\banyan", A, [doc("n1", "Why", "x", 3)]);
    f = linkRepo(f, "c:/code/banyan", "github.com/ada/banyan");
    expect(Object.keys(f.repos)).toEqual(["remote:github.com/ada/banyan"]);
    expect(notesOf(repoNotes(f, "C:/Code/Banyan"), A)).toEqual([doc("n1", "Why", "x", 3)]);
    expect(linkRepo(f, "c:/code/banyan", "github.com/ada/banyan")).toBe(f);
    expect(linkRepo(f, "/other", null)).toBe(f);
    const g = linkRepo(f, "/mnt/second-clone", "github.com/ada/banyan");
    expect(notesOf(repoNotes(g, "/mnt/second-clone"), A)).toHaveLength(1);
    expect(roundTrip(g)).toEqual(g);
  });

  it("連上時已經有同步來的：兩邊的筆記都留著（一樣的只留一份，id 撞了換一個）", () => {
    const merged = mergeRepoNotes({ [A]: [doc("n1", "Server", "s", 1)], [B]: [doc("n1", "Same", "t", 1)] }, { [A]: [doc("n1", "Local", "l", 2)], [B]: [doc("n1", "Same", "t", 5)] });
    expect(merged[A].map((n) => `${n.id}:${n.title}`)).toEqual(["n1:Server", "n2:Local"]);
    expect(merged[B]).toHaveLength(1);
  });

  it("同步文件：只有連上遠端的，內容固定（SHA 照順序、不含空的筆記）；寫回後一樣、空字串是刪掉", () => {
    let f = withNotes(EMPTY_NOTES, "/local-only", A, [doc("n1", "Mine", "x")]);
    f = linkRepo(withNotes(f, "/r", B, [doc("n1", "B", "b"), doc("n2", "", "")]), "/r", "github.com/o/r");
    f = withNotes(f, "/r", A, [doc("n1", "A", "a")]);
    const docs = syncDocs(f);
    expect(Object.keys(docs)).toEqual(["github.com/o/r"]);
    expect(Object.keys(JSON.parse(docs["github.com/o/r"]))).toEqual([A, B]);
    expect(JSON.parse(docs["github.com/o/r"])[B]).toEqual([doc("n1", "B", "b")]);
    expect(withSyncDoc(f, "github.com/o/r", docs["github.com/o/r"])).toBe(f);
    // 別台寫的、這台還沒打開那個儲存庫：先存著，連上時就看得到
    const pulled = withSyncDoc(f, "github.com/o/other", JSON.stringify({ [A]: [doc("n1", "From laptop", "hi", 9)] }));
    expect(notesOf(repoNotes(linkRepo(pulled, "/x/other", "github.com/o/other"), "/x/other"), A)[0].title).toBe("From laptop");
    expect(syncDocs(withSyncDoc(f, "github.com/o/r", ""))).toEqual({});
    expect(withSyncDoc(f, "github.com/o/r", "{broken")).toBe(f);
  });
});

describe("提交筆記：存在 Banyan 資料夾", () => {
  it("一個儲存庫一個檔案：有遠端的用遠端當檔名、沒有的在 local；設定檔只有 links", () => {
    let f = withNotes(EMPTY_NOTES, "/Users/me/app", A, [doc("n1", "Why", "x")]);
    f = linkRepo(f, "/Users/me/app", "github.com/me/app");
    f = withNotes(f, "/Users/me/scratch", B, [doc("n1", "", "local only"), doc("n2")]);
    const files = notesToFiles(f);
    expect(Object.keys(files.remote)).toEqual(["github.com/me/app"]);
    expect(Object.keys(files.local)).toEqual(["/users/me/scratch"]);
    expect(JSON.parse(files.local["/users/me/scratch"])[B]).toEqual([doc("n1", "", "local only")]);
    expect(JSON.parse(formatNotesConfig(f))).toEqual({ links: { "/users/me/app": "github.com/me/app" } });
    expect(fileOfKey("remote:github.com/me/app")).toEqual({ key: "github.com/me/app", local: false });
    expect(notesToFiles(withNotes(f, "/Users/me/app", A, [])).remote).toEqual({});
  });

  it("舊版：設定檔裡的筆記搬到資料夾（和資料夾裡已有的合在一起）", () => {
    const config = JSON.stringify({ repos: { "/r": { [A]: [doc("n1", "Old", "o")] }, "remote:github.com/o/r": { [B]: [doc("n1", "Old B", "b")] } }, links: { "/r2": "github.com/o/r" } });
    const files = { remote: { "github.com/o/r": JSON.stringify({ [B]: [doc("n1", "New B", "nb")] }) }, local: {} };
    const { file, legacy } = notesFromFiles(config, files);
    expect(legacy.sort()).toEqual(["/r", "remote:github.com/o/r"]);
    expect(notesOf(repoNotes(file, "/r"), A)[0].title).toBe("Old");
    expect(notesOf(repoNotes(file, "/r2"), B).map((n) => n.title)).toEqual(["New B", "Old B"]);
    expect(notesFromFiles("", { remote: { bad: "{oops" }, local: {} }).file.repos).toEqual({});
  });

  it("哪些檔案要寫：只有變了的鍵", () => {
    const f = withNotes(withNotes(EMPTY_NOTES, "/a", A, [doc("n1", "A")]), "/b", B, [doc("n1", "B")]);
    expect(changedKeys(f, f)).toEqual([]);
    expect(changedKeys(f, withNotes(f, "/a", A, [doc("n1", "A2")]))).toEqual(["/a"]);
    expect(changedKeys(f, withNotes(f, "/b", B, []))).toEqual(["/b"]);
  });
});
