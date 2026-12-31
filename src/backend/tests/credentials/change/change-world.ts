import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ssh2 from "ssh2";
import { vi } from "vitest";
import type { Login } from "../../../credentials/change/types.js";
import {
  startLoginServer,
  type Account,
  type LoginServer,
} from "../../fixtures/login-server.js";
import { openWorld, TEST_USER, type World } from "../../trash/trash-world.js";

export { ALICE, TEST_USER } from "../../trash/trash-world.js";

export const passwordLogin = (value: string): Login => ({
  kind: "password",
  password: value,
  key: null,
  keyPassword: null,
  publicKey: null,
});

export function keyLogin(): Login {
  const pair = ssh2.utils.generateKeyPairSync("ed25519");
  return {
    kind: "key",
    password: null,
    key: pair.private,
    keyPassword: null,
    publicKey: pair.public,
  };
}

const bodyOf = (login: Login) => (login.publicKey ?? "").split(" ")[1];

/** What a kill at one moment leaves: the saved database and the hosts. */
export interface Cut {
  at: string;
  db: Buffer;
  accounts: Map<string, Account>;
}

const sameState = (a: Cut, b: Cut) =>
  a.db.equals(b.db) &&
  JSON.stringify([...a.accounts].map(([, one]) => [one, ...one.keys])) ===
    JSON.stringify([...b.accounts].map(([, one]) => [one, ...one.keys]));

const copyOf = (accounts: Map<string, Account>) =>
  new Map(
    [...accounts].map(([user, account]) => [
      user,
      { ...account, keys: new Set(account.keys) },
    ]),
  );

type Call = (...args: never[]) => unknown;

/** Calls back after every write that is on disk, not halfway a transaction. */
function afterEveryCommit(sqlite: World["sqlite"], committed: () => void) {
  const told = (run: Call): never =>
    ((...args: never[]) => {
      const result = run(...args);
      if (!sqlite.inTransaction) committed();
      return result;
    }) as never;
  const prepare = sqlite.prepare.bind(sqlite);
  // Not spies: those are taken away after the first test.
  sqlite.prepare = ((text: string) => {
    const statement = prepare(text);
    if (statement.readonly) return statement;
    statement.run = told(statement.run.bind(statement) as Call);
    if (statement.reader) {
      statement.get = told(statement.get.bind(statement) as Call);
      statement.all = told(statement.all.bind(statement) as Call);
    }
    return statement;
  }) as never;
  const transaction = sqlite.transaction.bind(sqlite);
  sqlite.transaction = ((body: Call) => {
    const run = transaction(body as never);
    return Object.assign(told(run as Call), {
      deferred: told(run.deferred as Call),
      immediate: told(run.immediate as Call),
      exclusive: told(run.exclusive as Call),
    });
  }) as never;
}

