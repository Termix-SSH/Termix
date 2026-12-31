import { beforeEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => new Map<string, string>());

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => saved.get(key) ?? null,
    set: async (key: string, value: string) => {
      saved.set(key, value);
    },
  }),
}));

const { runDefaultThemeMigration } =
  await import("../../upgrade/default-theme-migration.js");

beforeEach(() => saved.clear());

describe("default theme after an update", () => {
  it.each(["26.10", "26.10.6 or 26.11.0", "26.12", "2.9.1"])(
    "stays dark when the server comes from %s",
    async (from) => {
      expect(await runDefaultThemeMigration(from)).toBe(true);
      expect(saved.get("ui.theme")).toBe("dark");
    },
  );

  it("keeps the theme an admin already set for everyone", async () => {
    saved.set("ui.theme", "light");
    expect(await runDefaultThemeMigration("26.12")).toBe(false);
    expect(saved.get("ui.theme")).toBe("light");
  });

  it.each([null, "27.1.0-beta.2", "27.1.0", "27.2.0"])(
    "leaves a new or already updated server alone (%s)",
    async (from) => {
      expect(await runDefaultThemeMigration(from)).toBe(false);
      expect(saved.size).toBe(0);
    },
  );
});
