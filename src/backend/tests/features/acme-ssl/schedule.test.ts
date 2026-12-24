import { describe, expect, it } from "vitest";
import {
  endsSoon,
  failedTooLong,
  limitedUntil,
  nextTry,
  noSooner,
  recentOrders,
  renewalReason,
  twoThirds,
} from "../../../features/acme-ssl/schedule.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date("2026-12-22T12:00:00Z");
const at = (ms: number) => new Date(now.getTime() + ms).toISOString();

const cert = (left: number, life: number, names = ["termix.example.com"]) => ({
  subject: "",
  issuer: "",
  names,
  notBefore: at(left - life),
  notAfter: at(left),
  selfSigned: false,
  fingerprint: "AA",
});

describe("when to renew", () => {
  it("is after two thirds of the life, however long", () => {
    for (const [life, days] of [
      [90, 60],
      [45, 30],
      [6, 4],
      [360, 240],
    ]) {
      expect(twoThirds(cert(life * DAY, life * DAY))).toEqual(
        new Date(at(days * DAY)),
      );
    }
  });

  it("follows a time from the authority, but once a day at most", () => {
    const fresh = cert(90 * DAY, 90 * DAY);
    expect(noSooner(new Date(at(3 * DAY)), fresh)).toEqual(
      new Date(at(3 * DAY)),
    );
    expect(noSooner(new Date(at(-DAY)), fresh)).toEqual(new Date(at(DAY)));
    expect(noSooner(now, cert(6 * DAY, 6 * DAY))).toEqual(
      new Date(at(0.6 * DAY)),
    );
    expect(
      renewalReason(
        cert(80 * DAY, 90 * DAY),
        "termix.example.com",
        now,
        new Date(at(-1)),
      ),
    ).toBe("expiring");
  });

  it("knows when the end is near for its length", () => {
    expect(endsSoon(cert(8 * DAY, 90 * DAY), now)).toBe(false);
    expect(endsSoon(cert(7 * DAY, 90 * DAY), now)).toBe(true);
    expect(endsSoon(cert(2 * DAY, 6 * DAY), now)).toBe(false);
    expect(endsSoon(cert(DAY, 6 * DAY), now)).toBe(true);
  });

  it("has failed too long after a third of what was left", () => {
    const since = new Date(at(-10 * DAY));
    expect(failedTooLong(since, cert(21 * DAY, 90 * DAY), now)).toBe(false);
    expect(failedTooLong(since, cert(20 * DAY, 90 * DAY), now)).toBe(true);
  });

  it("is at once when missing, self-signed or for another name", () => {
    const name = "termix.example.com";
    expect(renewalReason(null, name, now)).toBe("missing");
    expect(
      renewalReason(
        { ...cert(60 * DAY, 90 * DAY), selfSigned: true },
        name,
        now,
      ),
    ).toBe("self-signed");
    expect(
      renewalReason(cert(60 * DAY, 90 * DAY), "other.example.com", now),
    ).toBe("domain");
    expect(renewalReason(cert(29 * DAY, 90 * DAY), name, now)).toBe("expiring");
    expect(renewalReason(cert(31 * DAY, 90 * DAY), name, now)).toBeNull();
  });

  it("knows what a wildcard covers", () => {
    const wildcard = cert(60 * DAY, 90 * DAY, ["*.Example.com"]);
    expect(renewalReason(wildcard, "termix.example.com", now)).toBeNull();
    expect(renewalReason(wildcard, "*.example.com", now)).toBeNull();
    expect(renewalReason(wildcard, "a.termix.example.com", now)).toBe("domain");
  });
});

describe("nextTry", () => {
  it("waits longer after each failure, up to a day", () => {
    const hours = [1, 2, 3, 4, 5, 9].map(
      (failures) => (nextTry(now, failures, null).getTime() - +now) / HOUR,
    );
    expect(hours).toEqual([1, 3, 6, 12, 24, 24]);
  });

  it("tries more often when little time is left", () => {
    const wait = (left: number) =>
      (nextTry(now, 9, null, new Date(at(left))).getTime() - +now) / HOUR;
    expect(wait(30 * DAY)).toBe(24);
    expect(wait(2 * DAY)).toBe(12);
    expect(wait(2 * HOUR)).toBe(1);
    expect(wait(-DAY)).toBe(24);
  });

  it("waits as long as the certificate authority asks", () => {
    expect(nextTry(now, 1, new Date(at(48 * HOUR)))).toEqual(
      new Date(at(48 * HOUR)),
    );
  });
});

describe("limitedUntil", () => {
  const order = (ago: number, ok: boolean, domain = "a.example") => ({
    domain,
    at: at(-ago),
    ok,
  });

  it("stops before the fifth certificate in a week", () => {
    const three = [1, 2, 3].map((days) => order(days * DAY, true));
    expect(limitedUntil(three, "a.example", now)).toBeNull();
    expect(
      limitedUntil([order(6 * DAY, true), ...three], "a.example", now),
    ).toEqual(new Date(at(DAY)));
    expect(
      limitedUntil([order(6 * DAY, true), ...three], "b.example", now),
    ).toBeNull();
  });

  it("stops before the fifth failure in an hour", () => {
    const four = [10, 20, 30, 40].map((m) => order(m * 60_000, false));
    expect(limitedUntil(four, "a.example", now)).toEqual(
      new Date(at(20 * 60_000)),
    );
  });

  it("forgets orders after a week", () => {
    const kept = order(6 * DAY, true);
    expect(recentOrders([order(8 * DAY, true), kept], now)).toEqual([kept]);
  });
});
