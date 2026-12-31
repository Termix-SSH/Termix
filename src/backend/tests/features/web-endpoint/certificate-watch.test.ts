import https from "node:https";
import type { AddressInfo } from "node:net";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  ALERTS_PER_RUN,
  createCertificateWatch,
  type CertificateWatchDeps,
  type WatchedLogin,
  type WatchedPage,
} from "../../../features/web-endpoint/certificate-watch.js";
import { TOPIC_PROBLEM_RESOLVED } from "../../../features/shared/problems.js";
import { peerCertificate } from "../../../features/web-endpoint/connect.js";
import { certificate } from "../../fixtures/ssh-certificate.js";
import { caIssuedPair, selfSignedPair } from "../../tls/test-certs.js";

const DAY = 86_400_000;

type Pair = { certificate: string; privateKey: string };

/** A leaf that lasts `life` days and has `left` of them to go. */
const pair = (life: number, left: number): Promise<Pair> =>
  caIssuedPair("nas.lan", { daysOld: life - left, daysLeft: left });

let nearEnd: Pair;
let longLived: Pair;
let renewed: Pair;

beforeAll(async () => {
  [nearEnd, longLived, renewed] = await Promise.all([
    pair(365, 10),
    pair(365, 300),
    pair(397, 397),
  ]);
});

const servers: https.Server[] = [];
let connections: number;

async function device(made: Pair) {
  const server = https.createServer({
    cert: made.certificate,
    key: made.privateKey,
  });
  server.on("connection", () => (connections += 1));
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    server,
    port: (server.address() as AddressInfo).port,
    install: (next: Pair) =>
      server.setSecureContext({
        cert: next.certificate,
        key: next.privateKey,
      }),
  };
}

let kv: Map<string, unknown>;
let clock: number;
let pages: WatchedPage[];
let logins: WatchedLogin[];
let tunnelled: Set<string>;
let on: boolean;
const send = vi.fn();
const emit = vi.fn();
const dial = vi.fn();

function page(port: number, id = "admin", hostId = 7): WatchedPage {
  return {
    hostId,
    ownerId: "owner",
    hostName: "nas",
    address: "nas.lan",
    hasSsh: false,
    endpoint: {
      id,
      label: "Admin",
      scheme: "https",
      port,
      access: "termix",
      render: "embedded",
    },
  };
}

