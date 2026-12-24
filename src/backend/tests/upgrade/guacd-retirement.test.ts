import { beforeEach, describe, expect, it, vi } from "vitest";

const sendCoreAlert = vi.fn();
const settings = new Map<string, string>();
const saved = new Map<string, unknown>();
const hosts = new Map<number, { name: string | null; ip: string }>();

vi.mock("../../notify/core-notify.js", () => ({
  sendCoreAlert: (...args: unknown[]) => sendCoreAlert(...args),
}));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => settings.get(key) ?? null,
    set: async (key: string, value: string) => void settings.set(key, value),
  }),
  createCurrentPluginSettingsRepository: () => ({
    get: async (plugin: string, scope: string, id: null, key: string) =>
      plugin === "remote-desktop" && scope === "admin" && saved.has(key)
        ? { value: JSON.stringify(saved.get(key)) }
        : null,
  }),
  createCurrentHostRepository: () => ({
    findById: async (id: number) => hosts.get(id) ?? null,
  }),
}));

import { tellAdminsGuacdIsGone } from "../../upgrade/guacd-retirement.js";

beforeEach(() => {
  sendCoreAlert.mockReset().mockResolvedValue(1);
  settings.clear();
  saved.clear();
  hosts.clear();
});

describe("tellAdminsGuacdIsGone", () => {
  it("says nothing when guacd was never set up", async () => {
    saved.set("useGuacd", false);
    saved.set("guacdUrl", "");
    saved.set("hostGuacd", {});
    await tellAdminsGuacdIsGone({ REMOTE_DESKTOP_ENGINE: "builtin" });
    expect(sendCoreAlert).not.toHaveBeenCalled();
  });

  it.each([
    ["the old switch", () => saved.set("useGuacd", true), {}],
    ["an address", () => saved.set("guacdUrl", "guacd:4822"), {}],
    ["a variable", () => undefined, { GUACD_HOST: "guacd" }],
    ["the engine variable", () => {}, { REMOTE_DESKTOP_ENGINE: "guacd" }],
  ])("tells the admins once for %s", async (_name, setUp, env) => {
    setUp();
    await tellAdminsGuacdIsGone(env);
    await tellAdminsGuacdIsGone(env);
    expect(sendCoreAlert).toHaveBeenCalledOnce();
    expect(sendCoreAlert.mock.calls[0][0]).toMatchObject({
      title: "The guacd container is no longer used",
      severity: "info",
      audience: "admins",
    });
    expect(sendCoreAlert.mock.calls[0][0].body).not.toContain("jump host");
  });

  it("names the hosts that had a guacd of their own", async () => {
    hosts.set(1, { name: "Office PC", ip: "10.0.0.1" });
    hosts.set(2, { name: null, ip: "10.0.0.2" });
    saved.set("hostGuacd", { "1": {}, "2": {}, "3": {} });
    await tellAdminsGuacdIsGone({});
    const { body } = sendCoreAlert.mock.calls[0][0];
    expect(body).toContain("Office PC, 10.0.0.2.");
    expect(body).toContain("jump host");
  });

  it("keeps a long list short", async () => {
    const ids = Array.from({ length: 13 }, (_, i) => i + 1);
    for (const id of ids) hosts.set(id, { name: `pc${id}`, ip: "" });
    saved.set("hostGuacd", Object.fromEntries(ids.map((id) => [id, {}])));
    await tellAdminsGuacdIsGone({});
    expect(sendCoreAlert.mock.calls[0][0].body).toContain("pc10 and 3 more.");
  });

  it("tries again at the next start when nobody got it", async () => {
    saved.set("useGuacd", true);
    sendCoreAlert.mockResolvedValueOnce(0);
    await tellAdminsGuacdIsGone({});
    await tellAdminsGuacdIsGone({});
    expect(sendCoreAlert).toHaveBeenCalledTimes(2);
  });

  it("never stops a start", async () => {
    saved.set("useGuacd", true);
    sendCoreAlert.mockRejectedValue(new Error("no"));
    await expect(tellAdminsGuacdIsGone({})).resolves.toBeUndefined();
  });
});
