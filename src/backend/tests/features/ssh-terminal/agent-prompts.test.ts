import os from "node:os";
import { Duplex } from "node:stream";
import ssh2, { type ParsedKey } from "ssh2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentGate,
  AskingAgent,
  keyFingerprint,
  signPurpose,
} from "../../../features/ssh-terminal/agent-gate.js";
import { AgentPrompts } from "../../../features/ssh-terminal/agent-prompts.js";
import {
  askInSession,
  noteAgentPrompts,
} from "../../../features/ssh-terminal/session-agent-prompts.js";
import { MemoryAgent } from "../../../features/ssh-terminal/helpers.js";
import { TerminalSessionManager } from "../../../features/ssh-terminal/session-manager.js";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { FakeSocket } from "./socket-fakes.js";

const { AgentProtocol, Client, utils } = ssh2;

const pair = utils.generateKeyPairSync("ed25519", { comment: "luke@laptop" });
const key = utils.parseKey(pair.private) as ParsedKey;
const fingerprint = keyFingerprint(key.getPublicSSH());

const string = (value: string | Buffer) => {
  const body = Buffer.from(value as string);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, body]);
};

/** What an ssh client signs to log in. */
function loginData(
  username: string,
  method = "publickey",
  extra: Buffer[] = [],
) {
  return Buffer.concat([
    string("session"),
    Buffer.from([50]),
    string(username),
    string("ssh-connection"),
    string(method),
    Buffer.from([1]),
    string("ssh-ed25519"),
    string(key.getPublicSSH()),
    ...extra,
  ]);
}

const signedData = (namespace: string) =>
  Buffer.concat([
    Buffer.from("SSHSIG"),
    string(namespace),
    string(""),
    string("sha512"),
    string("hash"),
  ]);

