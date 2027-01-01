import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANSWER_MS,
  CLIPBOARD_KEY_HOLD_MS,
  LEGACY_TLS,
  RdpClient,
  retryWithLegacyTls,
  nextSize,
  rdpConfig,
  redirectTarget,
  scaleFromDpi,
  subjectPublicKey,
  timezoneBias,
} from "../../../../../../features/remote-desktop/engine/worker/rdp/client.js";
import { normalizeKdcUrl } from "../../../../../../features/remote-desktop/engine/worker/rdp/kdc-url.js";
import {
  H264_SETTING,
  MICROPHONE_SETTING,
} from "../../../../../../features/remote-desktop/engine/worker/remote.js";
import { HOST_CAN_ASK } from "../../../../../../features/remote-desktop/engine/worker/rdp/host-certificate.js";
import { TLS_NODE_SETTING } from "../../../../../../features/remote-desktop/engine/worker/node-tls.js";
import { Settings } from "../../../../../../features/remote-desktop/engine/worker/settings.js";

describe("subjectPublicKey", () => {
  it("is the BIT STRING inside the SPKI, as CredSSP wants", () => {
    const { publicKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 1024,
    });
    const spki = publicKey.export({ type: "spki", format: "der" });
    const pkcs1 = publicKey.export({ type: "pkcs1", format: "der" });
    expect(subjectPublicKey(spki).equals(pkcs1)).toBe(true);
  });

  it("refuses something that isn't a key", () => {
    expect(() => subjectPublicKey(Buffer.from([1, 2, 3, 4]))).toThrow();
  });
});

describe("rdpConfig", () => {
  it("maps Guacamole's settings", () => {
    const config = rdpConfig(
      new Settings({
        hostname: "h",
        username: "u",
        password: "p",
        domain: "D",
        dpi: "192",
        "disable-audio": "true",
        "enable-wallpaper": "true",
        "enable-printing": "true",
        "resize-method": "reconnect",
        "force-lossless": "true",
      }),
      0x407,
      true,
    );
    expect(config).toMatchObject({
      host: "h",
      username: "u",
      domain: "D",
      scale: 200,
      keyboardLayout: 0x407,
      audio: false,
      wallpaper: true,
      driveName: "Shared Drive",
      printerName: "Termix Printer",
      displayControl: false,
      lossy: false,
      security: "any",
    });
  });

  it("has a microphone only when offered, and never to watch only", () => {
    const config = (settings: Record<string, string>) =>
      rdpConfig(new Settings(settings), 0x409, false);
    expect(config({})).toMatchObject({
      audio: true,
      serverAudio: false,
      microphone: false,
    });
    expect(config({ microphone: "true" }).microphone).toBe(false);
    const on = { [MICROPHONE_SETTING]: "true" };
    expect(config(on).microphone).toBe(true);
    expect(config({ ...on, "read-only": "true" }).microphone).toBe(false);
    expect(
      config({ "disable-audio": "true", "server-audio": "true" }),
    ).toMatchObject({ audio: false, serverAudio: true });
  });

  it("rounds odd widths down to even and clamps monitor dimensions", () => {
    const odd = rdpConfig(
      new Settings({ width: "1365", height: "769" }),
      0x409,
      false,
    );
    expect(odd.width).toBe(1364);
    expect(odd.height).toBe(769);

    const clamped = rdpConfig(
      new Settings({ width: "50", height: "9999" }),
      0x409,
      false,
    );
    expect(clamped.width).toBe(200);
    expect(clamped.height).toBe(8192);

    expect(
      nextSize({ width: 1280, height: 720, dpi: 96 }, 1281, 720, 96),
    ).toBeNull();
    expect(
      nextSize({ width: 1280, height: 720, dpi: 96 }, 1283, 720, 96),
    ).toEqual({ width: 1282, height: 720, dpi: 96 });
  });

  it("maps console and RemoteApp", () => {
    const config = rdpConfig(
      new Settings({
        console: "true",
        "remote-app": "||notepad",
        "remote-app-dir": "C:\\",
        "remote-app-args": "a.txt",
      }),
      0x409,
      false,
    );
    expect(config).toMatchObject({
      console: true,
      remoteApp: "||notepad",
      remoteAppDir: "C:\\",
      remoteAppArgs: "a.txt",
    });
  });

  it("has no printer without downloads, and no 8 bit color", () => {
    const config = rdpConfig(
      new Settings({
        "enable-printing": "true",
        "disable-download": "true",
        "color-depth": "8",
      }),
      0x409,
      false,
    );
    expect(config.printerName).toBeNull();
    expect(config.colorDepth).toBe(16);
  });

  it("leaves the drive and printer out unless asked", () => {
    const config = rdpConfig(new Settings({}), 0x409, false);
    expect(config.driveName).toBeNull();
    expect(config.printerName).toBeNull();
    expect(config.displayControl).toBe(true);
  });
});

