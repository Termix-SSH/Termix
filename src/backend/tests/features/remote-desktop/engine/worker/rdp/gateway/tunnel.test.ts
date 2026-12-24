import crypto from "node:crypto";
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { wasmBytes } from "../../../wasm-bytes.js";
import { loadWasm } from "../../../../../../../features/remote-desktop/engine/worker/wasm.js";
import {
  GatewayQuestionError,
  channelBinding,
  fingerprint,
} from "../../../../../../../features/remote-desktop/engine/worker/rdp/gateway/certificate.js";
import {
  Packet,
  encodePacket,
} from "../../../../../../../features/remote-desktop/engine/worker/rdp/gateway/packets.js";
import {
  connectGateway,
  type GatewayOptions,
  type GatewayTunnel,
} from "../../../../../../../features/remote-desktop/engine/worker/rdp/gateway/tunnel.js";
import { Status } from "../../../../../../../features/remote-desktop/engine/protocol.js";
import {
  FakeGateway,
  cert,
  u16,
  u32,
  type FakeOptions,
} from "./fake-gateway.js";

const wasm = loadWasm(new WebAssembly.Module(wasmBytes));
const der = new crypto.X509Certificate(cert).raw;
let gateway: FakeGateway | null = null;
let tunnel: GatewayTunnel | null = null;

afterEach(async () => {
  tunnel?.on("error", () => {}).destroy();
  tunnel = null;
  await gateway?.close();
  gateway = null;
});

async function connect(
  fake: FakeOptions = {},
  options: Partial<GatewayOptions> = {},
  signal = new AbortController().signal,
) {
  gateway = new FakeGateway(fake);
  const port = await gateway.listen();
  const log = vi.fn();
  tunnel = await connectGateway(
    {
      host: "gateway.test",
      port,
      dialHost: "127.0.0.1",
      dialPort: port,
      account: { username: "user", domain: "CORP", password: "secret" },
      target: { host: "pc.corp.test", port: 3390 },
      clientName: "Termix",
      kdcUrl: "",
      trustedCertificate: fingerprint(der),
      consent: "",
      canAsk: true,
      wasm,
      network: () => new Uint8Array(),
      log,
      ...options,
    },
    signal,
  );
  return { tunnel, gateway, log };
}

/** Sends bytes and collects the same number back. */
async function echo(through: GatewayTunnel, data: Buffer): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  return new Promise((resolve, reject) => {
    through.on("error", reject);
    through.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= data.length) resolve(Buffer.concat(chunks));
    });
    through.write(data);
  });
}

describe.each([
  ["WebSocket", true],
  ["two HTTP channels", false],
])("a tunnel over %s", (_name, webSocket) => {
  it("carries data both ways, in pieces a packet can hold", async () => {
    const { tunnel, gateway, log } = await connect({ webSocket });
    const data = crypto.randomBytes(200_000);
    expect((await echo(tunnel, data)).equals(data)).toBe(true);
    const sizes = gateway.packets
      .filter((p) => p.type === Packet.DATA)
      .map((p) => p.body.readUInt16LE(0));
    expect(Math.max(...sizes)).toBeLessThanOrEqual(32 * 1024);
    expect(log).toHaveBeenCalledWith(
      "RD Gateway connected",
      expect.objectContaining({ transport: webSocket ? "websocket" : "http" }),
    );
  });

  it("asks for the right computer", async () => {
    const { gateway } = await connect({ webSocket });
    const { body } = gateway.packets.find(
      (p) => p.type === Packet.CHANNEL_CREATE,
    )!;
    expect(body.readUInt16LE(2)).toBe(3390);
    expect(body.toString("utf16le", 8)).toBe("pc.corp.test\0");
  });

  it("logs in with NTLM tied to the TLS certificate", async () => {
    const { gateway } = await connect({ webSocket, auth: "ntlm" });
    const last = gateway.requests
      .map((r) => r.headers.get("authorization") ?? "")
      .filter((a) => a.startsWith("NTLM"))
      .map((a) => Buffer.from(a.slice(5), "base64"))
      .find((token) => token[8] === 3)!;
    const at = last.indexOf(Buffer.from([0x0a, 0, 0x10, 0]));
    expect(at).toBeGreaterThan(0);
    // MD5 of the gss_channel_bindings struct around the application data.
    const data = channelBinding(der);
    const expected = crypto
      .createHash("md5")
      .update(Buffer.concat([Buffer.alloc(16), u32(data.length), data]))
      .digest();
    expect(last.subarray(at + 4, at + 20).equals(expected)).toBe(true);
    expect(JSON.stringify(gateway.requests)).not.toContain("secret");
  });

  it("logs in with Basic when nothing better is offered", async () => {
    const { gateway } = await connect({ webSocket, auth: "basic" });
    const sent = gateway.requests
      .map((r) => r.headers.get("authorization"))
      .find((a) => a?.startsWith("Basic"))!;
    expect(Buffer.from(sent.slice(6), "base64").toString()).toBe(
      "CORP\\user:secret",
    );
  });

  it.each(["ntlm", "basic"] as const)(
    "says that a %s login was wrong",
    async (auth) => {
      await expect(
        connect({ webSocket, auth, refuseLogin: true }),
      ).rejects.toMatchObject({
        message:
          "The RD Gateway refused the login. Check the gateway user name and password",
        status: Status.CLIENT_UNAUTHORIZED,
      });
    },
  );
});

