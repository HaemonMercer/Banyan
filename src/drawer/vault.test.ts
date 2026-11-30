import { describe, expect, it } from "vitest";
import { looksWiped, vaultCandidates } from "./vault";
import type { Library } from "./model";

describe("vaultCandidates", () => {
  it("tries the last server, then this computer", () => {
    expect(vaultCandidates({ saved: "https://vault.example.ts.net/" })).toEqual(["https://vault.example.ts.net", "http://localhost:9300", "http://banyan.local"]);
    expect(vaultCandidates({})).toEqual(["http://localhost:9300", "http://banyan.local"]);
  });

  it("tries the site itself first in the web version (the Vault serves Banyan)", () => {
    expect(vaultCandidates({ origin: "https://vault.example.ts.net", page: { protocol: "https:", hostname: "vault.example.ts.net" } })).toEqual([
      "https://vault.example.ts.net",
      "http://localhost:9300",
      "https://vault.example.ts.net:9300",
    ]);
  });

  it("tries the host the web version comes from", () => {
    expect(vaultCandidates({ page: { protocol: "https:", hostname: "node.example.ts.net" } })).toEqual([
      "http://localhost:9300",
      "https://node.example.ts.net:9300",
      "https://node.example.ts.net",
    ]);
    expect(vaultCandidates({ page: { protocol: "http:", hostname: "192.168.1.5" } })).toEqual(["http://localhost:9300", "http://banyan.local", "http://192.168.1.5:9300"]);
    // 桌面版（tauri.localhost）、本機預覽不重複加；家裡網路的名稱 banyan.local 只在不是 https 的頁面試（https 不能連 http）
    expect(vaultCandidates({ page: { protocol: "http:", hostname: "tauri.localhost" } })).toEqual(["http://localhost:9300", "http://banyan.local"]);
  });

  it("tries every Tailscale machine with and without the port, without duplicates", () => {
    expect(vaultCandidates({ saved: "https://a.ts.net", peers: ["a.ts.net", "b.ts.net"] })).toEqual([
      "https://a.ts.net",
      "http://localhost:9300",
      "http://banyan.local",
      "https://a.ts.net:9300",
      "https://b.ts.net",
      "https://b.ts.net:9300",
    ]);
  });
});

describe("新的（空的）資料夾不能把 Vault 上的資料刪光", () => {
  const lib = (n: number) => ({ items: Array.from({ length: n }, (_, i) => ({ id: `i${i}` })), collections: [], folders: [], files: [] }) as unknown as Library;
  const known = { since: 29, base: { "journals/2026-11-29": { rev: 20, data: { id: "2026-11-29", text: "hi" } } } };
  it("本機全空、同步狀態記得有資料：算是被清空，從頭同步", () => {
    expect(looksWiped(known, lib(0), [{}, { "2026-11-29": "" }])).toBe(true);
  });
  it("本機還有任何東西就照常比對（刪掉的要送出）", () => {
    expect(looksWiped(known, lib(1), [{}])).toBe(false);
    expect(looksWiped(known, lib(0), [{ "2026-11-30": "x" }])).toBe(false);
  });
  it("第一次同步（什麼都不記得）不算", () => {
    expect(looksWiped({ since: 0, base: {} }, lib(0), [{}])).toBe(false);
  });
});