describe("normalizeKdcUrl", () => {
  it("adds the scheme and port", () => {
    expect(normalizeKdcUrl("dc1.example.com")).toBe("tcp://dc1.example.com:88");
    expect(normalizeKdcUrl(" dc1.example.com:8888 ")).toBe(
      "tcp://dc1.example.com:8888",
    );
    expect(normalizeKdcUrl("udp://10.0.0.5")).toBe("udp://10.0.0.5:88");
  });

  it("keeps an IPv6 address in one pair of brackets", () => {
    expect(normalizeKdcUrl("[fd00::5]")).toBe("tcp://[fd00::5]:88");
    expect(normalizeKdcUrl("udp://[::1]:8888")).toBe("udp://[::1]:8888");
    expect(normalizeKdcUrl("https://[::1]/KdcProxy")).toBe(
      "https://[::1]/KdcProxy",
    );
  });

  it("keeps a proxy url and drops junk", () => {
    expect(normalizeKdcUrl("https://proxy.example.com/KdcProxy")).toBe(
      "https://proxy.example.com/KdcProxy",
    );
    expect(normalizeKdcUrl("")).toBe("");
  });
});

describe("helpers", () => {
  it("turns dpi into a scale factor", () => {
    expect(scaleFromDpi(96)).toBe(100);
    expect(scaleFromDpi(144)).toBe(150);
    expect(scaleFromDpi(1000)).toBe(500);
  });

  it("finds a zone's offset from UTC", () => {
    const winter = new Date("2026-01-15T12:00:00Z");
    expect(timezoneBias("America/New_York", winter)).toBe(300);
    expect(timezoneBias("Europe/Berlin", winter)).toBe(-60);
    expect(timezoneBias("", winter)).toBe(0);
    expect(timezoneBias("Not/AZone", winter)).toBe(0);
  });
});

describe("nextSize", () => {
  const current = { width: 1280, height: 720, dpi: 192 };

  it("keeps the dpi when a resize has none", () => {
    expect(nextSize(current, 720, 1280, 0)).toEqual({
      width: 720,
      height: 1280,
      dpi: 192,
    });
  });

  it("takes a new dpi when one is sent", () => {
    expect(nextSize(current, 1280, 720, 96)?.dpi).toBe(96);
  });

  it("skips tiny and unchanged sizes", () => {
    expect(nextSize(current, 100, 720, 0)).toBeNull();
    expect(nextSize(current, 1280, 720, 0)).toBeNull();
  });
});

