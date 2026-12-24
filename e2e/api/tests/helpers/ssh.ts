// A login of our own on the test host, to make fixtures and to look at what a
// call really did there.
import net from "node:net";
import { Client } from "ssh2";
import { target } from "./env.ts";

let connection: Promise<Client> | null = null;

function connect(): Promise<Client> {
  connection ??= new Promise((resolve, reject) => {
    const client = new Client();
    client
      .on("ready", () => resolve(client))
      .on("error", reject)
      .on("keyboard-interactive", (_n, _i, _l, _p, finish) =>
        finish([target.password]),
      )
      .connect({
        host: target.host,
        port: target.port,
        username: target.user,
        password: target.password,
        tryKeyboard: true,
        readyTimeout: 30_000,
      });
  });
  return connection;
}

/** Runs a command on the test host and gives its output. */
export async function onHost(command: string): Promise<string> {
  const client = await connect();
  return new Promise((resolve, reject) => {
    client.exec(command, (error, stream) => {
      if (error) return reject(error);
      let out = "";
      let err = "";
      stream.on("data", (chunk: Buffer) => (out += chunk));
      stream.stderr.on("data", (chunk: Buffer) => (err += chunk));
      stream.on("close", (code: number) =>
        code === 0
          ? resolve(out.trim())
          : reject(new Error(`${command} exited ${code}: ${err}`)),
      );
    });
  });
}

export async function closeHost(): Promise<void> {
  const open = connection;
  connection = null;
  (await open?.catch(() => null))?.end();
}

/** The first thing a local port says, which an SSH server does by itself. */
export function greeting(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.setTimeout(15_000, () => socket.destroy(new Error("no greeting")));
    socket.once("data", (data) => {
      resolve(String(data));
      socket.destroy();
    });
    socket.once("error", reject);
  });
}
