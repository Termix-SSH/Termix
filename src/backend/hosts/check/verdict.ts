/** The one sentence a check ends with: the most likely cause. */

import type {
  CheckResult,
  CheckTarget,
  CheckVerdict,
  PortResult,
} from "../../../types/host-check.js";

const SPEAKS = { ssh: "ssh", rdp: "rdp", vnc: "vnc", ard: "vnc" } as const;

/** What is wrong with what an open port said, null when it fits. */
function misfit(port: PortResult): Pick<CheckVerdict, "code" | "found"> | null {
  const { answer, protocol } = port;
  if (!answer || protocol === "proxy") return null;
  const found = answer.protocol ?? (answer.web ? "web" : "other");
  if (protocol === "telnet") {
    // A telnet server may say anything, or wait for a key.
    return found === "other" ? null : { code: "wrongService", found };
  }
  if (answer.silent) return { code: "silent" };
  return found === SPEAKS[protocol] ? null : { code: "wrongService", found };
}

function portCause(
  port: PortResult,
  alive: boolean,
  knock: boolean,
): Pick<CheckVerdict, "code" | "found"> | null {
  if (port.state === "open") {
    return (
      misfit(port) ?? (port.tries.includes(null) ? { code: "flaky" } : null)
    );
  }
  if (knock && port.target === "host" && port.protocol === "ssh") {
    return { code: "knock" };
  }
  switch (port.state) {
    case "nameUnknown":
      return { code: "nameUnknown" };
    case "forwardingRefused":
      return { code: "jumpForwarding" };
    case "noAnswer":
      return { code: alive ? "filtered" : "off" };
    default:
      return { code: port.state };
  }
}

function causeAt(
  target: CheckTarget,
  results: CheckResult[],
  knock: boolean,
): CheckVerdict | null {
  const here = results.filter((result) => result.target === target);
  for (const result of here) {
    if (result.kind !== "name") continue;
    if (result.state === "unknown") return { code: "nameUnknown", target };
    if (result.state === "noAnswer") return { code: "nameServer", target };
    if (result.state === "wrongFamily") return { code: "nameFamily", target };
  }
  const ports = here.filter((result) => result.kind === "port");
  // One port that answers, even with a no, means the machine is up.
  const alive =
    ports.some((port) => port.state === "open" || port.state === "refused") ||
    here.some((result) => result.kind === "ping" && result.state === "reply");
  for (const port of ports) {
    const cause = portCause(port, alive, knock);
    if (cause) {
      return { ...cause, target, port: port.port, protocol: port.protocol };
    }
  }
  return null;
}

export function verdictOf(
  results: CheckResult[],
  { knock, waiting }: { knock: boolean; waiting: boolean },
): CheckVerdict {
  const met = (["proxy", "jump", "host"] as const).filter((target) =>
    results.some((result) => result.target === target),
  );
  const causes = met.flatMap((target) => causeAt(target, results, knock) ?? []);
  // A port that opened twice out of three explains less than one that never did.
  const cause = causes.find((one) => one.code !== "flaky") ?? causes[0];
  if (cause) return cause;
  const last = met.at(-1) ?? "host";
  if (last === "proxy" && !waiting) {
    return { code: "proxyFine", target: "proxy" };
  }
  return waiting
    ? { code: "jumpFine", target: last }
    : { code: "fine", target: "host" };
}
