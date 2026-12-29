/**
 * Warns owners before a certificate runs out: the https pages of their hosts
 * and the SSH certificates in their credentials. This server dials a page only
 * where it connects without SSH. Behind a tunnel the date is the one seen when
 * someone last opened the page, so no login runs in the background.
 */

import { createHash } from "node:crypto";
import {
  certificateStage,
  isLaterStage,
  type CertificateStage,
} from "../../../types/certificate-expiry.js";
import { certificateFacts } from "../../../types/credential-health.js";
import type { PersonTime } from "../../notify/person-time.js";
import { mapLimit } from "../../utils/limiter.js";
import { TOPIC_PROBLEM_RESOLVED } from "../shared/problems.js";
import type { FeatureContext } from "../types.js";
import type { WebEndpoint } from "./config.js";

const DIALS_AT_ONCE = 4;
/** Alerts one run sends a person on their own, the rest become one. */
export const ALERTS_PER_RUN = 5;
const MERGED_LINES = 20;
const PAGE_KEY = "seen:";
const LOGIN_KEY = "certificate:";
const CATEGORY = "web-endpoint.certificate";

/** A saved https page of a host. */
export interface WatchedPage {
  hostId: number;
  ownerId: string;
  hostName: string;
  address: string;
  hasSsh: boolean;
  endpoint: WebEndpoint;
}

export interface WatchedLogin {
  id: number;
  userId: string;
  name: string;
  certificate: string;
}

export interface SeenCertificate {
  fingerprint: string;
  validFrom: string;
  validTo: string;
}

/** The last warning, so a restart or the next run does not repeat it. */
interface Told {
  fingerprint: string;
  stage: CertificateStage;
  /** The alert is not closed yet. */
  open: boolean;
}

interface PageRecord {
  /** Address and port, so an edited page starts over. */
  target: string;
  fingerprint: string;
  validFrom: number;
  validTo: number;
  seenAt: number;
  told?: Told;
}

type HostRecord = Record<string, PageRecord>;

interface Warning {
  userId: string;
  stage: CertificateStage;
  validTo: number;
  problemKey: string;
  fingerprint: string;
  title: string;
  body: string;
  category: string;
  tab: string;
  host?: { id: number; name: string };
  sent: () => Promise<void>;
}

export interface CertificateWatchDeps {
  ctx: Pick<FeatureContext, "kv" | "events" | "notify" | "log">;
  /** Every https page, or those of the named hosts. */
  pages: (hostIds?: number[]) => Promise<WatchedPage[]>;
  logins: () => Promise<WatchedLogin[]>;
  /** The admin's switch. */
  enabled: () => Promise<boolean>;
  /** Whether this server connects to the page without SSH. */
  reachable: (page: WatchedPage) => Promise<boolean>;
  /** The TLS handshake alone. */
  dial: (page: WatchedPage) => Promise<SeenCertificate>;
  timeFor: (userId: string) => Promise<PersonTime>;
  now?: () => number;
}

const targetOf = (page: WatchedPage) => `${page.address}:${page.endpoint.port}`;
const pageKey = (hostId: number, endpointId: string) =>
  `certificate:${hostId}:${endpointId}`;

function recordOf(
  page: WatchedPage,
  seen: SeenCertificate,
  before: PageRecord | undefined,
  now: number,
): PageRecord | null {
  const validTo = Date.parse(seen.validTo);
  if (!Number.isFinite(validTo)) return null;
  return {
    target: targetOf(page),
    fingerprint: seen.fingerprint,
    validFrom: Date.parse(seen.validFrom),
    validTo,
    seenAt: now,
    ...(before?.told ? { told: before.told } : {}),
  };
}

