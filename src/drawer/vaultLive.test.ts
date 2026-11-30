import { describe, expect, it } from "vitest";
import { hue, initials } from "./VaultPeople";
import { mergeLine, mergeLines } from "./vaultDocs";
import { parseSse } from "./vaultLive";

describe("parseSse", () => {
  it("splits complete events and keeps the unfinished rest", () => {
    const r = parseSse('event: presence\ndata: {"people":[]}\n\n: keep-alive\n\nevent: change\ndata: {"rev":3}\n\nevent: cha');
    expect(r.events).toEqual([
      { event: "presence", data: '{"people":[]}' },
      { event: "change", data: '{"rev":3}' },
    ]);
    expect(r.rest).toBe("event: cha");
  });
  it("handles CRLF and multi-line data", () => {
    expect(parseSse("data: a\r\ndata: b\r\n\r\n").events).toEqual([{ event: "message", data: "a\nb" }]);
  });
});

describe("mergeLine（多人同時改同一行）", () => {
  it("combines edits to different parts of a line", () => {
    expect(mergeLine("I like tea", "We like tea", "I like green tea")).toBe("We like green tea");
    expect(mergeLine("I like tea", "I like green tea", "We like tea")).toBe("We like green tea");
    expect(mergeLine("abc", "abcX", "Yabc")).toBe("YabcX");
  });
  it("gives up when the edits overlap", () => {
    expect(mergeLine("I like tea", "I love tea", "I hate tea")).toBeNull();
  });
  it("is used by mergeLines", () => {
    expect(mergeLines("Plan\nI like tea\nEnd", "Plan\nWe like tea\nEnd", "Plan\nI like green tea\nEnd")).toBe("Plan\nWe like green tea\nEnd");
  });
});

describe("people", () => {
  it("initials and a stable colour per account", () => {
    expect(initials("amy")).toBe("AM");
    expect(initials("john.smith")).toBe("JS");
    expect(hue("amy")).toBe(hue("amy"));
  });
});
