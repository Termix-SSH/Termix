import dgram from "node:dgram";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import {
  broadcastFor,
  localBroadcasts,
  buildMagicPacket,
  parseSecureOn,
  sendPacket,
} from "../../../features/wake-on-lan/magic-packet.js";
import { NO_SENDER, relayScript } from "../../../features/wake-on-lan/relay.js";
import {
  normalizeMac,
  readWakeSettings,
} from "../../../../types/wake-on-lan/host-settings.js";

const MAC = "01:23:45:67:89:ab";

let socket: dgram.Socket | null = null;
afterEach(() => {
  socket?.close();
  socket = null;
});

/** A UDP port on this machine and the next packet it gets. */
async function listener() {
  const server = dgram.createSocket("udp4");
  socket = server;
  await new Promise<void>((r) => server.bind(0, "127.0.0.1", () => r()));
  return {
    port: server.address().port,
    packet: new Promise<Buffer>((r) => server.once("message", r)),
  };
}

describe("MAC addresses", () => {
  it("reads the usual ways to write one", () => {
    for (const text of [
      "01:23:45:67:89:AB",
      "01-23-45-67-89-ab",
      " 0123456789ab ",
      "0123.4567.89ab",
    ])
      expect(normalizeMac(text), text).toBe(MAC);
  });

  it("refuses anything else", () => {
    for (const text of ["", "01:23:45:67:89", `${MAC}:cd`, "zz:23", null, 5])
      expect(normalizeMac(text), String(text)).toBeNull();
  });

  it("drops settings that are not valid", () => {
    expect(
      readWakeSettings({
        macAddress: "nope",
        broadcastAddress: "10.0.0.999",
        port: 70000,
      }),
    ).toEqual({
      macAddress: "",
      broadcastAddress: "",
      wakeThrough: "",
      wakeOnConnect: false,
      port: 9,
    });
  });
});

describe("the magic packet", () => {
  it("is six 0xff bytes and the address 16 times", () => {
    const packet = buildMagicPacket(MAC);
    expect(packet.toString("hex")).toBe(
      "ff".repeat(6) + "0123456789ab".repeat(16),
    );
    expect(() => buildMagicPacket("nope")).toThrow("Invalid MAC address");
  });

  it("ends with a SecureON password", () => {
    expect(
      buildMagicPacket(MAC, "0a:0b:0c:0d:0e:0f").subarray(102).toString("hex"),
    ).toBe("0a0b0c0d0e0f");
    expect(buildMagicPacket(MAC, "abcd").subarray(102).toString()).toBe("abcd");
    expect(parseSecureOn("abc")).toBeNull();
  });

  it("knows a subnet's broadcast address", () => {
    expect(broadcastFor("192.168.4.20", "255.255.252.0")).toBe("192.168.7.255");
    expect(broadcastFor("192.168.4.20", "")).toBeNull();
  });

  it("lists the broadcast address of every real network", () => {
    const card = (address: string, netmask: string, internal = false) => ({
      address,
      netmask,
      internal,
      family: "IPv4" as const,
      mac: "00:00:00:00:00:00",
      cidr: null,
    });
    expect(
      localBroadcasts({
        lo: [card("127.0.0.1", "255.0.0.0", true)],
        eth0: [card("192.168.1.10", "255.255.255.0")],
        eth1: [card("10.0.0.5", "255.255.0.0")],
        alias: [card("192.168.1.11", "255.255.255.0")],
        vpn: [card("100.64.0.1", "255.255.255.255")],
      }),
    ).toEqual(["192.168.1.255", "10.0.255.255"]);
  });

  it("goes out over UDP", async () => {
    const { port, packet } = await listener();
    await sendPacket(buildMagicPacket(MAC), "127.0.0.1", port);
    expect((await packet).equals(buildMagicPacket(MAC))).toBe(true);
  });

  it("reports an address it can't send to", async () => {
    await expect(
      sendPacket(buildMagicPacket(MAC), "127.0.0.1", 0),
    ).rejects.toThrow();
  });
});

const has = (tool: string) =>
  spawnSync("sh", ["-c", `command -v ${tool}`]).status === 0;

describe.skipIf(process.platform === "win32")("the relay script", () => {
  /** Runs it with a PATH that only has these tools. */
  function run(script: string, tools: string[]) {
    const links = tools
      .map((tool) => `ln -s "$(command -v ${tool})" "$dir/${tool}"`)
      .join("; ");
    return spawnSync(
      "/bin/sh",
      [
        "-c",
        `dir=$(mktemp -d); ${links || ":"}; rm=$(command -v rm); PATH="$dir" /bin/sh -s; code=$?; "$rm" -rf "$dir"; exit $code`,
      ],
      { input: script, encoding: "utf8" },
    );
  }

  for (const tool of ["python3", "perl"]) {
    it.skipIf(!has(tool))(`sends the same packet with ${tool}`, async () => {
      const { port, packet } = await listener();
      const sent = buildMagicPacket(MAC, "secret");
      const result = run(relayScript(sent, "127.0.0.1", port), [
        tool,
        ...(tool === "python3" ? ["cat"] : []),
      ]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect((await packet).equals(sent)).toBe(true);
    });
  }

  it("says when the host has nothing to send it with", () => {
    const result = run(relayScript(buildMagicPacket(MAC), "127.0.0.1", 9), []);
    expect(result.status).toBe(NO_SENDER);
  });
});
