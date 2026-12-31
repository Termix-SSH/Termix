import { afterEach, describe, expect, it } from "vitest";
import type { SSHHost } from "@/features/file-manager/host-types";
import {
  isEditLocked,
  setEditLocked,
} from "@/features/file-manager/lib/edit-lock";

const host = (id: number, fields?: Record<string, unknown>) =>
  ({
    id,
    quickConnectLogin: fields && { protocol: "container", fields },
  }) as unknown as SSHHost;

describe("edit lock", () => {
  afterEach(() => localStorage.clear());

  it("locks and unlocks one host at a time", () => {
    expect(isEditLocked(host(1))).toBe(false);
    setEditLocked(1, true);
    expect(isEditLocked(host(1))).toBe(true);
    expect(isEditLocked(host(2))).toBe(false);
    setEditLocked(1, false);
    expect(isEditLocked(host(1))).toBe(false);
  });

  it("always locks a Docker image, never its containers", () => {
    expect(isEditLocked(host(0, { kind: "image" }))).toBe(true);
    setEditLocked(0, false);
    expect(isEditLocked(host(0, { kind: "image" }))).toBe(true);
    expect(isEditLocked(host(0, { kind: "container" }))).toBe(false);
  });

  it("never locks without a host", () => {
    setEditLocked(null, true);
    expect(isEditLocked(null)).toBe(false);
  });
});
