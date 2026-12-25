import { admin, other, unique, user } from "./helpers/client.ts";
import { sshHost } from "./helpers/hosts.ts";
import { leavesNothingOpen } from "./helpers/server.ts";
import { Socket } from "./helpers/socket.ts";
import { closeHost, onHost } from "./helpers/ssh.ts";

const DOCKER = "/plugin-api/docker";
const name = unique("box");
let host: any;
let sessionId = "";
let id = "";

beforeAll(async () => {
  host = await sshHost();
  const image = (
    await onHost("docker images --format '{{.Repository}}:{{.Tag}}'")
  )
    .split("\n")
    .find((line) => /alpine|busybox|redis|nginx/.test(line));
  id = await onHost(
    `docker run -d --name ${name} --entrypoint sh ${image} -c 'trap exit TERM; echo started; while true; do sleep 1; done'`,
  );
  sessionId = unique("docker");
  await user().post(`${DOCKER}/ssh/connect`, { sessionId, hostId: host.id });
});

afterAll(async () => {
  await user().post(`${DOCKER}/ssh/disconnect`, { sessionId });
  await onHost(`docker rm -f ${name} >/dev/null 2>&1; true`);
  await closeHost();
});

const container = async () =>
  (await user().get(`${DOCKER}/containers/${sessionId}`, { all: true })).find(
    (row) => row.name === name,
  );

describe("docker sessions", () => {
  it("connects, stays alive and closes its connection", async () => {
    await leavesNothingOpen(async () => {
      const own = unique("docker");
      await user().post(`${DOCKER}/ssh/connect`, {
        sessionId: own,
        hostId: host.id,
      });
      const status = () =>
        user().get(`${DOCKER}/ssh/status`, { sessionId: own });
      expect(await status()).toMatchObject({ connected: true });
      expect(await user().get(`${DOCKER}/validate/${own}`)).toMatchObject({
        available: true,
        version: expect.any(String),
      });
      await user().post(`${DOCKER}/ssh/keepalive`, { sessionId: own });
      await user().post(`${DOCKER}/ssh/disconnect`, { sessionId: own });
      expect(await status()).toMatchObject({ connected: false });
    });
  });

  it("refuses missing fields, other people's hosts and sessions", async () => {
    await user().want(400, "POST", `${DOCKER}/ssh/connect`, { body: {} });
    const theirs = await other().call("POST", `${DOCKER}/ssh/connect`, {
      body: { sessionId: unique("docker"), hostId: host.id },
    });
    expect([403, 404]).toContain(theirs.status);
    const list = await other().call("GET", `${DOCKER}/containers/${sessionId}`);
    expect([400, 403, 404]).toContain(list.status);
    for (const path of ["connect-totp", "connect-browser-sign-in"]) {
      const answer = await user().call("POST", `${DOCKER}/ssh/${path}`, {
        body: { sessionId: "none", totpCode: "123456" },
      });
      expect(answer.status).toBe(404);
    }
  });
});

describe("containers", () => {
  it("lists one with its details, numbers and logs", async () => {
    expect(await container()).toMatchObject({
      id: expect.any(String),
      name,
      image: expect.any(String),
      state: "running",
      status: expect.any(String),
      ports: expect.any(String),
    });
    const path = `${DOCKER}/containers/${sessionId}/${id}`;
    expect(await user().get(path)).toMatchObject({
      Id: id,
      State: expect.objectContaining({ Running: true }),
    });
    expect(await user().get(`${path}/stats`)).toMatchObject({
      cpu: expect.any(String),
      memoryUsed: expect.any(String),
    });
    const logs = await user().want(200, "GET", `${path}/logs?tail=50`);
    expect(logs.json?.logs ?? logs.text).toContain("started");
    const missing = await user().call(
      "GET",
      `${DOCKER}/containers/${sessionId}/none-such`,
    );
    expect(missing.status).toBe(422);
  });

  it("stops, starts, restarts, pauses and removes one", async () => {
    const path = `${DOCKER}/containers/${sessionId}/${id}`;
    for (const [action, state] of [
      ["pause", "paused"],
      ["unpause", "running"],
      ["restart", "running"],
      ["stop", "exited"],
      ["start", "running"],
    ]) {
      await user().post(`${path}/${action}`);
      expect((await container()).state).toBe(state);
    }
    await user().want(200, "DELETE", `${path}/remove?force=true`);
    expect(await container()).toBeUndefined();
    await onHost(
      `docker run -d --name ${name} --entrypoint sh $(docker images -q | head -1) -c 'sleep 600' >/dev/null`,
    );
  }, 90_000);
});

