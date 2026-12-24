import { formatDateTime } from "@/lib/format";
import * as React from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { ErrorLine, FormActions, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Select } from "@/components/select";
import {
  requestCertificate,
  type CertificateFailure,
  type CertificateStatus,
} from "@/api/acme-ssl-api";
import {
  getPluginAdminSettings,
  PluginSettingsValidationError,
  updatePluginAdminSettings,
} from "@/api/plugins-api";
import { Advanced, Muted } from "../parts";

const ID = "acme-ssl";

interface Form {
  domain: string;
  email: string;
  /** Empty when the old way is gone and a new one has to be picked. */
  challengeType: "" | "http-01" | "dns-cloudflare";
  cloudflareToken: string;
  provider: "letsencrypt" | "letsencrypt-staging" | "custom";
  directoryUrl: string;
}

const say = (t: TFunction, key: string, values?: Record<string, unknown>) =>
  t(`features.acme-ssl.${key}`, values);

/** Typed as in a browser or bare. The server reads it for real. */
const isAddress = (typed: string) =>
  /^(https?:\/\/)?(\d{1,3}(\.\d{1,3}){3}(:\d+)?|\[?[\da-f]*:[\da-f]*:[\da-f:.]*\]?(:\d+)?)\/?$/i.test(
    typed.trim(),
  );

/** The name in the address bar is a good guess, unless it is an IP. */
function guessDomain(host = window.location.hostname): string {
  return /^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/i.test(host) ? host : "";
}

function toForm(values: Record<string, unknown>): Form {
  const text = (key: string) =>
    typeof values[key] === "string" ? (values[key] as string) : "";
  const check = text("challengeType");
  const provider = text("provider");
  return {
    domain: text("domain") || guessDomain(),
    email: text("email"),
    challengeType:
      check === "dns-plugin"
        ? ""
        : check === "dns-cloudflare"
          ? check
          : "http-01",
    cloudflareToken: "",
    provider:
      provider === "custom" || provider === "letsencrypt-staging"
        ? provider
        : "letsencrypt",
    directoryUrl: text("directoryUrl"),
  };
}

