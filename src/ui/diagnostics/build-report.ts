/**
 * Collects every part of a diagnostics report and writes it as one Markdown
 * file. Collecting and writing are separate, so changing masking or a part
 * does not ask the server again.
 */
import { APP_VERSION } from "@/lib/app-version";
import { isElectron } from "@/lib/electron";
import { desktopUpdates, type DesktopUpdateState } from "@/lib/desktop-updates";
import { describeEnvironment } from "@/lib/issue-url";
import {
  getRequestInfo,
  getServerPart,
  type RequestInfoResponse,
  type ServerLogLine,
  type ServerPart,
} from "./diagnostics-api";
import { domOutline } from "./dom-outline";
import { Masker, noMask, type ReportMasker } from "./mask";
import { redactText } from "./redact";
import { describeFrontends, describePage } from "./page-info";
import { runProbes, type ProbeResult } from "./probes";
import { findProblems, type Finding } from "./rules";
import { captureSnapshot, type CaptureSnapshot } from "./store";
import { desktopBridge } from "@/lib/desktop-bridge";

export const REPORT_PARTS = [
  "server",
  "plugins",
  "sections",
  "logs",
  "request",
  "probes",
  "errors",
  "console",
  "network",
  "page",
  "dom",
  "desktop",
] as const;

export type ReportPart = (typeof REPORT_PARTS)[number];

/** Parts only an admin can get. */
export const ADMIN_PARTS: ReadonlySet<ReportPart> = new Set([
  "server",
  "sections",
  "logs",
]);

export interface ReportOptions {
  parts: Record<ReportPart, boolean>;
  mask: boolean;
  domText: boolean;
  /** Only warnings and errors from the server log. */
  logsWarnOnly: boolean;
  focusPluginId?: string;
  description?: string;
}

export function defaultReportOptions(focusPluginId?: string): ReportOptions {
  return {
    parts: Object.fromEntries(REPORT_PARTS.map((p) => [p, true])) as Record<
      ReportPart,
      boolean
    >,
    mask: true,
    domText: false,
    logsWarnOnly: false,
    focusPluginId,
    description: "",
  };
}

export interface ReportContext {
  isAdmin: boolean;
  signedIn: boolean;
  username?: string | null;
  hosts?: Array<{ name?: string; ip?: string; username?: string }>;
}

export interface ReportData {
  madeAt: string;
  version: string | null;
  environment: string;
  context: ReportContext;
  request: RequestInfoResponse | null;
  requestError?: string;
  server: ServerPart | null;
  serverError?: string;
  probes: ProbeResult[];
  capture: CaptureSnapshot;
  page: Record<string, unknown>;
  frontends: Array<Record<string, unknown>>;
  dom: string;
  domWithText: string;
  /** Desktop app only: the updater and the app's own log. */
  desktop?: DesktopPart | null;
}

interface DesktopPart {
  updater: DesktopUpdateState | null;
  log: string[];
}

async function collectDesktop(): Promise<DesktopPart | null> {
  if (!isElectron()) return null;
  const bridge = desktopBridge();
  const [updater, log] = await Promise.all([
    desktopUpdates()
      ?.getState()
      .catch(() => null) ?? Promise.resolve(null),
    typeof bridge?.getDesktopLog === "function"
      ? bridge.getDesktopLog().catch(() => [] as string[])
      : Promise.resolve([] as string[]),
  ]);
  return { updater, log: Array.isArray(log) ? log : [] };
}

function message(error: unknown): string {
  const status = (error as { response?: { status?: number } })?.response
    ?.status;
  if (status) return `HTTP ${status}`;
  return error instanceof Error ? error.message : String(error);
}

export async function collectReport(
  context: ReportContext,
  focusPluginId?: string,
): Promise<ReportData> {
  const [request, server, probes, page, desktop] = await Promise.all([
    getRequestInfo().then(
      (value) => ({ value, error: undefined }),
      (error: unknown) => ({ value: null, error: message(error) }),
    ),
    context.isAdmin
      ? getServerPart({ logs: true, sections: true }).then(
          (value) => ({ value, error: undefined }),
          (error: unknown) => ({ value: null, error: message(error) }),
        )
      : Promise.resolve({ value: null, error: undefined }),
    runProbes(focusPluginId).catch(() => [] as ProbeResult[]),
    describePage(),
    collectDesktop().catch(() => null),
  ]);
  return {
    madeAt: new Date().toISOString(),
    version: request.value?.version ?? APP_VERSION ?? null,
    environment: describeEnvironment(),
    context,
    request: request.value,
    requestError: request.error,
    server: server.value,
    serverError: server.error,
    probes,
    capture: captureSnapshot(),
    page,
    frontends: describeFrontends(),
    dom: domOutline(document.body),
    domWithText: domOutline(document.body, { text: true }),
    desktop,
  };
}

