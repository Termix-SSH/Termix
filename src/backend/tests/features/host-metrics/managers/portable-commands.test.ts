import { spawn, spawnSync } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import {
  buildHealthCheckCommand,
  parseHealthResult,
} from "../../../../features/host-metrics/managers/health.js";
import { type HealthCheck } from "../../../../features/host-metrics/managers/health-types.js";
import {
  parseTopMemory,
  TOP_MEM_CMD,
} from "../../../../features/host-metrics/managers/simple-reads.js";

const sh = (command: string) =>
  new Promise<string>((resolve) => {
    const child = spawn("sh", ["-c", command]);
    let out = "";
    child.stdout.on("data", (data) => (out += data));
    child.on("close", () => resolve(out));
  });

const check = (port: number): HealthCheck => ({
  id: "a",
  name: "port",
  type: "tcp",
  target: "127.0.0.1",
  port,
});

describe.skipIf(process.platform === "win32")("commands on a host", () => {
  it("tells an open port from a closed one", async () => {
    const server = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    const open = check(port);
    expect(
      parseHealthResult(open, await sh(buildHealthCheckCommand(open))).detail,
    ).toBe("open");
    await new Promise((resolve) => server.close(resolve));
    expect(
      parseHealthResult(open, await sh(buildHealthCheckCommand(open))),
    ).toMatchObject({ ok: false, detail: "closed/timeout" });
  });

  // A csh login shell can't take a quoted string that spans lines.
  it("keeps each command on one line", () => {
    expect(buildHealthCheckCommand(check(22))).not.toContain("\n");
    expect(TOP_MEM_CMD).not.toContain("\n");
  });

  it("lists the processes using the most memory", () => {
    const found = parseTopMemory(
      spawnSync("sh", ["-c", TOP_MEM_CMD], { encoding: "utf8" }).stdout,
    );
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].mem).toBeGreaterThanOrEqual(found.at(-1)!.mem);
  });
});
