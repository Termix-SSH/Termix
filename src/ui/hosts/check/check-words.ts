import type { TFunction } from "i18next";
import type { StatusTone } from "@/components/status-tone";
import type {
  CheckProtocol,
  CheckResult,
  CheckTarget,
  CheckVerdict,
  NameResult,
  PathResult,
  PingResult,
  PortResult,
} from "../../../types/host-check";

/** One result as the dialog shows it and the copied text says it. */
export interface CheckRow {
  key: string;
  target: CheckTarget;
  tone: StatusTone;
  label: string;
  text: string;
  /** The stops of a path, one per line. */
  hops?: string[];
}

const SERVICES: Record<Exclude<CheckProtocol, "proxy">, string> = {
  ssh: "SSH",
  rdp: "RDP",
  vnc: "VNC",
  ard: "VNC",
  telnet: "Telnet",
};

const service = (t: TFunction, protocol: CheckProtocol) =>
  protocol === "proxy" ? t("connectionCheck.proxy") : SERVICES[protocol];

function nameRow(t: TFunction, result: NameResult): [StatusTone, string] {
  const { state } = result;
  const addresses = result.addresses.join(", ");
  const hidden = result.name === null ? "Hidden" : "";
  const text = t(`connectionCheck.name.${state}${hidden}`, {
    name: result.name,
    addresses,
  });
  return [state === "found" || state === "address" ? "ok" : "bad", text];
}

function answerText(t: TFunction, { answer }: PortResult): string | undefined {
  if (!answer) return undefined;
  if (answer.silent) return t("connectionCheck.answer.silent");
  const what = answer.protocol
    ? SERVICES[answer.protocol]
    : t(`connectionCheck.answer.${answer.web ? "web" : "other"}`);
  return t(
    answer.banner
      ? "connectionCheck.answer.banner"
      : "connectionCheck.answer.plain",
    { what, banner: answer.banner },
  );
}

function portRow(
  t: TFunction,
  result: PortResult,
  fits: boolean,
): [StatusTone, string] {
  const text = t(`connectionCheck.port.${result.state}`);
  if (result.state !== "open") return ["bad", text];
  const tries = result.tries
    .map((ms) =>
      ms === null
        ? t("connectionCheck.noTry")
        : t("connectionCheck.ms", { ms }),
    )
    .join(", ");
  const steady = !result.tries.includes(null);
  return [
    fits && steady ? "ok" : "warn",
    [`${text} (${tries})`, answerText(t, result)].filter(Boolean).join(". "),
  ];
}

function pingRow(t: TFunction, result: PingResult): [StatusTone, string] {
  if (result.state !== "reply") {
    return ["idle", t(`connectionCheck.ping.${result.state}`)];
  }
  return [
    "ok",
    result.ms === null
      ? t("connectionCheck.ping.replyPlain")
      : t("connectionCheck.ping.reply", { ms: result.ms }),
  ];
}

function pathRow(
  t: TFunction,
  result: PathResult,
  running: boolean,
): [StatusTone, string] {
  if (running) return ["info", t("connectionCheck.path.running")];
  return [
    result.state === "reached" ? "ok" : "idle",
    t(`connectionCheck.path.${result.state}`, { count: result.hops.length }),
  ];
}

export function checkRows(
  t: TFunction,
  results: CheckResult[],
  verdict: CheckVerdict | null,
  tracing: boolean,
): CheckRow[] {
  return results.map((result) => {
    const { kind, target } = result;
    const row = (label: string, [tone, text]: [StatusTone, string]) => ({
      key: `${target}-${kind}-${label}`,
      target,
      tone,
      label,
      text,
    });
    if (kind === "name") {
      return row(t("connectionCheck.label.name"), nameRow(t, result));
    }
    if (kind === "ping") {
      return row(t("connectionCheck.label.ping"), pingRow(t, result));
    }
    if (kind === "path") {
      return {
        ...row(t("connectionCheck.label.path"), pathRow(t, result, tracing)),
        hops: result.hops.map((hop) => hop ?? t("connectionCheck.path.quiet")),
      };
    }
    const blamed =
      verdict?.target === target &&
      verdict.port === result.port &&
      verdict.protocol === result.protocol;
    return row(
      t("connectionCheck.label.port", {
        service: service(t, result.protocol),
        port: result.port,
      }),
      portRow(t, result, !blamed),
    );
  });
}

export function verdictText(t: TFunction, verdict: CheckVerdict): string {
  const { code, target, port, protocol, found } = verdict;
  return t(`connectionCheck.verdict.${code}`, {
    who: t(`connectionCheck.who.${target}`),
    port,
    service: protocol ? service(t, protocol) : "",
    found:
      found === "web" || found === "other"
        ? t(`connectionCheck.answer.${found}`)
        : found && SERVICES[found],
  });
}

/** Plain text for a support message. */
export function checkText(
  t: TFunction,
  title: string,
  place: string,
  rows: CheckRow[],
  end: string[],
): string {
  const lines = [title, place, ""];
  const many = new Set(rows.map((row) => row.target)).size > 1;
  let target: CheckTarget | null = null;
  for (const row of rows) {
    if (many && row.target !== target) {
      target = row.target;
      lines.push(t(`connectionCheck.target.${target}`));
    }
    lines.push(`${row.label}: ${row.text}`);
    row.hops?.forEach((hop, index) => lines.push(`  ${index + 1}. ${hop}`));
  }
  return [...lines, "", ...end].join("\n").trim();
}
