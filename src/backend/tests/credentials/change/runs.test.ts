import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Account } from "../../fixtures/login-server.js";
import {
  ALICE,
  keyLogin,
  openChangeWorld,
  passwordLogin,
  TEST_USER,
  type ChangeWorld,
} from "./change-world.js";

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

const old = passwordLogin("Old-Secret-1");
const next = passwordLogin("New-Secret-1");
const names = () => w.credentials().map((row) => row.name);
const credentialOf = (hostId: number) =>
  w.world.rows(
    "SELECT c.name FROM ssh_data h JOIN ssh_credentials c ON c.id = h.credential_id WHERE h.id = ?",
    hostId,
  )[0]?.name;

describe("a host that can't take the new login", () => {
  const cases: Array<[string, Partial<Account>, string, "password" | "key"]> = [
    ["a password rule", { policy: true }, "kept: policy", "password"],
    [
      "a new password it wants changed at once",
      { mustChange: false },
      "kept: new-must-change",
      "password",
    ],
    [
      "a server that takes no passwords",
      { noPasswords: true },
      "kept: old-refused",
      "password",
    ],
    [
      "keys it then ignores",
      { ignoresNewKeys: true },
      "kept: new-refused",
      "key",
    ],
    ["a host that is off", { off: true }, "kept: old-other", "password"],
    ["a code after the login", { code: true }, "kept: old-second-step", "key"],
    ["a server open to all", { open: true }, "kept: old-open", "key"],
  ];
  it.each(cases)(
    "keeps the old one with %s",
    async (name, account, says, to) => {
      const fresh = to === "key" ? keyLogin() : next;
      const credential = await w.credential(old);
      const good = await w.host("good", credential, old);
      const bad = await w.host("bad", credential, old, account);
      if (says.includes("must-change")) {
        w.server.onStep = (user, step) => {
          if (user === "bad" && step === "was-set") {
            w.server.accounts.get("bad")!.mustChange = true;
          }
        };
      }
      const change = await w.change(credential, fresh, [good, bad], good);
      expect(change.byHost.good).toBe("done");
      expect(
        change.byHost.bad.replace(/old-(other|unreachable)/, "old-other"),
      ).toBe(says);
      expect(w.has("bad", old)).toBe(true);
      expect(await w.opens(bad)).toBe(true);
      expect(await w.opens(good)).toBe(true);
      expect([credentialOf(good), credentialOf(bad)]).toEqual([
        "Ops",
        "Ops (Old)",
      ]);
      expect(names()).toEqual(["Ops", "Ops (Old)"]);
      expect(name).toBeTruthy();
    },
  );

  it("stops after a trial that fails and leaves everything as it was", async () => {
    const credential = await w.credential(old);
    const bad = await w.host("bad", credential, old, { policy: true });
    const good = await w.host("good", credential, old);
    const change = await w.change(credential, next, [good, bad], bad);
    expect(change.byHost).toEqual({ bad: "kept: policy", good: "waiting" });
    expect(w.server.steps.filter((step) => step.startsWith("good"))).toEqual(
      [],
    );
    expect(names()).toEqual(["Ops"]);
    expect(change).toMatchObject({ status: "ended", phase: "moving" });
    const [job] = await w.jobs.list(TEST_USER);
    expect(job.state).toBe("failed");
  });
});

