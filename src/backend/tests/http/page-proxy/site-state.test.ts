import { describe, expect, it } from "vitest";
import {
  createSiteState,
  PageStore,
} from "../../../http/page-proxy/site-state.js";

describe("storage of a proxied site", () => {
  it("takes changes and removals", () => {
    const store = new PageStore();
    store.apply({ a: "1", b: "2" });
    store.apply({ a: null, b: "3", c: 4 });
    store.apply(null);
    store.apply(["x"]);
    expect(store.all()).toEqual({ b: "3" });
  });

  it("has a limit, and room again after something is removed", () => {
    const store = new PageStore();
    const big = "x".repeat(3 * 1024 * 1024);
    store.apply({ a: big });
    store.apply({ b: big });
    expect(Object.keys(store.all())).toEqual(["a"]);
    store.apply({ a: null });
    store.apply({ b: big });
    expect(Object.keys(store.all())).toEqual(["b"]);
  });

  it("starts with nothing from another page", () => {
    const [one, two] = [createSiteState(), createSiteState()];
    one.local.apply({ token: "secret" });
    one.cookies.setFromPage("sid=1; path=/", "/");
    expect(two.local.all()).toEqual({});
    expect(two.cookies.header("/")).toBe("");
    expect(two.login).toBeNull();
  });
});
