import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

/** Runs the wait and says after each look whether it is over. */
async function startWaiting() {
  const runtime = await import("../../plugins/runtime.js");
  const states = new Map<string, string>();
  const { loader } = runtime.getPluginRuntime();
  vi.spyOn(loader, "get").mockImplementation((id) =>
    states.has(id) ? ({ id, state: states.get(id) } as never) : undefined,
  );
  let done = false;
  void runtime.loginFeaturesStarted().then(() => (done = true));
  const later = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    return done;
  };
  return { runtime, states, later };
}

it("waits for every way to sign in while the server starts", async () => {
  const { states, later } = await startWaiting();
  expect(await later(200)).toBe(false);
  for (const id of ["sso", "ldap", "totp"]) states.set(id, "active");
  states.set("webauthn", "activating");
  expect(await later(200)).toBe(false);
  states.set("webauthn", "active");
  expect(await later(200)).toBe(true);
});

it("does not wait for one that is off or could not start", async () => {
  const { runtime, states, later } = await startWaiting();
  runtime.noteStartup(["sso", "ldap", "totp"]);
  states.set("sso", "active");
  states.set("ldap", "failed");
  states.set("totp", "active");
  states.set("webauthn", "loaded");
  expect(await later(200)).toBe(true);
});

it("answers without them after a while, and right away once started", async () => {
  const { runtime, later } = await startWaiting();
  expect(await later(9_000)).toBe(false);
  expect(await later(1_500)).toBe(true);
  runtime.noteStartupDone();
  await runtime.loginFeaturesStarted();
});