describe("redirectTarget", () => {
  const event = {
    address: "10.0.0.5",
    fqdn: "",
    loadBalanceInfo: "Cookie: msts=abc\r\n",
    username: "bob",
    domain: "",
    password: "",
  };

  it("follows the address and keeps the token as sent, less its CRLF", () => {
    const t = redirectTarget(event, "gnome.lan", 3389, 0);
    expect(t).toMatchObject({
      host: "10.0.0.5",
      port: 3389,
      loadBalanceInfo: "Cookie: msts=abc",
    });
    expect(t?.username).toBe("bob");
  });

  it("carries the RDSTLS guid and password cookie to the next hop", () => {
    const t = redirectTarget(
      {
        ...event,
        redirectionGuid: new Uint8Array([1, 2]),
        passwordCookie: new Uint8Array([3, 4]),
      },
      "gnome.lan",
      3389,
      0,
    );
    expect(t).toMatchObject({
      redirectionGuid: [1, 2],
      passwordCookie: [3, 4],
    });
  });

  it("uses the same host when the server sends only a token", () => {
    const t = redirectTarget({ ...event, address: "" }, "gnome.lan", 3389, 0);
    expect(t?.host).toBe("gnome.lan");
  });

  it("stops after three hops", () => {
    expect(redirectTarget(event, "gnome.lan", 3389, 3)).toBeNull();
  });

  it("refuses a jump to loopback or link local", () => {
    expect(
      redirectTarget({ ...event, address: "127.0.0.1" }, "gnome.lan", 3389, 0),
    ).toBeNull();
    expect(
      redirectTarget(
        { ...event, address: "169.254.169.254" },
        "gnome.lan",
        3389,
        0,
      ),
    ).toBeNull();
  });
});

