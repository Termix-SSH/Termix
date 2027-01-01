import { promises as fs } from "node:fs";
import {
  getTlsConfig,
  getTlsStatus,
  registerTlsRenewer,
  reloadTls,
  writeTlsCertificate,
} from "../../tls/tls-service.js";
import { logAudit } from "../../audit/audit-logger.js";
import type { TlsCertificateInfo } from "../../tls/certificate.js";
import type { FeatureContext } from "../types.js";
import { pickTime, type RenewalAnswer } from "./ari.js";
import {
  AcmeFailure,
  describeFailure,
  type AcmeFailureCode,
} from "./failure.js";
import type { IssuedCertificate } from "./issue.js";
import {
  endsSoon,
  failedTooLong,
  limitedUntil,
  nextTry,
  noSooner,
  recentOrders,
  renewalReason,
  twoThirds,
  type Order,
} from "./schedule.js";
import {
  directoryUrlFor,
  missingSetting,
  readSettings,
  type AcmeSettings,
} from "./settings.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const STATE_KEY = "state";
const PLAN_KEY = "renewal";

/** Never sent to the certificate authority, so they count for no limit. */
const LOCAL_FAILURES = new Set<AcmeFailureCode>([
  "directory",
  "directoryTls",
  "directoryPrivate",
  "cloudflare",
  "cloudflareToken",
  "cloudflareZone",
  "dnsPlugin",
  "incomplete",
  "tooSoon",
]);

/** The authority gave a certificate, it just isn't in use. */
const ISSUED_ANYWAY = new Set<AcmeFailureCode>([
  "install",
  "notServed",
  "stopped",
]);

/** Trying the same thing again does not help these. */
const NEEDS_ADMIN = new Set<AcmeFailureCode>([
  "dnsPlugin",
  "incomplete",
  "notServed",
]);

interface AcmeState {
  lastAttemptAt: string | null;
  lastIssuedAt: string | null;
  /** What went wrong, in the words of whoever refused. */
  lastError: string | null;
  lastCode: AcmeFailureCode | null;
  /** Failures in a row. */
  failures: number;
  /** When the first of them was. */
  failingSince: string | null;
  /** The certificate authority asked to wait until then. */
  retryAt: string | null;
  orders: Order[];
}

/** What the certificate authority said about the certificate in use. */
interface RenewalPlan {
  fingerprint: string;
  directoryUrl: string;
  certificateId: string | null;
  /** Its window, and the time Termix picked in it. */
  start: string | null;
  end: string | null;
  at: string | null;
  askAgainAt: string;
}

/** The certificate authority. Tests bring their own. */
export interface Authority {
  issue: (
    settings: AcmeSettings,
    replaces: string | null,
  ) => Promise<IssuedCertificate>;
  renewalTime: (
    settings: AcmeSettings,
    certificatePem: string,
    now: Date,
  ) => Promise<RenewalAnswer>;
}

/** Who asked, for the audit log. Null when Termix renews by itself. */
type Requester = Pick<
  Parameters<typeof logAudit>[0],
  "userId" | "username" | "ipAddress" | "userAgent"
>;

const SYSTEM: Requester = { userId: null, username: "system" };

export interface AcmeRunner {
  state: () => Promise<AcmeState>;
  running: () => boolean;
  /** Throws an AcmeFailure when a request can't start now. */
  assertReady: (now?: Date) => Promise<AcmeSettings>;
  /** When the served certificate is replaced, if nothing goes wrong. */
  renewsAt: () => Promise<Date | null>;
  /** When it tries again after a failure, null when it does not. */
  nextTryAt: () => Promise<Date | null>;
  /** Issues now, whatever certificate is served. */
  issue: (requester?: Requester) => Promise<void>;
  /** The scheduled check: issues only when renewal is on and due. */
  check: (now?: Date) => Promise<boolean>;
  /** Tells core who renews the certificate, to match the settings. */
  syncRenewer: () => Promise<void>;
  /** Someone put their own certificate in place. */
  stopRenewing: () => Promise<void>;
  dispose: () => void;
}

function asFailure(error: unknown): AcmeFailure {
  return error instanceof AcmeFailure
    ? error
    : new AcmeFailure("other", error instanceof Error ? error.message : null);
}