function reportMasker(data: ReportData, mask: boolean): ReportMasker {
  if (!mask) return noMask;
  const hosts = data.context.hosts ?? [];
  return new Masker({
    serverHost: typeof location === "undefined" ? null : location.hostname,
    hosts: hosts.flatMap((h) => [h.ip ?? "", h.name ?? ""]),
    users: [data.context.username ?? "", ...hosts.map((h) => h.username ?? "")],
  });
}

const MAX_BYTES = 5 * 1024 * 1024;

function json(value: unknown): string {
  return "```json\n" + JSON.stringify(value, null, 2) + "\n```";
}

function block(text: string, lang = "text"): string {
  return "```" + lang + "\n" + text.replace(/```/g, "'''") + "\n```";
}

function logLines(lines: ServerLogLine[]): string {
  return lines
    .map(
      (line) => `${line.at} ${line.level.toUpperCase().padEnd(7)} ${line.text}`,
    )
    .join("\n");
}

interface BuiltReport {
  text: string;
  findings: Finding[];
  bytes: number;
  cut: boolean;
}

function headLines(
  data: ReportData,
  options: ReportOptions,
  findings: Finding[],
): string[] {
  const focus = options.focusPluginId;
  const head: string[] = [
    "# Termix diagnostics report",
    "",
    `Made ${data.madeAt} | Termix ${data.version ?? "unknown"} | ${data.environment}`,
    "",
    `Signed in: ${data.context.signedIn ? "yes" : "no"} | Admin: ${data.context.isAdmin ? "yes" : "no"} | Names and addresses: ${options.mask ? "masked" : "shown"}${focus ? ` | Focus plugin: ${focus}` : ""}`,
    "",
    "Secrets (passwords, keys, tokens, cookies) are always removed. Server parts need an admin.",
  ];
  if (options.description?.trim()) {
    head.push("", "## What happened", "", options.description.trim());
  }
  head.push(
    "",
    "## Detected problems",
    "",
    ...findings.map((f) => `- [${f.level}] ${f.text}`),
  );
  return head;
}

type Section = [title: string, content: string];

function serverSections(data: ReportData, options: ReportOptions): Section[] {
  const out: Section[] = [];
  const on = (part: ReportPart) => options.parts[part];
  const focus = options.focusPluginId;
  if (on("server")) {
    if (data.server) out.push(["Server", json(data.server.server)]);
    else if (data.serverError) {
      out.push(["Server", `Could not be read: ${data.serverError}`]);
    }
  }
  if (on("plugins")) {
    if (data.server) {
      const { plugins, skipped } = data.server.plugins;
      out.push(["Plugins on the server", json({ plugins, skipped })]);
    }
    out.push(["Plugins in the browser", json(data.frontends)]);
  }
  if (on("sections") && data.server?.sections.length) {
    const parts = data.server.sections
      .filter((s) => !focus || s.pluginId === focus)
      .map(
        (s) =>
          `### ${s.title} (${s.pluginId})\n\n${s.error ? `Error: ${s.error}` : json(s.data)}`,
      );
    if (parts.length) out.push(["Plugin sections", parts.join("\n\n")]);
  }
  return out;
}

function probeLine(p: ProbeResult): string {
  const status = String(p.status ?? (p.redirected ? "redirect" : "-"));
  const extra = [
    p.cookies ? "" : " no-cookies",
    p.gotHtml ? " got-html" : "",
    p.server ? ` server=${p.server}` : "",
    p.via ? ` via=${p.via}` : "",
    p.error ? ` error=${p.error}` : "",
  ].join("");
  return `${p.ok ? "ok  " : "FAIL"} ${p.name.padEnd(36)} ${status.padEnd(8)} ${String(p.contentType ?? "-").padEnd(34)} ${p.ms}ms${extra}`;
}

function requestSections(data: ReportData, options: ReportOptions): Section[] {
  const out: Section[] = [];
  if (options.parts.request) {
    out.push([
      "Request as the server saw it",
      data.request
        ? json(data.request)
        : `Could not be read: ${data.requestError ?? "unknown"}`,
    ]);
  }
  if (options.parts.probes && data.probes.length) {
    out.push(["Probes", block(data.probes.map(probeLine).join("\n"))]);
  }
  return out;
}

function errorLine(e: CaptureSnapshot["errors"][number]): string {
  const where = e.where ? ` at ${e.where}` : "";
  const blocked = e.blocked ? ` blocked=${e.blocked}` : "";
  const stack = e.stack
    ? `\n  ${e.stack.split("\n").slice(0, 8).join("\n  ")}`
    : "";
  return `${e.at} ${e.kind} [${e.source}] ${e.message}${where}${blocked}${stack}`;
}

function networkLine(n: CaptureSnapshot["network"][number]): string {
  const extra = [
    n.contentType ? ` (${n.contentType})` : "",
    n.finalUrl ? ` -> ${n.finalUrl}` : "",
    n.source !== "page" ? ` [${n.source}]` : "",
    n.error ? ` error=${n.error}` : "",
  ].join("");
  return `${n.at} ${n.via.padEnd(5)} ${n.method.padEnd(6)} ${String(n.status ?? "-").padEnd(4)} ${String(n.ms ?? "-").padStart(5)}ms ${n.url}${extra}`;
}

function socketLine(s: CaptureSnapshot["sockets"][number]): string {
  const extra = [
    s.code !== undefined ? ` code=${s.code}` : "",
    s.reason ? ` reason=${s.reason}` : "",
    s.afterMs !== undefined ? ` after=${s.afterMs}ms` : "",
  ].join("");
  return `${s.at} ${s.event.padEnd(5)} ${s.url}${extra}`;
}

function browserSections(data: ReportData, options: ReportOptions): Section[] {
  const out: Section[] = [];
  const on = (part: ReportPart) => options.parts[part];
  const { errors, network, sockets, dropped } = data.capture;
  if (on("errors")) {
    out.push([
      `Browser errors (${errors.length})`,
      errors.length ? block(errors.map(errorLine).join("\n")) : "None.",
    ]);
  }
  if (on("network")) {
    out.push([
      `Network (${network.length}, dropped ${dropped.network})`,
      block(network.map(networkLine).join("\n") || "None."),
    ]);
    if (sockets.length) {
      out.push(["WebSockets", block(sockets.map(socketLine).join("\n"))]);
    }
  }
  if (on("page")) out.push(["Page", json(data.page)]);
  if (on("desktop") && data.desktop) {
    out.push(["Desktop app updates", json(data.desktop.updater)]);
  }
  if (on("dom")) {
    out.push([
      "Page layout",
      block(options.domText ? data.domWithText : data.dom),
    ]);
  }
  return out;
}

interface LongPart {
  title: string;
  lines: string[];
}

function serverLogParts(data: ReportData, options: ReportOptions): LongPart[] {
  const logs = data.server?.logs;
  if (!options.parts.logs || !logs) return [];
  const focus = options.focusPluginId;
  const keep = (line: ServerLogLine) =>
    (!options.logsWarnOnly ||
      line.level === "warn" ||
      line.level === "error") &&
    (!focus || !line.pluginId || line.pluginId === focus);
  const lines = (list: ServerLogLine[]) =>
    logLines(list.filter(keep)).split("\n");
  const dropped = logs.droppedBefore
    ? ` (older lines before ${logs.droppedBefore} were dropped)`
    : "";
  return [
    { title: "Server log since start", lines: lines(logs.boot) },
    { title: `Server log, recent${dropped}`, lines: lines(logs.recent) },
  ];
}

function longParts(data: ReportData, options: ReportOptions): LongPart[] {
  const out: LongPart[] = [];
  if (options.parts.desktop && data.desktop?.log.length) {
    out.push({
      title: "Desktop app log",
      lines: data.desktop.log.map((line) => redactText(line)),
    });
  }
  if (options.parts.console) {
    const { console: lines, dropped } = data.capture;
    out.push({
      title: `Browser console (${lines.length}, dropped ${dropped.console})`,
      lines: lines.map(
        (c) =>
          `${c.at} ${c.level.toUpperCase().padEnd(5)} [${c.source}] ${c.text}`,
      ),
    });
  }
  return [...out, ...serverLogParts(data, options)];
}

export function buildReport(
  data: ReportData,
  options: ReportOptions,
): BuiltReport {
  const m = reportMasker(data, options.mask);
  const findings = findProblems({
    request: data.request,
    server: data.server,
    probes: data.probes,
    capture: data.capture,
    frontends: data.frontends,
    pageOrigin: window.location.origin,
  });

  const body = [
    ...serverSections(data, options),
    ...requestSections(data, options),
    ...browserSections(data, options),
  ].flatMap(([title, content]) => ["", `## ${title}`, "", content]);

  // Long lists go last, so a cut never loses the parts above.
  const fixed = m.text(
    [...headLines(data, options, findings), ...body].join("\n"),
  );
  let budget = MAX_BYTES - fixed.length - 2000;
  let cut = false;
  const tails = longParts(data, options).map((part) => {
    let text = m.text(part.lines.join("\n"));
    if (text.length > budget) {
      cut = true;
      text = `...(older lines cut to fit 5 MB)\n${text.slice(text.length - Math.max(0, budget))}`;
    }
    budget -= text.length;
    return `\n## ${part.title}\n\n${block(text || "None.")}`;
  });

  const text = `${fixed}\n${tails.join("\n")}\n`;
  return {
    text,
    findings: findings.map((f) => ({ ...f, text: m.text(f.text) })),
    bytes: new Blob([text]).size,
    cut,
  };
}

/** A short version for the GitHub issue body, which has a size limit. */
export function issueSummary(report: BuiltReport, data: ReportData): string {
  return [
    `Termix ${data.version ?? "unknown"} | ${data.environment}`,
    "",
    "Detected problems:",
    ...report.findings.map((f) => `- [${f.level}] ${f.text}`),
    "",
    "The full diagnostics report is attached.",
  ].join("\n");
}

export function reportFileName(madeAt: string): string {
  const stamp = madeAt.replace(/[:]/g, "-").replace(/\..+$/, "");
  return `termix-report-${stamp}.md`;
}
