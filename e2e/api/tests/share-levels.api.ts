import {
  HOST_ACTIONS,
  SHARE_LEVELS,
  type HostAction,
  type ShareLevel,
} from "../share-levels.ts";
import {
  admin,
  other,
  signIn,
  unique,
  user,
  type Client,
} from "./helpers/client.ts";
import { makeHost, openTerminal } from "./helpers/hosts.ts";
import { closeHost, onHost } from "./helpers/ssh.ts";

const PASSWORD = "E2e-Passw0rd!share";
const RANK = [...SHARE_LEVELS, "owner"];
const box = unique("box");

interface Person {
  who: ShareLevel | "stranger" | "owner";
  client: Client;
  /** Values for the names in an action. */
  values: Record<string, unknown>;
}

const people: Person[] = [];
const made: string[] = [];
let host: any;
let dir = "";

async function account(name: string): Promise<{ client: Client; id: string }> {
  const username = unique(name);
  await admin().post("/users/admin-create", { username, password: PASSWORD });
  made.push(username);
  const client = await signIn(username, PASSWORD);
  return { client, id: (await client.get("/users/me")).userId };
}

/** What everyone brings along: their own open sessions and snippet. */
async function sessions(
  client: Client,
  mayConnect: boolean,
): Promise<Record<string, unknown>> {
  const files = unique("fm");
  const docker = unique("docker");
  const { json: snippet } = await client.want(
    201,
    "POST",
    "/plugin-api/snippets",
    { body: { name: unique("snippet"), content: "true" } },
  );
  if (mayConnect) {
    const { id: hostId, ip, port, username } = host;
    await client.post("/plugin-api/file-manager/connect", {
      sessionId: files,
      hostId,
      ip,
      port,
      username,
    });
    await client.post("/plugin-api/docker/ssh/connect", {
      sessionId: docker,
      hostId,
    });
  }
  return { files, docker, snippet: snippet.id };
}

function fill<T>(value: T, values: Record<string, unknown>): T {
  if (typeof value === "string") {
    const whole = /^\{(\w+)\}$/.exec(value);
    if (whole) return values[whole[1]] as T;
    return value.replace(/\{(\w+)\}/g, (_, key) => String(values[key])) as T;
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, values)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, fill(v, values)]),
    ) as T;
  return value;
}

function run(action: HostAction, person: Person) {
  const [method, path] = action.call.split(" ");
  return person.client.call(method, fill(path, person.values), {
    body: fill(action.body, person.values),
    query: fill(action.query, person.values),
  });
}

beforeAll(async () => {
  const image = (
    await onHost("docker images --format '{{.Repository}}:{{.Tag}}'")
  )
    .split("\n")
    .find((line) => /alpine|busybox|redis|nginx/.test(line));
  const container = await onHost(
    `docker run -d --name ${box} --entrypoint sh ${image} -c 'trap exit TERM; while true; do sleep 1; done'`,
  );
  dir = `${await onHost("echo $HOME")}/${unique("levels")}`;
  await onHost(`mkdir -p ${dir}`);

  host = await makeHost(user(), {
    name: unique("levels"),
    shareSshAuth: true,
  });
  await user().put(`/plugins/wake-on-lan/settings/host/${host.id}`, {
    macAddress: "02:00:00:00:00:01",
  });
  const terminal = await openTerminal(user(), host);
  terminal.send({ type: "disconnect" });
  await terminal.close();

  const friend = await account("friend");
  const share = (id: string, permissionLevel: ShareLevel) =>
    user().post(`/rbac/host/${host.id}/share`, {
      targets: [{ type: "user", id }],
      permissionLevel,
    });
  await share(friend.id, "connect");
  const { accessList } = await user().get(`/rbac/host/${host.id}/access`);
  const shared = {
    host: host.id,
    dir,
    container,
    friend: friend.id,
    access: accessList[0].id,
  };
  const join = async (who: Person["who"], client: Client) =>
    people.push({
      who,
      client,
      values: {
        ...shared,
        ...(await sessions(client, who !== "stranger")),
        level: who,
      },
    });

  await join("stranger", other());
  for (const level of SHARE_LEVELS) {
    const { client, id } = await account(level);
    await share(id, level);
    await join(level, client);
  }
  await join("owner", user());
}, 180_000);

afterAll(async () => {
  await user().call("DELETE", `/host/db/host/${host?.id}`);
  for (const username of made)
    await admin().call("DELETE", "/users/delete-user", { body: { username } });
  await onHost(`docker rm -f ${box} >/dev/null 2>&1; rm -rf ${dir}`);
  await closeHost();
});

describe("what a share level may do", () => {
  // The owner goes last, so deleting the host is the end of it.
  it.each(HOST_ACTIONS)("$from and up may $does", async (action) => {
    for (const person of people) {
      const answer = await run(action, person);
      const may = RANK.indexOf(person.who) >= RANK.indexOf(action.from);
      const said = `${person.who}: ${answer.status} ${answer.text.slice(0, 200)}`;
      if (may)
        expect([200, ...(action.answers ?? [])], said).toContain(answer.status);
      // A stranger has no session on the host to act through.
      else
        expect(
          person.who === "stranger" ? [400, 403, 404] : [403, 404],
          said,
        ).toContain(answer.status);
    }
  });

  it("opens a terminal for every level", async () => {
    const own = await makeHost(user(), {
      name: unique("terminal"),
      shareSshAuth: true,
    });
    const known = await openTerminal(user(), own);
    known.send({ type: "disconnect" });
    await known.close();
    for (const { who, client } of people) {
      if (who === "stranger" || who === "owner") continue;
      const { userId } = await client.get("/users/me");
      await user().post(`/rbac/host/${own.id}/share`, {
        targets: [{ type: "user", id: userId }],
        permissionLevel: who,
      });
      const terminal = await openTerminal(client, own);
      terminal.send({ type: "disconnect" });
      await terminal.close();
    }
    await user().delete(`/host/db/host/${own.id}`);
  });
});
