import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { core } from "./fake-core.js";

vi.mock("../../../database/repositories/factory.js", () =>
  import("./fake-core.js").then((m) => m.repositoryFactory),
);

const { recordingPolicy } =
  await import("../../../features/session-recording/policy.js");

beforeEach(() => core.setUp());
afterEach(() => core.tearDown());

const OFF = { on: false, required: false, typedKeys: false };

describe("what applies to a session", () => {
  it("is off by default, with a host and without one", async () => {
    expect(await recordingPolicy(1)).toEqual(OFF);
    expect(await recordingPolicy(null)).toEqual(OFF);
  });

  it("is on for a host, or for all of them", async () => {
    core.host(1, "enableSessionRecording", true);
    expect((await recordingPolicy(1)).on).toBe(true);
    expect((await recordingPolicy(2)).on).toBe(false);
    core.admin("recordAllHosts", true);
    expect(await recordingPolicy(2)).toEqual({ ...OFF, on: true });
    expect((await recordingPolicy(null)).on).toBe(true);
  });

  it("is required for all sessions", async () => {
    core.admin("forceRecording", "all");
    const required = { on: true, required: true, typedKeys: false };
    expect(await recordingPolicy(1)).toEqual(required);
    expect(await recordingPolicy(null)).toEqual(required);
  });

  it("is required for the hosts a 26.12 server marked as privileged", async () => {
    core.admin("forceRecording", "privileged");
    core.host(1, "privileged", true, "privileged-access");
    expect((await recordingPolicy(1)).required).toBe(true);
    expect(await recordingPolicy(2)).toEqual(OFF);
    expect(await recordingPolicy(null)).toEqual(OFF);
  });

  it("throws when the settings can't be read, so the caller refuses", async () => {
    core.settingsFail = true;
    await expect(recordingPolicy(1)).rejects.toThrow();
  });
});

describe("typed keys", () => {
  it("are not kept because recording is on or required", async () => {
    core.admin("forceRecording", "all");
    core.host(1, "enableSessionRecording", true);
    expect((await recordingPolicy(1)).typedKeys).toBe(false);
  });

  it("are kept for a host or for all of them when chosen", async () => {
    core.host(1, "recordTypedKeys", true);
    expect((await recordingPolicy(1)).typedKeys).toBe(true);
    expect((await recordingPolicy(2)).typedKeys).toBe(false);
    core.admin("recordTypedKeys", true);
    expect((await recordingPolicy(null)).typedKeys).toBe(true);
  });

  it("follow what a remote desktop host saved before", async () => {
    expect((await recordingPolicy(1, "true")).typedKeys).toBe(true);
    expect((await recordingPolicy(1, true)).typedKeys).toBe(true);
    core.host(1, "recordTypedKeys", true);
    expect((await recordingPolicy(1, "false")).typedKeys).toBe(false);
    expect((await recordingPolicy(1, "")).typedKeys).toBe(true);
  });
});
