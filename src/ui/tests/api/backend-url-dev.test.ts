import { afterEach, describe, expect, it, vi } from "vitest";
import { getBackendUrl } from "@/api/client";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getBackendUrl in dev", () => {
  it("goes through the Vite proxy on any port", () => {
    vi.stubEnv("NODE_ENV", "development");
    window.history.replaceState(null, "", "/");
    expect(getBackendUrl("/users/login")).toBe(
      "/__termix_api/30001/users/login",
    );
  });

  it("uses the base path in a production build", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(getBackendUrl("/users/login")).toBe("/users/login");
  });
});
