import https from "node:https";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const ssh = vi.hoisted(() => ({ clients: 0 }));
vi.mock("ssh2", async (original) => {
  const real = await original<typeof import("ssh2")>();
  class Client {
    constructor() {
      ssh.clients += 1;
      throw new Error("No SSH here");
    }
  }
  return {
    ...real,
    Client,
    default: {
      ...(real as unknown as { default: object }).default,
      Client,
    },
  };
});

const policy = vi.hoisted(() => ({ probeAllowedHostIds: vi.fn() }));
vi.mock("../../../hosts/connect-policy.js", () => policy);

const repos = vi.hoisted(() => ({
  findById: vi.fn(),
  listWithCertificates: vi.fn(),
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({ findById: repos.findById }),
  createCurrentCredentialRepository: () => ({
    listWithCertificates: repos.listWithCertificates,
  }),
}));

vi.mock("../../../notify/person-time.js", () => ({
  personTime: async () => (at: Date) => at.toISOString(),
}));
const admin = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock("../../../plugins/settings.js", () => ({
  getAllSettings: async () => admin.values,
}));
const desktop = vi.hoisted(() => ({ on: false }));
vi.mock("../../../utils/electron-ipc-bridge.js", () => ({
  isElectronIpcAvailable: () => desktop.on,
}));

// "nas.lan" is this machine's test server, every other name is checked as is.
const net = vi.hoisted(() => ({ port: 0 }));
vi.mock("../../../features/web-endpoint/connect.js", async (original) => {
  const real =
    await original<
      typeof import("../../../features/web-endpoint/connect.js")
    >();
  return {
    ...real,
    serverDial: async (host: string, port: number) =>
      host === "nas.lan"
        ? { host: "127.0.0.1", port }
        : real.serverDial(host, port),
  };
});

import type { FeatureContext } from "../../../features/types.js";
import { certificateDeps } from "../../../features/web-endpoint/certificate-deps.js";
import { createCertificateWatch } from "../../../features/web-endpoint/certificate-watch.js";
import { caIssuedPair } from "../../tls/test-certs.js";

let server: https.Server;
let handshakes = 0;
const requests = vi.fn();

