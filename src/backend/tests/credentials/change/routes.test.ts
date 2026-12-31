import http from "node:http";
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
import express, { type RequestHandler } from "express";
import {
  ALICE,
  keyLogin,
  openChangeWorld,
  passwordLogin,
  TEST_USER,
  type ChangeWorld,
} from "./change-world.js";

const m = vi.hoisted(() => ({
  fresh: true,
  asked: 0,
  audits: [] as Array<Record<string, unknown>>,
}));

vi.mock("../../../hosts/host-key-verifier.js", () => ({
  SSHHostKeyVerifier: {
    preloadHostData: async () => null,
    createHostVerifier:
      async () => (_key: Buffer, verify: (ok: boolean) => void) =>
        verify(true),
  },
}));
vi.mock("../../../credentials/routes/guards.js", () => {
  const pass: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = String(
      req.headers["x-user"],
    );
    next();
  };
  return {
    authenticateJWT: pass,
    requireDataAccess: pass,
    permissionManager: { requirePermission: () => pass },
  };
});
vi.mock("../../../auth/fresh-check.js", () => ({
  passesFreshCheck: async (
    _req: unknown,
    res: { status(code: number): { json(body: unknown): void } },
  ) => {
    m.asked += 1;
    if (!m.fresh) res.status(403).json({ code: "PASSWORD_REQUIRED" });
    return m.fresh;
  },
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => {
    m.audits.push(entry);
  },
  getAuditUsername: async (id: string) => id,
  getRequestMeta: () => ({}),
}));

let w: ChangeWorld;
let server: http.Server;
let base = "";

