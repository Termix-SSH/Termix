import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  setResolver: vi.fn(),
  featureStrings: vi.fn(async () => ({ signIn: "Sign in with a passkey" })),
  reload: vi.fn(async () => {}),
  startPreLogin: vi.fn(async () => {}),
}));

vi.mock("i18next", () => ({
  default: { reloadResources: mocks.reload },
}));
vi.mock("@/api/client", () => ({ getBackendUrl: (path: string) => path }));
vi.mock("@/i18n/i18n", () => ({
  featureStrings: mocks.featureStrings,
  setPluginLocaleResolver: mocks.setResolver,
}));
vi.mock("@/plugin-host/loader", () => ({
  startPreLoginPlugins: mocks.startPreLogin,
}));

import { startLoginPlugins } from "@/auth/login-plugins";

function serve(list: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => list })),
  );
}

describe("login page plugins", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("loads only built-in strings when no outside plugin is on", async () => {
    serve([{ id: "webauthn", builtIn: true }]);
    await startLoginPlugins();
    expect(mocks.startPreLogin).not.toHaveBeenCalled();
    const resolver = mocks.setResolver.mock.calls[0][0];
    await resolver("webauthn", "en", "en");
    expect(mocks.featureStrings).toHaveBeenCalledWith("webauthn", "en");
    expect(await resolver("ldap", "en", "en")).toBeNull();
    expect(mocks.reload).toHaveBeenCalledWith(undefined, ["webauthn"]);
  });

  it("keeps built-in strings when an outside plugin starts too", async () => {
    serve([
      { id: "webauthn", builtIn: true },
      { id: "ldap", builtIn: false },
    ]);
    await startLoginPlugins();
    expect(mocks.startPreLogin).toHaveBeenCalledWith({
      builtIns: new Set(["webauthn"]),
    });
    expect(mocks.reload).toHaveBeenCalledWith(undefined, ["webauthn"]);
  });

  it("does nothing when the list fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    await startLoginPlugins();
    expect(mocks.startPreLogin).not.toHaveBeenCalled();
    expect(mocks.reload).not.toHaveBeenCalled();
  });
});
