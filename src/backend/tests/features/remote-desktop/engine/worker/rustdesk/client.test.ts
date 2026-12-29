import crypto from "node:crypto";
import net, { type AddressInfo } from "node:net";
import zlib from "node:zlib";
import nacl from "tweetnacl";
import { afterEach, describe, expect, it } from "vitest";
import {
  RustDeskClient,
  LOGIN_ERRORS,
  VIDEO_MIMETYPE,
} from "../../../../../../features/remote-desktop/engine/worker/rustdesk/client.js";
import {
  Cipher,
  splitKey,
  wrap,
  type Connection,
} from "../../../../../../features/remote-desktop/engine/worker/rustdesk/transport.js";
import {
  PbMessage,
  PbWriter,
} from "../../../../../../features/remote-desktop/engine/worker/rustdesk/pb.js";
import {
  MISC,
  MSG,
  RV,
} from "../../../../../../features/remote-desktop/engine/worker/rustdesk/messages.js";
import { passwordHash } from "../../../../../../features/remote-desktop/engine/worker/rustdesk/handshake.js";
import { Output } from "../../../../../../features/remote-desktop/engine/worker/output.js";
import { Display } from "../../../../../../features/remote-desktop/engine/worker/display.js";
import {
  REFRESH_ARGUMENT,
  TYPED_SERVERS_SETTING,
  type RemoteHost,
} from "../../../../../../features/remote-desktop/engine/worker/remote.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";
import type { FromWorker } from "../../../../../../features/remote-desktop/engine/messages.js";

const PEER_ID = "123456789";
const PASSWORD = "s3cret";

function fakeHost(settings: Record<string, string>) {
  const posted: string[] = [];
  const events = {
    ready: false,
    failed: null as null | { message: string; status: number },
    closed: false,
    clipboard: [] as string[],
  };
  const port = {
    post: (m: FromWorker) => {
      if (m.t === "out") posted.push(m.data);
    },
  };
  const out = new Output(port);
  const display = new Display(out, { rgbaPng: () => new Uint8Array(0) });
  const host: RemoteHost = {
    out,
    display,
    wasm: null as never,
    settings: new Settings(settings),
    drive: null,
    log: () => {},
    ready: () => {
      events.ready = true;
    },
    fail: (message, status) => {
      events.failed = { message, status };
    },
    closed: () => {
      events.closed = true;
    },
    clipboard: (text) => {
      events.clipboard.push(text);
    },
    sendFile: () => {},
    audio: () => {},
  };
  return {
    host,
    events,
    output: () => {
      out.flush();
      return posted.join("");
    },
  };
}

const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10));
  }
};

const servers: net.Server[] = [];
const clients: RustDeskClient[] = [];
afterEach(() => {
  for (const c of clients.splice(0)) c.stop();
  for (const s of servers.splice(0)) s.close();
});

function listen(onConnection: (conn: Connection) => void): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => onConnection(wrap(socket)));
    servers.push(server);
    server.listen(0, "127.0.0.1", () =>
      resolve((server.address() as AddressInfo).port),
    );
  });
}

const msg = (field: number, body: PbWriter) =>
  new PbWriter().message(field, body).finish();

interface PeerOptions {
  /** What the peer answers the login with. */
  login: (lr: PbMessage, peer: Connection) => void;
  /** Key exchange version the peer offers. */
  kxVersion?: number;
  /** hbbs only names the device, and the client asks for the relay itself. */
  punch?: boolean;
  /** Why the relay request is refused. */
  refuse?: string;
}

/**
 * hbbs, hbbr and the peer on loopback. hbbs answers the punch hole request
 * with a relay; the relay socket is the peer itself.
 */
