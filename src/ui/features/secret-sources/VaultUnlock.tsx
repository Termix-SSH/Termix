import { formatDateTime } from "@/lib/format";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { usePluginApi, useTranslation } from "@/app-api";
import { Button, ButtonGroup } from "@/components/button";
import { FormActions, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { LoadingState } from "@/components/loading-state";
import { PasswordInput } from "@/components/password-input";
import { errorData, type SecretSource, type VaultSession } from "./types";
import { apiErrorMessage } from "@/lib/error-message";

type Method = "sso" | "password" | "apikey";

/**
 * Signs the person in to their own Bitwarden or Vaultwarden account for one
 * source and unlocks it with their master password.
 */
export function VaultUnlock({
  source,
  onUnlocked,
}: {
  source: SecretSource;
  onUnlocked?: () => void;
}) {
  const { t } = useTranslation();
  const api = usePluginApi();
  const ids = useId();
  const [session, setSession] = useState<VaultSession | null>(null);
  const [failed, setFailed] = useState("");
  const [method, setMethod] = useState<Method>("sso");
  const [values, setValues] = useState<Record<string, string>>({});
  const [twoFactor, setTwoFactor] = useState<number[] | null>(null);
  const [ssoUrl, setSsoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const url = `/${source.id}/session`;

  useEffect(() => {
    let live = true;
    api
      .get<VaultSession>(url)
      .then(({ data }) => {
        if (live) setSession(data);
      })
      .catch((error) => {
        if (live) setFailed(apiErrorMessage(error, t("loadFailed")));
      });
    return () => {
      live = false;
    };
  }, [api, url, t]);

  const done = (next: VaultSession) => {
    setSession(next);
    setValues({});
    setTwoFactor(null);
    setSsoUrl("");
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      const providers = errorData(error).twoFactor;
      if (Array.isArray(providers) && providers.length > 0) {
        setTwoFactor(providers.map(Number));
        toast.message(t("unlock.codeNeeded"));
      } else {
        // A sign in page works once, so the next click asks for a new one.
        setSsoUrl("");
        toast.error(apiErrorMessage(error, t("unlock.failed")));
      }
    } finally {
      setBusy(false);
    }
  };

  const openSso = () => {
    // A browser may block a window that opens after a wait, so the second
    // click opens the same page right away.
    if (ssoUrl) {
      window.open(ssoUrl, "_blank", "noopener,noreferrer");
      return;
    }
    void run(async () => {
      const { data } = await api.post<{ url: string }>(`${url}/sso`);
      window.open(data.url, "_blank", "noopener,noreferrer");
      setSsoUrl(data.url);
    });
  };

  const password = values.password ?? "";
  const body = () => {
    if (method === "sso") {
      return { method, redirect: values.redirect ?? "", password };
    }
    if (method === "apikey") {
      return {
        method,
        clientId: values.clientId ?? "",
        clientSecret: values.clientSecret ?? "",
        password,
      };
    }
    return {
      method,
      email: values.email ?? "",
      password,
      ...(twoFactor && values.code
        ? { twoFactorProvider: twoFactor[0], twoFactorCode: values.code }
        : {}),
    };
  };

  const unlock = () =>
    run(async () => {
      const { data } = await api.post<VaultSession>(url, body());
      done(data);
      toast.success(t("unlock.done"));
      onUnlocked?.();
    });

  const lock = () =>
    run(async () => {
      await api.delete(url);
      done({ unlocked: false, email: null, expiresAt: null });
    });

  if (!session) {
    return failed ? (
      <p role="alert" className="text-small text-error">
        {failed}
      </p>
    ) : (
      <LoadingState compact />
    );
  }

  if (session.unlocked) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 text-small text-fg-dim" role="status">
          {t("unlock.unlockedAs", {
            email: session.email ?? "",
            until: session.expiresAt ? formatDateTime(session.expiresAt) : "",
          })}
        </span>
        <Button busy={busy} onClick={() => void lock()}>
          {t("unlock.lock")}
        </Button>
      </div>
    );
  }

  const field = (key: string, label: string, secret = false) => {
    const Field = secret ? PasswordInput : Input;
    return (
      <FormRow label={label} htmlFor={`${ids}-${key}`}>
        <Field
          id={`${ids}-${key}`}
          autoComplete={secret ? "new-password" : "off"}
          value={values[key] ?? ""}
          onChange={(event) =>
            setValues((before) => ({ ...before, [key]: event.target.value }))
          }
        />
      </FormRow>
    );
  };

  const ready =
    !!password &&
    (method === "sso"
      ? !!values.redirect?.trim()
      : method === "apikey"
        ? !!values.clientId?.trim() && !!values.clientSecret?.trim()
        : !!values.email?.trim() && (!twoFactor || !!values.code?.trim()));

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) void unlock();
      }}
    >
      <p className="text-small text-fg-dim">{t("unlock.intro")}</p>
      <ButtonGroup
        label={t("unlock.method")}
        value={method}
        onChange={(next: Method) => {
          setMethod(next);
          setTwoFactor(null);
        }}
        items={[
          { value: "sso", label: t("unlock.methods.sso") },
          { value: "password", label: t("unlock.methods.password") },
          { value: "apikey", label: t("unlock.methods.apikey") },
        ]}
      />
      {method === "sso" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button busy={busy && !ssoUrl} onClick={openSso}>
              {t("unlock.ssoOpen")}
            </Button>
            <span className="text-small text-fg-dim">
              {t(ssoUrl ? "unlock.ssoPaste" : "unlock.ssoHint")}
            </span>
          </div>
          {field("redirect", t("unlock.ssoAddress"))}
        </>
      )}
      {method === "password" && field("email", t("unlock.email"))}
      {method === "apikey" && (
        <>
          {field("clientId", t("unlock.clientId"))}
          {field("clientSecret", t("unlock.clientSecret"), true)}
        </>
      )}
      {field("password", t("unlock.masterPassword"), true)}
      {method === "password" && twoFactor && field("code", t("unlock.code"))}
      <FormActions>
        <Button type="submit" variant="primary" busy={busy} disabled={!ready}>
          {t("unlock.submit")}
        </Button>
      </FormActions>
    </form>
  );
}