/** A real database and a server that checks logins, with a change on top. */
export async function openChangeWorld() {
  const world: World = await openWorld();
  const server: LoginServer = await startLoginServer();
  const runs = await import("../../../credentials/change/runs.js");
  const eligible = await import("../../../credentials/change/eligible.js");
  const hostChange = await import("../../../credentials/change/change-host.js");
  hostChange.setRetryWaits([]);
  const { jobs } = await import("../../../jobs/jobs.js");
  const { resolveHostById } = await import("../../../hosts/host-resolver.js");
  const factory = await import("../../../database/repositories/factory.js");
  const { recompute } = await import("../../../hosts/defaults/recompute.js");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-change-"));
  let onSave: () => void = () => {};
  afterEveryCommit(world.sqlite, () => onSave());

  /** Puts a whole earlier database in place of this one. */
  const load = (db: Buffer) => {
    const file = path.join(dir, "snap.db");
    fs.writeFileSync(file, db);
    world.sqlite.pragma("foreign_keys = OFF");
    world.sqlite.exec(`ATTACH '${file}' AS snap`);
    const tables = world
      .rows(
        "SELECT name FROM snap.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .map((row) => String(row.name));
    world.sqlite.exec(
      tables
        .map(
          (name) =>
            `DELETE FROM main."${name}"; INSERT INTO main."${name}" SELECT * FROM snap."${name}";`,
        )
        .join("\n"),
    );
    world.sqlite.exec("DETACH snap");
    world.sqlite.pragma("foreign_keys = ON");
    jobs.clear();
  };
  const blank = world.sqlite.serialize();

  const self = {
    world,
    server,
    runs,
    eligible,
    jobs,
    factory,
    load,
    reset() {
      onSave = () => {};
      server.onStep = () => {};
      server.accounts.clear();
      server.steps.length = 0;
      server.commands.length = 0;
      load(blank);
    },

    async credential(login: Login, more: Record<string, unknown> = {}) {
      const { id } = await factory
        .createCurrentCredentialRepository()
        .createEncryptedForUser(TEST_USER, {
          userId: TEST_USER,
          name: "Ops",
          username: "ops",
          authType: login.kind,
          password: login.password,
          key: login.key,
          privateKey: login.key,
          publicKey: login.publicKey,
          keyPassword: login.keyPassword,
          ...more,
        });
      return id;
    },

    /** A host for one account on the server, made with the login it has. */
    async host(
      user: string,
      credentialId: number | null,
      login: Login,
      account: Partial<Account> = {},
      more: Record<string, unknown> = {},
    ) {
      if (!server.accounts.has(user)) {
        server.accounts.set(user, {
          password: login.password ?? "Unknown-1",
          keys: new Set(login.kind === "key" ? [bodyOf(login)] : []),
          ...account,
        });
      }
      const { id } = await factory
        .createCurrentHostRepository()
        .createEncryptedForUser(TEST_USER, {
          userId: TEST_USER,
          name: user,
          ip: "127.0.0.1",
          port: server.port,
          username: user,
          overrideCredentialUsername: true,
          authType: credentialId ? "credential" : login.kind,
          credentialId,
          enableSsh: true,
          connectionType: "ssh",
          ...more,
        });
      await recompute({ hostIds: [id] });
      return id;
    },

    /** Whether the login Termix has for a host opens it right now. */
    async opens(hostId: number): Promise<boolean> {
      const host = await resolveHostById(hostId, TEST_USER);
      const account = server.accounts.get(host!.username)!;
      if (host!.key) {
        const line = ssh2.utils.parseKey(host!.key);
        if (line instanceof Error) return false;
        const parsed = Array.isArray(line) ? line[0] : line;
        return account.keys.has(parsed.getPublicSSH().toString("base64"));
      }
      return host!.password === account.password;
    },

    has(user: string, login: Login): boolean {
      const account = server.accounts.get(user)!;
      return login.kind === "key"
        ? account.keys.has(bodyOf(login))
        : account.password === login.password;
    },

    /** Runs a change to its end. */
    async change(
      credentialId: number,
      next: Login,
      hostIds: number[],
      firstHostId?: number,
    ) {
      const { id } = await runs.startChange({
        userId: TEST_USER,
        credentialId,
        hostIds,
        firstHostId,
        next,
      });
      await runs.runOver(id);
      return self.read(id);
    },

    async read(id: string) {
      const change = await runs.readChange(TEST_USER, id);
      const byHost = Object.fromEntries(
        change.hosts.map((host) => [
          host.name,
          host.reason ? `${host.state}: ${host.reason}` : host.state,
        ]),
      );
      return { ...change, byHost };
    },

    credentials() {
      return world.rows(
        "SELECT id, name FROM ssh_credentials WHERE user_id = ? AND name GLOB 'Ops*' ORDER BY id",
        TEST_USER,
      );
    },

    /** Keeps what is on disk and on the hosts at every step from now on. */
    recordCuts(): Cut[] {
      const cuts: Cut[] = [];
      const cut = (at: string) => {
        const now: Cut = {
          at,
          db: world.sqlite.serialize(),
          accounts: copyOf(server.accounts),
        };
        const last = cuts.at(-1);
        if (!last || !sameState(last, now)) cuts.push(now);
      };
      server.onStep = (user, step) => cut(`${user} ${step}`);
      onSave = () => cut(`save ${cuts.length}`);
      return cuts;
    },

    /** Goes back to a cut, like a start after a kill. */
    async restart(cut: Cut) {
      server.onStep = () => {};
      onSave = () => {};
      server.accounts.clear();
      for (const [user, account] of copyOf(cut.accounts)) {
        server.accounts.set(user, account);
      }
      load(cut.db);
      await runs.recoverChanges();
    },

    async close() {
      await server.close();
      world.close();
      fs.rmSync(dir, { recursive: true, force: true });
      vi.restoreAllMocks();
    },
  };
  return self;
}

export type ChangeWorld = Awaited<ReturnType<typeof openChangeWorld>>;
