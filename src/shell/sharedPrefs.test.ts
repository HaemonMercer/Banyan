import { describe, expect, it } from "vitest";
import { applyPrefs, changedPrefs, parsePrefs } from "./sharedPrefs";

describe("共用的偏好設定", () => {
  it("parsePrefs：只留字串值，格式不對是空的", () => {
    expect(parsePrefs('{"banyan.theme":"\\"dark\\"","x":1}')).toEqual({ "banyan.theme": '"dark"' });
    expect(parsePrefs("")).toEqual({});
    expect(parsePrefs("[1]")).toEqual({});
  });
  it("changedPrefs：只列這裡改了的鍵，拿掉的是 null", () => {
    const keys = ["a", "b", "c"];
    expect(changedPrefs({ a: "1", b: "2" }, { a: "1", b: "3", c: "4" }, keys)).toEqual({ b: "3", c: "4" });
    expect(changedPrefs({ a: "1" }, {}, keys)).toEqual({ a: null });
    expect(changedPrefs({ a: "1" }, { a: "1" }, keys)).toEqual({});
  });
  it("applyPrefs：只改那幾個鍵，別的 App 寫的留著", () => {
    expect(applyPrefs({ a: "1", other: "x" }, { a: "2", b: null })).toEqual({ a: "2", other: "x" });
  });
});