async function rustdeskWorld(options: PeerOptions) {
  const serverSign = nacl.sign.keyPair();
  const peerSign = nacl.sign.keyPair();
  const peerBox = nacl.box.keyPair();
  const seen = {
    punch: null as PbMessage | null,
    relay: null as PbMessage | null,
    ownRelay: null as PbMessage | null,
  };
  const peerMessages: PbMessage[] = [];
  let peerConn: Connection | null = null;
  const uuid = crypto.randomUUID();

  const relayPort = await listen((conn) => {
    void (async () => {
      const first = PbMessage.decode(await conn.next());
      seen.relay = first.message(RV.requestRelay);
      peerConn = conn;
      const idPk = new PbWriter()
        .string(1, PEER_ID)
        .bytes(2, peerBox.publicKey)
        .uint(4, options.kxVersion ?? 1)
        .finish();
      conn.send(
        msg(
          MSG.signedId,
          new PbWriter().bytes(1, nacl.sign(idPk, peerSign.secretKey)),
        ),
      );
      const pkMsg = PbMessage.decode(await conn.next()).message(MSG.publicKey)!;
      const theirs = pkMsg.bytes(1);
      const key = nacl.box.open(
        pkMsg.bytes(2),
        new Uint8Array(24),
        theirs,
        peerBox.secretKey,
      )!;
      const picked = pkMsg.uint(3);
      if (picked === 0) conn.setCipher(new Cipher(key));
      else {
        const t = {
          initiatorPk: theirs,
          responderPk: peerBox.publicKey,
          advertised: options.kxVersion ?? 1,
          picked,
        };
        conn.setCipher(new Cipher(splitKey(key, 2, t), splitKey(key, 1, t)));
      }
      conn.send(
        msg(MSG.hash, new PbWriter().string(1, "salt").string(2, "chal")),
      );
      conn.onFrame((frame) => {
        const m = PbMessage.decode(frame);
        peerMessages.push(m);
        const lr = m.message(MSG.loginRequest);
        if (lr) options.login(lr, conn);
        const code = m.message(MSG.auth2fa);
        if (code) options.login(m, conn);
      });
    })().catch(() => {});
  });

  const hbbsPort = await listen((conn) => {
    void (async () => {
      const first = PbMessage.decode(await conn.next());
      const own = first.message(RV.requestRelay);
      if (own) {
        seen.ownRelay = own;
        const body = new PbWriter().string(6, options.refuse ?? "");
        conn.send(msg(RV.relayResponse, body));
        return;
      }
      seen.punch = first.message(RV.punchHoleRequest);
      const signedPk = nacl.sign(
        new PbWriter().string(1, PEER_ID).bytes(2, peerSign.publicKey).finish(),
        serverSign.secretKey,
      );
      if (options.punch) {
        conn.send(
          msg(
            RV.punchHoleResponse,
            new PbWriter()
              .bytes(1, Buffer.from([1]))
              .bytes(2, signedPk)
              .string(4, `127.0.0.1:${relayPort}`),
          ),
        );
        return;
      }
      conn.send(
        msg(
          RV.relayResponse,
          new PbWriter()
            .string(2, uuid)
            .string(3, `127.0.0.1:${relayPort}`)
            .bytes(5, signedPk),
        ),
      );
    })().catch(() => {});
  });

  return {
    seen,
    uuid,
    peerMessages,
    peer: () => peerConn,
    settings: {
      "rustdesk-id": "123 456 789",
      "id-server": `127.0.0.1:${hbbsPort}`,
      "server-key": Buffer.from(serverSign.publicKey).toString("base64"),
      password: PASSWORD,
      codecs: "vp9,av1",
    } as Record<string, string>,
  };
}

/**
 * A device on loopback that answers direct IP access the way RustDesk does:
 * no key exchange, and it only takes a login that names an IP address.
 */
async function plainPeer(login: PeerOptions["login"]) {
  const peerMessages: PbMessage[] = [];
  const port = await listen((conn) => {
    conn.send(
      msg(MSG.hash, new PbWriter().string(1, "salt").string(2, "chal")),
    );
    conn.onFrame((frame) => {
      const m = PbMessage.decode(frame);
      peerMessages.push(m);
      const lr = m.message(MSG.loginRequest);
      if (!lr) return;
      if (net.isIPv4(lr.string(1))) login(lr, conn);
      else {
        conn.send(msg(MSG.loginResponse, new PbWriter().string(1, "Offline")));
      }
    });
  });
  return {
    peerMessages,
    settings: {
      direct: "true",
      hostname: "127.0.0.1",
      port: String(port),
      password: PASSWORD,
    } as Record<string, string>,
  };
}

const peerInfo = () =>
  new PbWriter().message(
    2,
    new PbWriter()
      .string(3, "Windows")
      .message(4, new PbWriter().uint(3, 1920).uint(4, 1080).string(5, "one"))
      .message(4, new PbWriter().sint(1, 1920).uint(3, 1280).uint(4, 1024))
      .string(7, "1.4.3"),
  );

