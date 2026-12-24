import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import en from "@/locales/en.json";
import { searchItems, searchSettings } from "@/settings/search";
import {
  PLACES,
  canSeeEntry,
  canSeePlace,
  labelKeyOf,
  type Viewer,
} from "@/settings/places";

interface Field {
  key: string;
  hidden?: boolean;
  type?: string;
  labelKey?: string;
}
interface Manifest {
  id: string;
  contributes?: { settings?: { user?: Field[]; admin?: Field[] } };
}

const manifests: Manifest[] = Object.values(
  import.meta.glob<{ manifest: Manifest }>(
    "../../../backend/features/*/manifest.ts",
    { eager: true },
  ),
).map((mod) => mod.manifest);

const settingsDir = path.resolve(__dirname, "../../settings");

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

function has(key: string): boolean {
  let at: unknown = en;
  for (const part of key.split(".")) {
    if (!at || typeof at !== "object" || !(part in at)) return false;
    at = (at as Record<string, unknown>)[part];
  }
  return typeof at === "string";
}

/** Row ids the place components draw. */
function renderedIds(): Set<string> {
  const ids = new Set<string>();
  for (const file of sources(settingsDir)) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(
      /\b(?:id|data-setting)(?:=|: )"([a-z]+\.[a-zA-Z]+)"/g,
    ))
      ids.add(match[1]);
    for (const match of text.matchAll(/toggle\(\s*"([a-z]+\.[a-zA-Z]+)"/g))
      ids.add(match[1]);
    for (const match of text.matchAll(/"(hosts\.doubleClick)"/g))
      ids.add(match[1]);
    if (file.endsWith("LayoutPlace.tsx"))
      for (const match of text.matchAll(/layoutSwitch\("(\w+)"\)/g))
        ids.add(`layout.${match[1]}`);
  }
  // Two-step, passkeys and linked logins come from the enrollment list.
  [
    "account.sessions",
    "security.sessions",
    "account.twoStep",
    "account.passkeys",
    "account.linkedLogins",
  ].forEach((id) => ids.add(id));
  return ids;
}

const entryIds = new Set(
  PLACES.flatMap((place) => place.entries.map((entry) => entry.id)),
);

function shownFields(feature: string, scope: "user" | "admin"): Field[] {
  const manifest = manifests.find((entry) => entry.id === feature);
  return (manifest?.contributes?.settings?.[scope] ?? []).filter(
    (field) => !field.hidden,
  );
}

