/** Run by real-port.test.ts in its own process: a pty as the device. */
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { SerialPort } from "serialport";
import { createSerialConsole } from "../../../features/serial/console.js";

/** What node-pty's open() returns, which its types leave out. */
type Pair = {
  master: NodeJS.ReadWriteStream;
  slave: { destroy(): void };
  _pty: string;
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

class Socket extends EventEmitter {
  OPEN = 1;
  readyState = 1;
  sent: { type: string; data?: string }[] = [];
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {}
}

async function run() {
  // Loaded late: node-pty finds its native file next to itself.
  const pty = createRequire(import.meta.url)("node-pty");
  const pair: Pair = pty.open({});
  SerialPort.list = async () => [{ path: pair._pty }] as never;
  const quiet = () => {};
  const socket = new Socket();
  createSerialConsole({
    info: quiet,
    warn: quiet,
    error: quiet,
  } as never).handleConnection({ socket, userId: "u1" } as never);

  let device = "";
  pair.master.on("data", (chunk) => (device += String(chunk)));
  const ask = (type: string, data: unknown) =>
    socket.emit("message", JSON.stringify({ type, data }));
  ask("connect", { path: pair._pty, baudRate: 9600 });
  await pause(500);
  // It reads the same side as the port and would take half the data.
  pair.slave.destroy();
  ask("input", "show\r");
  await pause(500);
  const late: string[] = [];
  for (let n = 0; n < 4; n += 1) {
    pair.master.write(`line ${n};`);
    // One quiet wait: any other work here would hide a stuck read.
    await pause(300);
    const text = socket.sent.map((message) => message.data ?? "").join("");
    if (!text.includes(`line ${n};`)) late.push(`line ${n}`);
  }
  return { types: socket.sent[0]?.type, device, late };
}

run().then(
  (result) => {
    process.stdout.write(JSON.stringify(result), () => process.exit(0));
  },
  (error) => {
    process.stderr.write(String(error), () => process.exit(1));
  },
);
