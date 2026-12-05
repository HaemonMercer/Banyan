import { describe, expect, it } from "vitest";
import { corpusFiles } from "./predictLearn";

const f = (path: string, size = 10) => ({ name: path.split("/").pop()!, size, webkitRelativePath: path });

describe("corpusFiles（瀏覽器選的資料夾）", () => {
  it("只留文字檔，照 Rust 的 collect_corpus 略過隱藏與 node_modules", () => {
    const picked = corpusFiles([
      f("Notes/a.md"),
      f("Notes/b.TXT"),
      f("Notes/c.markdown"),
      f("Notes/photo.png"),
      f("Notes/.obsidian/x.md"),
      f("Notes/.hidden.md"),
      f("Notes/node_modules/readme.md"),
      f("Notes/big.txt", 65 * 1024 * 1024),
    ]);
    expect(picked.map((x) => x.webkitRelativePath)).toEqual(["Notes/a.md", "Notes/b.TXT", "Notes/c.markdown"]);
  });

  it("沒有資料夾路徑（只選了檔案）也可以", () => {
    expect(corpusFiles([{ name: "a.txt", size: 3 }, { name: "b.doc", size: 3 }]).map((x) => x.name)).toEqual(["a.txt"]);
  });
});
