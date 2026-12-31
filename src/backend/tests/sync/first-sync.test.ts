import { setTimeout } from "node:timers/promises";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { PublicJob } from "../../jobs/types.js";
import { TEST_USER } from "../trash/trash-world.js";
import {
  openSides,
  wireOf,
  type Desktop,
  type Side,
  type Sides,
} from "./model/sides.js";

/**
 * A first sync of many hosts that breaks half way through and goes on.
 * TERMIX_SYNC_HOSTS=5000 runs it at the size a big install has.
 */

const HOSTS = Number(process.env.TERMIX_SYNC_HOSTS ?? 600);

let sides: Sides;
let laptop: Desktop;

beforeEach(async () => {
  sides = await openSides(1);
  for (const table of ["ssh_data", "ssh_credentials", "ssh_folders"]) {
    sides.server.exec(`DELETE FROM ${table} WHERE user_id = ?`, TEST_USER);
  }
  laptop = await sides.addDesktop("laptop");
}, 60_000);
afterEach(() => sides.close());

/** Hosts with a sealed password each, made straight in the database. */
async function addHosts(side: Side): Promise<void> {
  const { FieldCrypto } = sides.modules.fieldCrypto;
  const { DataCrypto } = sides.modules.dataCrypto;
  await side.run(async () => {
    const key = DataCrypto.getUserDataKey(TEST_USER);
    if (!key) throw new Error("No data key");
    const insert = side.sqlite.prepare(
      "INSERT INTO ssh_data (id, user_id, sync_id, connection_type, name, ip, port, username, auth_type, password, folder) VALUES (?, ?, ?, 'ssh', ?, ?, 22, 'root', 'password', ?, ?)",
    );
    side.sqlite.transaction(() => {
      for (let number = 1; number <= HOSTS; number++) {
        const id = 100_000 + number;
        insert.run(
          id,
          TEST_USER,
          `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
          `host ${number}`,
          `10.${number >> 16}.${(number >> 8) & 255}.${number & 255}`,
          FieldCrypto.encryptField(`pw ${number}`, key, String(id), "password"),
          `folder ${number % 50}`,
        );
      }
    })();
  });
}

/** Each host once, and with the password it was made with. */
async function hasAll(side: Side): Promise<void> {
  const hosts = (await wireOf(sides, side)).get("hosts")!;
  expect(hosts.size).toBe(HOSTS);
  for (const [syncId, { name, password }] of hosts) {
    const number = Number(syncId.slice(-12));
    expect({ name, password }).toEqual({
      name: `host ${number}`,
      password: `pw ${number}`,
    });
  }
}

const count = (side: Side) =>
  Number(
    side.rows(
      "SELECT count(*) AS count FROM ssh_data WHERE user_id = ?",
      TEST_USER,
    )[0].count,
  );

async function job(): Promise<PublicJob | undefined> {
  const { jobs } = await import("../../jobs/jobs.js");
  return (await jobs.list(TEST_USER))[0];
}

async function noConflicts(): Promise<void> {
  const left = await laptop.run(() =>
    laptop.host.replica.conflicts.list(TEST_USER),
  );
  expect(left).toEqual([]);
}

it("goes on after the app was closed while it was getting them", async () => {
  await addHosts(sides.server);
  const pass = laptop.sync();
  // The pass gives others a turn, or this would never get one.
  while (count(laptop) < HOSTS / 2) await setTimeout(1);
  expect(await laptop.run(job)).toMatchObject({
    state: "running",
    detail: { key: "jobs.detail.syncGetting" },
    progress: { total: expect.any(Number), unit: "items" },
  });
  await laptop.run(() => laptop.engine.stop());
  await pass;
  expect(count(laptop)).toBeLessThan(HOSTS);
  expect(await laptop.run(job)).toMatchObject({ state: "stopped" });

  laptop.restart();
  await laptop.sync();
  await laptop.sync();
  await hasAll(laptop);
  await hasAll(sides.server);
  await noConflicts();
  expect(await laptop.run(job)).toMatchObject({ state: "done", percent: 100 });
}, 600_000);

it("goes on after the connection was lost while it was sending them", async () => {
  await addHosts(laptop);
  // The server takes this batch, but the desktop never hears of it.
  laptop.network.breaksAt = 6;
  await laptop.sync();
  const sent = count(sides.server);
  expect(sent).toBeGreaterThan(0);
  expect(sent).toBeLessThan(HOSTS);
  expect(await laptop.run(job)).toMatchObject({
    state: "failed",
    detail: { key: "jobs.detail.syncSending" },
  });
  expect(await laptop.link()).toMatchObject({ status: "offline" });

  laptop.network.offline = false;
  laptop.restart();
  await laptop.sync();
  await laptop.sync();
  await hasAll(sides.server);
  await hasAll(laptop);
  await noConflicts();
  expect(await laptop.run(job)).toMatchObject({ state: "done", percent: 100 });
}, 600_000);