describe("paste after a clipboard update", () => {
  function client() {
    const calls: string[] = [];
    const rdp = {
      clipboard_set: (text: string) => calls.push(`clip:${text}`),
      key: (code: number, down: boolean) => calls.push(`key:${code}:${down}`),
      unicode: (code: number, down: boolean) =>
        calls.push(`uni:${code}:${down}`),
      take_events: () => [],
    };
    const c = new RdpClient({ settings: new Settings({}) } as never);
    Object.assign(c as unknown as Record<string, unknown>, {
      rdp,
      connected: true,
    });
    return { c, calls };
  }

  it("holds keys until the server has had time to take the new clipboard (#29)", () => {
    vi.useFakeTimers();
    try {
      const { c, calls } = client();
      c.clipboard("new text");
      c.key(0xffe3, true);
      c.key(0x76, true);
      c.key(0x76, false);
      c.key(0xffe3, false);
      expect(calls).toEqual(["clip:new text"]);
      vi.advanceTimersByTime(CLIPBOARD_KEY_HOLD_MS);
      expect(calls[0]).toBe("clip:new text");
      expect(calls.slice(1)).toHaveLength(4);
      expect(calls[1]).toMatch(/:true$/);
      expect(calls.at(-1)).toMatch(/:false$/);
      // Later keys go straight through again.
      c.key(0x61, true);
      expect(calls).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops held keys when the session stops", () => {
    vi.useFakeTimers();
    try {
      const { c, calls } = client();
      c.clipboard("x");
      c.key(0x61, true);
      Object.assign(c as unknown as Record<string, unknown>, {
        connected: false,
      });
      vi.advanceTimersByTime(CLIPBOARD_KEY_HOLD_MS);
      expect(calls).toEqual(["clip:x"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("H.264 graphics", () => {
  const FAILED = 0x0200;

  function client() {
    vi.useFakeTimers();
    const host = {
      settings: new Settings({ [H264_SETTING]: "auto" }),
      log: vi.fn(),
      fail: vi.fn(),
      drawn: vi.fn(),
      toOwner: vi.fn(),
      out: { openStream: vi.fn(() => 7), closeStream: vi.fn() },
      display: { damage: vi.fn() },
    };
    const rdp = {
      set_h264: vi.fn(),
      frame_done: vi.fn(),
      take_events: () => [],
    };
    const c = new RdpClient(host as never);
    const inner = c as unknown as {
      handle(e: unknown): void;
      connect(): void;
      reconnect(): void;
      wantsH264: boolean;
    };
    const connect = vi.spyOn(inner, "connect").mockImplementation(() => {});
    const reconnect = vi.spyOn(inner, "reconnect").mockImplementation(() => {});
    c.start();
    Object.assign(c as unknown as object, { rdp, h264Asked: true });
    const mode = (h264: boolean) =>
      inner.handle({ k: "graphics", h264, version: 0xa0600 });
    const sent = () => host.toOwner.mock.calls.map(([data]) => data).join("");
    return { c, host, rdp, connect, reconnect, inner, mode, sent };
  }

  afterEach(() => vi.useRealTimers());

  it("is only offered when the browser can and nothing has to be lossless", () => {
    const offer = (extra: Record<string, string>) =>
      rdpConfig(new Settings(extra), 0x409, false).h264;
    expect(offer({ [H264_SETTING]: "auto" })).toBe(true);
    expect(offer({ [H264_SETTING]: "auto", "force-lossless": "true" })).toBe(
      false,
    );
    expect(offer({})).toBe(false);
  });

  it("opens a stream for the owner and passes acks on", () => {
    const { c, rdp, inner, mode, sent } = client();
    mode(true);
    expect(sent()).toContain("video/x-termix-rdp-graphics;mode=auto");
    inner.handle({ k: "video", data: new Uint8Array([1, 2]) });
    expect(sent()).toContain(
      Buffer.from([2, 0, 0, 0, 1, 2]).toString("base64"),
    );
    c.acked(7, "OK", 0);
    c.acked(8, "4", 0);
    expect(rdp.frame_done).not.toHaveBeenCalled();
    c.acked(7, "4", 0);
    expect(rdp.frame_done).toHaveBeenCalledWith(4);
  });

  it("draws here while someone needs the picture, and hands it back", () => {
    const { c, host, rdp, inner, mode } = client();
    mode(true);
    expect(c.drawsHere()).toBe(false);
    c.drawHere(true);
    c.drawHere(true);
    expect(rdp.set_h264.mock.calls).toEqual([[false]]);
    mode(false);
    expect(host.out.closeStream).toHaveBeenCalledWith(7);
    expect(c.drawsHere()).toBe(false);
    inner.handle({ k: "dirty", x: 0, y: 0, w: 1, h: 1 });
    inner.handle({ k: "dirty", x: 0, y: 0, w: 1, h: 1 });
    expect(c.drawsHere()).toBe(true);
    expect(host.drawn).toHaveBeenCalledOnce();
    c.drawHere(false);
    expect(rdp.set_h264).toHaveBeenLastCalledWith(true);
  });

  it("asks again when the wish changed before the server answered", () => {
    const { c, rdp, mode } = client();
    c.drawHere(true);
    expect(rdp.set_h264).not.toHaveBeenCalled();
    mode(true);
    expect(rdp.set_h264).toHaveBeenCalledWith(false);
  });

  it("starts over when the browser lost its picture", () => {
    const { c, rdp, inner, mode } = client();
    mode(true);
    c.acked(7, "restart", FAILED);
    expect(rdp.set_h264).toHaveBeenLastCalledWith(true);
    expect(inner.wantsH264).toBe(true);
  });

  it("stays plain for the whole session when the browser can't play it", () => {
    const { c, rdp, inner, reconnect, mode } = client();
    mode(true);
    c.acked(7, "plain", FAILED);
    expect(rdp.set_h264).toHaveBeenLastCalledWith(false);
    inner.handle({ k: "graphicsStuck" });
    expect(reconnect).toHaveBeenCalledOnce();
    c.drawHere(true);
    c.drawHere(false);
    expect(inner.wantsH264).toBe(false);
  });

  it("reconnects when the server never starts over", () => {
    const { c, host, reconnect, mode } = client();
    mode(true);
    c.drawHere(true);
    vi.advanceTimersByTime(10_000);
    expect(reconnect).toHaveBeenCalledOnce();
    expect(host.fail).not.toHaveBeenCalled();
  });
});

describe("what the server answers", () => {
  function client() {
    const host = {
      settings: new Settings({}),
      fail: vi.fn(),
      log: vi.fn(),
      ready: vi.fn(),
      display: { resize: vi.fn(), setSource: vi.fn() },
    };
    const c = new RdpClient(host as never);
    const handle = (event: unknown) =>
      (c as unknown as { handle(e: unknown): void }).handle(event);
    return { host, handle };
  }

  it("refuses a resize too large to hold", () => {
    const { host, handle } = client();
    handle({ k: "resize", w: 20000, h: 100 });
    expect(host.fail).toHaveBeenCalledWith(
      "The RDP server sent a screen size that is too large",
      expect.any(Number),
    );
    expect(host.display.resize).not.toHaveBeenCalled();
  });

  it("refuses a first screen too large to hold", () => {
    const { host, handle } = client();
    handle({ k: "connected", w: 16384, h: 16384 });
    expect(host.fail).toHaveBeenCalled();
    expect(host.ready).not.toHaveBeenCalled();
  });

  it.each([
    ["STATUS_PASSWORD_MUST_CHANGE [0xc0000224]", "The password has expired"],
    ["STATUS_PASSWORD_EXPIRED [0xc0000071]", "The password has expired"],
    [
      "STATUS_ACCOUNT_LOCKED_OUT [0xc0000234]",
      "The account is locked or turned off",
    ],
    [
      "STATUS_ACCOUNT_DISABLED [0xc0000072]",
      "The account is locked or turned off",
    ],
    ["STATUS_LOGON_FAILURE [0xc000006d]", "Authentication failed"],
  ])("says what is wrong with the login: %s", (status, said) => {
    const { host, handle } = client();
    handle({ k: "error", kind: "auth", message: `status is ${status}` });
    expect(host.fail).toHaveBeenCalledWith(said, expect.any(Number));
  });

  it("says why a RemoteApp or a session ended", () => {
    const { host, handle } = client();
    handle({ k: "error", kind: "remoteapp", message: "FileNotFound (2)" });
    expect(host.fail).toHaveBeenLastCalledWith(
      "The server could not start the program",
      expect.any(Number),
    );
    handle({ k: "terminated", reason: "forced logoff" });
    expect(host.fail).toHaveBeenLastCalledWith(
      "The server ended the session",
      expect.any(Number),
    );
  });

  it("takes normal sizes", () => {
    const { host, handle } = client();
    handle({ k: "resize", w: 7680, h: 4320 });
    expect(host.fail).not.toHaveBeenCalled();
    expect(host.display.resize).toHaveBeenCalledWith(7680, 4320);
  });
});

describe("certificates without the Digital Signature use", () => {
  const dir = new URL("./fixtures/", import.meta.url);
  const key = fs.readFileSync(new URL("no-signature-key.pem", dir));
  const cert = fs.readFileSync(new URL("no-signature-cert.pem", dir));
  const connect = tls.connect;
  let server: net.Server | null = null;
  let client: RdpClient | null = null;

  afterEach(() => {
    vi.restoreAllMocks();
    client?.stop();
    client = null;
    server?.close();
    server = null;
  });

  /** A Windows host, met by an app whose TLS refuses its certificate. */
  async function session(settings: Record<string, string>) {
    vi.spyOn(tls, "connect").mockImplementation(((options: object) => {
      const socket = connect({ ...options, rejectUnauthorized: false });
      socket.removeAllListeners("secureConnect");
      socket.destroy(
        new Error("error:1000012e:SSL routines:KEY_USAGE_BIT_INCORRECT"),
      );
      return socket;
    }) as never);
    server = net.createServer((raw) => {
      raw.on("error", () => {});
      const inside = new tls.TLSSocket(raw, {
        isServer: true,
        key,
        cert,
        // What a current Windows Server takes: no plain RSA key exchange.
        ciphers: "ECDHE-RSA-AES256-GCM-SHA384",
        maxVersion: "TLSv1.2",
      });
      inside.on("error", () => {});
      // Some speak first, before the app has looked at the certificate.
      inside.write("hello");
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    const { port } = server.address() as net.AddressInfo;
    const order: string[] = [];
    const ask = vi.fn();
    const result = await new Promise<string>((done) => {
      class Engine {
        events: unknown[] = [];
        start() {
          this.events.push({ k: "tls" });
        }
        tls_done(publicKey: Uint8Array) {
          const own = new crypto.X509Certificate(cert).publicKey;
          const spki = own.export({ type: "spki", format: "der" });
          const same = subjectPublicKey(spki).equals(Buffer.from(publicKey));
          order.push(same ? "key" : "wrong key");
        }
        feed(data: Uint8Array) {
          order.push(Buffer.from(data).toString());
          done("open");
        }
        shutdown() {}
        free() {}
        tick() {}
        take_events() {
          return this.events.splice(0);
        }
      }
      const host = {
        settings: new Settings({
          hostname: "127.0.0.1",
          port: String(port),
          ...settings,
        }),
        wasm: { RdpClient: Engine },
        drive: null,
        log: () => {},
        microphone: () => {},
        ask,
        fail: (message: string) => done(message),
        closed: () => done("closed"),
      };
      client = new RdpClient(host as never);
      client.start();
    });
    return { result, order, ask };
  }

  it("lets the shipped Node do the TLS", async () => {
    const { result, order } = await session({
      "ignore-cert": "true",
      [TLS_NODE_SETTING]: process.execPath,
    });
    expect(result).toBe("open");
    expect(order).toEqual(["key", "hello"]);
  }, 20_000);

  it("still asks about a certificate nobody vouches for", async () => {
    const { result, order, ask } = await session({
      [HOST_CAN_ASK]: "true",
      [TLS_NODE_SETTING]: process.execPath,
    });
    expect(result).toMatch(/nobody vouches for it/);
    expect(order).toEqual([]);
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        ofHost: true,
        fingerprint: new crypto.X509Certificate(cert).fingerprint256
          .replaceAll(":", "")
          .toLowerCase(),
      }),
    );
  }, 20_000);

  it("refuses it when the check is strict", async () => {
    const { result } = await session({ [TLS_NODE_SETTING]: process.execPath });
    expect(result).toMatch(/not made for signing/);
  });
});

describe("legacy TLS retry (#76)", () => {
  const dir = new URL("./fixtures/", import.meta.url);
  const key = fs.readFileSync(new URL("no-signature-key.pem", dir));
  const cert = fs.readFileSync(new URL("no-signature-cert.pem", dir));

  it("retries once after the server breaks off the handshake", () => {
    const reset = Object.assign(new Error("read ECONNRESET"), {
      code: "ECONNRESET",
    });
    expect(retryWithLegacyTls(reset, false, true)).toBe(true);
    expect(retryWithLegacyTls(reset, true)).toBe(false);
    // The desktop app's TLS throws on the security level the retry asks for.
    expect(retryWithLegacyTls(reset, false, false)).toBe(false);
    expect(
      retryWithLegacyTls(
        new Error("ssl routines:unsupported protocol"),
        false,
        true,
      ),
    ).toBe(true);
    expect(
      retryWithLegacyTls(new Error("certificate has expired"), false),
    ).toBe(false);
  });

  async function handshake(options: tls.ConnectionOptions) {
    const server = tls.createServer({
      key,
      cert,
      minVersion: "TLSv1",
      maxVersion: "TLSv1",
      ciphers: "DEFAULT:@SECLEVEL=0",
    });
    server.on("tlsClientError", () => {});
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as net.AddressInfo;
    try {
      return await new Promise<boolean>((resolve) => {
        const socket = tls.connect({
          host: "127.0.0.1",
          port,
          rejectUnauthorized: false,
          minVersion: "TLSv1",
          ...options,
        });
        socket.once("secureConnect", () => {
          socket.destroy();
          resolve(true);
        });
        socket.once("error", () => resolve(false));
      });
    } finally {
      server.close();
    }
  }

  it("reaches a server that only speaks TLS 1.0", async () => {
    expect(await handshake(LEGACY_TLS)).toBe(true);
  });
});

describe("the microphone", () => {
  function client() {
    const host = {
      settings: new Settings({}),
      log: vi.fn(),
      microphone: vi.fn(),
    };
    const rdp = { microphone: vi.fn(), take_events: () => [] };
    const socket = { writableLength: 0 };
    const c = new RdpClient(host as never);
    Object.assign(c as unknown as object, { rdp, socket, connected: true });
    const handle = (event: unknown) =>
      (c as unknown as { handle(e: unknown): void }).handle(event);
    return { c, host, rdp, socket, handle };
  }

  it("tells what the remote side wants to hear", () => {
    const { host, handle } = client();
    handle({ k: "microphone", rate: 44100, channels: 2 });
    expect(host.microphone).toHaveBeenLastCalledWith({
      rate: 44100,
      channels: 2,
    });
    handle({ k: "microphone", rate: 0 });
    expect(host.microphone).toHaveBeenLastCalledWith(null);
  });

  it("drops sound a slow connection would bring too late", () => {
    const { c, rdp, socket } = client();
    const pcm = Buffer.from([1, 2]);
    c.microphone(pcm);
    expect(rdp.microphone).toHaveBeenCalledExactlyOnceWith(pcm);
    socket.writableLength = 1024 * 1024;
    c.microphone(pcm);
    Object.assign(c as unknown as object, { connected: false });
    socket.writableLength = 0;
    c.microphone(pcm);
    expect(rdp.microphone).toHaveBeenCalledOnce();
  });
});

describe("a server that stops halfway", () => {
  let server: net.Server | null = null;
  let client: RdpClient | null = null;

  afterEach(() => {
    vi.useRealTimers();
    client?.stop();
    client = null;
    server?.close();
    server = null;
  });

  /** A client whose engine emits what the test queues. */
  async function connect(onConnection: (socket: net.Socket) => void) {
    server = net.createServer((socket) => {
      socket.on("error", () => {});
      onConnection(socket);
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    const { port } = server.address() as net.AddressInfo;
    const events: unknown[] = [];
    class Engine {
      start() {}
      feed() {}
      shutdown() {}
      free() {}
      tick() {}
      take_events() {
        return events.splice(0);
      }
    }
    const failed = new Promise<string>((done) => {
      const host = {
        settings: new Settings({ hostname: "127.0.0.1", port: String(port) }),
        wasm: { RdpClient: Engine },
        drive: null,
        log: () => {},
        microphone: () => {},
        fail: (message: string) => done(message),
        closed: () => done("closed"),
      };
      client = new RdpClient(host as never);
    });
    client!.start();
    return { failed, events };
  }

  it("ends the session when the reconnect fails too", async () => {
    let connections = 0;
    const { failed } = await connect((socket) => {
      connections += 1;
      if (connections === 1) {
        setTimeout(
          () => (client as unknown as { reconnect(): void }).reconnect(),
          20,
        );
        return;
      }
      socket.destroy();
    });
    expect(await failed).toBe("The RDP server closed the connection");
    expect(connections).toBe(2);
  });

  it("gives up on a server that takes the connection and says nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let accepted = () => {};
    const up = new Promise<void>((done) => {
      accepted = done;
    });
    const { failed } = await connect((socket) => {
      socket.write("x");
      accepted();
    });
    await up;
    await new Promise((done) => setImmediate(done));
    await vi.waitFor(() => {
      expect(
        (client as unknown as { answerTimer: unknown }).answerTimer,
      ).not.toBeNull();
    });
    vi.advanceTimersByTime(ANSWER_MS + 1000);
    expect(await failed).toBe("The RDP server did not answer");
  });
});