export function createAcmeRunner(
  ctx: Pick<FeatureContext, "id" | "manifest" | "settings" | "log" | "notify">,
  kv: Pick<FeatureContext["kv"], "get" | "set">,
  authority: Authority,
): AcmeRunner {
  let current: Promise<void> | null = null;
  let dropRenewer: (() => void) | null = null;
  let expiryWarnedOn = "";
  let failureWarnedOn = "";

  const state = async (): Promise<AcmeState> => {
    const stored = (await kv.get(STATE_KEY)) as Partial<AcmeState> | null;
    const lastError = stored?.lastError ?? null;
    return {
      lastAttemptAt: stored?.lastAttemptAt ?? null,
      lastIssuedAt: stored?.lastIssuedAt ?? null,
      lastError,
      // The plugin only kept the text.
      lastCode: stored?.lastCode ?? (lastError ? "other" : null),
      failures: stored?.failures ?? (lastError ? 1 : 0),
      failingSince: stored?.failingSince ?? stored?.lastAttemptAt ?? null,
      retryAt: stored?.retryAt ?? null,
      orders: Array.isArray(stored?.orders) ? stored.orders : [],
    };
  };

  const quietly = (work: Promise<unknown>, what: string) =>
    work.catch((error) => ctx.log.warn(`${what}: ${String(error)}`));

  /** Throws when nothing should be asked of the certificate authority now. */
  const assertReady = async (now = new Date()): Promise<AcmeSettings> => {
    const settings = await readSettings(ctx);
    const missing = missingSetting(settings);
    if (missing) throw new AcmeFailure("incomplete", missing);
    if (settings.challengeType === "dns-plugin") {
      throw new AcmeFailure("dnsPlugin");
    }
    if (settings.provider === "letsencrypt") {
      const { orders, lastCode, retryAt } = await state();
      const until = limitedUntil(orders, settings.domain, now);
      if (until) throw new AcmeFailure("tooSoon", null, until);
      if (
        lastCode === "rateLimited" &&
        retryAt &&
        orders.at(-1)?.domain === settings.domain &&
        new Date(retryAt) > now
      ) {
        throw new AcmeFailure("tooSoon", null, new Date(retryAt));
      }
    }
    return settings;
  };

  /** The one in use, unless it is only the self-signed stand-in. */
  const servedCertificate = async (): Promise<TlsCertificateInfo | null> => {
    const { certificate } = await getTlsStatus();
    return certificate && !certificate.selfSigned ? certificate : null;
  };

  const planFor = async (
    settings: AcmeSettings,
    cert: TlsCertificateInfo,
  ): Promise<RenewalPlan | null> => {
    const plan = (await kv.get(PLAN_KEY)) as RenewalPlan | null;
    return plan?.fingerprint === cert.fingerprint &&
      plan.directoryUrl === directoryUrlFor(settings)
      ? plan
      : null;
  };

  const renewalTime = (plan: RenewalPlan | null, cert: TlsCertificateInfo) =>
    plan?.at ? noSooner(new Date(plan.at), cert) : twoThirds(cert);

  /** Asks again only when the last answer is old enough. */
  const updatePlan = async (
    settings: AcmeSettings,
    cert: TlsCertificateInfo,
    now: Date,
  ): Promise<RenewalPlan | null> => {
    const known = await planFor(settings, cert);
    if (missingSetting(settings) || Date.parse(cert.notAfter) <= now.getTime())
      return known;
    if (known && new Date(known.askAgainAt) > now) return known;

    const answer = await authority.renewalTime(
      settings,
      await fs.readFile(getTlsConfig().certPath, "utf8"),
      now,
    );
    const { window } = answer;
    const start = window?.start.toISOString() ?? null;
    const end = window?.end.toISOString() ?? null;
    let plan: RenewalPlan;
    if (known && (!window || (known.start === start && known.end === end))) {
      // Nothing new, so the time that was picked stays.
      plan = known;
    } else {
      plan = {
        fingerprint: cert.fingerprint,
        directoryUrl: directoryUrlFor(settings),
        certificateId: answer.certificateId,
        start,
        end,
        at: window && pickTime(window).toISOString(),
        askAgainAt: "",
      };
      if (known?.start && answer.explanation) {
        ctx.log.info(
          `The certificate authority moved the renewal: ${answer.explanation}`,
        );
      }
    }
    plan = { ...plan, askAgainAt: answer.askAgainAt.toISOString() };
    await kv.set(PLAN_KEY, { ...plan });
    return plan;
  };

  const waitUntil = (
    last: AcmeState,
    cert: TlsCertificateInfo | null,
  ): Date | null =>
    last.failures > 0 && last.lastAttemptAt
      ? nextTry(
          new Date(last.lastAttemptAt),
          last.failures,
          last.retryAt ? new Date(last.retryAt) : null,
          cert && new Date(cert.notAfter),
        )
      : null;

  const install = async (issued: IssuedCertificate): Promise<void> => {
    try {
      await writeTlsCertificate(issued.certificate, issued.privateKey);
    } catch (error) {
      ctx.log.error("The new certificate could not be installed", error);
      throw new AcmeFailure("install");
    }
    const reload = await reloadTls();
    if (!reload.applied) throw new AcmeFailure("notServed", reload.message);
  };

  /** Orders and installs. Throws an AcmeFailure. */
  const order = async (settings: AcmeSettings, at: Date): Promise<void> => {
    await assertReady(at);
    const cert = await servedCertificate();
    const plan = cert && (await planFor(settings, cert));
    const issued = await authority.issue(
      settings,
      cert?.names.includes(settings.domain)
        ? (plan?.certificateId ?? null)
        : null,
    );
    // Turned off, or replaced by an uploaded one, while this was running.
    if (settings.autoRenew && !(await readSettings(ctx)).autoRenew) {
      throw new AcmeFailure("stopped");
    }
    await install(issued);
  };

  /** Keeps how the try went, for the limits and the next one. */
  const remember = async (
    settings: AcmeSettings | null,
    failure: AcmeFailure | null,
    at: Date,
  ): Promise<void> => {
    const before = await state();
    const orders = recentOrders(before.orders, at);
    // Installed is issued, even when the server needs a restart to use it.
    const issued = !failure || ISSUED_ANYWAY.has(failure.code);
    if (
      settings?.provider === "letsencrypt" &&
      (issued || !LOCAL_FAILURES.has(failure.code))
    ) {
      orders.push({
        domain: settings.domain,
        at: new Date().toISOString(),
        ok: issued,
      });
    }
    const failed = failure !== null && failure.code !== "stopped";
    await kv.set(STATE_KEY, {
      lastAttemptAt: at.toISOString(),
      lastIssuedAt:
        !failure || failure.code === "notServed"
          ? new Date().toISOString()
          : before.lastIssuedAt,
      lastError: failure ? (failure.detail ?? failure.code) : null,
      lastCode: failure?.code ?? null,
      failures: failed ? before.failures + 1 : 0,
      failingSince: failed
        ? (before.failures && before.failingSince) || at.toISOString()
        : null,
      retryAt: failure?.retryAt?.toISOString() ?? null,
      orders,
    } satisfies AcmeState);
  };

  const run = async (requester: Requester): Promise<void> => {
    const at = new Date();
    let settings: AcmeSettings | null = null;
    let failure: AcmeFailure | null = null;
    try {
      settings = await readSettings(ctx);
      await order(settings, at);
    } catch (error) {
      failure = asFailure(error);
    }
    await remember(settings, failure, at);

    const domain = settings?.domain ?? "";
    const reason = failure ? describeFailure(failure, domain) : undefined;
    await logAudit({
      ...requester,
      action: "tls_certificate_issue",
      resourceType: "setting",
      details: JSON.stringify({
        domain,
        provider: settings?.provider,
        ...(failure ? { reason: failure.code } : {}),
      }),
      success: !failure,
      errorMessage: reason,
    });
    if (failure) {
      ctx.log.warn(
        `Could not get a certificate for ${domain || "Termix"}: ${reason}`,
      );
      throw failure;
    }
    ctx.log.info(`Got a new certificate for ${domain}`);
    const cert = await servedCertificate();
    if (settings && cert) {
      await quietly(
        updatePlan(settings, cert, new Date()),
        "Could not ask when to renew the certificate",
      );
    }
  };

  /** Any served certificate that is about to end, also an uploaded one. */
  const warnExpiry = async (now: Date): Promise<void> => {
    if (!(await getTlsStatus()).enabled) return;
    const cert = await servedCertificate();
    if (!cert || !endsSoon(cert, now)) return;
    // Once a day, or a read alert would be back within the hour.
    const day = `${cert.fingerprint} ${now.toDateString()}`;
    if (expiryWarnedOn === day) return;
    expiryWarnedOn = day;
    const left = Date.parse(cert.notAfter) - now.getTime();
    const time =
      left < 2 * DAY_MS
        ? `${Math.max(1, Math.floor(left / HOUR_MS))} hours`
        : `${Math.floor(left / DAY_MS)} days`;
    await ctx.notify.send({
      title: "The HTTPS certificate ends soon",
      body:
        left < 0
          ? "It has ended. Browsers now warn about this server."
          : `${time} left. Settings, Security shows why it was not renewed.`,
      severity: left < 3 * DAY_MS ? "critical" : "warning",
      category: "acme-ssl.expiring",
      link: { tab: "settings" },
      audience: "admins",
      dedupeKey: `acme-ssl.expiring:${cert.fingerprint}`,
    });
  };

  /**
   * One failure is no news, the next try mostly works. Admins hear of it once
   * a third of the time that was left is gone, or when only they can fix it.
   */
  const warnFailure = async (now: Date, tried: boolean): Promise<void> => {
    const last = await state();
    if (!last.lastCode || !last.failures) return;
    const { domain } = await readSettings(ctx);
    const cert = await servedCertificate();
    const needsAdmin = NEEDS_ADMIN.has(last.lastCode);
    const since = new Date(last.failingSince ?? now);
    const say = cert && !needsAdmin ? failedTooLong(since, cert, now) : tried;
    if (!say) return;
    const day = `${domain} ${last.lastCode} ${now.toDateString()}`;
    if (failureWarnedOn === day) return;
    failureWarnedOn = day;
    const failure = new AcmeFailure(
      last.lastCode,
      last.lastError === last.lastCode ? null : last.lastError,
    );
    await ctx.notify.send({
      title: `The certificate for ${domain} could not be renewed`,
      body: `${describeFailure(failure, domain)}${needsAdmin ? "" : " Termix keeps trying."}`,
      severity: cert && !endsSoon(cert, now) ? "warning" : "critical",
      category: "acme-ssl.renewal_failed",
      link: { tab: "settings" },
      audience: "admins",
      dedupeKey: `acme-ssl.renewal_failed:${domain}`,
    });
  };

  /** One round of the schedule. True when a new certificate is in use. */
  const renewIfDue = async (
    settings: AcmeSettings,
    now: Date,
  ): Promise<{ tried: boolean; renewed: boolean }> => {
    const idle = { tried: false, renewed: false };
    const last = await state();
    if (settings.challengeType === "dns-plugin") {
      // Said once, long before the end, so there is time to pick another.
      if (last.lastCode === "dnsPlugin") return idle;
    } else {
      const { certificate } = await getTlsStatus();
      const real = await servedCertificate();
      const plan = real && (await updatePlan(settings, real, now));
      const due = renewalReason(
        certificate,
        settings.domain,
        now,
        real && renewalTime(plan, real),
      );
      if (!due || (waitUntil(last, real) ?? now) > now) return idle;
    }

    const limit = await assertReady(now).then(
      () => null,
      (error: unknown) => error,
    );
    if (limit instanceof AcmeFailure && limit.code === "tooSoon") return idle;
    return runner.issue().then(
      () => ({ tried: true, renewed: true }),
      () => ({ tried: true, renewed: false }),
    );
  };

  const runner: AcmeRunner = {
    state,
    running: () => current !== null,
    assertReady,

    renewsAt: async () => {
      const settings = await readSettings(ctx);
      const cert = await servedCertificate();
      if (!cert || !settings.autoRenew) return null;
      return renewalTime(await planFor(settings, cert), cert);
    },

    nextTryAt: async () => {
      const last = await state();
      if (!last.lastCode || NEEDS_ADMIN.has(last.lastCode)) return null;
      return (await readSettings(ctx)).autoRenew
        ? waitUntil(last, await servedCertificate())
        : null;
    },

    issue: (requester = SYSTEM) => {
      current ??= run(requester).finally(() => {
        current = null;
      });
      return current;
    },

    check: async (now = new Date()) => {
      if (current) return false;
      const settings = await readSettings(ctx);
      let renewed = false;
      if (settings.autoRenew && settings.domain) {
        const round = await renewIfDue(settings, now);
        renewed = round.renewed;
        if (!renewed) {
          await quietly(
            warnFailure(now, round.tried),
            "The renewal alert was not sent",
          );
        }
      }
      // Last, so a renewal that just worked is no news.
      await quietly(warnExpiry(now), "The expiry alert was not sent");
      return renewed;
    },

    syncRenewer: async () => {
      const wanted = (await readSettings(ctx)).autoRenew;
      if (wanted && !dropRenewer) {
        dropRenewer = registerTlsRenewer({
          pluginId: ctx.id,
          pluginName: ctx.manifest.name,
          stop: runner.stopRenewing,
        });
      } else if (!wanted && dropRenewer) {
        dropRenewer();
        dropRenewer = null;
      }
    },

    stopRenewing: async () => {
      if ((await ctx.settings.get("autoRenew")) !== true) return;
      await ctx.settings.set("autoRenew", false);
      await runner.syncRenewer();
    },

    dispose: () => {
      dropRenewer?.();
      dropRenewer = null;
    },
  };

  return runner;
}