describe("the two HTTP channels", () => {
  it("share one id and the load balancer's cookie", async () => {
    const { gateway } = await connect({
      webSocket: false,
      cookie: "node=a1; Path=/; HttpOnly",
    });
    const [down, ...up] = gateway.requests;
    expect(down.method).toBe("RDG_OUT_DATA");
    expect(up.map((r) => r.method)).toEqual(["RDG_IN_DATA", "RDG_IN_DATA"]);
    for (const request of up) {
      expect(request.headers.get("cookie")).toBe("node=a1");
      expect(request.headers.get("rdg-connection-id")).toBe(
        down.headers.get("rdg-connection-id"),
      );
    }
  });
});

describe("refusals", () => {
  const refusal = (answer: number, type: number, code: number) =>
    connect({
      answers: { [answer]: encodePacket(type, u32(code), u16(0, 0)) },
    });

  it("names the connection policy", async () => {
    await expect(
      refusal(Packet.TUNNEL_AUTH, Packet.TUNNEL_AUTH_RESPONSE, 0x800759db),
    ).rejects.toMatchObject({
      message: expect.stringContaining("does not allow this user to connect"),
      status: Status.CLIENT_FORBIDDEN,
    });
  });

  it("names the resource policy", async () => {
    await expect(
      refusal(Packet.CHANNEL_CREATE, Packet.CHANNEL_RESPONSE, 0x59da),
    ).rejects.toMatchObject({
      message: expect.stringContaining("reach this computer"),
      status: Status.CLIENT_FORBIDDEN,
    });
  });

  it("says when the gateway can't reach the computer", async () => {
    await expect(
      refusal(Packet.CHANNEL_CREATE, Packet.CHANNEL_RESPONSE, 0x800759dd),
    ).rejects.toMatchObject({
      message: expect.stringContaining("could not reach the computer"),
      status: Status.UPSTREAM_NOT_FOUND,
    });
  });

  it("shows the code of a refusal it doesn't know", async () => {
    await expect(
      refusal(Packet.HANDSHAKE_REQUEST, Packet.HANDSHAKE_RESPONSE, 0x80001234),
    ).rejects.toThrow("0x80001234");
  });

  it.each([
    [404, "No RD Gateway answers at this address"],
    [403, "HTTP 403"],
    [503, "HTTP 503"],
  ])("explains HTTP %i", async (status, message) => {
    await expect(connect({ status })).rejects.toThrow(message);
  });

  it("says when the login kind is not supported", async () => {
    await expect(connect({ auth: "digest" })).rejects.toThrow(
      "wants a kind of login Termix doesn't have",
    );
  });

  it("says when nothing listens there", async () => {
    await expect(connect({}, { dialPort: 1 })).rejects.toMatchObject({
      message: "Could not reach the RD Gateway",
      status: Status.UPSTREAM_NOT_FOUND,
    });
  });
});

