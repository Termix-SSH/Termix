/**
 * The launcher can stop core and force kill a plugin even when the container
 * has no CAP_KILL: a refused kill is sent again as the process's own user,
 * and the documented compose file grants KILL.
 */

import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { signalProcess } from "../../../../plugins/sandbox/launcher/signal.js";

function child(killWorks: boolean) {
  return Object.assign(new EventEmitter(), {
    pid: 4242,
    exitCode: null,
    signalCode: null,
    kill: vi.fn(() => killWorks),
  });
}

describe("GHSA-f3vc-g73q-j945", () => {
  it("sends a refused kill again as the plugin's own user", () => {
    const killAs = vi.fn();
    const plugin = child(false);
    signalProcess(plugin as never, "SIGKILL", { uid: 2001, gid: 2001 }, killAs);
    expect(plugin.kill).toHaveBeenCalledWith("SIGKILL");
    expect(killAs).toHaveBeenCalledWith(4242, "SIGKILL", {
      uid: 2001,
      gid: 2001,
    });
  });

  it("needs no second try when the kill lands", () => {
    const killAs = vi.fn();
    signalProcess(child(true) as never, "SIGTERM", { uid: 1, gid: 1 }, killAs);
    expect(killAs).not.toHaveBeenCalled();
  });

  it("grants KILL in the hardened compose file", () => {
    const compose = fs.readFileSync(
      path.resolve(
        import.meta.dirname,
        "../../../../../../docker/docker-compose.yml",
      ),
      "utf8",
    );
    expect(compose).toMatch(/cap_add:[\s\S]*- KILL/);
  });
});
