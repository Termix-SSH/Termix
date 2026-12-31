import {
  isWindowsSftpPath,
  sftpPathToLocalPath,
} from "../shared/sftp-paths.js";
import ssh2Pkg, {
  type GetStreamCallback,
  type IdentityCallback,
  type ParsedKey,
  type SignCallback,
  type SigningRequestOptions,
} from "ssh2";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";

const { AgentProtocol, BaseAgent } = ssh2Pkg;

/**
 * The line typed into a new shell to start in a folder, or null when the path
 * cannot be typed safely. The path may come from a remote file listing, so it
 * must never be expanded by the shell.
 */
export function cdCommandFor(initialPath: string): string | null {
  // A control character would end the typed line early.
  if (!initialPath.trim() || /[\u0000-\u001f\u007f]/.test(initialPath)) {
    return null;
  }
  if (isWindowsSftpPath(initialPath)) {
    const winPath = sftpPathToLocalPath(initialPath);
    // cmd.exe and PowerShell share no way to quote $, backticks or %, so
    // such a path is not typed at all.
    if (/["$`%\u2018-\u201f]/.test(winPath)) return null;
    return `cd "${winPath}"\r`;
  }
  return `cd '${escapeSingleQuoted(initialPath)}'\r`;
}

const ROUTE_FIELDS = [
  "jumpHosts",
  "useSocks5",
  "socks5Host",
  "socks5Port",
  "socks5Username",
  "socks5Password",
  "socks5ProxyChain",
  "sshOptions",
  "portKnockSequence",
] as const;

/** A saved host is always reached the way it is saved, whatever was sent. */
export function takeSavedRoute(sent: object, saved: object): void {
  const to = sent as Record<string, unknown>;
  const from = saved as Record<string, unknown>;
  for (const field of ROUTE_FIELDS) to[field] = from[field] ?? undefined;
}

/** An in-memory SSH agent holding one key, for agent forwarding. */
export class MemoryAgent extends BaseAgent {
  private key: ParsedKey;

  constructor(key: ParsedKey) {
    super();
    this.key = key;
  }

  getIdentities(cb: IdentityCallback<ParsedKey>): void {
    cb(null, [this.key]);
  }

  override getStream(cb: GetStreamCallback): void {
    const protocol = new AgentProtocol(false);

    protocol.on("identities", (request) => {
      protocol.getIdentitiesReply(request, [this.key]);
    });

    protocol.on("sign", (request, publicKey, data, options) => {
      this.sign(publicKey, data, options, (error, signature) => {
        if (error || !signature) return protocol.failureReply(request);
        protocol.signReply(request, signature);
      });
    });

    cb(null, protocol);
  }

  sign(
    _pubKey: ParsedKey | Buffer | string,
    data: Buffer,
    optionsOrCb: SigningRequestOptions | SignCallback,
    cb?: SignCallback,
  ): void {
    const callback = typeof optionsOrCb === "function" ? optionsOrCb : cb!;
    const options = typeof optionsOrCb === "function" ? {} : optionsOrCb;
    try {
      const algo =
        options.hash === "sha256"
          ? "rsa-sha2-256"
          : options.hash === "sha512"
            ? "rsa-sha2-512"
            : undefined;
      const signature = this.key.sign(data, algo);
      callback(null, signature);
    } catch (err) {
      callback(err instanceof Error ? err : new Error(String(err)));
    }
  }
}

/**
 * What the auth provider wants after the server refused auth. A provider in
 * a plugin process answers with a Promise; a throwing one means nothing.
 */
export async function authFollowUp<T>(
  onAuthFailed: ((context: never) => T | Promise<T>) | undefined,
  context: unknown,
): Promise<T | undefined> {
  if (!onAuthFailed) return undefined;
  try {
    return await onAuthFailed(context as never);
  } catch {
    return undefined;
  }
}
