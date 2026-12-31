import { beforeEach, describe, expect, it, vi } from "vitest";

const execFile = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ execFile }));

const { ping, readPing } = await import("../../../hosts/check/ping.js");

const answers = (stdout: string, stderr = "") =>
  execFile.mockImplementation((_file, _args, _options, done) =>
    done(null, stdout, stderr),
  );

beforeEach(() => {
  execFile.mockReset();
  answers("");
});

describe("ping", () => {
  it.each(["-f", "--help", "example.com", "1.2.3.4; reboot", "$(id)", ""])(
    "starts nothing for %j, which is no address",
    async (address) => {
      expect(await ping(address)).toEqual({ state: "unavailable" });
      expect(execFile).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "linux",
      "10.0.0.1",
      "ping",
      ["-n", "-c", "1", "-W", "1", "-t", "3", "10.0.0.1"],
    ],
    [
      "darwin",
      "10.0.0.1",
      "/sbin/ping",
      ["-n", "-c", "1", "-W", "1000", "-m", "3", "10.0.0.1"],
    ],
    ["darwin", "::1", "/sbin/ping6", ["-n", "-c", "1", "-h", "3", "::1"]],
  ] as const)(
    "passes a list of arguments and no shell on %s for %s",
    async (platform, address, program, args) => {
      await ping(address, { hops: 3, platform });
      const [file, list, options] = execFile.mock.calls[0];
      expect(file).toBe(program);
      expect(list).toEqual(args);
      expect(options.shell).toBe(false);
    },
  );

  it("starts Windows' own ping by its full path", async () => {
    await ping("10.0.0.1", { hops: 3, platform: "win32" });
    const [file, list, options] = execFile.mock.calls[0];
    expect(file).toMatch(/^[A-Z]:\\.*\\System32\\PING\.EXE$/i);
    expect(list).toEqual(["-n", "1", "-w", "1000", "-i", "3", "10.0.0.1"]);
    expect(options.shell).toBe(false);
  });

  it("does not hand the server's variables to the program", async () => {
    vi.stubEnv("JWT_SECRET", "secret");
    await ping("10.0.0.1");
    expect(execFile.mock.calls[0][2].env).not.toHaveProperty("JWT_SECRET");
    vi.unstubAllEnvs();
  });

  it("is unavailable when the program can't run", async () => {
    answers("", "ping: socket: Operation not permitted");
    expect(await ping("10.0.0.1")).toEqual({ state: "unavailable" });
  });

  it("is no answer, not unavailable, without a route", async () => {
    answers("", "ping: connect: Network is unreachable");
    expect(await ping("10.0.0.1")).toEqual({ state: "none" });
  });
});

describe("what ping printed", () => {
  const linux = (line: string) =>
    `PING 1.1.1.1 (1.1.1.1) 56(84) bytes of data.\n${line}\n\n--- 1.1.1.1 ping statistics ---\n`;

  it.each([
    [
      "linux",
      linux("64 bytes from 1.1.1.1: icmp_seq=1 ttl=58 time=3.21 ms"),
      { state: "reply", ms: 3.21 },
    ],
    [
      "linux",
      linux("From 192.168.1.1 icmp_seq=1 Time to live exceeded"),
      { state: "stop", address: "192.168.1.1" },
    ],
    [
      "linux",
      linux("From 192.168.1.5 icmp_seq=1 Destination Host Unreachable"),
      { state: "stop", address: "192.168.1.5" },
    ],
    ["linux", linux(""), { state: "none" }],
    [
      "darwin",
      "PING 1.1.1.1 (1.1.1.1): 56 data bytes\n64 bytes from 1.1.1.1: icmp_seq=0 ttl=58 time=3.214 ms\n",
      { state: "reply", ms: 3.214 },
    ],
    [
      "darwin",
      "PING 1.1.1.1 (1.1.1.1): 56 data bytes\n36 bytes from 192.168.1.1: Time to live exceeded\n",
      { state: "stop", address: "192.168.1.1" },
    ],
    [
      "win32",
      "\r\nPinging 1.1.1.1 with 32 bytes of data:\r\nReply from 1.1.1.1: bytes=32 time=12ms TTL=58\r\n",
      { state: "reply", ms: 12 },
    ],
    [
      "win32",
      "\r\nPing wird ausgef\x81hrt f\x81r 1.1.1.1 mit 32 Bytes Daten:\r\nAntwort von 1.1.1.1: Bytes=32 Zeit<1ms TTL=58\r\n",
      { state: "reply", ms: 1 },
    ],
    [
      "win32",
      "\r\nPinging 1.1.1.1 with 32 bytes of data:\r\nReply from 192.168.1.1: TTL expired in transit.\r\n",
      { state: "stop", address: "192.168.1.1" },
    ],
    [
      "win32",
      "\r\nPinging 1.1.1.1 with 32 bytes of data:\r\nRequest timed out.\r\n",
      { state: "none" },
    ],
  ] as const)("reads %s output %#", (platform, stdout, expected) => {
    expect(readPing(stdout, "1.1.1.1", platform)).toEqual(expected);
  });

  it("reads a Windows IPv6 reply, which has no TTL", () => {
    expect(
      readPing(
        "\r\nPinging ::1 with 32 bytes of data:\r\nReply from ::1: time<1ms\r\n",
        "::1",
        "win32",
      ),
    ).toEqual({ state: "reply", ms: 1 });
  });
});
