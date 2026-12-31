import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers = vi.hoisted(
  () => new Map<string, (args: unknown[]) => unknown>(),
);
vi.mock("../../../../plugins/sandbox/child/process.js", () => ({
  endpoint: {
    handle: (name: string, fn: (args: unknown[]) => unknown) =>
      handlers.set(name, fn),
    notify: vi.fn(),
    call: vi.fn(),
    openStream: vi.fn(),
  },
}));

import { sshClient } from "../../../../plugins/sandbox/child/ssh-client.js";

describe("an SSH client in the plugin process", () => {
  let id = 0;
  beforeEach(() => id++);

  it("is forgotten without a close event once core released it", () => {
    const client = sshClient(`client${id}`);
    const closed = vi.fn();
    client.on("close", closed);
    expect(sshClient(`client${id}`)).toBe(client);

    handlers.get("ssh.released")!([`client${id}`]);
    expect(closed).not.toHaveBeenCalled();
    expect(sshClient(`client${id}`)).not.toBe(client);
  });

  it("says close when the connection is lost", () => {
    const client = sshClient(`client${id}`);
    const closed = vi.fn();
    client.on("close", closed);
    handlers.get("ssh.closed")!([`client${id}`]);
    expect(closed).toHaveBeenCalledOnce();
    expect(sshClient(`client${id}`)).not.toBe(client);
  });
});