describe("what a signature is for", () => {
  it.each([
    [loginData("root"), { kind: "login", username: "root" }],
    [
      loginData("git", "publickey-hostbound-v00@openssh.com", [
        string("host key"),
      ]),
      {
        kind: "login",
        username: "git",
        hostKey: keyFingerprint(Buffer.from("host key")),
      },
    ],
    [signedData("git"), { kind: "data", namespace: "git" }],
    [Buffer.from("anything"), { kind: "unknown" }],
    [Buffer.alloc(0), { kind: "unknown" }],
    [Buffer.concat([loginData("root"), string("more")]), { kind: "unknown" }],
    [loginData("root").subarray(0, 40), { kind: "unknown" }],
  ])("is read from the signed bytes", (data, purpose) => {
    expect(signPurpose(data)).toEqual(purpose);
  });

  it("keeps the server from dressing up a name", () => {
    const name = `root\u001b[2J\u202e\n${"x".repeat(500)}`;
    const purpose = signPurpose(loginData(name)) as { username: string };
    expect(purpose.username).toMatch(/^root\[2Jx+\.\.\.$/);
    expect(purpose.username.length).toBeLessThan(130);
  });
});

function manager() {
  const log = Object.fromEntries(
    ["info", "warn", "error", "debug", "success"].map((name) => [
      name,
      vi.fn(),
    ]),
  );
  return new TerminalSessionManager({
    log: log as never,
    getTimeoutMinutes: () => 30,
    record: (() => null) as never,
  });
}

describe("a server using a forwarded key", () => {
  let server: LocalSshServer;
  let client: InstanceType<typeof Client>;
  let sessions: TerminalSessionManager;
  let sessionId: string;
  let agents: InstanceType<typeof AgentProtocol>[];
  let channels: Duplex[];

  beforeEach(async () => {
    agents = [];
    channels = [];
    server = await startLocalSshServer(os.tmpdir());
    sessions = manager();
    sessionId = sessions.createSession("user-1", 7, "web-1", 80, 24);
    client = new Client();
    await new Promise<void>((resolve, reject) => {
      client.once("ready", resolve).once("error", reject);
      client.connect({
        host: "127.0.0.1",
        port: server.port,
        username: "tester",
        password: "fixture",
        agentForward: true,
        agent: new AskingAgent(
          new MemoryAgent(key),
          askInSession(sessions, () => sessionId),
        ),
      });
    });
    await run("true");
    const session = sessions.getSession(sessionId)!;
    session.isConnected = true;
  });

  afterEach(async () => {
    for (const agent of agents) agent.destroy();
    client.end();
    sessions.destroyAll();
    await server.close();
  });

  const run = (command: string) =>
    new Promise<string>((resolve, reject) =>
      client.exec(command, (error, stream) => {
        if (error) return reject(error);
        let out = "";
        stream.on("data", (chunk: Buffer) => (out += chunk));
        stream.on("close", () => resolve(out));
      }),
    );

  function attach({ asks = true, tab = "tab" } = {}) {
    const ws = new FakeSocket();
    noteAgentPrompts(ws as never, { agentPrompts: asks || undefined });
    sessions.attachWs(sessionId, "user-1", ws as never, tab);
    return ws;
  }

  const sentTo = (ws: FakeSocket, type: string) =>
    ws.messages().filter((message) => message.type === type);

  async function question(ws: FakeSocket, count = 1) {
    await vi.waitFor(() =>
      expect(sentTo(ws, "agent_sign_request")).toHaveLength(count),
    );
    return sentTo(ws, "agent_sign_request")[count - 1].data as {
      id: string;
    } & Record<string, unknown>;
  }

  const answer = (ws: FakeSocket, id: string, value: string, from = ws) =>
    sessions
      .getSession(sessionId)!
      .agentPrompts!.answer(from as never, { id, answer: value });

  async function programAgent() {
    const agent = new AgentProtocol(true);
    const channel = await server.openAgent();
    agent.pipe(channel as never).pipe(agent as never);
    agents.push(agent);
    channels.push(channel);
    return agent;
  }

  /** What a program on the server gets for a signature. */
  async function sign(
    data = loginData("root"),
    agent?: (typeof agents)[number],
  ) {
    const from = agent ?? (await programAgent());
    return new Promise<Buffer | null>((resolve) =>
      from.sign(key, data, {}, (error, signature) =>
        resolve(error || !signature ? null : signature),
      ),
    );
  }

  it("lists the keys without asking, and signs after Allow once", async () => {
    const ws = attach();
    const agent = await programAgent();
    const keys = await new Promise<ParsedKey[]>((resolve, reject) =>
      agent.getIdentities((error, list) =>
        error ? reject(error) : resolve(list as ParsedKey[]),
      ),
    );
    expect(keys).toHaveLength(1);
    expect(sentTo(ws, "agent_sign_request")).toHaveLength(0);

    const signed = sign(loginData("root"), agent);
    const asked = await question(ws);
    expect(asked).toEqual({
      id: expect.any(String),
      seconds: 60,
      keyName: "luke@laptop",
      fingerprint,
      purpose: { kind: "login", username: "root" },
    });
    answer(ws, asked.id, "once");
    expect(key.verify(loginData("root"), (await signed)!)).toBe(true);
    expect(sentTo(ws, "agent_sign_done")).toHaveLength(1);

    const again = sign(loginData("root"), agent);
    answer(ws, (await question(ws, 2)).id, "refuse");
    expect(await again).toBeNull();
  });

  it("goes on with the rest of the session while it waits", async () => {
    const ws = attach();
    const signed = sign();
    const asked = await question(ws);
    expect((await run("echo still here")).trim()).toBe("still here");
    answer(ws, asked.id, "once");
    expect(await signed).not.toBeNull();
  });

  it("asks once for the session when allowed for it", async () => {
    const ws = attach();
    const both = [sign(), sign(signedData("git"))];
    const asked = await question(ws, 2);
    answer(ws, asked.id, "session");
    expect(await Promise.all(both)).not.toContain(null);
    expect(await sign()).not.toBeNull();
    expect(sentTo(ws, "agent_sign_request")).toHaveLength(2);
  });

  it("refuses without an answer in time", async () => {
    const ws = attach();
    sessions.getSession(sessionId)!.agentPrompts = new AgentPrompts(0.05);
    expect(await sign()).toBeNull();
    expect(sentTo(ws, "agent_sign_done")).toHaveLength(1);
  });

  it("refuses when nobody is there, and says so once", async () => {
    expect(await sign()).toBeNull();
    expect(await sign()).toBeNull();
    const text = sessions.getBuffer(sessions.getSession(sessionId)!)!;
    expect(text.match(/\[Termix\]/g)).toHaveLength(1);
    expect(text).toContain("nobody has this session open");
  });

  it("refuses for a phone app that can't ask, and tells its user", async () => {
    const ws = attach({ asks: false });
    expect(await sign()).toBeNull();
    expect(sentTo(ws, "agent_sign_request")).toHaveLength(0);
    expect(sentTo(ws, "data")[0].data).toContain("this app can't ask you");
  });

  it("refuses when the tab goes away or another takes over", async () => {
    const first = attach();
    const waiting = sign();
    await question(first);
    const second = attach();
    expect(await waiting).toBeNull();

    const later = sign();
    await question(second);
    sessions.detachWs(sessionId);
    expect(await later).toBeNull();
  });

  it("takes an answer only from the tab it asked", async () => {
    const ws = attach();
    const viewer = new FakeSocket();
    sessions.joinAsParticipant(sessionId, viewer as never, "read-write");
    const signed = sign();
    const asked = await question(ws);
    expect(sentTo(viewer, "agent_sign_request")).toHaveLength(0);
    answer(ws, asked.id, "once", viewer);
    answer(ws, "other", "once");
    expect(sentTo(ws, "agent_sign_done")).toHaveLength(0);
    answer(ws, asked.id, "nonsense");
    expect(await signed).toBeNull();
  });

  it("closes the question when the program gives up", async () => {
    const ws = attach();
    void sign();
    await question(ws);
    channels[0].end();
    await vi.waitFor(() =>
      expect(sentTo(ws, "agent_sign_done")).toHaveLength(1),
    );
  });

  it("keeps no more than five questions open", async () => {
    const ws = attach();
    const five = Array.from({ length: 5 }, () => sign());
    await question(ws, 5);
    expect(await sign()).toBeNull();
    sessions.detachWs(sessionId);
    expect(await Promise.all(five)).toEqual([null, null, null, null, null]);
  });
});

describe("the gate", () => {
  function gate() {
    const toAgent: Buffer[] = [];
    const agent = new Duplex({
      read() {},
      write(chunk, _encoding, done) {
        toAgent.push(chunk);
        done();
      },
    });
    const ask = vi.fn(async () => true);
    const got: Buffer[] = [];
    const it = new AgentGate(agent, ask);
    it.on("data", (chunk: Buffer) => got.push(chunk));
    return { agent, toAgent, ask, got, it };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  it("puts split messages together and passes the rest on untouched", async () => {
    const g = gate();
    const extension = Buffer.concat([
      Buffer.from([0, 0, 0, 3]),
      Buffer.from([27, 1, 2]),
    ]);
    for (const byte of extension) g.it.write(Buffer.from([byte]));
    await settle();
    expect(Buffer.concat(g.toAgent)).toEqual(extension);
    g.agent.push(Buffer.from([0, 0]));
    g.agent.push(Buffer.from([0, 1, 5]));
    await settle();
    expect(Buffer.concat(g.got)).toEqual(Buffer.from([0, 0, 0, 1, 5]));
    expect(g.ask).not.toHaveBeenCalled();
  });

  it("refuses a request it can't read and ends on an oversized one", async () => {
    const g = gate();
    g.it.write(Buffer.from([0, 0, 0, 2, 13, 9]));
    await settle();
    expect(Buffer.concat(g.got)).toEqual(Buffer.from([0, 0, 0, 1, 5]));
    expect(g.ask).not.toHaveBeenCalled();
    g.it.write(Buffer.from([255, 255, 255, 255]));
    await settle();
    expect(g.it.destroyed).toBe(true);
    expect(g.agent.destroyed).toBe(true);
  });

  it("ends with the agent", async () => {
    const g = gate();
    g.agent.destroy();
    await settle();
    expect(g.it.destroyed).toBe(true);
  });

  it("does not ask for Termix's own login", async () => {
    const ask = vi.fn(async () => false);
    const agent = new AskingAgent(new MemoryAgent(key), ask);
    const keys = await new Promise((resolve) =>
      agent.getIdentities((_error, list) => resolve(list)),
    );
    expect(keys).toEqual([key]);
    const signature = await new Promise<Buffer>((resolve) =>
      agent.sign(key, Buffer.from("x"), {}, (_error, made) => resolve(made!)),
    );
    expect(key.verify(Buffer.from("x"), signature)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
