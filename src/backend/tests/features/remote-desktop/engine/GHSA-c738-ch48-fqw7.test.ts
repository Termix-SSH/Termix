/** Someone who may control a shared session still can't use its owner's files. */
import { EventEmitter } from "node:events";
import { expect, it } from "vitest";
import {
  EngineSession,
  type EngineWorker,
  type UserSocket,
} from "../../../../features/remote-desktop/engine/session.js";
import type { ToWorker } from "../../../../features/remote-desktop/engine/messages.js";

class Socket extends EventEmitter implements UserSocket {
  readyState = 1;
  send() {}
  close() {
    this.readyState = 3;
    this.emit("close");
  }
}

class Worker extends EventEmitter implements EngineWorker {
  posted: ToWorker[] = [];
  postMessage(message: ToWorker) {
    this.posted.push(message);
  }
  terminate() {}
}

const FILE_INPUT =
  "3.put,1.1,1.5,10.text/plain,6./a.txt;4.file,1.5,10.text/plain,5.a.txt;" +
  "4.blob,1.5,4.aGk=;3.end,1.5;3.get,1.1,1./;3.key,2.97,1.1;";

it("GHSA-c738-ch48-fqw7: takes files from the owner only", () => {
  const worker = new Worker();
  const session = new EngineSession({
    config: { protocol: "rdp", settings: {} },
    worker,
    log: () => {},
  });
  const opcodes = () =>
    worker.posted.splice(0).flatMap((m) => (m.t === "input" ? m.opcode : []));

  const owner = new Socket();
  session.attach(owner, { owner: true, readOnly: false });
  const viewer = new Socket();
  session.attach(viewer, { owner: false, readOnly: false });
  opcodes();

  viewer.emit("message", Buffer.from(FILE_INPUT));
  expect(opcodes()).toEqual(["key"]);
  owner.emit("message", Buffer.from(FILE_INPUT));
  expect(opcodes()).toEqual(["put", "file", "blob", "end", "get", "key"]);
  session.end();
});