it.each([
  ["password", () => next],
  ["key", keyLogin],
] as const)(
  "a connection that drops at any step of a new %s leaves a known login",
  async (_kind, make) => {
    const fresh = make();
    // One round without trouble tells which steps there are.
    const count = async (dropAt: number) => {
      w.reset();
      const credential = await w.credential(old);
      const good = await w.host("good", credential, old);
      const web = await w.host("web", credential, old);
      let at = 0;
      w.server.onStep = (user) => {
        if (user === "web" && ++at === dropAt) throw new Error("dropped");
      };
      const change = await w.change(credential, fresh, [good, web], good);
      const step = w.server.steps.filter((one) => one.startsWith("web"))[
        dropAt - 1
      ];
      const state = change.byHost.web.split(":")[0];
      expect(["kept", "done"], `${step}: ${change.byHost.web}`).toContain(
        state,
      );
      expect(w.has("web", state === "done" ? fresh : old), step).toBe(true);
      expect(await w.opens(web), step).toBe(true);
      return at;
    };
    const steps = await count(0);
    expect(steps).toBeGreaterThan(4);
    for (let step = 1; step <= steps; step++) await count(step);
  },
  60_000,
);

it("asks a host again that nobody could reach in the middle", async () => {
  const credential = await w.credential(old);
  const good = await w.host("good", credential, old);
  const web = await w.host("web", credential, old);
  w.server.onStep = (user, step) => {
    if (user === "web" && step === "was-set") {
      w.server.accounts.get("web")!.off = true;
      throw new Error("dropped");
    }
  };
  const change = await w.change(credential, next, [good, web], good);
  expect(change.byHost.web).toMatch(/^unsure: old-/);

  // Until that is clear nobody may forget either login or start over.
  await expect(
    w.runs.finishChange(TEST_USER, change.id, false),
  ).rejects.toMatchObject({ code: "UNSURE" });
  await expect(
    w.change(credential, passwordLogin("Third-1"), [good]),
  ).rejects.toMatchObject({ code: "RUNNING" });

  await w.runs.settleOpen();
  expect((await w.read(change.id)).byHost.web).toMatch(/^unsure/);
  w.server.accounts.get("web")!.off = false;
  await w.runs.settleOpen();
  expect((await w.read(change.id)).byHost.web).toBe("done");
  expect(await w.opens(web)).toBe(true);
  expect(names()).toEqual(["Ops"]);
});

it("does not guess again when a host takes neither login", async () => {
  const credential = await w.credential(old);
  const web = await w.host("web", credential, old);
  w.server.onStep = (_user, step) => {
    if (step === "was-set") {
      w.server.accounts.get("web")!.password = "Someone-Else-1";
      throw new Error("dropped");
    }
  };
  const change = await w.change(credential, next, [web]);
  expect(change.byHost.web).toBe("unsure: neither");
  w.server.steps.length = 0;
  await w.runs.settleOpen();
  expect(w.server.steps).toEqual([]);
  await w.runs.finishChange(TEST_USER, change.id, true);
  expect(await w.runs.listChanges(TEST_USER)).toEqual([]);
});

it("changes jump hosts after the hosts behind them", async () => {
  const credential = await w.credential(old);
  const outer = await w.host("outer", credential, old);
  const inner = await w.host(
    "inner",
    credential,
    old,
    {},
    {
      jumpHosts: JSON.stringify([{ hostId: outer }]),
    },
  );
  const web = await w.host(
    "web",
    credential,
    old,
    {},
    {
      jumpHosts: JSON.stringify([{ hostId: outer }, { hostId: inner }]),
    },
  );
  const plan = await w.eligible.planChange(TEST_USER, credential);
  expect(Object.fromEntries(plan!.hosts.map((h) => [h.name, h.turn]))).toEqual({
    web: 0,
    inner: 1,
    outer: 2,
  });
  // Asking for the jump host first does not put it first.
  const change = await w.change(credential, next, [outer, inner, web], outer);
  expect(change.byHost).toEqual({ web: "done", inner: "done", outer: "done" });
  expect(w.server.steps.filter((step) => step.endsWith("was-set"))).toEqual([
    "web was-set",
    "inner was-set",
    "outer was-set",
  ]);
  for (const id of [outer, inner, web]) expect(await w.opens(id)).toBe(true);
  expect(names()).toEqual(["Ops"]);
});