function acceptLogin(lr: PbMessage, peer: Connection) {
  const ok =
    Buffer.from(lr.bytes(2)).equals(
      Buffer.from(passwordHash(PASSWORD, "salt", "chal")),
    ) && lr.string(1) === PEER_ID;
  peer.send(
    msg(
      MSG.loginResponse,
      ok ? peerInfo() : new PbWriter().string(1, "Wrong Password"),
    ),
  );
}

function start(world: { settings: Record<string, string> }, extra = {}) {
  const fake = fakeHost({ ...world.settings, ...extra });
  const client = new RustDeskClient(fake.host);
  clients.push(client);
  client.start();
  return { ...fake, client };
}

describe("RustDeskClient", () => {
  it("relays, secures, logs in and streams video", async () => {
    const world = await rustdeskWorld({ login: acceptLogin });
    const { events, output, client } = start(world);
    await until(() => events.ready || !!events.failed);
    expect(events.failed).toBeNull();
    expect(events.ready).toBe(true);

    expect(world.seen.punch!.string(1)).toBe(PEER_ID);
    expect(world.seen.punch!.bool(8)).toBe(true);
    expect(world.seen.relay!.string(2)).toBe(world.uuid);

    const login = world.peerMessages
      .map((m) => m.message(MSG.loginRequest))
      .find(Boolean)!;
    const decoding = login.message(6)!.message(10)!;
    expect(decoding.int(1)).toBe(1);
    expect(decoding.int(6)).toBe(1);
    expect(decoding.int(5)).toBe(0);

    const peer = world.peer()!;
    peer.send(
      msg(
        MSG.videoFrame,
        new PbWriter().message(
          6,
          new PbWriter().message(
            1,
            new PbWriter().bytes(1, Buffer.from("keyframe")).bool(2, true),
          ),
        ),
      ),
    );
    const probe = msg(MSG.testDelay, new PbWriter().uint(1, 42));
    peer.send(probe);
    peer.send(
      msg(
        MSG.clipboard,
        new PbWriter()
          .bool(1, true)
          .bytes(2, zlib.zstdCompressSync(Buffer.from("from peer"))),
      ),
    );
    await until(() => events.clipboard.length > 0);
    expect(events.clipboard).toEqual(["from peer"]);
    const out = output();
    expect(out).toContain("4.size,1.0,4.1920,4.1080;");
    expect(out).toContain(`${VIDEO_MIMETYPE};codec=vp9`);
    expect(out).toContain(
      Buffer.concat([Buffer.from([3]), Buffer.from("keyframe")]).toString(
        "base64",
      ),
    );
    expect(out).toContain("rustdesk-display");
    await until(() => world.peerMessages.some((m) => m.has(MSG.testDelay)));
    expect(
      world.peerMessages
        .find((m) => m.has(MSG.testDelay))!
        .message(MSG.testDelay)!
        .int(1),
    ).toBe(42);

    client.key(0xffe3, true);
    client.key(0x63, true);
    client.mouse(100, 50, 1);
    client.argument("rustdesk-display", "1");
    client.argument("rustdesk-display", "0");
    client.clipboard("to peer");
    await until(() => world.peerMessages.some((m) => m.has(MSG.clipboard)));
    const keys = world.peerMessages
      .map((m) => m.message(MSG.keyEvent))
      .filter((k): k is PbMessage => !!k);
    expect(keys[0].int(3)).toBe(4);
    expect(keys[1].int(4)).toBe(0x63);
    expect(keys[1].fields.has(8)).toBe(true);
    const mice = world.peerMessages
      .map((m) => m.message(MSG.mouseEvent))
      .filter((k): k is PbMessage => !!k);
    expect(mice.map((m) => m.int(1))).toEqual([0, (1 << 3) | 1]);
    expect(mice[0].sint(2)).toBe(100);
    const misc = world.peerMessages.find((m) => m.has(MSG.misc))!;
    expect(misc.message(MSG.misc)!.message(5)!.int(1)).toBe(1);
    const subscriptions = world.peerMessages.flatMap((m) => {
      const capture = m.message(MSG.misc)?.message(30);
      return capture ? [Array.from(capture.bytes(3))] : [];
    });
    expect(subscriptions).toEqual([[1], [0]]);
    const clip = world.peerMessages.find((m) => m.has(MSG.clipboard))!;
    expect(clip.message(MSG.clipboard)!.string(2)).toBe("to peer");
  });

  it("works with the older single key exchange", async () => {
    const world = await rustdeskWorld({ login: acceptLogin, kxVersion: 0 });
    const { events } = start(world);
    await until(() => events.ready || !!events.failed);
    expect(events.ready).toBe(true);
  });

  it("asks for the password again when it is wrong", async () => {
    const world = await rustdeskWorld({ login: acceptLogin });
    const { events } = start(world, { password: "nope" });
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe(LOGIN_ERRORS.passwordWrong);
  });

  it("sends the 2FA code when the peer asks", async () => {
    const world = await rustdeskWorld({
      login: (m, peer) => {
        const code = m.message(MSG.auth2fa);
        peer.send(
          msg(
            MSG.loginResponse,
            code?.string(1) === "123456"
              ? peerInfo()
              : new PbWriter().string(1, "2FA Required"),
          ),
        );
      },
    });
    const without = start(world);
    await until(() => !!without.events.failed);
    expect(without.events.failed!.message).toBe(LOGIN_ERRORS.codeRequired);

    const world2 = await rustdeskWorld({
      login: (m, peer) => {
        const code = m.message(MSG.auth2fa);
        peer.send(
          msg(
            MSG.loginResponse,
            code?.string(1) === "123456"
              ? peerInfo()
              : new PbWriter().string(1, "2FA Required"),
          ),
        );
      },
    });
    const withCode = start(world2, { code: "123 456" });
    await until(() => withCode.events.ready || !!withCode.events.failed);
    expect(withCode.events.failed).toBeNull();
    expect(withCode.events.ready).toBe(true);
  });

  it("gives a late viewer the monitors, the video and a key frame", async () => {
    const world = await rustdeskWorld({ login: acceptLogin });
    const { client, events } = start(world);
    await until(() => events.ready);
    expect(client.joined()).toContain("rustdesk-display");
  });

  it("refuses a peer key the server did not sign", async () => {
    const world = await rustdeskWorld({ login: acceptLogin });
    const other = nacl.sign.keyPair();
    const { events } = start(world, {
      "server-key": Buffer.from(other.publicKey).toString("base64"),
    });
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe("The RustDesk server key is wrong");
    expect(events.ready).toBe(false);
  });

  it.each([
    [2, "KEY", "The remote device is offline"],
    [0, "KEY", "This RustDesk ID does not exist"],
    [3, "KEY", "The RustDesk server key is wrong"],
    [
      3,
      "",
      "Your RustDesk server needs its key. Add it in the host's RustDesk settings",
    ],
  ])("explains ID server failure %i with key %j", async (code, key, text) => {
    const port = await listen((conn) => {
      void conn
        .next()
        .then(() =>
          conn.send(msg(RV.punchHoleResponse, new PbWriter().uint(3, code))),
        );
    });
    const { events } = start({ settings: {} } as never, {
      "rustdesk-id": PEER_ID,
      "id-server": `127.0.0.1:${port}`,
      "server-key": key,
    });
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe(text);
  });

  it("logs in to a direct peer without encryption when the host allows it", async () => {
    const world = await plainPeer((lr, peer) => {
      const ok = Buffer.from(lr.bytes(2)).equals(
        Buffer.from(passwordHash(PASSWORD, "salt", "chal")),
      );
      peer.send(
        msg(
          MSG.loginResponse,
          ok ? peerInfo() : new PbWriter().string(1, "Wrong Password"),
        ),
      );
    });
    // A device refuses a short host name as the login name.
    for (const hostname of ["127.0.0.1", "localhost"]) {
      const { events } = start(world, { "allow-plain": "true", hostname });
      await until(() => events.ready || !!events.failed);
      expect(events.failed).toBeNull();
      expect(events.ready).toBe(true);
    }
  });

  it("says a device is offline when it does not take the ID", async () => {
    const world = await plainPeer((_lr, peer) =>
      peer.send(msg(MSG.loginResponse, new PbWriter().string(1, "Offline"))),
    );
    const { events } = start(world, { "allow-plain": "true" });
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe("The remote device is offline");
  });

  it("refuses a direct peer without encryption unless the host allows it", async () => {
    const world = await plainPeer(() => {});
    const { events } = start(world);
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe(
      "The remote device does not encrypt direct sessions. Allow unencrypted sessions to connect anyway",
    );
    expect(events.ready).toBe(false);
    expect(world.peerMessages).toEqual([]);
  });

  it("asks for a password when none was sent", async () => {
    const world = await rustdeskWorld({
      login: (lr, peer) =>
        peer.send(
          msg(
            MSG.loginResponse,
            new PbWriter().string(
              1,
              lr.bytes(2).length === 0 ? "Empty Password" : "Wrong Password",
            ),
          ),
        ),
    });
    const { events } = start(world, { password: "" });
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe(LOGIN_ERRORS.passwordRequired);
  });

  it("waits for someone at the device to accept", async () => {
    const world = await rustdeskWorld({
      login: (_lr, peer) => {
        peer.send(
          msg(
            MSG.loginResponse,
            new PbWriter().string(1, "No Password Access"),
          ),
        );
        setTimeout(() => peer.send(msg(MSG.loginResponse, peerInfo())), 50);
      },
    });
    const { events } = start(world, { password: "" });
    await until(() => events.ready || !!events.failed);
    expect(events.failed).toBeNull();
    expect(events.ready).toBe(true);
  });

  it("sends the picked quality, sound and view only", async () => {
    const world = await rustdeskWorld({ login: acceptLogin });
    const { events } = start(world, {
      quality: "low",
      "disable-audio": "true",
      "read-only": "true",
    });
    await until(() => events.ready || !!events.failed);
    const option = world.peerMessages
      .map((m) => m.message(MSG.loginRequest))
      .find(Boolean)!
      .message(6)!;
    expect(option.int(1)).toBe(2);
    expect(option.int(7)).toBe(2);
    expect(option.int(12)).toBe(2);
  });

  it("asks for a key frame once, then again after a pause", async () => {
    const world = await rustdeskWorld({ login: acceptLogin });
    const { events, client } = start(world);
    await until(() => events.ready);
    const refreshes = () =>
      world.peerMessages.filter((m) => m.message(MSG.misc)?.bool(10)).length;
    for (let i = 0; i < 5; i++) client.argument(REFRESH_ARGUMENT, "1");
    await until(() => refreshes() > 0);
    expect(refreshes()).toBe(1);
    await until(() => refreshes() > 1);
    expect(refreshes()).toBe(2);
  });

  it("drops a clipboard that unpacks to far too much", async () => {
    const world = await rustdeskWorld({ login: acceptLogin });
    const { events } = start(world);
    await until(() => events.ready);
    const clip = (data: Buffer) =>
      msg(
        MSG.clipboard,
        new PbWriter().bool(1, true).bytes(2, zlib.zstdCompressSync(data)),
      );
    world.peer()!.send(clip(Buffer.alloc(17 * 1024 * 1024)));
    world.peer()!.send(clip(Buffer.from("small")));
    await until(() => events.clipboard.length > 0);
    expect(events.clipboard).toEqual(["small"]);
  });

  it("says when the server can not be reached", async () => {
    const server = net.createServer();
    const port = await new Promise<number>((resolve) =>
      server.listen(0, "127.0.0.1", () =>
        resolve((server.address() as AddressInfo).port),
      ),
    );
    await new Promise((resolve) => server.close(resolve));
    const { events } = start({ settings: {} } as never, {
      "rustdesk-id": PEER_ID,
      "id-server": `127.0.0.1:${port}`,
    });
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe(
      "Could not reach the RustDesk ID server",
    );
  });

  it("does not dial a typed server on this machine", async () => {
    const world = await rustdeskWorld({ login: acceptLogin });
    const { events } = start(world, { [TYPED_SERVERS_SETTING]: "true" });
    await until(() => !!events.failed);
    expect(events.ready).toBe(false);
    expect(world.seen.punch).toBeNull();
  });

  it("needs an ID unless direct", async () => {
    const { events } = start({ settings: {} } as never, {});
    await until(() => !!events.failed);
    expect(events.failed!.message).toMatch(/no RustDesk ID/);
  });

  it("asks for the relay itself when the server only names the device", async () => {
    const world = await rustdeskWorld({ login: acceptLogin, punch: true });
    const { events } = start(world);
    await until(() => events.ready || !!events.failed);
    expect(events.failed).toBeNull();
    expect(world.seen.ownRelay!.string(1)).toBe(PEER_ID);
    expect(world.seen.relay!.string(2)).toBe(world.seen.ownRelay!.string(2));
  });

  it("says why the server refused the relay", async () => {
    const world = await rustdeskWorld({
      login: acceptLogin,
      punch: true,
      refuse: "Relay is full",
    });
    const { events } = start(world);
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe("Relay is full");
  });

  async function session() {
    const world = await rustdeskWorld({ login: acceptLogin });
    const run = start(world);
    await until(() => run.events.ready);
    return { ...run, peer: world.peer()!, world };
  }
  const cursor = (id: number, width: number, colors: Uint8Array) =>
    msg(
      MSG.cursorData,
      new PbWriter().uint(1, id).uint(4, width).uint(5, 2).bytes(6, colors),
    );

  it("shows the device's cursor and remembers it by number", async () => {
    const { host, peer } = await session();
    const set: number[] = [];
    host.display.setCursor = (image) => void set.push(image!.width);
    peer.send(cursor(1, 2, zlib.zstdCompressSync(Buffer.alloc(2 * 2 * 4, 9))));
    peer.send(cursor(2, 3, zlib.zstdCompressSync(Buffer.alloc(3 * 2 * 4, 9))));
    // Wrong size, broken data and far too large are left out.
    peer.send(cursor(3, 4, zlib.zstdCompressSync(Buffer.alloc(8))));
    peer.send(cursor(4, 5, Buffer.from("nope")));
    peer.send(cursor(5, 1 << 20, Buffer.alloc(0)));
    peer.send(new PbWriter().uint(MSG.cursorId, 1).finish());
    await until(() => set.length === 3);
    expect(set).toEqual([2, 3, 2]);
  });

  it("plays the device's sound and frees the decoder", async () => {
    const { host, peer, client } = await session();
    const heard: number[][] = [];
    host.audio = (rate, channels, pcm) =>
      void heard.push([rate, channels, pcm.length]);
    peer.send(
      msg(
        MSG.misc,
        new PbWriter().message(
          MISC.audioFormat,
          new PbWriter().uint(1, 48000).uint(2, 2),
        ),
      ),
    );
    // A 20 ms Opus frame of silence.
    const silence = msg(
      MSG.audioFrame,
      new PbWriter().bytes(1, Buffer.from([0xfc, 0xff, 0xfe])),
    );
    await until(() => {
      peer.send(silence);
      return heard.length > 0;
    });
    expect(heard[0]).toEqual([48000, 2, 960 * 2 * 2]);
    client.stop();
  });

  it("takes the text out of a clipboard with several formats", async () => {
    const { events, peer } = await session();
    const text = new PbWriter().bytes(2, Buffer.from("text"));
    const image = new PbWriter().bytes(2, Buffer.from("png")).uint(5, 1);
    peer.send(
      msg(
        MSG.multiClipboards,
        new PbWriter().message(1, image).message(1, text),
      ),
    );
    await until(() => events.clipboard.length > 0);
    expect(events.clipboard).toEqual(["text"]);
  });

  it("follows a monitor change on the device", async () => {
    const { output, peer } = await session();
    peer.send(
      msg(
        MSG.misc,
        new PbWriter().message(
          MISC.switchDisplay,
          new PbWriter().uint(1, 1).uint(4, 800).uint(5, 600),
        ),
      ),
    );
    const sent = () => output();
    await until(() => sent().includes("3.800,3.600"));
    expect(sent()).toContain("3.800,3.600");
  });

  it("ends with the device's reason, or plain words without one", async () => {
    for (const reason of ["Closed by the user", ""]) {
      const { events, peer } = await session();
      peer.send(
        msg(MSG.messageBox, new PbWriter().string(1, "info").string(3, "Bye")),
      );
      // An empty string is not written, so write its empty bytes.
      const body = reason
        ? new PbWriter().string(MISC.closeReason, reason)
        : new PbWriter().message(MISC.closeReason, new PbWriter());
      peer.send(msg(MSG.misc, body));
      await until(() => !!events.failed || events.closed);
      expect(events.failed!.message).toBe(
        reason || "The remote device ended the session",
      );
    }
  });

  it("refuses video no browser can show", async () => {
    const { events, peer } = await session();
    peer.send(msg(MSG.videoFrame, new PbWriter().message(10, new PbWriter())));
    await until(() => !!events.failed);
    expect(events.failed!.message).toBe(
      "The remote device sent video this browser can not show",
    );
  });

  it("ends when the device drops the connection", async () => {
    const { events, peer } = await session();
    peer.close();
    await until(() => events.closed);
    expect(events.closed).toBe(true);
  });
});
