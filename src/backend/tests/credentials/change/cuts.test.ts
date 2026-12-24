import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Login } from "../../../credentials/change/types.js";
import {
  keyLogin,
  openChangeWorld,
  passwordLogin,
  TEST_USER,
  type ChangeWorld,
} from "./change-world.js";

/**
 * Kills the server at every step of a change and starts it again. However far
 * it got, each host has to keep a login that Termix knows.
 */

vi.mock("../../../hosts/host-key-verifier.js", () => ({
  SSHHostKeyVerifier: {
    preloadHostData: async () => null,
    createHostVerifier:
      async () => (_key: Buffer, verify: (ok: boolean) => void) =>
        verify(true),
  },
}));

let w: ChangeWorld;
beforeAll(async () => {
  w = await openChangeWorld();
}, 60_000);
afterAll(() => w?.close());
beforeEach(() => w.reset());

const logins: Array<[string, () => Login, () => Login]> = [
  [
    "password to password",
    () => passwordLogin("Old-1"),
    () => passwordLogin("New-1"),
  ],
  ["key to key", keyLogin, keyLogin],
  ["password to key", () => passwordLogin("Old-1"), keyLogin],
  ["key to password", keyLogin, () => passwordLogin("New-1")],
];

it.each(logins)(
  "a kill at any point of %s leaves a login that works",
  async (_name, makeOld, makeNext) => {
    const [old, next] = [makeOld(), makeNext()];
    const credential = await w.credential(old);
    const web = await w.host("web", credential, old);
    const db = await w.host("db", credential, old);
    // Not picked, so it has to keep the old login.
    const other = await w.host("other", credential, old);
    const cuts = w.recordCuts();
    const full = await w.change(credential, next, [web, db]);
    expect(full.byHost).toEqual({ web: "done", db: "done" });
    expect(cuts.length).toBeGreaterThan(8);

    for (const cut of cuts) {
      await w.restart(cut);
      const [change] = await w.runs.listChanges(TEST_USER);
      if (!change) continue;
      for (const [id, name] of [
        [web, "web"],
        [db, "db"],
        [other, "other"],
      ] as const) {
        expect(await w.opens(id), `${name} after ${cut.at}`).toBe(true);
      }
      for (const host of change.hosts) {
        const at = `${host.name} ${host.state} after ${cut.at}`;
        expect(["waiting", "kept", "done"], at).toContain(host.state);
        const says = host.state === "done" ? next : old;
        expect(w.has(host.name, says), at).toBe(true);
      }
      if (change.status === "ended") continue;

      expect(change.status).toBe("interrupted");
      await w.runs.continueChange(TEST_USER, change.id);
      await w.runs.runOver(change.id);
      const after = await w.read(change.id);
      expect(after.byHost, cut.at).toEqual({ web: "done", db: "done" });
      for (const id of [web, db, other]) {
        expect(await w.opens(id), `${id} at the end of ${cut.at}`).toBe(true);
      }
      expect(w.has("other", old)).toBe(true);
      expect(w.credentials().map((row) => row.name)).toEqual([
        "Ops",
        "Ops (Old)",
      ]);
    }
  },
  180_000,
);