it("changes the accounts of one server one after the other", async () => {
  const credential = await w.credential(old);
  const users = ["a", "b", "c", "d"];
  const hosts: number[] = [];
  for (const user of users) hosts.push(await w.host(user, credential, old));
  const change = await w.change(credential, next, hosts, hosts[0]);
  expect(Object.values(change.byHost)).toEqual(users.map(() => "done"));
  const turns = w.server.steps
    .map((step) => step.split(" ")[0])
    .filter((user, at, all) => user !== all[at - 1]);
  expect(turns.sort()).toEqual(users);
});

it("changes an account that is in Termix twice once, and both entries", async () => {
  const credential = await w.credential(old);
  const one = await w.host("web", credential, old);
  const two = await w.host("web", credential, old, {}, { name: "web again" });
  const change = await w.change(credential, next, [one]);
  expect(change.byHost).toEqual({ web: "done", "web again": "done" });
  expect(
    w.server.steps.filter((step) => step.endsWith("was-set")),
  ).toHaveLength(1);
  expect(await w.opens(two)).toBe(true);
});

it("holds back an account another credential signs in to as well", async () => {
  const credential = await w.credential(old);
  const twin = await w.credential(old, { name: "Ops twin" });
  const web = await w.host("web", credential, old);
  await w.host("web", twin, old, {}, { name: "web twin" });
  const plan = await w.eligible.planChange(TEST_USER, credential);
  expect(plan!.hosts[0].block).toBe("same-account");
  await expect(w.change(credential, next, [web])).rejects.toMatchObject({
    code: "BLOCKED",
    detail: "same-account",
  });
});

it("leaves the credential alone when other people's hosts use it", async () => {
  const credential = await w.credential(old);
  const web = await w.host("web", credential, old);
  const theirs = await w.host("theirs", null, old);
  w.world.sqlite
    .prepare("UPDATE ssh_data SET user_id = ?, credential_id = ? WHERE id = ?")
    .run(ALICE, credential, theirs);
  const plan = await w.eligible.planChange(TEST_USER, credential);
  expect(plan).toMatchObject({ others: 1 });
  expect(plan!.hosts).toHaveLength(1);
  const change = await w.change(credential, next, [web]);
  expect(change).toMatchObject({ phase: "apart" });
  expect(credentialOf(web)).toBe("Ops (new)");
  expect(await w.opens(web)).toBe(true);
  expect(credentialOf(theirs)).toBe("Ops");
});

it("does not touch a credential that got another login meanwhile", async () => {
  const credential = await w.credential(old);
  const web = await w.host("web", credential, old);
  w.server.onStep = (_user, step) => {
    if (step !== "was-set") return;
    void w.factory
      .createCurrentCredentialRepository()
      .updateEncryptedForUser(TEST_USER, credential, { password: "Mine-1" });
  };
  const change = await w.change(credential, next, [web]);
  expect(change).toMatchObject({ phase: "apart" });
  expect(await w.opens(web)).toBe(true);
  const kept = await w.factory
    .createCurrentCredentialRepository()
    .findDecryptedByIdForUser(TEST_USER, credential);
  expect(kept!.password).toBe("Mine-1");
});

it("leaves a host alone that got its own login since the plan", async () => {
  const credential = await w.credential(old);
  const mine = await w.credential(passwordLogin("Mine-1"), { name: "Mine" });
  const good = await w.host("good", credential, old);
  const web = await w.host("web", credential, old);
  w.server.onStep = (user, step) => {
    if (user !== "good" || step !== "was-set") return;
    w.world.sqlite
      .prepare("UPDATE ssh_data SET credential_id = ? WHERE id = ?")
      .run(mine, web);
  };
  const change = await w.change(credential, next, [good, web], good);
  expect(change.byHost.web).toBe("kept: own-login");
  expect(credentialOf(web)).toBe("Mine");
  expect(w.has("web", old)).toBe(true);
});

