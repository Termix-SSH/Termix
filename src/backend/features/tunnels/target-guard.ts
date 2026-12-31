import { lookup } from "node:dns";
import { BlockList, isIP, type LookupFunction, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { isRefusedAddress } from "../../hosts/typed-address.js";
import { isEmbeddedBackend } from "../../http/embedded-host.js";
import { isMetadataAddress } from "../../network/safe-outbound-fetch.js";
import { PermissionManager } from "../../rbac/permission-manager.js";

/** Which addresses a tunnel ending on this server must not reach. */
export interface TargetRule {
  refuses: (address: string) => boolean;
  message: string;
}

/** Whether an address leads back to this server. */
function isOwnAddress(address: string): boolean {
  if (isRefusedAddress(address)) return true;
  const own = new BlockList();
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (!entry) continue;
    const family = entry.family === "IPv6" ? "ipv6" : "ipv4";
    own.addAddress(entry.address.split("%")[0], family);
  }
  return own.check(address, isIP(address) === 4 ? "ipv4" : "ipv6");
}

/**
 * Only an admin may end a tunnel on the server itself, which trusts what comes
 * from its own addresses. The desktop app's server is the person's computer.
 */
export async function targetRule(userId: string): Promise<TargetRule> {
  if (
    isEmbeddedBackend() ||
    (await PermissionManager.getInstance().isAdmin(userId))
  ) {
    return {
      refuses: isMetadataAddress,
      message: "A tunnel can't end at that address",
    };
  }
  return {
    refuses: isOwnAddress,
    message: "Only an admin can end a tunnel on the Termix server itself",
  };
}

function refusal(rule: TargetRule): Error {
  return Object.assign(new Error(rule.message), { code: "target-refused" });
}

function addressesOf(host: string): Promise<string[]> {
  if (isIP(host)) return Promise.resolve([host]);
  return new Promise((resolve) =>
    lookup(host, { all: true }, (error, answers) =>
      resolve(error ? [] : answers.map(({ address }) => address)),
    ),
  );
}

/** Says no before anything is bound, when the address is already known. */
export async function assertTarget(
  host: string,
  rule: TargetRule,
): Promise<void> {
  // A name that does not resolve yet is checked when it is dialed.
  const addresses = await addressesOf(host);
  if (addresses.length && addresses.every(rule.refuses)) throw refusal(rule);
}

/**
 * The address to dial for a host, so a second lookup can't answer differently.
 * Null when the rule refuses it, undefined when the name does not resolve.
 */
export async function allowedAddress(
  host: string,
  rule: TargetRule,
): Promise<string | null | undefined> {
  const addresses = await addressesOf(host);
  if (addresses.length === 0) return undefined;
  return addresses.find((address) => !rule.refuses(address)) ?? null;
}

/** Connects a socket, to nothing the rule refuses. */
export function dialAllowed(
  socket: Socket,
  port: number,
  host: string,
  rule: TargetRule,
  done: () => void,
): void {
  if (isIP(host) && rule.refuses(host)) {
    socket.destroy(refusal(rule));
    return;
  }
  // A name is checked by what it resolves to when it is dialed.
  const guarded: LookupFunction = (name, options, callback) =>
    lookup(name, { ...options, all: true }, (error, answers) => {
      const allowed = (answers ?? []).filter(
        ({ address }) => !rule.refuses(address),
      );
      if (error || allowed.length === 0) {
        callback(error ?? refusal(rule), "", 0);
      } else if (options.all) {
        callback(null, allowed);
      } else {
        callback(null, allowed[0].address, allowed[0].family);
      }
    });
  socket.connect({ port, host, lookup: guarded }, done);
}
