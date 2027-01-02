import { beforeEach, describe, expect, it, vi } from "vitest";

const call = vi.fn();

vi.mock(
  "../../../../plugins/sandbox/child/process.js",
  async (importOriginal) => {
    const real =
      await importOriginal<
        typeof import("../../../../plugins/sandbox/child/process.js")
      >();
    return {
      ...real,
      endpoint: { call, notify: vi.fn(), handle: vi.fn(), openStream: vi.fn() },
      config: {
        values: {},
        functions: ["ssh.connect", "ssh.withConnection", "ssh.jumpChain"],
        refused: [],
        manifest: { id: "test" },
      },
    };
  },
);

const { buildCtx } =
  await import("../../../../plugins/sandbox/child/build-ctx.js");
const { sshClient } =
  await import("../../../../plugins/sandbox/child/ssh-client.js");

type Connection = { client: unknown; dispose: () => void };
type Ssh = {
  connect: (host: unknown) => Promise<Connection>;
  jumpChain: (hosts: unknown) => Promise<Connection>;
  withConnection: (
    host: unknown,
    options: unknown,
    fn: (client: unknown) => unknown,
  ) => Promise<unknown>;
};

describe("ctx.ssh in the plugin process", () => {
  let ssh: Ssh;

  beforeEach(() => {
    call.mockReset();
    ssh = (buildCtx() as { ssh: Ssh }).ssh;
  });

  it("lets go of a connected client once it is disposed", async () => {
    call.mockResolvedValue({
      client: { $ssh: "c1" },
      host: {},
      dispose: () => {},
    });
    const connection = await ssh.connect({ id: 1 });
    expect(sshClient("c1")).toBe(connection.client);
    connection.dispose();
    expect(sshClient("c1")).not.toBe(connection.client);
  });

  it("lets go of a jump chain client once it is disposed", async () => {
    call.mockResolvedValue({
      client: { $ssh: "c2" },
      host: {},
      dispose: () => {},
    });
    const connection = await ssh.jumpChain([{ id: 1 }]);
    connection.dispose();
    expect(sshClient("c2")).not.toBe(connection.client);
  });

  it("lets go of the client when the withConnection callback ends", async () => {
    call.mockImplementation(
      async (_method: string, args: unknown[]) =>
        await (args[2] as (ref: { $ssh: string }) => unknown)({ $ssh: "c3" }),
    );
    let seen: unknown;
    await ssh.withConnection({ id: 1 }, {}, (client) => {
      seen = client;
    });
    expect(sshClient("c3")).not.toBe(seen);
  });
});