describe("stacks and totals", () => {
  it("lists stacks once an admin turned them on", async () => {
    const SETTINGS = "/plugins/docker/settings/admin";
    const { values } = await admin().get(SETTINGS);
    const enabled = async () =>
      (await user().get(`${DOCKER}/stacks-status`)).enabled;
    await admin().put(SETTINGS, { stacksEnabled: false });
    expect(await enabled()).toBe(false);
    await user().want(403, "GET", `${DOCKER}/stacks/${sessionId}`);
    await admin().put(SETTINGS, { stacksEnabled: true });
    expect(await enabled()).toBe(true);
    await user().put(`/plugins/docker/settings/host/${host.id}`, {
      enableDocker: true,
      enableStacks: true,
    });
    const { root, stacks } = await user().get(`${DOCKER}/stacks/${sessionId}`);
    expect(root).toBe("/opt/stacks");
    expect(stacks[0]).toMatchObject({ name: expect.any(String) });
    expect(
      await user().get(`${DOCKER}/stacks/${sessionId}/${stacks[0].name}`),
    ).toMatchObject({ name: stacks[0].name });
    await admin().put(SETTINGS, { stacksEnabled: values.stacksEnabled });
    await user().want(403, "PUT", SETTINGS, { body: { stacksEnabled: true } });
  });

  it("sums up every host", async () => {
    const summary = await user().get(`${DOCKER}/summary`);
    expect(summary).toEqual(expect.any(Array));
    for (const row of summary)
      expect(row).toMatchObject({
        hostId: expect.any(Number),
        running: expect.any(Number),
        stopped: expect.any(Number),
        unhealthy: expect.any(Number),
        total: expect.any(Number),
      });
  });
});

describe("docker console socket", () => {
  const PATH = "/plugin-ws/docker/console";
  const connect = (containerId: string) => ({
    type: "connect",
    data: {
      hostConfig: { id: host.id, ip: host.ip, enableDocker: true },
      containerId,
      cols: 80,
      rows: 24,
    },
  });

  it("opens a shell, resizes and closes", async () => {
    await leavesNothingOpen(async () => {
      const socket = await Socket.open(PATH, user().token);
      socket.send(connect(name));
      expect((await socket.next("connected")).data).toMatchObject({
        shell: expect.any(String),
      });
      socket.send({ type: "resize", data: { cols: 101, rows: 33 } });
      const shown = () =>
        socket.messages
          .filter((m) => m.type === "output")
          .map((m) => m.data)
          .join("");
      socket.send({ type: "input", data: "echo in-$((3*7))\n" });
      await socket.until("output", () => shown().includes("in-21"));
      // docker exec hands a new size to the shell a moment after it got it.
      await expect
        .poll(
          () => {
            socket.send({ type: "input", data: "stty size\n" });
            return shown();
          },
          { interval: 500, timeout: 10_000 },
        )
        .toContain("33 101");
      socket.send({ type: "ping" });
      await socket.next("pong");
      socket.send({ type: "disconnect" });
      await socket.next("disconnected");
      await socket.close();
    });
    await expect
      .poll(() =>
        onHost(`docker top ${name} -o pid,args | grep -c ' sh$' || true`),
      )
      .toBe("0");
  });

  it("says when the container or the host is not there", async () => {
    const socket = await Socket.open(PATH, user().token);
    socket.send(connect("no-such-container"));
    await socket.next("disconnected");
    expect(socket.text).toContain("No such container");
    await socket.close();
    const theirs = await Socket.open(PATH, other().token);
    theirs.send(connect(name));
    await theirs.next("error");
    await theirs.close();
  });
});
