/**
 * Opens one port and says what answers. SSH and VNC greet first. A silent port
 * gets the first RDP message, and an RDP server confirms it.
 */

import type { Duplex } from "node:stream";
import type { ScanPort, ScanProtocol } from "../../../types/host-scan.js";

/** How long a server has to greet, and to answer the RDP request. */
const GREETING_MS = 2000;
const BANNER_LENGTH = 120;

/** X.224 connection request asking for TLS, CredSSP or plain RDP security. */
const RDP_REQUEST = Buffer.from(
  "030000130ee000000000000100080003000000",
  "hex",
);

function readFirst(
  stream: Duplex,
  until: (data: Buffer) => boolean,
  ms: number,
): Promise<Buffer> {
  return new Promise((resolve) => {
    let data = Buffer.alloc(0);
    const finish = () => {
      clearTimeout(timer);
      stream.off("data", read);
      stream.off("end", finish);
      stream.off("close", finish);
      resolve(data);
    };
    const read = (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]).subarray(0, 4096);
      if (until(data) || data.length >= 4096) finish();
    };
    const timer = setTimeout(finish, ms);
    stream.on("data", read);
    stream.on("end", finish);
    stream.on("close", finish);
  });
}

const clean = (text: string) =>
  text
    .replace(/[^\x20-\x7e]/g, "")
    .trim()
    .slice(0, BANNER_LENGTH);

function greeting(data: Buffer): Omit<ScanPort, "port"> | null {
  // An SSH server may send other lines before its version line.
  const lines = data.toString("latin1").split("\n");
  const found = lines.find(
    (line) => line.startsWith("SSH-") || /^RFB \d{3}\.\d{3}/.test(line),
  );
  if (!found) return null;
  const protocol: ScanProtocol = found.startsWith("SSH-") ? "ssh" : "vnc";
  return { protocol, banner: clean(found) };
}

const isRdpConfirm = (data: Buffer) =>
  data.length >= 7 && data[0] === 3 && data[1] === 0 && data[5] === 0xd0;

/** Reads an open stream and closes it. */
export async function identify(
  stream: Duplex,
  port: number,
  ms = GREETING_MS,
): Promise<ScanPort> {
  stream.on("error", () => {});
  try {
    let data: Buffer = Buffer.alloc(0);
    // An RDP server never speaks first, so its own port skips the wait.
    if (port !== 3389) {
      data = await readFirst(
        stream,
        (read) => greeting(read) !== null && read.includes(0x0a),
        ms,
      );
      const found = greeting(data);
      if (found) return { port, ...found };
    }
    if (!data.length && !stream.destroyed && stream.writable) {
      stream.write(RDP_REQUEST);
      data = await readFirst(stream, (read) => read.length >= 7, ms);
      if (isRdpConfirm(data)) return { port, protocol: "rdp", banner: null };
    }
    const line = clean(data.toString("latin1").split("\n")[0]);
    return { port, protocol: null, banner: line || null };
  } finally {
    stream.destroy();
  }
}
