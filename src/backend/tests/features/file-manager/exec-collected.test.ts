import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";

const stream = Object.assign(new PassThrough(), { stderr: new PassThrough() });
vi.mock("../../../features/file-manager/session.js", () => ({
  execChannel: (_s: unknown, _c: string, done: (...a: unknown[]) => void) =>
    done(undefined, stream),
}));
import { execCollected } from "../../../features/file-manager/exec-collected.js";

it("ends a command that never stops printing", async () => {
  let seen = 0;
  execCollected({} as never, "yes", (_error, channel) => {
    channel.on("data", (chunk: Buffer) => (seen += chunk.length));
  });
  const megabyte = Buffer.alloc(1024 * 1024);
  for (let i = 0; i < 80 && !stream.destroyed; i++) {
    stream.write(megabyte);
    await new Promise(setImmediate);
  }
  expect(stream.destroyed).toBe(true);
  expect(seen).toBeLessThanOrEqual(65 * 1024 * 1024);
});