/** A new one is what a restart leaves: only the kept values. */
function watcher() {
  const deps: CertificateWatchDeps = {
    ctx: {
      kv: {
        get: async (key: string) => structuredClone(kv.get(key) ?? null),
        set: async (key: string, value: unknown) => {
          kv.set(key, JSON.parse(JSON.stringify(value)));
        },
        delete: async (key: string) => void kv.delete(key),
        list: async () => [...kv.keys()],
      },
      events: { emit, on: vi.fn() },
      notify: { send },
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as unknown as CertificateWatchDeps["ctx"],
    pages: async (hostIds) =>
      pages.filter((entry) => !hostIds || hostIds.includes(entry.hostId)),
    logins: async () => logins,
    enabled: async () => on,
    reachable: async (entry) => !tunnelled.has(entry.endpoint.id),
    dial: async (entry) => {
      dial(entry.endpoint.id);
      return peerCertificate(
        { host: "127.0.0.1", port: entry.endpoint.port },
        entry.address,
        1000,
      );
    },
    timeFor: async () => (at) => at.toISOString().slice(0, 10),
    now: () => clock,
  };
  return createCertificateWatch(deps);
}

const sent = () => send.mock.calls.map(([alert]) => alert);
const day = (offset: number) =>
  new Date(clock + offset * DAY).toISOString().slice(0, 10);

beforeEach(() => {
  kv = new Map();
  clock = Date.now();
  pages = [];
  logins = [];
  tunnelled = new Set();
  on = true;
  connections = 0;
  send.mockReset();
  emit.mockReset();
  dial.mockReset();
});

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

describe("certificate warnings for web pages", () => {
  it("warns once about a page near its end, also after a restart", async () => {
    pages = [page((await device(nearEnd)).port)];
    await watcher().run();
    await watcher().run();

    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      title: `Certificate of Admin on nas ends ${day(10)}`,
      severity: "warning",
      category: "web-endpoint.certificate",
      audience: { userId: "owner" },
      link: { tab: "web-endpoint" },
      context: {
        hostId: 7,
        hostName: "nas",
        problemKey: "certificate:7:admin",
      },
    });
  });

  it("warns again at 3 days and when it is over, then stays quiet", async () => {
    pages = [page((await device(nearEnd)).port)];
    const start = clock;
    for (const later of [0, 6, 7.5, 8, 11, 30]) {
      clock = start + later * DAY;
      await watcher().run();
    }

    expect(sent().map((alert) => alert.title.includes("ended"))).toEqual([
      false,
      false,
      true,
    ]);
    expect(new Set(sent().map((alert) => alert.dedupeKey)).size).toBe(3);
  });

  it("says when a certificate is already over", async () => {
    pages = [page((await device(await pair(90, -1))).port)];
    await watcher().run();

    expect(sent()).toHaveLength(1);
    expect(sent()[0].title).toBe(
      `Certificate of Admin on nas ended ${day(-1)}`,
    );
  });

  it("closes the problem when the certificate is renewed", async () => {
    const nas = await device(nearEnd);
    pages = [page(nas.port)];
    await watcher().run();
    expect(emit).not.toHaveBeenCalled();

    nas.install(renewed);
    await watcher().run();
    await watcher().run();

    expect(sent()).toHaveLength(1);
    expect(emit.mock.calls).toEqual([
      [TOPIC_PROBLEM_RESOLVED, { key: "certificate:7:admin" }],
    ]);
  });

  it("does not repeat itself when two certificates take turns", async () => {
    const nas = await device(nearEnd);
    pages = [page(nas.port)];
    await watcher().run();
    nas.install(renewed);
    await watcher().run();
    nas.install(nearEnd);
    await watcher().run();

    expect(sent()).toHaveLength(1);
  });

  it("stays quiet about a 6 day certificate that renews in time", async () => {
    const nas = await device(await pair(6, 2));
    pages = [page(nas.port)];
    await watcher().run();
    nas.install(await pair(6, 6));
    await watcher().run();

    expect(sent()).toEqual([]);
    expect(emit).not.toHaveBeenCalled();
  });

  it("reads a self signed certificate like any other", async () => {
    const made = await selfSignedPair("nas.lan", { daysLeft: 365 });
    pages = [page((await device(made)).port)];
    await watcher().run();
    expect(sent()).toEqual([]);

    clock += 360 * DAY;
    await watcher().run();
    expect(sent()).toHaveLength(1);
  });

  it("keeps the date of a page that stops answering, without an alert", async () => {
    const nas = await device(longLived);
    pages = [page(nas.port)];
    await watcher().run();
    const before = await watcher().forHost(7);
    expect(before).toHaveLength(1);

    nas.server.closeAllConnections();
    await new Promise((done) => nas.server.close(done));
    servers.length = 0;
    clock += 290 * DAY;
    await watcher().run();

    expect(sent()).toEqual([]);
    expect(await watcher().forHost(7)).toEqual(before);
  });

  it("never dials a tunnel page and warns from the date seen there", async () => {
    const nas = await device(nearEnd);
    pages = [page(nas.port)];
    tunnelled.add("admin");
    await watcher().run();
    expect(dial).not.toHaveBeenCalled();
    expect(connections).toBe(0);
    expect(sent()).toEqual([]);

    // Someone opens the page, long before it matters.
    const opened = await peerCertificate(
      { host: "127.0.0.1", port: nas.port },
      "nas.lan",
    );
    clock -= 30 * DAY;
    await watcher().seen(7, "admin", opened);
    expect(sent()).toEqual([]);

    clock += 30 * DAY;
    await watcher().run();
    await watcher().run();
    expect(dial).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
    expect(sent()[0].body).toContain(
      `the page was last opened, on ${day(-30)}`,
    );
  });

  it("sends one warning when a page is opened during the daily check", async () => {
    const nas = await device(nearEnd);
    pages = [page(nas.port)];
    const watch = watcher();
    const opened = await peerCertificate(
      { host: "127.0.0.1", port: nas.port },
      "nas.lan",
    );
    await Promise.all([watch.seen(7, "admin", opened), watch.run()]);

    expect(sent()).toHaveLength(1);
  });

  it("merges what is over the limit into one message", async () => {
    const nas = await device(nearEnd);
    const total = ALERTS_PER_RUN + 3;
    pages = Array.from({ length: total }, (_, index) =>
      page(nas.port, `page-${index}`, index + 1),
    );
    await watcher().run();
    await watcher().run();

    expect(sent()).toHaveLength(ALERTS_PER_RUN + 1);
    const merged = sent()[ALERTS_PER_RUN];
    expect(merged.title).toBe("3 more certificates are running out");
    expect(merged.body.split("\n")).toHaveLength(3);
  });

  it("tries again when a warning could not be sent", async () => {
    pages = [page((await device(nearEnd)).port)];
    send.mockRejectedValueOnce(new Error("no database"));
    await watcher().run();
    await watcher().run();
    await watcher().run();

    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does nothing while the switch is off", async () => {
    pages = [page((await device(nearEnd)).port)];
    on = false;
    await watcher().run();

    expect(dial).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it("closes the problem of a page that was removed", async () => {
    pages = [page((await device(nearEnd)).port)];
    await watcher().run();
    pages = [];
    await watcher().run();

    expect(emit).toHaveBeenCalledWith(TOPIC_PROBLEM_RESOLVED, {
      key: "certificate:7:admin",
    });
    expect([...kv.keys()]).toEqual([]);
  });
});

describe("certificate warnings for SSH credentials", () => {
  const seconds = (days: number) =>
    BigInt(Math.floor(clock / 1000) + days * 86_400);
  const login = (from: number, to: number): WatchedLogin => ({
    id: 3,
    userId: "owner",
    name: "deploy",
    certificate: certificate(seconds(to), "ssh-ed25519", seconds(from)),
  });

  it("warns once and closes it for a new certificate", async () => {
    logins = [login(-355, 10)];
    await watcher().run();
    await watcher().run();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      title: `SSH certificate of deploy ends ${day(10)}`,
      category: "termix.certificate",
      link: { tab: "credentials" },
      audience: { userId: "owner" },
    });

    logins = [login(0, 365)];
    await watcher().run();
    await watcher().run();
    expect(sent()).toHaveLength(1);
    expect(emit.mock.calls).toEqual([
      [TOPIC_PROBLEM_RESOLVED, { key: "certificate:credential:3" }],
    ]);
  });

  it("closes it when the credential is gone", async () => {
    logins = [login(-355, 10)];
    await watcher().run();
    logins = [];
    await watcher().run();

    expect(emit).toHaveBeenCalledWith(TOPIC_PROBLEM_RESOLVED, {
      key: "certificate:credential:3",
    });
    expect([...kv.keys()]).toEqual([]);
  });
});
