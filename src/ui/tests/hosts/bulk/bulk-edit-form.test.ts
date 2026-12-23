import { describe, expect, it } from "vitest";
import {
  EMPTY_BULK_FORM,
  formChanges,
  splitHosts,
} from "@/hosts/bulk/bulk-edit-form";
import type { Host } from "@/types/ui-types";

const host = (id: string, extra: Partial<Host> = {}) =>
  ({ id, name: id, ip: id, ...extra }) as Host;

describe("formChanges", () => {
  it("leaves out everything kept as is", () => {
    expect(formChanges(EMPTY_BULK_FORM).changes).toEqual({});
  });

  it("builds the changes a form asks for", () => {
    const { changes, invalid } = formChanges({
      ...EMPTY_BULK_FORM,
      credential: "4",
      username: " ops ",
      port: "2222",
      jump: "via",
      hops: ["9", ""],
      theme: "dracula",
      fontSize: "16",
      legacy: "off",
      statusCheck: "on",
      interval: "default",
    });
    expect(invalid.size).toBe(0);
    expect(changes).toEqual({
      credentialId: 4,
      username: "ops",
      port: 2222,
      jumpHosts: [{ hostId: 9 }],
      allowLegacyAlgorithms: false,
      statusCheckEnabled: true,
      statusCheckInterval: null,
      pluginSettings: { "ssh-terminal": { theme: "dracula", fontSize: 16 } },
    });
  });

  it("flags numbers out of range and a direct connection", () => {
    const { changes, invalid } = formChanges({
      ...EMPTY_BULK_FORM,
      port: "70000",
      jump: "none",
      interval: "custom",
      intervalSeconds: "1",
    });
    expect([...invalid].sort()).toEqual(["intervalSeconds", "port"]);
    expect(changes).toEqual({ jumpHosts: [] });
  });
});

describe("splitHosts", () => {
  const mine = host("1");
  const managed = host("2", {
    lock: { pluginId: "x", pluginName: "X", note: null },
  });
  const view = host("3", { isShared: true, permissionLevel: "view" } as never);
  const editor = host("4", {
    isShared: true,
    permissionLevel: "edit",
  } as never);
  const all = [mine, managed, view, editor];
  const codes = (result: ReturnType<typeof splitHosts>) =>
    Object.fromEntries(result.skipped.map((s) => [s.host.id, s.code]));

  it("skips hosts the person can't change and says why", () => {
    const result = splitHosts(all, { port: 22 });
    expect(result.changing.map((h) => h.id)).toEqual(["1", "4"]);
    expect(codes(result)).toEqual({ "2": "locked", "3": "denied" });
  });

  it("keeps sign in changes to owners", () => {
    expect(codes(splitHosts(all, { username: "a" }))["4"]).toBe("owner_only");
  });

  it("lets personal terminal settings through a lock", () => {
    const result = splitHosts([managed], {
      pluginSettings: { "ssh-terminal": { theme: "termix" } },
    });
    expect(result.changing).toHaveLength(1);
  });

  it("never jumps a host through itself", () => {
    expect(codes(splitHosts([mine], { jumpHosts: [{ hostId: 1 }] }))).toEqual({
      "1": "self_jump",
    });
  });
});
