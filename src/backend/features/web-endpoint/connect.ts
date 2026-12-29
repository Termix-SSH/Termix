import http from "node:http";
import https from "node:https";
import net, { BlockList } from "node:net";
import tls, { type TLSSocket } from "node:tls";
import { resolveTarget, TargetRefusedError } from "../../hosts/net-guard.js";

/** Where a page is dialed: a tunnel's listener, or the host itself. */
export interface Dial {
  host: string;
  port: number;
}

export interface PeerCertificate {
  fingerprint: string;
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  /** False when a browser would warn about it. */
  trusted: boolean;
}

const CONNECT_TIMEOUT_MS = 20_000;
/** Kept connections close before the tunnel under them does. */
const KEEP_MS = 30_000;

function tlsOptions(dial: Dial, name: string): tls.ConnectionOptions {
  const bare = name.replace(/^\[|\]$/g, "");
  return {
    ...dial,
    ALPNProtocols: ["http/1.1"],
    ...(net.isIP(bare) ? {} : { servername: bare }),
    // Judged below: a trusted certificate or the one the person accepted.
    rejectUnauthorized: false,
    checkServerIdentity: (_dialed, certificate) =>
      tls.checkServerIdentity(bare, certificate),
  };
}

/** Connects over TLS and takes only a trusted or the accepted certificate. */
function dialSecure(
  dial: Dial,
  name: string,
  accepted: string | null,
  done: (error: Error | null, socket?: TLSSocket) => void,
): TLSSocket {
  const socket = tls.connect(tlsOptions(dial, name));
  const failed = (error: Error) => done(error);
  socket.once("error", failed);
  socket.once("secureConnect", () => {
    const { fingerprint256 } = socket.getPeerX509Certificate() ?? {};
    if (!socket.authorized && (!accepted || accepted !== fingerprint256)) {
      socket.destroy(new Error("The certificate is not the accepted one"));
      return;
    }
    socket.off("error", failed);
    done(null, socket);
  });
  return socket;
}

type Connected = (error: Error | null, socket?: net.Socket) => void;

/**
 * Sends every request of one page to where it is dialed, whatever host the
 * request names. dial() is asked each time, since a tunnel can come back on
 * another port.
 */
export function createPageAgent(options: {
  secure: boolean;
  dial: () => Dial;
  /** The name the certificate should have. */
  name: string;
  accepted: string | null;
}): http.Agent {
  const settings = { keepAlive: true, maxSockets: 24, timeout: KEEP_MS };
  const agent = options.secure
    ? new https.Agent(settings)
    : new http.Agent(settings);
  const connect = (_options: unknown, done: Connected) => {
    if (!options.secure) return net.connect(options.dial());
    dialSecure(options.dial(), options.name, options.accepted, done);
    return undefined;
  };
  (agent as unknown as { createConnection: typeof connect }).createConnection =
    connect;
  return agent;
}

const nameOf = (value: string | string[] | undefined): string =>
  Array.isArray(value) ? value.join(", ") : (value ?? "");

/** The certificate a page answers with. Only the handshake, no request. */
export function peerCertificate(
  dial: Dial,
  name: string,
  timeoutMs = CONNECT_TIMEOUT_MS,
): Promise<PeerCertificate> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(tlsOptions(dial, name));
    // Not the socket's idle timeout, which a slow handshake never reaches.
    const timer = setTimeout(
      () => socket.destroy(new Error("timed out")),
      timeoutMs,
    );
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once("secureConnect", () => {
      clearTimeout(timer);
      const certificate = socket.getPeerCertificate();
      resolve({
        fingerprint: certificate.fingerprint256,
        subject: nameOf(certificate.subject?.CN),
        issuer: nameOf(certificate.issuer?.CN),
        validFrom: certificate.valid_from ?? "",
        validTo: certificate.valid_to ?? "",
        trusted: socket.authorized,
      });
      socket.destroy();
    });
  });
}

/** Never a device's page: this machine, link-local, cloud metadata. */
const REFUSED = new BlockList();
REFUSED.addSubnet("0.0.0.0", 8, "ipv4");
REFUSED.addSubnet("127.0.0.0", 8, "ipv4");
REFUSED.addSubnet("169.254.0.0", 16, "ipv4");
REFUSED.addSubnet("224.0.0.0", 3, "ipv4");
REFUSED.addAddress("100.100.100.200", "ipv4");
// Also the forms that carry an IPv4 address.
REFUSED.addSubnet("::", 96, "ipv6");
REFUSED.addSubnet("64:ff9b::", 96, "ipv6");
REFUSED.addSubnet("fe80::", 10, "ipv6");
REFUSED.addSubnet("ff00::", 8, "ipv6");
REFUSED.addAddress("fd00:ec2::254", "ipv6");

export function isRefusedServerTarget(address: string): boolean {
  const family = net.isIP(address);
  if (!family) return true;
  return REFUSED.check(address, family === 4 ? "ipv4" : "ipv6");
}

/**
 * The address this server connects to for a host without SSH, looked up once.
 * Private ones are the point here, and an admin allowed them.
 */
export async function serverDial(host: string, port: number): Promise<Dial> {
  const { address } = await resolveTarget(host, { allowPrivateHosts: [host] });
  if (isRefusedServerTarget(address)) throw new TargetRefusedError();
  return { host: address, port };
}