describe("settings places", () => {
  it("has about 20 places, not 40", () => {
    expect(PLACES.length).toBeLessThanOrEqual(22);
    expect(new Set(PLACES.map((place) => place.id)).size).toBe(PLACES.length);
  });

  it("every row a place draws can be found by search", () => {
    const missing = [...renderedIds()].filter((id) => !entryIds.has(id));
    expect(missing).toEqual([]);
  });

  it("every search entry is a row some place draws", () => {
    const drawn = renderedIds();
    const ghosts = [...entryIds].filter((id) => !drawn.has(id));
    expect(ghosts).toEqual([]);
  });

  it("every entry label is in en.json", () => {
    const missing: string[] = [];
    for (const place of PLACES) {
      if (!has(`settings.place.${place.id}`))
        missing.push(`settings.place.${place.id}`);
      for (const entry of place.entries) {
        if (!has(labelKeyOf(entry))) missing.push(labelKeyOf(entry));
        if (entry.hintKey && !has(entry.hintKey)) missing.push(entry.hintKey);
      }
      for (const placed of place.fields ?? [])
        if (placed.headingKey && !has(placed.headingKey))
          missing.push(placed.headingKey);
    }
    expect(missing).toEqual([]);
  });

  it("every placed feature field label is in en.json", () => {
    const missing: string[] = [];
    for (const place of PLACES)
      for (const placed of place.fields ?? [])
        for (const field of shownFields(placed.feature, placed.scope)) {
          if (!field.labelKey) continue;
          const key = `features.${placed.feature}.${field.labelKey}`;
          if (!has(key)) missing.push(key);
        }
    expect(missing).toEqual([]);
  });

  it("shows at most about 8 settings per place before Advanced", () => {
    const over: string[] = [];
    for (const place of PLACES) {
      // In a You place, admin only rows sit in their own block for everyone.
      // Nobody sees the desktop and the browser rows together.
      const rows = place.entries.filter(
        (entry) => !entry.advanced && !(place.group === "you" && entry.admin),
      );
      let most = Math.max(
        rows.filter((entry) => !entry.web).length,
        rows.filter((entry) => !entry.desktop).length,
      );
      for (const placed of place.fields ?? [])
        most += shownFields(placed.feature, placed.scope).filter(
          (field) =>
            !placed.advanced?.includes(field.key) &&
            (!placed.only || placed.only.includes(field.key)),
        ).length;
      if (most > 9) over.push(`${place.id}: ${most}`);
    }
    expect(over).toEqual([]);
  });

  it("puts every built-in feature setting on one place", () => {
    const placed = PLACES.flatMap((place) => place.fields ?? []);
    const wrong: string[] = [];
    for (const manifest of manifests)
      for (const scope of ["user", "admin"] as const)
        for (const field of shownFields(manifest.id, scope)) {
          const spots = placed.filter(
            (spot) =>
              spot.feature === manifest.id &&
              spot.scope === scope &&
              (!spot.only || spot.only.includes(field.key)),
          );
          if (spots.length !== 1)
            wrong.push(`${manifest.id}:${scope}:${field.key}`);
        }
    expect(wrong).toEqual([]);
  });

  it("names only advanced fields that exist", () => {
    const wrong: string[] = [];
    for (const place of PLACES)
      for (const placed of place.fields ?? []) {
        const keys = new Set(
          shownFields(placed.feature, placed.scope).map((field) => field.key),
        );
        for (const key of placed.advanced ?? [])
          if (!keys.has(key)) wrong.push(`${placed.feature}.${key}`);
      }
    expect(wrong).toEqual([]);
  });
});

describe("who sees a place", () => {
  const plain: Viewer = { isAdmin: false, isDesktop: false, has: () => false };
  const admin: Viewer = { isAdmin: true, isDesktop: true, has: () => true };
  const userAdmin: Viewer = {
    isAdmin: false,
    isDesktop: false,
    has: (permission) => permission === "admin.users.view",
  };

  it("a plain user sees only their own places and About", () => {
    const seen = PLACES.filter((place) => canSeePlace(place, plain)).map(
      (place) => place.id,
    );
    for (const id of seen) {
      const place = PLACES.find((entry) => entry.id === id)!;
      expect(place.group === "you" || id === "about").toBe(true);
    }
    expect(seen).toContain("device");
    expect(seen).not.toContain("users");
  });

  it("a plain user never sees admin rows", () => {
    for (const place of PLACES)
      for (const entry of place.entries)
        if (entry.admin) expect(canSeeEntry(entry, plain)).toBe(false);
  });

  it("a delegated admin sees Users but not Login", () => {
    const seen = PLACES.filter((place) => canSeePlace(place, userAdmin)).map(
      (place) => place.id,
    );
    expect(seen).toContain("users");
    expect(seen).not.toContain("login");
    expect(seen).not.toContain("security");
  });

  it("only includes the delegated server settings the viewer can open", () => {
    const viewer: Viewer = {
      ...plain,
      has: (permission) => permission === "admin.audit.view",
    };
    const hits = searchSettings(
      searchItems(viewer, [], []),
      "audit log",
      (key) => (key === "admin.sectionAuditLog" ? "Audit log" : key),
    );
    expect(hits.map(({ entry }) => entry.id)).toEqual(["security.auditLog"]);
    expect(
      searchItems(viewer, [], []).some(
        ({ entry }) => entry.id === "security.sessions",
      ),
    ).toBe(false);
  });

  it("an admin on the desktop sees every place", () => {
    expect(PLACES.every((place) => canSeePlace(place, admin))).toBe(true);
  });
});