describe("the gateway's certificate", () => {
  const question = async (trustedCertificate: string) => {
    const error = await connect(
      { auth: "basic" },
      { trustedCertificate },
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GatewayQuestionError);
    // Nothing was sent, least of all a password.
    expect(gateway!.requests).toEqual([]);
    return (error as GatewayQuestionError).question;
  };

  it("is a question when no CA vouches for it", async () => {
    expect(await question("")).toMatchObject({
      kind: "certificate",
      gateway: "gateway.test",
      fingerprint: fingerprint(der),
      subject: "CN=gateway.test",
      changed: false,
    });
  });

  it("is a louder question when it is not the trusted one", async () => {
    expect(await question("ab".repeat(32))).toMatchObject({ changed: true });
  });
});

describe("a gateway message", () => {
  const consent = "Authorized use only";

  it("has to be accepted, and only once", async () => {
    const error = (await connect({ consent }).catch(
      (e: unknown) => e,
    )) as GatewayQuestionError;
    expect(error.question).toMatchObject({ kind: "consent", text: consent });
    await gateway!.close();
    const { digest } = error.question as { digest: string };
    await expect(
      connect({ consent }, { consent: digest }),
    ).resolves.toBeTruthy();
  });

  it("is logged for a client that can't ask", async () => {
    const { log } = await connect({ consent }, { canAsk: false });
    expect(log).toHaveBeenCalledWith("RD Gateway message", { text: consent });
  });
});

describe("a running tunnel", () => {
  const closed = (t: GatewayTunnel) =>
    new Promise<Error | null>((resolve) => {
      let error: Error | null = null;
      t.on("error", (e) => {
        error = e;
      });
      t.on("close", () => resolve(error));
      t.resume();
    });

  it("explains why the gateway ended it", async () => {
    const { tunnel, gateway } = await connect();
    const end = closed(tunnel);
    gateway.send(encodePacket(Packet.CLOSE_CHANNEL, u32(0x800759f6)));
    expect((await end)?.message).toContain("time limit");
  });

  it("ends quietly on a normal goodbye", async () => {
    const { tunnel, gateway } = await connect();
    const end = closed(tunnel);
    gateway.send(encodePacket(Packet.CLOSE_CHANNEL, u32(0)));
    expect(await end).toBeNull();
  });

  it.each([
    ["WebSocket", true],
    ["HTTP", false],
  ])("logs in again on a second %s connection", async (_name, webSocket) => {
    const { tunnel, gateway, log } = await connect({ webSocket });
    const context = Buffer.from("0102030405060708", "hex");
    gateway.send(encodePacket(Packet.REAUTH, context));
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith("RD Gateway login renewed"),
    );
    const renewal = gateway.packets.filter(
      (p) => p.type === Packet.TUNNEL_CREATE,
    )[1];
    expect(renewal.body.readUInt16LE(4)).toBe(2);
    expect(renewal.body.subarray(8).equals(context)).toBe(true);
    expect(tunnel.destroyed).toBe(false);
    expect(gateway.packets.at(-1)?.type).toBe(Packet.CHANNEL_CREATE);
  });

  it("logs why a login could not be renewed", async () => {
    const fake: FakeOptions = {};
    const { gateway, log } = await connect(fake);
    fake.answers = {
      [Packet.CHANNEL_CREATE]: encodePacket(
        Packet.CHANNEL_RESPONSE,
        u32(0x800759da),
      ),
    };
    gateway.send(encodePacket(Packet.REAUTH, Buffer.alloc(8, 1)));
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        "RD Gateway login could not be renewed",
        {
          error: expect.stringContaining("resource policy"),
        },
      ),
    );
  });

  it.each([
    ["a packet that claims 4 GB", Buffer.from("0a000000ffffffff", "hex")],
    [
      "a packet shorter than its header",
      Buffer.from("0a00000007000000", "hex"),
    ],
    [
      "data longer than its packet",
      encodePacket(Packet.DATA, u16(500), Buffer.alloc(4)),
    ],
    ["a cut off close", encodePacket(Packet.CLOSE_CHANNEL, u16(1))],
    ["a cut off reauth", encodePacket(Packet.REAUTH, u32(1))],
  ])("stops at %s", async (_name, packet) => {
    const { tunnel, gateway } = await connect();
    const end = closed(tunnel);
    gateway.send(packet);
    expect((await end)?.message).toContain("makes no sense");
  });
});

