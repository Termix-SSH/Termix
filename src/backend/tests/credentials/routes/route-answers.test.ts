/**
 * Calls every credential route on a real database and looks for secrets in
 * what comes back. A new route needs a call here.
 */
import express, { type RequestHandler } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { generateSshKeyPair } from "../../../plugins/sdk/ssh-keys.js";
import {
  ALICE,
  openChangeWorld,
  passwordLogin,
  TEST_USER,
  type ChangeWorld,
} from "../change/change-world.js";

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
  passesFreshCheck: async () => true,
}));

const PASSWORD = "S3cret-Password-1";
const PHRASE = "S3cret-Phrase-1";
const NEW_PASSWORD = "S3cret-Password-2";
const pair = generateSshKeyPair("ssh-ed25519", { passphrase: PHRASE });
const keyBody = pair.privateKey.split("\n")[2];

let w: ChangeWorld;
let app: express.Express;
let router: express.Router;
beforeAll(async () => {
  w = await openChangeWorld();
  ({ default: router } =
    await import("../../../credentials/routes/credentials.js"));
  app = express();
  app.use(express.json());
  app.use("/credentials", router);
}, 60_000);
afterAll(() => w?.close());
beforeEach(() => w.reset());

type Method = "get" | "post" | "put" | "delete";
async function call(
  method: Method,
  path: string,
  body: object = {},
  user = TEST_USER,
) {
  const sent = request(app)[method](`/credentials${path}`).set("x-user", user);
  const answer = await (method === "get" ? sent : sent.send(body));
  return { status: answer.status, body: answer.body, text: answer.text };
}

const keyCredential = () =>
  w.credential(
    {
      kind: "key",
      password: null,
      key: pair.privateKey,
      keyPassword: PHRASE,
      publicKey: pair.publicKey,
    },
    { name: "Ops key" },
  );

async function share(credentialId: number, permissionLevel: "use" | "manage") {
  const access = w.factory.createCurrentCredentialAccessRepository();
  const { id } = await access.upsert({
    credentialId,
    target: { targetType: "user", targetUserId: ALICE },
    grantedBy: TEST_USER,
    permissionLevel,
    expiresAt: null,
  });
  const { SharedCredentialSecretsManager } =
    await import("../../../rbac/shared-credential-secrets-manager.js");
  await SharedCredentialSecretsManager.getInstance().snapshotForUser(
    id,
    credentialId,
    ALICE,
    TEST_USER,
  );
}

it("no route answers with a secret nobody asked to see", async () => {
  const password = await w.credential(passwordLogin(PASSWORD));
  const key = await keyCredential();
  const host = await w.host("web", password, passwordLogin(PASSWORD));
  await share(password, "use");
  await share(key, "manage");

  const called = new Set<string>();
  const leaks: string[] = [];
  const refused: string[] = [];
  const hit = async (
    route: string,
    ids: Record<string, string | number> = {},
    body: object = {},
    user = TEST_USER,
  ) => {
    called.add(route);
    const [method, pattern] = route.split(" ");
    const path = pattern.replace(/:(\w+)/g, (_all, name) => String(ids[name]));
    const answer = await call(method as Method, path, body, user);
    const says = `${route} as ${user === ALICE ? "alice" : "owner"}`;
    if (/S3cret|PRIVATE KEY/.test(answer.text) || answer.text.includes(keyBody))
      leaks.push(says);
    if (answer.status >= 300) refused.push(`${says} ${answer.status}`);
    return answer;
  };

  await hit("get /");
  await hit("get /", {}, {}, ALICE);
  await hit("get /folders");
  await hit("get /health");
  await hit("get /health", {}, {}, ALICE);
  await hit("put /reorder", {}, { positions: [{ id: key, sortOrder: 1 }] });
  await hit("put /folders/rename", {}, { oldName: "a", newName: "b" });
  await hit(
    "post /",
    {},
    { name: "Ops new", authType: "password", password: PASSWORD },
  );
  await hit("post /:id/duplicate", { id: key }, { name: "Ops copy" });
  await hit("put /:id", { id: password }, { password: PASSWORD, name: "Ops" });
  await hit("put /:id", { id: key }, { description: "x" }, ALICE);
  await hit("put /:id", { id: key }, { name: "Ops key", editVersion: {} });
  for (const id of [password, key]) {
    await hit("get /:id/hosts", { id });
    // The owner's own form does get the password, checked below.
    await hit("get /:id", { id }, {}, ALICE);
  }
  await hit("post /:id/apply-to-host/:hostId", { id: password, hostId: host });
  await hit("post /:id/test/:hostId", { id: password, hostId: host });
  await hit("post /:id/deploy", { id: key }, { hostId: host });
  await hit(
    "post /keys/public",
    {},
    { privateKey: pair.privateKey, passphrase: PHRASE },
  );
  await hit("get /:id/change", { id: password });
  const next = { kind: "password", password: NEW_PASSWORD };
  const at = { id: password, hostId: host };
  await hit("post /:id/change/look/:hostId", at, next);
  const change = await hit("post /:id/change", at, {
    ...next,
    hostIds: [host],
  });
  const changeId = change.body.id;
  await w.runs.runOver(changeId);
  await hit("get /changes");
  await hit("get /changes/:changeId", { changeId });
  await hit("post /changes/:changeId/stop", { changeId });
  await hit("post /changes/:changeId/continue", { changeId });
  await w.runs.runOver(changeId);
  await hit("post /changes/:changeId/finish", { changeId });
  const gone = await hit("delete /:id", { id: password });
  await hit("get /trash");
  await hit("post /trash/:id/restore", { id: gone.body.trashId });
  await hit("delete /trash");

  expect(leaks).toEqual([]);
  expect(refused).toEqual(["put /:id as owner 409"]);

  const skipped = [
    // A new key is the answer there.
    "post /keys/generate",
    "post /generate-key-pair",
    // The old address of /keys/public.
    "post /generate-public-key",
  ];
  const routes = router.stack.flatMap(({ route }) =>
    route
      ? [route.path as string | string[]]
          .flat()
          .map((path) => `${route.stack[0].method} ${path}`)
      : [],
  );
  expect(routes.length).toBeGreaterThan(25);
  expect(
    routes.filter((route) => !called.has(route) && !skipped.includes(route)),
  ).toEqual([]);
}, 60_000);

