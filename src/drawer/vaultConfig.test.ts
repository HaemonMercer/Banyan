// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { loadVaultConfig, setVaultOffline } from "./vault";

const TOKEN = "a".repeat(64);

describe("登入後不全部下載", () => {
  it("舊版的 offline（原本只管媒體檔）不再算數，要重新打開", () => {
    localStorage.setItem("banyan.vault", JSON.stringify({ url: "http://localhost:9300", user: "admin", token: TOKEN, on: true, offline: true }));
    expect(loadVaultConfig().keepAll).toBe(false);
  });

  it("使用者自己打開的會記住", () => {
    localStorage.setItem("banyan.vault", JSON.stringify({ url: "http://localhost:9300", user: "admin", token: TOKEN, on: true }));
    setVaultOffline(true);
    expect(loadVaultConfig().keepAll).toBe(true);
    setVaultOffline(false);
    expect(loadVaultConfig().keepAll).toBe(false);
  });
});
