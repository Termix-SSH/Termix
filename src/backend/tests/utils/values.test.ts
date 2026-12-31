import { describe, expect, it } from "vitest";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  asBool,
  asObject,
  asPort,
  isNonEmptyString,
  isPlain,
  parseArray,
  parseObject,
} from "../../utils/values.js";

describe("values of unknown shape", () => {
  it("counts blank text as empty", () => {
    expect(isNonEmptyString("  ")).toBe(false);
    expect(isNonEmptyString(" a ")).toBe(true);
    expect(isNonEmptyString(1)).toBe(false);
  });

  it("only takes object literals as plain", () => {
    expect(isPlain({})).toBe(true);
    expect(isPlain(Object.create(null))).toBe(true);
    expect(isPlain(new Date())).toBe(false);
    expect(isPlain([])).toBe(false);
  });

  it("reads objects, also from JSON text", () => {
    expect(asObject(null)).toEqual({});
    expect(asObject([1])).toEqual({});
    expect(parseObject('{"a":1}')).toEqual({ a: 1 });
    expect(parseObject("[1]")).toBeUndefined();
    expect(parseObject("nope")).toBeUndefined();
  });

  it("reads lists, also from JSON text", () => {
    expect(parseArray([1])).toEqual([1]);
    expect(parseArray('[{"hostId":1}]')).toEqual([{ hostId: 1 }]);
    expect(parseArray("[broken")).toEqual([]);
    expect(parseArray('{"a":1}')).toEqual([]);
    expect(parseArray(null)).toEqual([]);
  });

  it("reads ports and older yes or no values", () => {
    expect(asPort("22")).toBe(22);
    expect(asPort("22x")).toBeUndefined();
    expect(asPort(0)).toBeUndefined();
    expect(asPort(65536)).toBeUndefined();
    expect(asBool(1)).toBe(true);
    expect(asBool("0")).toBe(false);
    expect(asBool("maybe")).toBeUndefined();
  });

  it("finds a message in errors and thrown text only", () => {
    expect(getErrorMessage(new Error("broken"))).toBe("broken");
    expect(getErrorMessage("broken")).toBe("broken");
    expect(getErrorMessage(new Error(""), "fallback")).toBe("fallback");
    expect(getErrorMessage({ code: 1 }, "fallback")).toBe("fallback");
  });
});
