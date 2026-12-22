import type { PluginContext } from "../../plugins/sdk/backend.js";
import {
  getTlsStatus,
  registerTlsRenewer,
  reloadTls,
  writeTlsCertificate,
} from "../../tls/tls-service.js";
import { logAudit } from "../../utils/audit-logger.js";
import type { FeatureContext } from "../types.js";
import {
  AcmeFailure,
  describeFailure,
  type AcmeFailureCode,
} from "./failure.js";
import type { IssuedCertificate } from "./issue.js";
import {
  limitedUntil,
  nextTry,
  recentOrders,
  renewalReason,
  type Order,
} from "./schedule.js";
import { missingSetting, readSettings, type AcmeSettings } from "./settings.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_WARN_DAYS = 7;
const STATE_KEY = "state";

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

/** Trying the same thing again does not help these. */
const NEEDS_ADMIN = new Set<AcmeFailureCode>([
  "dnsPlugin",
  "incomplete",
  "notServed",
]);

export interface AcmeState {
  lastAttemptAt: string | null;
  lastIssuedAt: string | null;
  /** What went wrong, in the words of whoever refused. */
  lastError: string | null;
  lastCode: AcmeFailureCode | null;
  /** Failures in a row. */
  failures: number;
  /** The certificate authority asked to wait until then. */
  retryAt: string | null;
  orders: Order[];
}

export type IssueFn = (settings: AcmeSettings) => Promise<IssuedCertificate>;

/** Who asked, for the audit log. Null when Termix renews by itself. */
export type Requester = Pick<
  Parameters<typeof logAudit>[0],
  "userId" | "username" | "ipAddress" | "userAgent"
>;

const SYSTEM: Requester = { userId: null, username: "system" };

