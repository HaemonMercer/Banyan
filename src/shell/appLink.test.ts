import { describe, expect, it } from "vitest";
import { viewOfAppLink } from "./appLink";

const link = (app: string, view: unknown) => `banyan-${app}://open?view=${encodeURIComponent(JSON.stringify(view))}`;

describe("viewOfAppLink", () => {
  it("這個 App 的連結 → 畫面", () => {
    expect(viewOfAppLink(link("desk", { kind: "file", name: "專案", tab: "dock", doc: "d1" }), "desk")).toEqual({
      kind: "file",
      name: "專案",
      tab: "dock",
      doc: "d1",
    });
    expect(viewOfAppLink(link("journal", { kind: "day", date: "2026-12-01" }), "journal")).toEqual({ kind: "day", date: "2026-12-01" });
  });
  it("別的 App 的、畫面不屬於這個 App 的、格式不對的都不要", () => {
    expect(viewOfAppLink(link("desk", { kind: "desk" }), "journal")).toBeNull();
    expect(viewOfAppLink(link("desk", { kind: "day", date: "2026-12-01" }), "desk")).toBeNull();
    expect(viewOfAppLink("banyan-desk://open?view=%7Bbad", "desk")).toBeNull();
    expect(viewOfAppLink("banyan-desk://open", "desk")).toBeNull();
    expect(viewOfAppLink("not a url", "desk")).toBeNull();
  });
});