beforeAll(async () => {
  w = await openChangeWorld();
  const { registerCredentialHostChangeRoutes } =
    await import("../../../credentials/routes/credential-host-change-routes.js");
  const { registerCredentialChangeRoutes } =
    await import("../../../credentials/routes/credential-change-routes.js");
  const router = express.Router();
  registerCredentialHostChangeRoutes(router);
  registerCredentialChangeRoutes(router);
  const app = express();
  app.use(express.json());
  app.use("/cred", router);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cred`;
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await w?.close();
});

beforeEach(() => {
  w.reset();
  m.fresh = true;
  m.asked = 0;
  m.audits.length = 0;
});

const old = passwordLogin("Old-Secret-1");

async function call(
  method: string,
  path: string,
  body?: unknown,
  user = TEST_USER,
) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "x-user": user, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
}

async function twoHosts() {
  const id = await w.credential(old);
  const hosts = [
    await w.host("one", id, old),
    await w.host("two", id, old, { policy: true }),
  ];
  return { id, hosts };
}

describe("changing a login over the API", () => {
  it("shows the plan, runs it, and never answers with a secret", async () => {
    const { id, hosts } = await twoHosts();
    const plan = await call("GET", `/${id}/change?kind=password`);
    expect(plan.body.hosts.map((host: { id: number }) => host.id)).toEqual(
      hosts,
    );

    const started = await call("POST", `/${id}/change`, {
      kind: "password",
      password: "New-Secret-1",
      hostIds: hosts,
      firstHostId: hosts[0],
    });
    expect(started.status).toBe(200);
    await w.runs.runOver(started.body.id);
    const read = await call("GET", `/changes/${started.body.id}`);
    expect(
      read.body.hosts.map((host: { state: string }) => host.state),
    ).toEqual(["done", "kept"]);
    const list = await call("GET", "/changes");
    expect(list.body).toHaveLength(1);

    const all = [plan, started, read, list].map((one) => one.text).join();
    expect(all + JSON.stringify(m.audits)).not.toMatch(/Secret-1/);
    expect(m.audits.map((entry) => entry.action)).toEqual(
      expect.arrayContaining([
        "change_credential_on_hosts",
        "change_credential_on_hosts_done",
      ]),
    );

    // The rule on the second host is gone, so it can go on.
    w.server.accounts.get("two")!.policy = false;
    const again = await call("POST", `/changes/${started.body.id}/continue`);
    expect(again.status).toBe(200);
    await w.runs.runOver(started.body.id);
    expect(w.has("two", passwordLogin("New-Secret-1"))).toBe(true);
    expect(
      (await call("POST", `/changes/${started.body.id}/finish`)).status,
    ).toBe(200);
    expect((await call("GET", "/changes")).body).toEqual([]);
  });

  it("makes a key or takes a pasted one", async () => {
    const { id, hosts } = await twoHosts();
    const made = await call("POST", `/${id}/change`, {
      kind: "key",
      generate: true,
      hostIds: hosts,
    });
    expect(made.status).toBe(200);
    expect(made.text).not.toMatch(/PRIVATE|ssh-ed25519/);
    await w.runs.runOver(made.body.id);
    expect(await w.opens(hosts[0])).toBe(true);
    expect(w.server.accounts.get("one")!.keys.size).toBe(1);

    const pasted = await call("POST", `/${id}/change`, {
      kind: "key",
      privateKey: keyLogin().key,
      hostIds: hosts,
    });
    expect(pasted.status).toBe(200);
    await w.runs.runOver(pasted.body.id);
    expect(await w.opens(hosts[0])).toBe(true);
    expect(w.server.accounts.get("one")!.keys.size).toBe(1);
  });

  it("does nothing without a fresh check", async () => {
    const { id, hosts } = await twoHosts();
    m.fresh = false;
    const refused = await call("POST", `/${id}/change`, {
      kind: "password",
      password: "New-Secret-1",
      hostIds: hosts,
    });
    expect(refused.status).toBe(403);
    expect((await call("GET", "/changes")).body).toEqual([]);
    expect(w.has("one", old)).toBe(true);
  });

  it.each([
    [{ kind: "password", password: "" }, 400, "BAD_PASSWORD"],
    [{ kind: "password", password: "one\ntwo" }, 400, "BAD_PASSWORD"],
    [{ kind: "password", password: "op://vault/item" }, 400, "BAD_PASSWORD"],
    [{ kind: "password", password: "Old-Secret-1" }, 400, "CHANGE_SAME_LOGIN"],
    [{ kind: "key", privateKey: "not a key" }, 400, "BAD_KEY"],
    [{ kind: "key", privateKey: "op://vault/key" }, 400, "BAD_KEY"],
    [{ kind: "sso" }, 400, undefined],
    [
      { kind: "password", password: "New-Secret-1", hostIds: [] },
      400,
      "CHANGE_NO_HOSTS",
    ],
  ])("refuses %j", async (body, status, code) => {
    const { id, hosts } = await twoHosts();
    const answer = await call("POST", `/${id}/change`, {
      hostIds: hosts,
      ...body,
    });
    expect(answer.status).toBe(status);
    expect(answer.body.code).toBe(code);
    expect((await call("GET", "/changes")).body).toEqual([]);
  });

  it("is the owner's alone", async () => {
    const { id, hosts } = await twoHosts();
    const started = await call("POST", `/${id}/change`, {
      kind: "password",
      password: "New-Secret-1",
      hostIds: hosts,
    });
    await w.runs.runOver(started.body.id);
    m.asked = 0;
    const change = `/changes/${started.body.id}`;
    const answers = await Promise.all([
      call("GET", change, undefined, ALICE),
      call("POST", `${change}/continue`, {}, ALICE),
      call("POST", `${change}/stop`, {}, ALICE),
      call("POST", `${change}/finish`, { force: true }, ALICE),
      call("GET", `/${id}/change`, undefined, ALICE),
      call(
        "POST",
        `/${id}/change`,
        { kind: "key", generate: true, hostIds: hosts },
        ALICE,
      ),
      call("POST", `/${id}/change/look/${hosts[0]}`, { kind: "key" }, ALICE),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual(Array(7).fill(404));
    expect(m.asked).toBe(0);
    expect((await call("GET", "/changes", undefined, ALICE)).body).toEqual([]);
  });
});

describe("a look before the change", () => {
  it("says what stands in the way and leaves the host alone", async () => {
    const { id, hosts } = await twoHosts();
    w.server.accounts.get("one")!.lockout = true;
    const off = await w.host("off", id, old, { off: true });
    const look = (host: number) =>
      call("POST", `/${id}/change/look/${host}`, { kind: "password" });
    const good = await look(hosts[0]);
    expect(good.status).toBe(200);
    expect(good.body).toEqual({ reason: null, warnings: ["lockout"] });
    expect((await look(off)).body.reason).toMatch(/^old-/);
    expect((await look(999_999)).status).toBe(404);
    expect(w.has("one", old)).toBe(true);
    expect(
      w.server.steps.filter((step) => /set|add|drop/.test(String(step))),
    ).toEqual([]);
  });
});

describe("the saved credential while a change is open", () => {
  it("can be renamed, but not deleted or given another login", async () => {
    const { id, hosts } = await twoHosts();
    let id2 = "";
    const seen: Array<{ status: number; code?: string }> = [];
    let tried = false;
    w.server.onStep = () => {
      if (tried) return;
      tried = true;
      for (const request of [
        call("PUT", `/${id}`, { password: "Else-1" }),
        call("DELETE", `/${id}`),
        call("PUT", `/${id}`, { name: "Ops two", username: "ops" }),
      ]) {
        void request.then(({ status, body }) =>
          seen.push({ status, code: body.code }),
        );
      }
    };
    const started = await call("POST", `/${id}/change`, {
      kind: "password",
      password: "New-Secret-1",
      hostIds: hosts,
    });
    id2 = started.body.id;
    await w.runs.runOver(id2);
    await vi.waitFor(() => expect(seen).toHaveLength(3));
    expect(seen.filter((one) => one.code === "LOGIN_CHANGING")).toHaveLength(2);
    expect(seen.filter((one) => one.status === 200)).toHaveLength(1);

    // Over, with every host settled, so it is theirs again.
    expect((await call("PUT", `/${id}`, { password: "Else-1" })).status).toBe(
      200,
    );
  });
});
