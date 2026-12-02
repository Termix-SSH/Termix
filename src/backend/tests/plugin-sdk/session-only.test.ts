import { describe, expect, it, vi } from "vitest";
import {
  sessionOnly,
  viaApiKey,
} from "../../../../packages/plugin-sdk/src/backend.js";

function res() {
  const out = {
    code: 0,
    body: undefined as unknown,
    status(code: number) {
      out.code = code;
      return out;
    },
    json(body: unknown) {
      out.body = body;
      return out;
    },
  };
  return out;
}

const base = { method: "POST", url: "/run", path: "/run", headers: {} };

describe("sessionOnly (#1991)", () => {
  it("lets a signed in person through", () => {
    const next = vi.fn();
    const r = res();
    sessionOnly()({ ...base }, r, next);
    expect(next).toHaveBeenCalledOnce();
    expect(r.code).toBe(0);
  });

  it("refuses a request made with an API key", () => {
    const next = vi.fn();
    const r = res();
    sessionOnly()({ ...base, apiKeyId: "key-1", apiKeyScopes: null }, r, next);
    expect(next).not.toHaveBeenCalled();
    expect(r.code).toBe(403);
  });

  it("tells sockets and requests apart by apiKeyId", () => {
    expect(viaApiKey({ apiKeyId: "k" })).toBe(true);
    expect(viaApiKey({ apiKeyId: "" })).toBe(false);
    expect(viaApiKey({})).toBe(false);
    expect(viaApiKey(null)).toBe(false);
  });
});
