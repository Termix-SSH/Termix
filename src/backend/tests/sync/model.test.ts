import { afterEach, expect, it } from "vitest";
import { TEST_USER } from "../trash/trash-world.js";
import { People } from "./model/people.js";
import {
  advance,
  openSides,
  random,
  wireOf,
  type Desktop,
  type Side,
  type Sides,
} from "./model/sides.js";

/**
 * People work on a server and its linked desktops at random, over a bad
 * network and with clocks that are off. Once everything has synced, every side
 * holds the same, and nothing a person made is gone without a trace.
 *
 * TERMIX_SYNC_ROUNDS and TERMIX_SYNC_SEED run it longer or run a failure again.
 */

const ROUNDS = Number(process.env.TERMIX_SYNC_ROUNDS ?? 300);
const SEED = Number(process.env.TERMIX_SYNC_SEED ?? 27_1_0);
const HOUR = 3_600_000;
/** Passes a desktop may need before nothing moves anymore. */
const SETTLE_PASSES = 12;

let sides: Sides | null = null;
afterEach(() => {
  sides?.close();
  sides = null;
});

const comparable = (rows: Map<string, Record<string, unknown>>) =>
  Object.fromEntries(
    [...rows]
      .map(([syncId, row]) => {
        const rest: Record<string, unknown> = {};
        for (const [field, value] of Object.entries(row)) {
          if (["createdAt", "updatedAt"].includes(field)) continue;
          if (value === null || value === undefined || value === "") continue;
          rest[field] = value === true ? 1 : value === false ? 0 : value;
        }
        return [syncId, rest] as const;
      })
      .sort(([a], [b]) => a.localeCompare(b)),
  );

async function sideState(all: Sides, side: Side) {
  return Object.fromEntries(
    [...(await wireOf(all, side))].map(([type, rows]) => [
      type,
      comparable(rows),
    ]),
  );
}

const recordsOf = (side: Side) =>
  JSON.stringify(
    side.rows(
      "SELECT entity_type, sync_id, revision, deleted, error FROM sync_records WHERE user_id = ? ORDER BY entity_type, sync_id",
      TEST_USER,
    ),
  );

/** Syncs everybody on a good network until nothing moves. */
async function untilQuiet(all: Sides, people: People): Promise<void> {
  for (const desktop of all.desktops) {
    Object.assign(desktop.network, { lost: 0, answerLost: 0, offline: false });
  }
  for (let pass = 0; pass < SETTLE_PASSES; pass++) {
    const before = [all.server, ...all.desktops].map(recordsOf);
    for (const desktop of all.desktops) {
      await desktop.sync(pass === 1);
      people.story.push(`${desktop.name}: syncs until quiet`);
      expect(await people.lost()).toEqual([]);
    }
    const after = [all.server, ...all.desktops].map(recordsOf);
    if (pass > 1 && before.join() === after.join()) return;
  }
  throw new Error("Sync does not come to rest");
}

async function check(all: Sides): Promise<void> {
  const server = await sideState(all, all.server);
  for (const desktop of all.desktops) {
    const link = await desktop.link();
    expect(link).toMatchObject({ status: "idle", lastError: null });
    expect(await sideState(all, desktop)).toEqual(server);
    expect(
      desktop.rows(
        "SELECT entity_type, sync_id, error FROM sync_records WHERE error IS NOT NULL",
      ),
    ).toEqual([]);
  }
  const names = Object.values(server.sshFolders).map((row) => row.name);
  expect(names.toSorted()).toEqual([...new Set(names)].toSorted());
}

it(
  `ends the same everywhere after ${ROUNDS} random rounds`,
  async () => {
    const all = (sides = await openSides(SEED));
    const rng = random(SEED + 1);
    const people = new People(all, rng);
    await all.addDesktop("laptop");
    await all.addDesktop("tower");
    all.desktops[0].clockOffset = -7 * HOUR;
    all.desktops[1].clockOffset = 26 * HOUR;

    const everybody = (): Side[] => [all.server, ...all.desktops];
    const desktopStep = async (desktop: Desktop) => {
      const roll = rng.int(10);
      if (roll === 0) {
        desktop.network.offline = !desktop.network.offline;
      } else if (roll === 1) desktop.restart();
      else if (roll === 2) await people.settle(desktop);
      else {
        await desktop.sync(rng.chance(0.1));
        const link = await desktop.link();
        people.story.push(`${desktop.name}: syncs, ${link?.status}`);
      }
    };

    try {
      for (let round = 1; round <= ROUNDS; round++) {
        for (const desktop of all.desktops) {
          desktop.network.lost = rng.pick([0, 0, 0.2]);
          desktop.network.answerLost = rng.pick([0, 0, 0.2]);
        }
        if (rng.chance(0.65)) await people.act(rng.pick(everybody()));
        else if (rng.chance(0.1)) await people.shareSomething();
        else await desktopStep(rng.pick(all.desktops));
        if (rng.chance(0.02)) advance(8 * HOUR);
        expect(await people.lost()).toEqual([]);
        if (rng.chance(0.02) || round === ROUNDS) {
          await untilQuiet(all, people);
          await check(all);
          people.story.push(`--- quiet after round ${round}`);
        }
      }
    } catch (error) {
      const last = people.story
        .slice(-Number(process.env.TERMIX_SYNC_LINES ?? 60))
        .join("\n");
      throw new Error(`Seed ${SEED}. What happened last:\n${last}`, {
        cause: error,
      });
    }
  },
  60_000 + ROUNDS * 200,
);
