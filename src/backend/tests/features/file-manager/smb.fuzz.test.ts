/**
 * The SMB client against a server that answers nonsense. Real answers of the
 * small test server are recorded, broken, and sent in place of the good ones
 * before they are signed, so they get past the checks to the readers.
 */
import { Writable } from "node:stream";
import { afterAll } from "vitest";
import { authenticateToken } from "../../../features/file-manager/remote-fs/smb/ntlm.js";
import { readShares } from "../../../features/file-manager/remote-fs/smb/shares.js";
import { SmbClient } from "../../../features/file-manager/remote-fs/smb/client.js";
import { fuzz, hostile } from "../../fuzz/harness.js";
import { shareAnswer, rpcAnswer, SmbServer } from "./smb-server.js";

const server = await new SmbServer({ splitShares: true }).listen();
server.media.set("folder", null);
server.media.set("folder\\inside.txt", Buffer.from("inside"));
server.media.set("notes.txt", Buffer.from("some notes"));
server.shares.set("backup", new Map([["", null]]));
afterAll(() => server.close());

const login = { domain: "WORKGROUP", username: "box", password: "secret" };
const errors = ["RemoteStopError", "SmbStatusError"];

/** One of everything the File Manager asks for. */
async function visit(): Promise<void> {
  const client = await SmbClient.connect({
    host: "127.0.0.1",
    port: server.port,
    login,
    timeoutMs: 100,
  });
  const nowhere = new Writable({ write: (_c, _e, done) => done() });
  try {
    await client.ping();
    await client.shares();
    await client.list("media", "");
    await client.stat("media", "notes.txt");
    await client.download("media", "notes.txt", nowhere, 0);
    await client.readRange("media", "folder\\inside.txt", 1, 3);
    await client.mkdir("media", "new");
    await client.rename("media", "new", "newer");
    await client.remove("media", "newer");
  } finally {
    client.close();
  }
}

const answers = new Map<string, Buffer>();
server.options.change = (command, message) => {
  answers.set(`${command} ${message.length}`, Buffer.from(message));
  return message;
};
await visit();

fuzz({
  name: "smb-client",
  input: hostile([...answers.values()]),
  errors,
  limitMs: 5000,
  runs: 150,
  async run(input) {
    if (input.length < 64) return;
    const command = input.readUInt16LE(12);
    // Only the first answer to it, or a listing never gets to its last page.
    let done = false;
    server.options.change = (asked, message) => {
      if (done || asked !== command) return message;
      done = true;
      // Keeps the ids that route it to the request it answers.
      return Buffer.concat([
        input.subarray(0, 24),
        message.subarray(24, 48),
        input.subarray(48),
      ]);
    };
    await visit();
  },
});

fuzz({
  name: "smb-frames",
  input: hostile(
    [...answers.values()].map((message) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(message.length);
      return Buffer.concat([length, message]);
    }),
  ),
  errors,
  limitMs: 5000,
  runs: 100,
  async run(input) {
    server.options.change = undefined;
    server.options.hijack = (_command, socket) => {
      socket.end(input);
      return true;
    };
    try {
      await visit();
    } finally {
      server.options.hijack = undefined;
    }
  },
});

fuzz({
  name: "smb-share-list",
  input: hostile([
    rpcAnswer(
      2,
      3,
      shareAnswer([
        ["media", 0],
        ["IPC$", 0x80000003],
      ]),
    ),
  ]),
  errors,
  run(input) {
    readShares(input);
  },
});

const challenge = Buffer.concat([
  Buffer.from("NTLMSSP\0", "latin1"),
  Buffer.from(
    "0200000008000800380000003582" +
      "8ae20123456789abcdef0000000000000000180018004000000006017700" +
      "0000000f54004500530054000700080000000000000000000100080042004f0058000000" +
      "0000",
    "hex",
  ),
]);

fuzz({
  name: "smb-ntlm",
  input: hostile([challenge]),
  errors,
  run(input) {
    authenticateToken(login, Buffer.alloc(40), input);
  },
});
