import { beforeEach, expect, it } from "vitest";
import {
  forgetPair,
  savedPairs,
  savePair,
} from "@/features/file-manager/sync/saved-pairs";
import type { SyncSetup } from "@/features/file-manager/sync/scan";

const setup: SyncSetup = {
  localPath: "/me/site",
  remotePath: "/srv/site",
  direction: "toHost",
  compare: "time",
  ignore: "",
  deleteExtra: false,
};

beforeEach(() => localStorage.clear());

it("saves, updates and forgets pairs per host", () => {
  savePair(1, setup);
  savePair(1, { ...setup, direction: "toComputer" });
  savePair(2, setup);
  expect(savedPairs(1)).toHaveLength(2);
  const [{ id }] = savedPairs(1);

  savePair(1, { ...setup, deleteExtra: true });
  expect(savedPairs(1)).toHaveLength(2);
  expect(savedPairs(1).find((pair) => pair.id === id)?.deleteExtra).toBe(true);

  forgetPair(id);
  expect(savedPairs(1)).toHaveLength(1);
  expect(savedPairs(2)).toHaveLength(1);
});

it("leaves out what is not a pair", () => {
  const good = { ...setup, id: "a", hostId: 1 };
  localStorage.setItem(
    "termix:sftp:sync-pairs",
    JSON.stringify([
      null,
      1,
      {},
      { ...good, direction: "both" },
      { ...good, compare: 1 },
      good,
    ]),
  );
  expect(savedPairs(1)).toEqual([good]);
  localStorage.setItem("termix:sftp:sync-pairs", "{broken");
  expect(savedPairs(1)).toEqual([]);
});
