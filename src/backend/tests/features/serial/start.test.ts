import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../../../features/serial/index.js";
import { manifest } from "../../../features/serial/manifest.js";
import { getBuiltInFeature } from "../../../features/list.js";
import { FakeSocket } from "../ssh-terminal/socket-fakes.js";

afterEach(() => vi.unstubAllEnvs());

describe("the serial feature", () => {
  it("is built in under the plugin's id", () => {
    expect(manifest.id).toBe("serial");
    expect(getBuiltInFeature("serial")).toBeTruthy();
  });

  it("serves one socket and closes the sessions when it stops", () => {
    vi.stubEnv("ELECTRON_EMBEDDED", "true");
    const routes = new Map<string, (connection: unknown) => void>();
    const disposers: Array<() => void> = [];
    start({
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      ws: {
        route: (path: string, handler: (connection: unknown) => void) =>
          routes.set(path, handler),
      },
      disposables: { add: (dispose: () => void) => disposers.push(dispose) },
    } as never);
    expect([...routes.keys()]).toEqual(["/console"]);

    const socket = new FakeSocket();
    routes.get("/console")!({ socket, userId: "u1" });
    expect(socket.closedWith).toBeNull();
    for (const dispose of disposers) dispose();
    expect(socket.closedWith).toBe(1001);
  });
});