export function createCertificateWatch(deps: CertificateWatchDeps) {
  const { ctx } = deps;
  const now = deps.now ?? Date.now;

  // A run and a page being opened must not both send the same warning.
  let queue: Promise<unknown> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  }

  const load = async (hostId: number) =>
    ((await ctx.kv.get(`${PAGE_KEY}${hostId}`)) ?? {}) as HostRecord;
  const save = async (hostId: number, record: HostRecord) => {
    const key = `${PAGE_KEY}${hostId}`;
    if (Object.keys(record).length) await ctx.kv.set(key, record);
    else await ctx.kv.delete(key);
  };
  const close = (told: Told | undefined, problemKey: string) => {
    if (!told?.open) return;
    ctx.events.emit(TOPIC_PROBLEM_RESOLVED, { key: problemKey });
    told.open = false;
  };

  /**
   * The stage to warn about, null when there is nothing new. A certificate
   * that is fine again closes the alert of the one before.
   */
  function newStage(
    holder: { told?: Told },
    cert: { fingerprint: string; validFrom: number; validTo: number },
    problemKey: string,
  ): CertificateStage | null {
    const stage = certificateStage(cert.validFrom, cert.validTo, now());
    const told = holder.told;
    const same = told?.fingerprint === cert.fingerprint;
    if (stage === "fine") {
      close(told, problemKey);
      // The clock was wrong: this one has not been warned about after all.
      if (same) delete holder.told;
      return null;
    }
    return same && !isLaterStage(stage, told.stage) ? null : stage;
  }

  async function pageWarning(
    page: WatchedPage,
    record: PageRecord,
    remembered: boolean,
  ): Promise<Warning | null> {
    const { hostId, endpoint } = page;
    const problemKey = pageKey(hostId, endpoint.id);
    const stage = newStage(record, record, problemKey);
    if (!stage) return null;
    const time = await deps.timeFor(page.ownerId);
    const ends = stage === "over" ? "ended" : "ends";
    const seen = remembered
      ? ` This was seen when the page was last opened, on ${time(new Date(record.seenAt))}.`
      : "";
    return {
      userId: page.ownerId,
      stage,
      validTo: record.validTo,
      problemKey,
      fingerprint: record.fingerprint,
      title: `Certificate of ${endpoint.label} on ${page.hostName} ${ends} ${time(new Date(record.validTo))}`,
      body: `Renew it on the device.${seen}`,
      category: CATEGORY,
      tab: "web-endpoint",
      host: { id: hostId, name: page.hostName },
      sent: async () => {
        // Read again: another warning of this host may have saved meanwhile.
        const all = await load(hostId);
        if (!all[endpoint.id]) return;
        all[endpoint.id].told = {
          fingerprint: record.fingerprint,
          stage,
          open: true,
        };
        await save(hostId, all);
      },
    };
  }

  async function send(warning: Warning): Promise<void> {
    const { host, problemKey, stage, fingerprint } = warning;
    await ctx.notify.send({
      title: warning.title,
      body: warning.body,
      severity: "warning",
      category: warning.category,
      audience: { userId: warning.userId },
      link: { tab: warning.tab },
      dedupeKey: `${stage}:${fingerprint}:${problemKey}`,
      context: {
        problemKey,
        ...(host ? { hostId: host.id, hostName: host.name } : {}),
      },
    });
    await warning.sent();
  }

  async function sendMerged(userId: string, rest: Warning[]): Promise<void> {
    const lines = rest.slice(0, MERGED_LINES).map((warning) => warning.title);
    const more = rest.length - lines.length;
    if (more > 0) lines.push(`and ${more} more`);
    await ctx.notify.send({
      title: `${rest.length} more certificates are running out`,
      body: lines.join("\n"),
      severity: "warning",
      category: CATEGORY,
      audience: { userId },
      dedupeKey: `certificates-more:${now()}`,
    });
    for (const warning of rest) await warning.sent();
  }

  async function deliver(warnings: Warning[]): Promise<void> {
    const byUser = new Map<string, Warning[]>();
    for (const warning of warnings) {
      const list = byUser.get(warning.userId) ?? [];
      byUser.set(warning.userId, list);
      list.push(warning);
    }
    for (const [userId, list] of byUser) {
      list.sort((a, b) => a.validTo - b.validTo);
      // One that could not be sent is tried again on the next run.
      const failed = (error: unknown) =>
        ctx.log.warn(`Could not send a certificate warning: ${String(error)}`);
      for (const warning of list.slice(0, ALERTS_PER_RUN)) {
        await send(warning).catch(failed);
      }
      const rest = list.slice(ALERTS_PER_RUN);
      if (rest.length) await sendMerged(userId, rest).catch(failed);
    }
  }

  /**
   * Updates what is kept for one host from this run's dials, and drops what
   * no longer matches a page. A page that did not answer keeps its date and
   * is left alone.
   */
  async function judgeHost(
    hostId: number,
    pages: WatchedPage[],
    dialed: Map<string, SeenCertificate | null>,
  ): Promise<Warning[]> {
    const before = await load(hostId);
    const after: HostRecord = {};
    const due: Array<[WatchedPage, PageRecord, boolean]> = [];
    for (const page of pages) {
      const { id } = page.endpoint;
      const answer = dialed.get(pageKey(hostId, id));
      const kept =
        before[id]?.target === targetOf(page) ? before[id] : undefined;
      const record =
        (answer && recordOf(page, answer, before[id], now())) || kept;
      if (!record) continue;
      after[id] = record;
      if (answer !== null) due.push([page, record, answer === undefined]);
    }
    for (const [id, record] of Object.entries(before)) {
      if (!after[id]) close(record.told, pageKey(hostId, id));
    }
    const warnings: Warning[] = [];
    for (const [page, record, remembered] of due) {
      const warning = await pageWarning(page, record, remembered);
      if (warning) warnings.push(warning);
    }
    await save(hostId, after);
    return warnings;
  }

  async function judgePages(
    pages: WatchedPage[],
    dialed: Map<string, SeenCertificate | null>,
  ): Promise<Warning[]> {
    const byHost = new Map<number, WatchedPage[]>();
    for (const page of pages) {
      const list = byHost.get(page.hostId) ?? [];
      byHost.set(page.hostId, list);
      list.push(page);
    }
    // Hosts that are gone or have no https page left.
    for (const key of await ctx.kv.list()) {
      if (!key.startsWith(PAGE_KEY)) continue;
      const hostId = Number(key.slice(PAGE_KEY.length));
      if (!byHost.has(hostId)) byHost.set(hostId, []);
    }
    const warnings: Warning[] = [];
    for (const [hostId, list] of byHost) {
      warnings.push(...(await judgeHost(hostId, list, dialed)));
    }
    return warnings;
  }

  async function loginWarning(login: WatchedLogin): Promise<Warning | null> {
    const facts = certificateFacts(login.certificate);
    if (!facts?.endsAt) return null;
    const key = `${LOGIN_KEY}${login.id}`;
    const holder = ((await ctx.kv.get(key)) ?? {}) as { told?: Told };
    const fingerprint = createHash("sha256")
      .update(login.certificate.trim())
      .digest("hex");
    const validTo = facts.endsAt.getTime();
    const problemKey = `certificate:credential:${login.id}`;
    const open = holder.told?.open;
    const stage = newStage(
      holder,
      {
        fingerprint,
        validFrom: facts.startsAt?.getTime() ?? NaN,
        validTo,
      },
      problemKey,
    );
    if (!stage) {
      if (holder.told?.open !== open) await ctx.kv.set(key, holder);
      return null;
    }
    const time = await deps.timeFor(login.userId);
    const ends = stage === "over" ? "ended" : "ends";
    return {
      userId: login.userId,
      stage,
      validTo,
      problemKey,
      fingerprint,
      title: `SSH certificate of ${login.name} ${ends} ${time(facts.endsAt)}`,
      body: "Sign a new one and save it in Credentials.",
      category: "termix.certificate",
      tab: "credentials",
      sent: () => ctx.kv.set(key, { told: { fingerprint, stage, open: true } }),
    };
  }

  async function judgeLogins(logins: WatchedLogin[]): Promise<Warning[]> {
    const ids = new Set(logins.map((login) => `${LOGIN_KEY}${login.id}`));
    for (const key of await ctx.kv.list()) {
      if (!key.startsWith(LOGIN_KEY) || ids.has(key)) continue;
      const holder = (await ctx.kv.get(key)) as { told?: Told } | null;
      close(
        holder?.told,
        `certificate:credential:${key.slice(LOGIN_KEY.length)}`,
      );
      await ctx.kv.delete(key);
    }
    const warnings: Warning[] = [];
    for (const login of logins) {
      const warning = await loginWarning(login);
      if (warning) warnings.push(warning);
    }
    return warnings;
  }

  /** The daily check. */
  async function run(signal?: AbortSignal): Promise<void> {
    if (!(await deps.enabled())) return;
    const pages = await deps.pages();
    // Null for a page that was dialed and did not answer.
    const dialed = new Map<string, SeenCertificate | null>();
    await mapLimit(pages, DIALS_AT_ONCE, async (page) => {
      if (signal?.aborted || !(await deps.reachable(page))) return;
      const key = pageKey(page.hostId, page.endpoint.id);
      dialed.set(key, await deps.dial(page).catch(() => null));
    });
    if (signal?.aborted) return;
    await inTurn(async () => {
      await deliver([
        ...(await judgePages(pages, dialed)),
        ...(await judgeLogins(await deps.logins())),
      ]);
    });
  }

  /** The certificate a person just got when they opened a saved page. */
  function seen(
    hostId: number,
    endpointId: string,
    certificate: SeenCertificate,
  ): Promise<void> {
    return inTurn(async () => {
      const page = (await deps.pages([hostId])).find(
        (entry) => entry.endpoint.id === endpointId,
      );
      if (!page) return;
      const all = await load(hostId);
      const record = recordOf(page, certificate, all[endpointId], now());
      if (!record) return;
      all[endpointId] = record;
      const warning = (await deps.enabled())
        ? await pageWarning(page, record, false)
        : null;
      await save(hostId, all);
      if (warning) await deliver([warning]);
    });
  }

  /** What is known about a host's pages, for its overview. */
  async function forHost(hostId: number) {
    const record = await load(hostId);
    return (await deps.pages([hostId])).flatMap((page) => {
      const known = record[page.endpoint.id];
      if (known?.target !== targetOf(page)) return [];
      const { validFrom, validTo, seenAt } = known;
      return [{ endpointId: page.endpoint.id, validFrom, validTo, seenAt }];
    });
  }

  return { run, seen, forHost };
}

export type CertificateWatch = ReturnType<typeof createCertificateWatch>;