export interface AcmeRunner {
  state: () => Promise<AcmeState>;
  running: () => boolean;
  /** Throws an AcmeFailure when a request can't start now. */
  assertReady: (now?: Date) => Promise<AcmeSettings>;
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

export function createAcmeRunner(
  ctx: Pick<FeatureContext, "id" | "manifest" | "settings" | "log" | "notify">,
  kv: Pick<PluginContext["kv"], "get" | "set">,
  issueNow: IssueFn,
): AcmeRunner {
  let current: Promise<void> | null = null;
  let dropRenewer: (() => void) | null = null;
  let expiryWarnedOn = "";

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
      retryAt: stored?.retryAt ?? null,
      orders: Array.isArray(stored?.orders) ? stored.orders : [],
    };
  };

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

  const waitUntil = (last: AcmeState): Date | null =>
    last.failures > 0 && last.lastAttemptAt
      ? nextTry(
          new Date(last.lastAttemptAt),
          last.failures,
          last.retryAt ? new Date(last.retryAt) : null,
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

  const run = async (requester: Requester): Promise<void> => {
    const at = new Date();
    let settings: AcmeSettings | null = null;
    let failure: AcmeFailure | null = null;
    try {
      settings = await readSettings(ctx);
      await assertReady(at);
      const issued = await issueNow(settings);
      // Turned off, or replaced by an uploaded one, while this was running.
      if (settings.autoRenew && !(await readSettings(ctx)).autoRenew) {
        throw new AcmeFailure("stopped");
      }
      await install(issued);
    } catch (error) {
      failure =
        error instanceof AcmeFailure
          ? error
          : new AcmeFailure(
              "other",
              error instanceof Error ? error.message : null,
            );
    }

    const before = await state();
    const code = failure?.code ?? null;
    // Installed is issued, even when the server needs a restart to use it.
    const issued =
      !failure || ["install", "notServed", "stopped"].includes(failure.code);
    const orders = recentOrders(before.orders, at);
    if (
      settings?.provider === "letsencrypt" &&
      (issued || !LOCAL_FAILURES.has(failure!.code))
    ) {
      orders.push({
        domain: settings.domain,
        at: new Date().toISOString(),
        ok: issued,
      });
    }
    await kv.set(STATE_KEY, {
      lastAttemptAt: at.toISOString(),
      lastIssuedAt:
        !failure || code === "notServed"
          ? new Date().toISOString()
          : before.lastIssuedAt,
      lastError: failure ? (failure.detail ?? failure.code) : null,
      lastCode: code,
      failures: failure && code !== "stopped" ? before.failures + 1 : 0,
      retryAt: failure?.retryAt?.toISOString() ?? null,
      orders,
    } satisfies AcmeState);

    const domain = settings?.domain ?? "";
    await logAudit({
      ...requester,
      action: "tls_certificate_issue",
      resourceType: "setting",
      details: JSON.stringify({
        domain,
        provider: settings?.provider,
        ...(code ? { reason: code } : {}),
      }),
      success: !failure,
      errorMessage: failure ? describeFailure(failure, domain) : undefined,
    });
    if (failure) {
      ctx.log.warn(
        `Could not get a certificate for ${domain || "Termix"}: ${describeFailure(failure, domain)}`,
      );
      throw failure;
    }
    ctx.log.info(`Got a new certificate for ${domain}`);
  };

  const daysLeft = async (now: Date) => {
    const { enabled, certificate } = await getTlsStatus();
    if (!enabled || !certificate || certificate.selfSigned) return null;
    return {
      days: Math.floor(
        (Date.parse(certificate.notAfter) - now.getTime()) / DAY_MS,
      ),
      fingerprint: certificate.fingerprint,
    };
  };

  /** Any served certificate that is about to end, also an uploaded one. */
  const warnExpiry = async (now: Date): Promise<void> => {
    const left = await daysLeft(now);
    if (!left || left.days > EXPIRY_WARN_DAYS) return;
    // Once a day, or a read alert would be back within the hour.
    const day = `${left.fingerprint} ${now.toDateString()}`;
    if (expiryWarnedOn === day) return;
    expiryWarnedOn = day;
    await ctx.notify.send({
      title: "The HTTPS certificate ends soon",
      body:
        left.days < 0
          ? "It has ended. Browsers now warn about this server."
          : `${left.days} days left. Settings, Security shows why it was not renewed.`,
      severity: left.days <= 2 ? "critical" : "warning",
      category: "acme-ssl.expiring",
      audience: "admins",
      dedupeKey: `acme-ssl.expiring:${left.fingerprint}`,
    });
  };

  const warnFailure = async (
    failure: AcmeFailure,
    domain: string,
    now: Date,
  ): Promise<void> => {
    const left = await daysLeft(now);
    const again = NEEDS_ADMIN.has(failure.code) ? "" : " Termix keeps trying.";
    await ctx.notify.send({
      title: `The certificate for ${domain} could not be renewed`,
      body: `${describeFailure(failure, domain)}${again}`,
      severity: left && left.days > EXPIRY_WARN_DAYS ? "warning" : "critical",
      category: "acme-ssl.renewal_failed",
      audience: "admins",
      dedupeKey: `acme-ssl.renewal_failed:${domain}`,
    });
  };

  const quietly = (work: Promise<void>, what: string) =>
    work.catch((error) => ctx.log.warn(`${what}: ${String(error)}`));

  const runner: AcmeRunner = {
    state,
    running: () => current !== null,
    assertReady,

    nextTryAt: async () => {
      const last = await state();
      if (!last.lastCode || NEEDS_ADMIN.has(last.lastCode)) return null;
      return (await readSettings(ctx)).autoRenew ? waitUntil(last) : null;
    },

    issue: (requester = SYSTEM) => {
      current ??= run(requester).finally(() => {
        current = null;
      });
      return current;
    },

    check: async (now = new Date()) => {
      await quietly(warnExpiry(now), "The expiry alert was not sent");
      if (current) return false;
      const settings = await readSettings(ctx);
      if (!settings.autoRenew || !settings.domain) return false;

      const last = await state();
      if (settings.challengeType === "dns-plugin") {
        // Said once, long before the end, so there is time to pick another.
        if (last.lastCode === "dnsPlugin") return false;
      } else if (
        !renewalReason(
          (await getTlsStatus()).certificate,
          settings.domain,
          now,
        ) ||
        (waitUntil(last) ?? now) > now
      ) {
        return false;
      }

      const limit = await assertReady(now).then(
        () => null,
        (error: unknown) => error,
      );
      if (limit instanceof AcmeFailure && limit.code === "tooSoon")
        return false;

      try {
        await runner.issue();
        return true;
      } catch (error) {
        const failure =
          error instanceof AcmeFailure ? error : new AcmeFailure("other");
        if (failure.code !== "stopped") {
          await quietly(
            warnFailure(failure, settings.domain, now),
            "The renewal alert was not sent",
          );
        }
        return false;
      }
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
