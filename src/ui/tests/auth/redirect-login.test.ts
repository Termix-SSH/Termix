import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { startLoginRedirect, bridge, embedded } = vi.hoisted(() => ({
  startLoginRedirect: vi.fn(async () => "https://idp.example/authorize"),
  bridge: {
    externalBrowserLogin: vi.fn(async () => ({
      success: false,
      secondFactor: true,
      tempToken: "temp",
      factors: "totp",
    })),
  },
  embedded: { value: false },
}));

vi.mock("@/api/auth-methods-api", () => ({ startLoginRedirect }));
vi.mock("@/lib/electron", async (original) => ({
  ...(await original<typeof import("@/lib/electron")>()),
  isElectron: () => true,
}));
vi.mock("@/lib/desktop-bridge", () => ({ desktopBridge: () => bridge }));
vi.mock("@/lib/embedded-frame", () => ({
  desktopParentTarget: () => "termix://app",
  isEmbeddedAuthFrame: () => false,
  isInElectronWebView: () => embedded.value,
}));

import { startRedirectLogin } from "@/auth/redirect-login";

const secondFactor = vi.fn();
const start = () =>
  startRedirectLogin(
    "sso",
    undefined,
    false,
    { secondFactor },
    { badUrl: "bad", failed: () => "failed" },
  );
const sentState = () =>
  (startLoginRedirect.mock.calls.at(-1) as unknown[])[1] as {
    desktopCallbackState: string;
  };

beforeEach(() => {
  embedded.value = false;
  vi.clearAllMocks();
});
afterEach(() => vi.restoreAllMocks());

it("gives the server and the desktop app one state per login", async () => {
  await start();
  const { desktopCallbackState } = sentState();
  expect(desktopCallbackState).toMatch(/^[0-9a-f]{48}$/);
  expect(bridge.externalBrowserLogin).toHaveBeenCalledWith(
    "https://idp.example/authorize",
    expect.any(Number),
    desktopCallbackState,
  );
  expect(secondFactor).toHaveBeenCalledWith("temp", expect.anything());
  await start();
  expect(sentState().desktopCallbackState).not.toBe(desktopCallbackState);
});

it("hands the state to the app around the page", async () => {
  embedded.value = true;
  const post = vi.spyOn(window.parent, "postMessage").mockReturnValue();
  await start();
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "OIDC_SYSTEM_BROWSER_AUTH",
      callbackState: sentState().desktopCallbackState,
    }),
    "termix://app",
  );
});
