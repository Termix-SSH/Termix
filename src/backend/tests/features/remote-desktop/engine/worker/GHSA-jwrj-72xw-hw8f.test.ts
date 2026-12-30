/** Only the one who is downloading a file can move it on or stop it. */
import { beforeAll, expect, it, vi } from "vitest";
import { wasmBytes } from "../wasm-bytes.js";
import { EngineCore } from "../../../../../features/remote-desktop/engine/worker/core.js";
import {
  loadWasm,
  type Wasm,
} from "../../../../../features/remote-desktop/engine/worker/wasm.js";
import { bytesSource } from "../../../../../features/remote-desktop/engine/worker/outgoing.js";
import type { RemoteHost } from "../../../../../features/remote-desktop/engine/worker/remote.js";
import type { FromWorker } from "../../../../../features/remote-desktop/engine/messages.js";

let wasm: Wasm;
beforeAll(() => {
  wasm = loadWasm(new WebAssembly.Module(wasmBytes as BufferSource));
});

it("GHSA-jwrj-72xw-hw8f: a viewer can't stop someone else's download", () => {
  const posted: FromWorker[] = [];
  let host!: RemoteHost;
  const core = new EngineCore({ post: (m) => posted.push(m) }, wasm, {
    rdp: (h) => {
      host = h;
      return {
        start: vi.fn(),
        mouse: vi.fn(),
        key: vi.fn(),
        resize: vi.fn(),
        clipboard: vi.fn(),
        stop: vi.fn(),
      };
    },
  });
  core.handle({ t: "start", config: { protocol: "rdp", settings: {} } });
  core.handle({ t: "join", user: "owner", owner: true, readOnly: false });
  core.handle({ t: "join", user: "viewer", owner: false, readOnly: true });
  const sent = () =>
    posted
      .filter((m) => m.t === "out" && m.to === "owner")
      .map((m) => (m as { data: string }).data)
      .join("");
  const ack = (user: string, status: string) =>
    core.handle({
      t: "input",
      user,
      opcode: "ack",
      args: ["1", "x", status],
    });

  host.sendFile("a.bin", "x", bytesSource(Buffer.alloc(400_000)));
  const before = sent();
  // Any status but 0 stops the download.
  ack("viewer", "519");
  ack("viewer", "0");
  expect(sent()).toBe(before);
  ack("owner", "0");
  expect(sent().length).toBeGreaterThan(before.length);
});