beforeAll(async () => {
  const made = await caIssuedPair("nas.lan", { daysOld: 355, daysLeft: 10 });
  server = https.createServer(
    { cert: made.certificate, key: made.privateKey },
    requests,
  );
  server.on("connection", () => (handshakes += 1));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  net.port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

interface Saved {
  id: number;
  name: string | null;
  ip: string;
  enableSsh: boolean;
  enableWebUi: boolean;
  endpoints: object[];
}

let saved: Saved[];
let serverTargets: boolean;
let mayUse: boolean;
const send = vi.fn();
const kv = new Map<string, unknown>();

const endpoint = (extra: object = {}) => ({
  id: "admin",
  label: "Admin",
  scheme: "https",
  port: net.port,
  access: "termix",
  render: "embedded",
  ...extra,
});

const host = (extra: Partial<Saved> = {}): Saved => ({
  id: 1,
  name: "nas",
  ip: "nas.lan",
  enableSsh: false,
  enableWebUi: true,
  endpoints: [endpoint()],
  ...extra,
});

function context(): FeatureContext {
  return {
    settings: {
      listHostValues: async () =>
        saved.map((entry) => ({
          hostId: entry.id,
          userId: "owner",
          value: { endpoints: entry.endpoints },
        })),
      getAllForHosts: async (ids: number[]) =>
        new Map(
          saved
            .filter((entry) => ids.includes(entry.id))
            .map((entry) => [entry.id, { enableWebUi: entry.enableWebUi }]),
        ),
      get: async () => serverTargets,
    },
    db: {
      client: async () => ({
        select: () => ({
          from: () => ({
            where: async () =>
              saved.map((entry) => ({ ...entry, userId: "owner" })),
          }),
        }),
      }),
    },
    rbac: { hasFor: async () => mayUse },
    kv: {
      get: async (key: string) => structuredClone(kv.get(key) ?? null),
      set: async (key: string, value: unknown) => void kv.set(key, value),
      delete: async (key: string) => void kv.delete(key),
      list: async () => [...kv.keys()],
    },
    events: { emit: vi.fn() },
    notify: { send },
    log: { warn: vi.fn() },
  } as unknown as FeatureContext;
}

const run = () => createCertificateWatch(certificateDeps(context())).run();

beforeEach(() => {
  saved = [host()];
  serverTargets = true;
  mayUse = true;
  desktop.on = false;
  admin.values = {};
  handshakes = 0;
  ssh.clients = 0;
  kv.clear();
  send.mockReset();
  requests.mockReset();
  repos.findById.mockResolvedValue({ disabledAt: null });
  repos.listWithCertificates.mockResolvedValue([]);
  policy.probeAllowedHostIds.mockImplementation(
    async (_user: string, ids: number[]) => new Set(ids),
  );
});

describe("which pages the daily check dials", () => {
  it("looks at a page with a handshake and no request", async () => {
    await run();

    expect(handshakes).toBe(1);
    expect(requests).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].title).toContain(
      "Certificate of Admin on nas",
    );
  });

  it("never opens SSH, for any way a page is reached", async () => {
    saved = [
      host({
        enableSsh: true,
        endpoints: [
          endpoint({ id: "tunnel", access: "tunnel" }),
          endpoint({ id: "auto" }),
          endpoint({ id: "chosen", termixRoute: "tunnel" }),
        ],
      }),
    ];
    await run();

    expect(handshakes).toBe(0);
    expect(ssh.clients).toBe(0);
  });

  it("dials the pages of an SSH host that do not go over SSH", async () => {
    saved = [
      host({
        enableSsh: true,
        endpoints: [
          endpoint({ id: "browser", access: "direct" }),
          endpoint({ id: "server", termixRoute: "direct" }),
        ],
      }),
    ];
    await run();

    expect(handshakes).toBe(2);
    expect(ssh.clients).toBe(0);
  });

  it.each([
    ["the server may not reach hosts itself", () => (serverTargets = false)],
    ["the owner lost the permission", () => (mayUse = false)],
    [
      "the owner is turned off",
      () => repos.findById.mockResolvedValue({ disabledAt: "2026-01-01" }),
    ],
    [
      "a connect policy refuses",
      () => policy.probeAllowedHostIds.mockResolvedValue(new Set()),
    ],
    [
      "web pages are off for the host",
      () => (saved = [host({ enableWebUi: false })]),
    ],
    [
      "the page is plain http",
      () => (saved = [host({ endpoints: [endpoint({ scheme: "http" })] })]),
    ],
    [
      "the address is this machine",
      () => (saved = [host({ ip: "127.0.0.1" })]),
    ],
    ["the switch is off", () => (admin.values = { warnCertificates: false })],
  ])("does not dial when %s", async (_why, arrange) => {
    arrange();
    await run();

    expect(handshakes).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("needs no admin setting in the desktop app", async () => {
    serverTargets = false;
    desktop.on = true;
    saved = [host({ name: null })];
    await run();

    expect(handshakes).toBe(1);
    expect(send.mock.calls[0][0].title).toContain("on nas.lan");
  });

  it("reads certificates of key credentials only", async () => {
    saved = [];
    repos.listWithCertificates.mockResolvedValue([
      {
        id: 1,
        userId: "owner",
        name: "old",
        authType: "password",
        certPublicKey: "x",
      },
      {
        id: 2,
        userId: "owner",
        name: "key",
        authType: "key",
        certPublicKey: "not a certificate",
      },
    ]);
    const logins = await certificateDeps(context()).logins();

    expect(logins.map((login) => login.id)).toEqual([2]);
    await run();
    expect(send).not.toHaveBeenCalled();

    repos.findById.mockResolvedValue({ disabledAt: "2026-01-01" });
    expect(await certificateDeps(context()).logins()).toEqual([]);
  });
});