it("starts no more hosts once it is stopped, and goes on when asked", async () => {
  const credential = await w.credential(old);
  const hosts = [];
  for (const name of ["a", "b", "c"]) {
    hosts.push(await w.host(name, credential, old));
  }
  w.server.onStep = (_user, step) => {
    if (step !== "was-set") return;
    void w.runs.listChanges(TEST_USER).then(async ([change]) => {
      await w.runs.stopChange(TEST_USER, change.id);
    });
  };
  const change = await w.change(credential, next, hosts, hosts[0]);
  expect(change.byHost).toEqual({ a: "done", b: "waiting", c: "waiting" });
  expect((await w.jobs.list(TEST_USER))[0].state).toBe("stopped");
  expect(credentialOf(hosts[1])).toBe("Ops (Old)");

  w.server.onStep = () => {};
  await w.runs.continueChange(TEST_USER, change.id);
  await expect(
    w.runs.continueChange(TEST_USER, change.id),
  ).rejects.toMatchObject({ code: "RUNNING" });
  await w.runs.runOver(change.id);
  expect((await w.read(change.id)).byHost).toEqual({
    a: "done",
    b: "done",
    c: "done",
  });
  expect(names()).toEqual(["Ops"]);
  for (const id of hosts) expect(await w.opens(id)).toBe(true);
});

it("takes the sudo password along when it is the login's own", async () => {
  const credential = await w.credential(old);
  const same = await w.host(
    "same",
    credential,
    old,
    {},
    {
      sudoPassword: old.password,
    },
  );
  const own = await w.host(
    "own",
    credential,
    old,
    {},
    {
      sudoPassword: "Root-1",
    },
  );
  await w.change(credential, next, [same, own]);
  const hosts = w.factory.createCurrentHostResolutionRepository();
  const sudoOf = async (id: number) =>
    (await hosts.findHostByIdForUser(id, TEST_USER))!.sudoPassword;
  expect(await sudoOf(same)).toBe(next.password);
  expect(await sudoOf(own)).toBe("Root-1");
});