/** Gets the certificate from Let's Encrypt, and keeps it renewed. */
export function AutoCertificate({
  status,
  onChange,
}: {
  status: CertificateStatus;
  /** Something was saved or started, read the status again. */
  onChange: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [form, setForm] = React.useState<Form | null>(null);
  const [hasToken, setHasToken] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [refused, setRefused] = React.useState<CertificateFailure | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    getPluginAdminSettings(ID)
      .then((values) => {
        setHasToken(
          !!(values.cloudflareToken as { set?: boolean } | undefined)?.set,
        );
        setForm(toForm(values));
      })
      .catch(() => toast.error(say(t, "loadFailed")));
  }, [t]);

  if (!form) return null;

  const change = (values: Partial<Form>) => {
    setForm({ ...form, ...values });
    setErrors({});
    setRefused(null);
  };
  const domain = form.domain.trim();
  const token = form.cloudflareToken.trim();
  // An address is not in DNS, so only port 80 can prove it.
  const address = isAddress(domain);
  const challengeType = address ? "http-01" : form.challengeType;
  const cloudflare = challengeType === "dns-cloudflare";
  const custom = form.provider === "custom";
  const complete =
    !!domain &&
    !!challengeType &&
    (!cloudflare || hasToken || !!token) &&
    (!custom || !!form.directoryUrl.trim());

  const get = async () => {
    setBusy(true);
    setRefused(null);
    try {
      await updatePluginAdminSettings(ID, {
        domain,
        email: form.email.trim(),
        challengeType,
        provider: form.provider,
        directoryUrl: form.directoryUrl.trim(),
        autoRenew: true,
        ...(cloudflare && token ? { cloudflareToken: token } : {}),
      });
      if (cloudflare && token) {
        setHasToken(true);
        setForm({ ...form, cloudflareToken: "" });
      }
      setErrors({});
      setRefused(await requestCertificate());
    } catch (error) {
      if (error instanceof PluginSettingsValidationError) {
        setErrors(
          Object.fromEntries(
            Object.keys(error.errors).map((key) => [
              key,
              say(
                t,
                key === "domain" && address
                  ? "invalid.privateAddress"
                  : `invalid.${key}`,
              ),
            ]),
          ),
        );
      } else {
        toast.error(say(t, "startFailed"));
      }
    } finally {
      await onChange();
      setBusy(false);
    }
  };

  const turnOff = async () => {
    setBusy(true);
    try {
      await updatePluginAdminSettings(ID, { autoRenew: false });
    } catch {
      toast.error(t("settings.saveFailed"));
    } finally {
      await onChange();
      setBusy(false);
    }
  };

  const failure =
    refused ??
    (status.autoRenew &&
    !status.running &&
    status.failure?.code !== "stopped" &&
    !(status.needsNewCheck && status.failure?.code === "dnsPlugin")
      ? status.failure
      : null);
  const detail = failure === status.failure ? status.failure?.detail : null;

  return (
    <>
      {!status.tls.enabled && (
        <Muted>
          {window.location.protocol === "https:"
            ? say(t, "proxyHasIt")
            : say(t, "port", { port: status.tls.port })}
        </Muted>
      )}
      <FormRow
        label={say(t, "domain")}
        htmlFor="acme-domain"
        error={errors.domain}
      >
        <Input
          id="acme-domain"
          value={form.domain}
          placeholder="termix.example.com"
          spellCheck={false}
          autoCapitalize="none"
          onChange={(event) => change({ domain: event.target.value })}
        />
      </FormRow>
      <FormRow
        label={say(t, "email")}
        htmlFor="acme-email"
        hint={say(t, "emailHint")}
        error={errors.email}
      >
        <Input
          id="acme-email"
          type="email"
          value={form.email}
          onChange={(event) => change({ email: event.target.value })}
        />
      </FormRow>
      <FormRow
        label={say(t, "check")}
        htmlFor="acme-check"
        hint={say(
          t,
          `checkHint.${address ? "address" : cloudflare ? "cloudflare" : "http"}`,
        )}
        error={
          errors.challengeType ??
          (challengeType ? undefined : say(t, "failure.dnsPlugin"))
        }
      >
        <Select
          id="acme-check"
          aria-label={say(t, "check")}
          value={challengeType}
          options={[
            { value: "http-01", label: say(t, "checks.http") },
            ...(address
              ? []
              : [
                  {
                    value: "dns-cloudflare",
                    label: say(t, "checks.cloudflare"),
                  },
                ]),
          ]}
          onValueChange={(value) =>
            change({ challengeType: value as Form["challengeType"] })
          }
        />
      </FormRow>
      {cloudflare && (
        <FormRow
          label={say(t, "token")}
          htmlFor="acme-token"
          hint={say(t, "tokenHint")}
          error={errors.cloudflareToken}
        >
          <PasswordInput
            id="acme-token"
            value={form.cloudflareToken}
            placeholder={hasToken ? t("fields.secretSaved") : undefined}
            onChange={(event) =>
              change({ cloudflareToken: event.target.value })
            }
          />
        </FormRow>
      )}
      <Advanced>
        <FormRow
          label={say(t, "provider")}
          htmlFor="acme-provider"
          hint={
            form.provider === "letsencrypt-staging"
              ? say(t, "stagingHint")
              : undefined
          }
        >
          <Select
            id="acme-provider"
            aria-label={say(t, "provider")}
            value={form.provider}
            options={[
              { value: "letsencrypt", label: say(t, "providers.letsencrypt") },
              {
                value: "letsencrypt-staging",
                label: say(t, "providers.staging"),
              },
              { value: "custom", label: say(t, "providers.custom") },
            ]}
            onValueChange={(value) =>
              change({ provider: value as Form["provider"] })
            }
          />
        </FormRow>
        {custom && (
          <FormRow
            label={say(t, "directory")}
            htmlFor="acme-directory"
            error={errors.directoryUrl}
          >
            <Input
              id="acme-directory"
              type="url"
              value={form.directoryUrl}
              placeholder="https://ca.example.com/acme/directory"
              onChange={(event) => change({ directoryUrl: event.target.value })}
            />
          </FormRow>
        )}
      </Advanced>
      <FormActions>
        <Button
          variant="primary"
          disabled={busy || status.running || !complete}
          onClick={() => void get()}
        >
          {say(t, status.running ? "getting" : "get")}
        </Button>
        {status.autoRenew && (
          <Button disabled={busy} onClick={() => void turnOff()}>
            {say(t, "turnOff")}
          </Button>
        )}
      </FormActions>
      {failure && (
        <div className="flex flex-col gap-1">
          <ErrorLine>
            {say(t, `failure.${failure.code}`, { domain: domain || "-" })}
          </ErrorLine>
          {detail && <Muted className="break-words">{detail}</Muted>}
          {failure.retryAt && (
            <Muted>
              {say(t, "retry", {
                time: formatDateTime(failure.retryAt),
              })}
            </Muted>
          )}
        </div>
      )}
    </>
  );
}
