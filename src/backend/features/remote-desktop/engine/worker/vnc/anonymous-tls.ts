/**
 * TLS without a certificate (TLSNone, TLSVnc and TLSPlain), which TigerVNC
 * offers by default. Electron's Node uses BoringSSL, which has none of its
 * ciphers, so the desktop app does this part with the Node it ships for
 * plugins.
 */
import { spawn } from "node:child_process";
import type net from "node:net";
import tls from "node:tls";

/** The program that does the TLS when this process can't. */
export const TLS_NODE_SETTING = "termix-tls-node";

const OPTIONS = {
  rejectUnauthorized: false,
  ciphers: "aNULL:ADH:@SECLEVEL=0",
  maxVersion: "TLSv1.2",
} as const;

export function hasAnonymousTls(ciphers = tls.getCiphers()): boolean {
  return ciphers.some((name) => name.startsWith("adh-"));
}

/** Runs in the other Node: what is inside on fd 3, TLS on fd 4. */
function relay(options: typeof OPTIONS): void {
  const { Socket } = process.getBuiltinModule("node:net");
  const { connect } = process.getBuiltinModule("node:tls");
  const end = () => process.exit(0);
  const plain = new Socket({ fd: 3 });
  const secure = connect({ ...options, socket: new Socket({ fd: 4 }) });
  // Whoever started this reads why, and then ends it.
  secure.on("error", (error) => process.stderr.write(error.message));
  secure.on("close", (failed) => failed || end());
  plain.on("error", end);
  plain.on("close", end);
  secure.pipe(plain);
  plain.pipe(secure);
}

/**
 * Starts the TLS in `node` and gives the unencrypted side. The handshake goes
 * on by itself, what is written before it is done waits.
 */
function startInNode(node: string, raw: net.Socket): net.Socket {
  const { SystemRoot } = process.env;
  const child = spawn(
    node,
    ["-e", `(${relay.toString()})(${JSON.stringify(OPTIONS)})`],
    {
      // Windows needs the folder for its random numbers.
      env: { SystemRoot, NODE_NO_WARNINGS: "1" },
      stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  const plain = child.stdio[3] as net.Socket;
  const encrypted = child.stdio[4] as net.Socket;
  child.stderr?.setEncoding("utf8").on("data", (text: string) => {
    plain.destroy(new Error(text.trim()));
  });
  child.on("error", (error) => plain.destroy(error));
  child.on("close", () => {
    raw.destroy();
    plain.destroy();
  });
  // It may be gone while there is still something to send.
  encrypted.on("error", () => {});
  raw.on("close", () => child.kill());
  plain.on("close", () => child.kill());
  raw.pipe(encrypted).pipe(raw);
  return plain;
}

/** The unencrypted side of anonymous TLS over `raw`, or null without a way. */
export function startAnonymousTls(
  raw: net.Socket,
  node: string,
  here = hasAnonymousTls(),
): net.Socket | tls.TLSSocket | null {
  if (here) return tls.connect({ socket: raw, ...OPTIONS });
  return node ? startInNode(node, raw) : null;
}