it("refuses what it can't or must not change", async () => {
  const { provideHostLocks, clearHostLocks } =
    await import("../../../hosts/locks.js");
  const credential = await w.credential(old);
  const locked = await w.host("locked", credential, old);
  const inline = await w.host(
    "inline",
    credential,
    old,
    {},
    {
      password: "Own-1",
    },
  );
  const noSsh = await w.host(
    "nossh",
    credential,
    old,
    {},
    { enableSsh: false },
  );
  const good = await w.host("good", credential, old);
  provideHostLocks("test", "Test", {
    isLocked: (id: number) => id === locked,
    note: () => null,
  } as never);
  try {
    const plan = await w.eligible.planChange(TEST_USER, credential);
    expect(
      Object.fromEntries(plan!.hosts.map((host) => [host.name, host.block])),
    ).toEqual({
      locked: "locked",
      inline: "own-login",
      nossh: "no-ssh",
      good: null,
    });
    for (const id of [locked, inline, noSsh]) {
      await expect(w.change(credential, next, [id])).rejects.toMatchObject({
        code: "BLOCKED",
      });
    }
    // The locked one can't be moved, so its credential has to stay.
    expect(await w.change(credential, next, [good])).toMatchObject({
      phase: "apart",
    });
    expect(await w.opens(locked)).toBe(true);
  } finally {
    clearHostLocks();
  }
  await expect(w.change(credential, next, [])).rejects.toMatchObject({
    code: expect.stringMatching(/NO_HOSTS/),
  });
  await expect(
    w.runs.startChange({
      userId: ALICE,
      credentialId: credential,
      hostIds: [good],
      next,
    }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  const again = await w.credential(old, { name: "Ops same" });
  const host = await w.host("again", again, old);
  await expect(w.change(again, old, [host])).rejects.toMatchObject({
    code: "SAME_LOGIN",
  });
  for (const [saved, block] of [
    [{ password: "op://vault/item/password" }, "secret-manager"],
    [{ password: null }, "empty"],
  ] as const) {
    const id = await w.credential(old, { name: `Ops ${block}`, ...saved });
    expect((await w.eligible.planChange(TEST_USER, id))!.block).toBe(block);
  }
});

it("keeps every secret out of answers, logs, commands and the audit log", async () => {
  const written: string[] = [];
  const spies = (["log", "info", "warn", "error"] as const).map((name) =>
    vi
      .spyOn(console, name)
      .mockImplementation((...args) => void written.push(args.join(" "))),
  );
  const credential = await w.credential(old);
  const good = await w.host("good", credential, old);
  const bad = await w.host("bad", credential, old, { policy: true });
  const change = await w.change(credential, next, [good, bad], good);
  spies.forEach((spy) => spy.mockRestore());
  const rows = w.world.rows(
    "SELECT * FROM credential_changes, credential_change_hosts",
  );
  const all = JSON.stringify([
    written,
    change,
    rows,
    w.server.commands,
    w.world.rows("SELECT * FROM audit_logs"),
    await w.jobs.list(TEST_USER),
  ]);
  expect(rows).not.toHaveLength(0);
  expect(w.server.commands.length).toBeGreaterThan(4);
  for (const secret of [old.password!, next.password!]) {
    expect(all).not.toContain(secret);
    expect(all).not.toContain(Buffer.from(secret).toString("base64"));
  }
  expect(all).toContain("change_credential_on_hosts_done");
});

it("forgets both logins at the end and lets the next change start", async () => {
  const credential = await w.credential(old);
  const web = await w.host("web", credential, old);
  const first = await w.change(credential, next, [web]);
  const third = passwordLogin("Third-1");
  const second = await w.change(credential, third, [web]);
  expect(await w.runs.listChanges(TEST_USER)).toHaveLength(1);
  expect(second.id).not.toBe(first.id);
  expect(w.has("web", third)).toBe(true);
  await w.runs.finishChange(TEST_USER, second.id, false);
  expect(await w.runs.listChanges(TEST_USER)).toEqual([]);
  expect(await w.opens(web)).toBe(true);
  await expect(w.runs.readChange(ALICE, second.id)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
});

it("can go on after a run that broke off", async () => {
  const credential = await w.credential(old);
  const web = await w.host("web", credential, old, { off: true });
  const first = await w.change(credential, next, [web]);
  expect(first.byHost.web).toBe("kept: old-other");

  w.server.accounts.get("web")!.off = false;
  const repository = w.factory.createCurrentCredentialRepository();
  vi.spyOn(
    Object.getPrototypeOf(repository) as typeof repository,
    "listDecryptedByUserId",
  ).mockRejectedValueOnce(new Error("database is locked"));
  await w.runs.continueChange(TEST_USER, first.id);
  await w.runs.runOver(first.id);
  expect((await w.read(first.id)).status).toBe("interrupted");
  expect(await w.opens(web)).toBe(true);

  await w.runs.continueChange(TEST_USER, first.id);
  await w.runs.runOver(first.id);
  expect((await w.read(first.id)).byHost.web).toBe("done");
  expect(await w.opens(web)).toBe(true);
});

it("tells pollers to read the login of a changed host again", async () => {
  const credential = await w.credential(old);
  const web = await w.host("web", credential, old);
  // The world loads its own copy of every module.
  const { pluginEvents, TOPICS } = await import("../../../plugins/events.js");
  const opened: Array<Promise<boolean>> = [];
  const stop = pluginEvents.on(TOPICS.hostUpdated, (payload) => {
    const { hostId } = payload as { hostId: number };
    if (hostId === web) opened.push(w.opens(web));
  });
  const change = await w.change(credential, next, [web]);
  stop();
  expect(change.byHost).toEqual({ web: "done" });
  expect(opened.length).toBeGreaterThan(0);
  expect(await opened.at(-1)).toBe(true);
});
