/**
 * TLS that Electron's BoringSSL can't do, done by the Node the desktop app
 * ships for plugins: TLS without a certificate (TLSNone, TLSVnc and TLSPlain),
 * which TigerVNC offers by default, and the certificates Windows makes for RDP.
 */
import { spawn } from "node:child_process";
import type net from "node:net";
import type { Duplex, Readable } from "node:stream";
import tls from "node:tls";

/** The program that does the TLS when this process can't. */
export const TLS_NODE_SETTING = "termix-tls-node";

const ANONYMOUS = {
  rejectUnauthorized: false,
  ciphers: "aNULL:ADH:@SECLEVEL=0",
  maxVersion: "TLSv1.2",
} as const;

/** What a server showed, as a TLSSocket says it. */
export interface PeerCertificate {
  raw: Buffer;
  authorized: boolean;
  authorizationError: string;
}

/** Node's OpenSSL does it, though tls.getCiphers() never lists it. */
export function hasAnonymousTls(
  electron = "electron" in process.versions,
): boolean {
  return !electron;
}

/** Runs in the other Node: what is inside on fd 3, TLS on fd 4. */
function relay(options: tls.ConnectionOptions): void {
  const { Socket } = process.getBuiltinModule("node:net");
  const { connect } = process.getBuiltinModule("node:tls");
  const end = () => process.exit(0);
  const plain = new Socket({ fd: 3 });
  const secure = connect({ ...options, socket: new Socket({ fd: 4 }) });
  secure.on("secureConnect", () => {
    const certificate = secure.getPeerX509Certificate();
    if (!certificate) return;
    const { authorized, authorizationError } = secure;
    process.stdout.write(
      JSON.stringify({
        raw: certificate.raw.toString("base64"),
        authorized,
        authorizationError: String(authorizationError ?? ""),
      }) + "\n",
    );
  });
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
function startInNode(
  node: string,
  raw: Duplex,
  options: tls.ConnectionOptions,
): { plain: net.Socket; said: Readable } {
  const { SystemRoot } = process.env;
  const child = spawn(
    node,
    ["-e", `(${relay.toString()})(${JSON.stringify(options)})`],
    {
      // Windows needs the folder for its random numbers.
      env: { SystemRoot, NODE_NO_WARNINGS: "1" },
      // A plain pipe on Windows can't be read and written at the same time.
      stdio: ["ignore", "pipe", "pipe", "overlapped", "overlapped"],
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
  return { plain, said: child.stdout as Readable };
}

/** The unencrypted side of anonymous TLS over `raw`, or null without a way. */
export function startAnonymousTls(
  raw: net.Socket,
  node: string,
  here = hasAnonymousTls(),
): net.Socket | tls.TLSSocket | null {
  if (here) return tls.connect({ socket: raw, ...ANONYMOUS });
  return node ? startInNode(node, raw, ANONYMOUS).plain : null;
}

/** TLS over `raw` in `node`. `secured` gets the certificate, before any data. */
export function startCertificateTls(
  raw: Duplex,
  node: string,
  options: tls.ConnectionOptions,
  secured: (peer: PeerCertificate) => void,
): net.Socket {
  const { plain, said } = startInNode(node, raw, options);
  let line = "";
  said.setEncoding("utf8").on("data", (text: string) => {
    line += text;
    if (!line.endsWith("\n")) return;
    const peer = JSON.parse(line) as Omit<PeerCertificate, "raw"> & {
      raw: string;
    };
    secured({ ...peer, raw: Buffer.from(peer.raw, "base64") });
  });
  return plain;
}
