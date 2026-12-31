import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setTrustRootsForTests } from "../../plugins/trust.js";
import { parseRegistryIndex } from "../../plugins/registry-index.js";
import {
  adoptedInto,
  isMaintained,
  isRetiredEntry,
  verifiedAdoption,
} from "../../plugins/lifecycle.js";
import {
  makeCert,
  makeOnlineKey,
  makeRoot,
  rootsFor,
} from "../fixtures/trust-chain.js";
import { signedAdoption } from "../fixtures/adoption.js";

const root = makeRoot();
const online = makeOnlineKey();
const cert = makeCert(root, online);
const CLAIM = {
  registry: "community",
  repo: "https://github.com/someone/Plugin-Neat",
  developer: "someone",
};

function officialIndex(entry: Record<string, unknown>, certs = [cert]) {
  return parseRegistryIndex({
    registry: "official",
    certs,
    plugins: [
      {
        id: "neat",
        name: "Neat",
        versions: [
          {
            version: "1.0.0",
            url: "https://example.com/neat.tmxplug",
            sha256: "a".repeat(64),
            signature: "sig",
          },
        ],
        ...entry,
      },
    ],
  }).plugins[0];
}

beforeEach(() => setTrustRootsForTests(rootsFor([root])));
afterEach(() => setTrustRootsForTests(null));

describe("status fields", () => {
  it("treats an official entry with no status as no longer maintained", () => {
    const today = officialIndex({});
    expect(today.status).toBeUndefined();
    expect(isMaintained(today, "official")).toBe(false);
    expect(
      isMaintained(officialIndex({ status: "unmaintained" }), "official"),
    ).toBe(false);
    expect(
      isMaintained(officialIndex({ status: "maintained" }), "official"),
    ).toBe(true);
    expect(isMaintained(today, "community")).toBe(true);
  });

  it("drops a bad status and cuts a long notice", () => {
    const entry = officialIndex({
      status: "Bad Status!",
      notice: "x".repeat(900),
    });
    expect(entry.status).toBeUndefined();
    expect(entry.notice).toHaveLength(500);
  });

  it("hides built in ids, built in status and retired looks", () => {
    expect(
      isRetiredEntry(officialIndex({ status: "built-in" }), "official"),
    ).toBe(true);
    expect(
      isRetiredEntry(officialIndex({ status: "built-in" }), "community"),
    ).toBe(false);
    expect(
      isRetiredEntry(officialIndex({ contributes: ["layouts"] }), "official"),
    ).toBe(true);
    expect(
      isRetiredEntry(officialIndex({ id: "ssh-terminal" }), "official"),
    ).toBe(true);
    expect(isRetiredEntry(officialIndex({}), "official")).toBe(false);
  });
});

describe("hand offs", () => {
  const offered = { repository: CLAIM.repo };

  it("takes a claim the official online key signed", () => {
    const entry = officialIndex({
      adoptedBy: signedAdoption("neat", CLAIM, online, cert),
    });
    expect(verifiedAdoption(entry)).toMatchObject(CLAIM);
    expect(adoptedInto(entry, "community", offered)).toBe(true);
  });

  it("refuses an unsigned claim", () => {
    const entry = officialIndex({ adoptedBy: { ...CLAIM, signatures: [] } });
    expect(entry.adoptedBy).toBeUndefined();
    expect(adoptedInto(entry, "community", offered)).toBe(false);
  });

  it("refuses a claim signed for another id", () => {
    const entry = officialIndex({
      adoptedBy: signedAdoption("neat", CLAIM, online, cert, {
        ...CLAIM,
        id: "other",
      }),
    });
    expect(verifiedAdoption(entry)).toBeNull();
  });

  it("refuses a claim whose repo or developer changed after signing", () => {
    for (const changed of [
      { ...CLAIM, repo: "https://github.com/thief/Plugin-Neat" },
      { ...CLAIM, developer: "thief" },
    ]) {
      const entry = officialIndex({
        adoptedBy: signedAdoption("neat", changed, online, cert, CLAIM),
      });
      expect(verifiedAdoption(entry)).toBeNull();
    }
  });

  it("refuses a claim signed by a community key", () => {
    const community = makeRoot();
    const key = makeOnlineKey();
    const communityCert = makeCert(community, key, { tier: "community" });
    setTrustRootsForTests(rootsFor([root], [community]));
    const entry = officialIndex(
      { adoptedBy: signedAdoption("neat", CLAIM, key, communityCert) },
      [cert, communityCert],
    );
    expect(verifiedAdoption(entry)).toBeNull();
  });

  it("ignores a claim on an entry that is still maintained", () => {
    const entry = officialIndex({
      status: "maintained",
      adoptedBy: signedAdoption("neat", CLAIM, online, cert),
    });
    expect(verifiedAdoption(entry)).toBeNull();
    expect(adoptedInto(entry, "community", offered)).toBe(false);
  });

  it("refuses a claim pointing at another registry", () => {
    const custom = { ...CLAIM, registry: "my-mirror" };
    const entry = officialIndex({
      adoptedBy: signedAdoption("neat", custom, online, cert),
    });
    expect(verifiedAdoption(entry)).toBeNull();
    expect(adoptedInto(entry, "my-mirror", offered)).toBe(false);
  });

  it("lets only the named registry and repo offer the id", () => {
    const entry = officialIndex({
      adoptedBy: signedAdoption("neat", CLAIM, online, cert),
    });
    expect(adoptedInto(entry, "my-mirror", offered)).toBe(false);
    expect(
      adoptedInto(entry, "community", {
        repository: "https://github.com/thief/Plugin-Neat",
      }),
    ).toBe(false);
    expect(adoptedInto(entry, "community", {})).toBe(false);
    expect(adoptedInto(undefined, "community", offered)).toBe(false);
  });
});
