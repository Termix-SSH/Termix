import { afterEach, expect, it, vi } from "vitest";
import { serverCallbackUrl } from "@/lib/server-callback-url";

vi.mock("@/lib/electron", () => ({
  isElectron: () => false,
  localBackendPort: () => 30001,
}));

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TERMIX_BASE_PATH__;
});

it("names the address the server sends, with its base path", () => {
  const path = "/plugin-api/vault/oidc/callback";
  expect(serverCallbackUrl(path)).toBe(`${window.location.origin}${path}`);
  (window as unknown as Record<string, unknown>).__TERMIX_BASE_PATH__ =
    "/termix";
  expect(serverCallbackUrl(path)).toBe(
    `${window.location.origin}/termix${path}`,
  );
});