describe("a hostile setup", () => {
  it.each([
    ["an empty tunnel answer", encodePacket(Packet.TUNNEL_RESPONSE)],
    [
      "a message longer than the packet",
      encodePacket(
        Packet.TUNNEL_RESPONSE,
        u16(0),
        u32(0),
        u16(0x10, 0),
        u16(0xffff),
        Buffer.from("hi"),
      ),
    ],
  ])("stops at %s", async (_name, answer) => {
    await expect(
      connect({ answers: { [Packet.TUNNEL_CREATE]: answer } }),
    ).rejects.toThrow("makes no sense");
  });

  it("stops at an answer to something else", async () => {
    await expect(
      connect({
        answers: {
          [Packet.TUNNEL_CREATE]: encodePacket(Packet.DATA, u16(0)),
        },
      }),
    ).rejects.toThrow("out of order");
  });

  it("closes everything when the session stops while it waits", async () => {
    const stop = new AbortController();
    const waiting = connect(
      { answers: { [Packet.TUNNEL_CREATE]: null } },
      {},
      stop.signal,
    );
    const failed = expect(waiting).rejects.toThrow("The connection was closed");
    await vi.waitFor(() =>
      expect(gateway!.packets.at(-1)?.type).toBe(Packet.TUNNEL_CREATE),
    );
    stop.abort();
    await failed;
    await vi.waitFor(() => expect(gateway!.sockets.size).toBe(0));
  });
});

describe("packets recorded from Windows Server 2022", () => {
  const recorded = JSON.parse(
    fs.readFileSync(
      new URL("../fixtures/server-2022-gateway.json", import.meta.url),
      "utf8",
    ),
  ) as Record<string, string>;
  const packet = (type: number, name: string) =>
    encodePacket(type, Buffer.from(recorded[name], "hex"));
  const accepted = {
    [Packet.HANDSHAKE_REQUEST]: packet(Packet.HANDSHAKE_RESPONSE, "handshake"),
    [Packet.TUNNEL_CREATE]: packet(Packet.TUNNEL_RESPONSE, "tunnel"),
    [Packet.TUNNEL_AUTH]: packet(Packet.TUNNEL_AUTH_RESPONSE, "tunnelAuth"),
    [Packet.CHANNEL_CREATE]: packet(Packet.CHANNEL_RESPONSE, "channel"),
  };

  it("open a tunnel and renew its login", async () => {
    const { tunnel, gateway, log } = await connect({ answers: accepted });
    const data = Buffer.from("rdp");
    expect(await echo(tunnel, data)).toEqual(data);
    gateway.send(packet(Packet.REAUTH, "reauth"));
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith("RD Gateway login renewed"),
    );
  });

  it("ask for the logon message", async () => {
    const error = (await connect({
      answers: {
        ...accepted,
        [Packet.TUNNEL_CREATE]: packet(
          Packet.TUNNEL_RESPONSE,
          "tunnelWithMessage",
        ),
      },
    }).catch((e: unknown) => e)) as GatewayQuestionError;
    expect(error.question).toMatchObject({
      kind: "consent",
      text: "This system is for authorized use only. Activity may be recorded.\r\n\r\nBy going on you agree to the company rules.",
    });
  });

  it.each([
    [
      "connectionPolicyRefusal",
      Packet.TUNNEL_AUTH,
      Packet.TUNNEL_AUTH_RESPONSE,
      "does not allow this user to connect",
    ],
    [
      "resourcePolicyRefusal",
      Packet.CHANNEL_CREATE,
      Packet.CHANNEL_RESPONSE,
      "does not allow this user to reach this computer",
    ],
    [
      "unreachable",
      Packet.CHANNEL_CREATE,
      Packet.CHANNEL_RESPONSE,
      "could not reach the computer",
    ],
  ])("name a refusal: %s", async (name, request, type, words) => {
    await expect(
      connect({ answers: { ...accepted, [request]: packet(type, name) } }),
    ).rejects.toThrow(words);
  });
});
