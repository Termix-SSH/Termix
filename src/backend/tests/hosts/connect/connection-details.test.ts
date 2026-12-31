import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import request from "supertest";
import { Client, Server, utils, type ConnectConfig } from "ssh2";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  connectionDetailsFor,
  listConnectionDetails,
  noteTransport,
  observeConnection,
  proxyTransport,
  recordHostKey,
} from "../../../hosts/connect/connection-details.js";
import { registerHostReadRoutes } from "../../../hosts/routes/host-read-routes.js";
import { onConnectionDetails } from "../../../features/ssh-terminal/socket-messages.js";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";

let home: string;
let target: LocalSshServer;
let jumpServer: Server;
let jumpPort: number;

/** A jump server that wants a key and then a password, and forwards. */
async function startJumpServer(): Promise<Server> {
  const hostKey = utils.generateKeyPairSync("ed25519").private;
  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    let keyAccepted = false;
    client.on("error", () => {});
    client.on("authentication", (auth) => {
      if (auth.method === "publickey" && !keyAccepted) {
        if (!auth.signature) return auth.accept();
        keyAccepted = true;
        return auth.reject(["password"], true);
      }
      if (auth.method === "password" && keyAccepted) return auth.accept();
      auth.reject(["publickey"]);
    });
    client.on("ready", () => {
      client.on("tcpip", (accept, reject, info) => {
        const socket = net.connect(info.destPort, info.destIP, () => {
          const stream = accept();
          stream.pipe(socket).pipe(stream);
        });
        socket.on("error", () => reject());
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

interface Who {
  userId?: string;
  hostId?: number;
  name?: string;
  port: number;
}

async function connect(who: Who, config: ConnectConfig = {}): Promise<Client> {
  const client = new Client();
  observeConnection(client, {
    userId: who.userId ?? "alice",
    hostId: who.hostId ?? 1,
    name: who.name ?? "target",
    address: "127.0.0.1",
    port: who.port,
    username: "root",
    purpose: "terminal",
  });
  await new Promise<void>((resolve, reject) => {
    client.once("ready", () => resolve());
    client.once("error", reject);
    client.connect({
      host: "127.0.0.1",
      port: who.port,
      username: "root",
      password: "secret",
      ...config,
      hostVerifier: recordHostKey(client, (_key, verify) => verify(true)),
    });
  });
  return client;
}

const forward = (jump: Client) =>
  new Promise<net.Socket>((resolve, reject) =>
    jump.forwardOut("127.0.0.1", 0, "127.0.0.1", target.port, (err, s) =>
      err ? reject(err) : resolve(s as unknown as net.Socket),
    ),
  );

async function end(client: Client): Promise<void> {
  const closed = new Promise<void>((resolve) => client.once("close", resolve));
  client.end();
  await closed;
}

beforeAll(async () => {
  home = mkdtempSync(path.join(tmpdir(), "termix-details-"));
  target = await startLocalSshServer(home);
  jumpServer = await startJumpServer();
  jumpPort = (jumpServer.address() as net.AddressInfo).port;
});

afterAll(async () => {
  await target.close();
  await new Promise((resolve) => jumpServer.close(resolve));
  rmSync(home, { recursive: true, force: true });
});

describe("connection details", () => {
  it("keeps what was agreed, for the caller only, until it closes", async () => {
    const client = await connect(
      { port: target.port },
      { authHandler: ["password"] },
    );
    const details = connectionDetailsFor(client, "alice")!;
    expect(details.serverVersion).toMatch(/^SSH-2\.0-/);
    expect(details.keyExchange).not.toBe("");
    expect(details.cipher.toServer).not.toBe("");
    expect(details.cipher.toClient).not.toBe("");
    expect(details.hostKeyAlgorithm).toBe("ssh-ed25519");
    expect(details.hostKeyFingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
    expect(details.compression.toServer).toBe("none");
    expect(details.login).toEqual(["password"]);
    expect(details.path).toEqual([]);
    expect(details.hostId).toBe(1);

    expect(connectionDetailsFor(client, "bob")).toBeNull();
    expect(listConnectionDetails("bob", 1)).toEqual([]);
    expect(listConnectionDetails("alice", 2)).toEqual([]);
    expect(listConnectionDetails("alice", 1).map((d) => d.id)).toEqual([
      details.id,
    ]);

    await end(client);
    expect(connectionDetailsFor(client, "alice")).toBeNull();
    expect(listConnectionDetails("alice", 1)).toEqual([]);
  });

  it("names a key login", async () => {
    const privateKey = utils.generateKeyPairSync("ed25519").private;
    const client = await connect(
      { port: target.port },
      { password: undefined, privateKey, authHandler: ["publickey"] },
    );
    expect(connectionDetailsFor(client, "alice")!.login).toEqual(["publickey"]);
    await end(client);
  });

  it("says when the server asked for nothing", async () => {
    const client = await connect({ port: target.port });
    expect(connectionDetailsFor(client, "alice")!.login).toEqual(["none"]);
    await end(client);
  });

  it("lists each hop and both steps of a two step login", async () => {
    const privateKey = utils.generateKeyPairSync("ed25519").private;
    const jump = await connect(
      { port: jumpPort, hostId: 2, name: "bastion" },
      {
        privateKey,
        authHandler: ["publickey", "password"],
      },
    );
    expect(connectionDetailsFor(jump, "alice")!.login).toEqual([
      "publickey",
      "password",
    ]);
    const stream = await forward(jump);
    noteTransport(stream, { kind: "jump", through: jump });
    const client = await connect({ port: target.port }, { sock: stream });
    expect(connectionDetailsFor(client, "alice")!.path).toEqual([
      {
        kind: "jump",
        name: "bastion",
        address: "127.0.0.1",
        port: jumpPort,
        login: ["publickey", "password"],
      },
    ]);
    await end(client);
    await end(jump);
  });

  it("names nothing before the host when a jump host was lent", async () => {
    const lent = await connect({
      userId: "owner",
      port: target.port,
      hostId: 2,
      name: "bastion",
    });
    const second = await forward(lent);
    noteTransport(second, { kind: "jump", through: lent });
    const client = await connect({ port: target.port }, { sock: second });
    const hidden = { name: "", address: "", port: null, login: [] };
    expect(connectionDetailsFor(client, "alice")!.path).toEqual([
      { kind: "jump", ...hidden },
    ]);
    await end(client);
    await end(lent);
  });

  it.each([
    [
      "one proxy",
      proxyTransport({ socks5Host: "proxy.lan", socks5Port: 1081 }),
      [{ kind: "proxy", address: "proxy.lan", port: 1081 }],
    ],
    [
      "a proxy chain, without logins",
      proxyTransport({
        socks5ProxyChain: [
          { host: "a.lan", port: 1080, type: 5, password: "hidden" },
          { host: "b.lan", port: 1090, type: 5 },
        ],
      }),
      [
        { kind: "proxy", address: "a.lan", port: 1080 },
        { kind: "proxy", address: "b.lan", port: 1090 },
      ],
    ],
    [
      "a transport from a feature",
      { kind: "provided" as const },
      [{ kind: "provided", address: "", port: null }],
    ],
  ])("shows %s in the path", async (_name, transport, expected) => {
    const sock = net.connect(target.port, "127.0.0.1");
    noteTransport(sock, transport);
    const client = await connect({ port: target.port }, { sock });
    const { path: hops } = connectionDetailsFor(client, "alice")!;
    expect(hops).toMatchObject(expected);
    expect(JSON.stringify(hops)).not.toContain("hidden");
    await end(client);
  });

  it("answers the route and the terminal socket for the owner", async () => {
    const client = await connect({ port: target.port, hostId: 7 });
    const app = express();
    const router = express.Router();
    let userId = "alice";
    const pass: express.RequestHandler = (req, _res, next) => {
      (req as unknown as { userId: string }).userId = userId;
      next();
    };
    registerHostReadRoutes(router, {
      authenticateJWT: pass,
      requireDataAccess: pass,
      hostGuards: { view: pass },
    } as never);
    app.use("/host", router);

    const mine = await request(app).get("/host/db/host/7/connection-details");
    expect(mine.body).toHaveLength(1);
    userId = "bob";
    const theirs = await request(app).get("/host/db/host/7/connection-details");
    expect(theirs.body).toEqual([]);
    const bad = await request(app).get("/host/db/host/x/connection-details");
    expect(bad.status).toBe(400);

    const send = vi.fn();
    const socket = (user: string) =>
      ({
        ws: { send },
        userId: user,
        currentSessionId: "session-1",
        attempt: null,
        sessionManager: { getSession: () => ({ sshConn: client }) },
      }) as never;
    onConnectionDetails(socket("alice"), { id: 3 });
    onConnectionDetails(socket("bob"), { id: 4 });
    onConnectionDetails(socket("alice"), {});
    const replies = send.mock.calls.map(([text]) => JSON.parse(text));
    expect(replies).toHaveLength(2);
    expect(replies[0]).toMatchObject({ id: 3, details: { hostId: 7 } });
    expect(replies[1]).toMatchObject({ id: 4, details: null });
    await end(client);
  });
});