it("shows a saved password to its owner and logs it", async () => {
  const id = await w.credential(passwordLogin(PASSWORD));
  expect((await call("get", `/${id}`)).body.password).toBe(PASSWORD);
  const key = await keyCredential();
  const shown = await call("get", `/${key}`);
  expect(shown.body).toMatchObject({ keyPassword: PHRASE, hasKey: true });
  // The private key itself never leaves.
  expect(shown.text).not.toContain(keyBody);
  const logged = w.world
    .rows("SELECT resource_id FROM audit_logs WHERE action = 'reveal_secret'")
    .map((row) => row.resource_id);
  expect(logged).toEqual(expect.arrayContaining([String(id), String(key)]));
});

it("tells the whole story of a shared credential", async () => {
  const id = await w.credential(passwordLogin(PASSWORD), { tags: "a,b" });
  await share(id, "use");
  expect((await call("get", `/${id}`, {}, ALICE)).body).toMatchObject({
    isShared: true,
    permissionLevel: "use",
    tags: ["a", "b"],
    hasPassword: true,
  });
});

it("treats a copy on a linked desktop like the share it came from", async () => {
  const copy = (permissionLevel: string) =>
    w.credential(passwordLogin(PASSWORD), {
      sharedSource: JSON.stringify({ owner: "bo", permissionLevel }),
    });
  const use = await copy("use");
  expect((await call("get", `/${use}`)).text).not.toContain(PASSWORD);
  const refused = await call("post", `/${use}/duplicate`, { name: "Ops mine" });
  expect(refused.status).toBe(404);

  const manage = await copy("manage");
  expect((await call("get", `/${manage}`)).body.password).toBe(PASSWORD);
});

it("copies the age and the reminder, and stays on this device", async () => {
  const id = await w.credential(passwordLogin(PASSWORD), {
    localOnly: true,
    secretReminder: "90",
    secretChangedAt: "2026-01-01T00:00:00.000Z",
  });
  const same = await call("post", `/${id}/duplicate`, { name: "Ops same" });
  expect(same.body).toMatchObject({
    localOnly: true,
    secretReminder: "90",
    secretChangedAt: "2026-01-01T00:00:00.000Z",
  });
  const other = await call("post", `/${id}/duplicate`, {
    name: "Ops other",
    password: NEW_PASSWORD,
  });
  expect(other.body.secretChangedAt > same.body.secretChangedAt).toBe(true);
});

it.each([
  ["a name that is no text", { name: 7 }],
  ["a blank name", { name: "  " }],
  ["a password that is no text", { password: { a: 1 } }],
  ["an unknown login type", { authType: "magic" }],
  ["an unknown reminder", { secretReminder: "soon" }],
  ["a key login without a key", { authType: "key", password: null }],
  ["neither a user name nor a password", { username: "", password: "" }],
  [
    "a key with a wrong passphrase",
    { authType: "key", key: pair.privateKey, keyPassword: "wrong" },
  ],
])("refuses %s and keeps the login", async (_name, body) => {
  const id = await w.credential(passwordLogin(PASSWORD));
  const answer = await call("put", `/${id}`, body);
  expect(answer.status).toBe(400);
  expect(answer.text).not.toContain("S3cret");
  expect((await call("get", `/${id}`)).body).toMatchObject({
    name: "Ops",
    username: "ops",
    password: PASSWORD,
  });
});

it("opens a new key with the saved passphrase when none is sent", async () => {
  const id = await keyCredential();
  const next = generateSshKeyPair("ssh-ed25519", { passphrase: PHRASE });
  const saved = await call("put", `/${id}`, { key: next.privateKey });
  expect(saved.status).toBe(200);
  expect(saved.body.publicKey.split(" ")[1]).toBe(next.publicKey.split(" ")[1]);
});

it("answers 400 for a bad id and 404 for one that is gone", async () => {
  for (const [method, path] of [
    ["get", "/x"],
    ["put", "/x"],
    ["delete", "/x"],
    ["get", "/x/hosts"],
    ["post", "/x/duplicate"],
  ] as const) {
    expect((await call(method, path, { name: "n" })).status, path).toBe(400);
  }
  expect((await call("put", "/99999", { name: "n" })).status).toBe(404);
});

it("tells pollers when a credential gets another login, not another name", async () => {
  const id = await w.credential(passwordLogin(PASSWORD));
  const host = await w.host("web", id, passwordLogin(PASSWORD));
  // The world loads its own copy of every module.
  const { pluginEvents, TOPICS } = await import("../../../plugins/events.js");
  const told: unknown[] = [];
  const stop = pluginEvents.on(TOPICS.hostUpdated, (payload) =>
    told.push(payload),
  );
  expect((await call("put", `/${id}`, { name: "Renamed" })).status).toBe(200);
  expect(told).toEqual([]);
  const saved = await call("put", `/${id}`, { password: NEW_PASSWORD });
  stop();
  expect(saved.status).toBe(200);
  expect(told).toEqual([{ hostId: host, userId: TEST_USER }]);
});
