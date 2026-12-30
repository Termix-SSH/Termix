import { describe, expect, it } from "vitest";
import { type Host, type SharePermissionLevel } from "@/types/ui-types";
import {
  canArrangeHost,
  canDeleteHost,
  canEditHost,
  canMoveHost,
  canOpenHostEditor,
  canShareHost,
} from "@/hosts/editor/host-permissions";

function ownHost(): Host {
  return { id: "1", name: "own", isShared: false } as Host;
}

function sharedHost(permissionLevel?: SharePermissionLevel): Host {
  return { id: "2", name: "shared", isShared: true, permissionLevel } as Host;
}

describe("managed host permissions", () => {
  const managed = {
    ...ownHost(),
    lock: { pluginId: "cfg", pluginName: "Config", note: null },
  } as Host;

  it("is read only but can still be opened and arranged", () => {
    expect(canEditHost(managed)).toBe(false);
    expect(canShareHost(managed)).toBe(false);
    expect(canDeleteHost(managed)).toBe(false);
    expect(canOpenHostEditor(managed)).toBe(true);
    expect(canArrangeHost(managed)).toBe(true);
  });

  it("leaves a view-level share closed", () => {
    expect(canOpenHostEditor(sharedHost("view"))).toBe(false);
  });
});

describe("host permissions", () => {
  it("lets an edit-level recipient edit but not re-share", () => {
    const host = sharedHost("edit");

    expect(canEditHost(host)).toBe(true);
    expect(canShareHost(host)).toBe(false);
  });

  it("lets a manage-level recipient edit and re-share", () => {
    const host = sharedHost("manage");

    expect(canEditHost(host)).toBe(true);
    expect(canShareHost(host)).toBe(true);
  });
  it("leaves the place of a shared host to its owner", () => {
    for (const level of [
      "connect",
      "view",
      "edit",
      "manage",
    ] as SharePermissionLevel[]) {
      expect(canMoveHost(sharedHost(level))).toBe(false);
      expect(canArrangeHost(sharedHost(level))).toBe(false);
    }
    expect(canMoveHost(ownHost())).toBe(true);
  });
  it("never lets a recipient delete a shared host", () => {
    for (const level of [
      "connect",
      "view",
      "edit",
      "manage",
    ] as SharePermissionLevel[]) {
      expect(canDeleteHost(sharedHost(level))).toBe(false);
    }
  });
});
