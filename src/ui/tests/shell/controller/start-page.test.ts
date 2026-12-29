import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerTabType, resetTabTypes } from "@/registry/tab-registry";
import { startPageToOpen } from "@/shell/controller/start-page";

const Empty = () => null;

beforeEach(() => {
  registerTabType({ id: "credentials", component: Empty, singleton: true });
  registerTabType({ id: "terminal", component: Empty, requiresHost: true });
});
afterEach(() => resetTabTypes());

describe("start page", () => {
  it("stays on the dashboard by default", () => {
    expect(startPageToOpen("dashboard", "dashboard", false)).toBeNull();
    expect(startPageToOpen("", "dashboard", false)).toBeNull();
  });

  it("opens the chosen page after sign in", () => {
    expect(startPageToOpen("credentials", "dashboard", false)).toBe(
      "credentials",
    );
  });

  it("leaves restored tabs and pages the user opened alone", () => {
    expect(startPageToOpen("credentials", "dashboard", true)).toBeNull();
    expect(startPageToOpen("credentials", "hosts", false)).toBeNull();
  });

  it("skips pages that are gone or need a host", () => {
    expect(startPageToOpen("old-plugin", "dashboard", false)).toBeNull();
    expect(startPageToOpen("terminal", "dashboard", false)).toBeNull();
  });

  it("hands on a saved workspace, but never over open tabs", () => {
    expect(startPageToOpen("workspace:abc", "dashboard", false)).toBe(
      "workspace:abc",
    );
    expect(startPageToOpen("workspace:abc", "dashboard", true)).toBeNull();
    expect(startPageToOpen("workspace:abc", "hosts", false)).toBeNull();
  });
});
