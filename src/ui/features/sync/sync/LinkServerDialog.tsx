import { useEffect, useState } from "react";
import { useTranslation } from "@/app-api";

import { toast } from "sonner";
import { ChevronDownIcon, ChevronRightIcon, XIcon } from "@/components/icons";
import { ErrorLine, FormRow } from "@/components/form-row";
import { ShortFormLayout } from "@/components/layouts/layouts";
import { ListRow } from "@/components/list";
import { Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import { Spinner } from "@/components/spinner";
import { Button } from "@/components/button";
import { DocsLink } from "@/components/docs-link";
import { InlineView } from "@/components/surface/surface-scope";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";
import { LoadingState } from "@/components/loading-state";
import { ElectronLoginForm } from "./ElectronLoginForm";
import {
  completeLink,
  getLinkPreview,
  probeServer,
  reloginLink,
  type ProbeProblem,
  type ServerTarget,
  type SyncStatus,
} from "./api";
import { ProxySettingsFields } from "./ProxySettingsFields";
import {
  forgetServerUrl,
  getSavedServerUrls,
  rememberServerUrl,
} from "./saved-servers";
import { desktopBridge } from "@/lib/desktop-bridge";
import {
  getLastLinkTarget,
  setLastLinkTarget,
} from "@/features/sync/sync/last-link-target";

type Step = "server" | "signin" | "choose" | "finishing";

interface LinkServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLinked: (status: SyncStatus) => void;
  /** Sign back in to the server this desktop is already linked to. */
  relogin?: { serverUrl: string };
  /** Fills the window by itself, with no page around it, like the first run. */
  standalone?: boolean;
}

function problemText(
  t: (key: string, options?: Record<string, unknown>) => string,
  problem: ProbeProblem | undefined,
  message: string | undefined,
): string {
  switch (problem) {
    case "invalid_url":
      return t("sync.problems.invalidUrl");
    case "tls_untrusted":
      return t("sync.problems.tlsUntrusted");
    case "basic_auth_required":
      return t("sync.problems.basicAuthRequired");
    case "proxy_login":
      return t("sync.problems.proxyLogin");
    case "client_cert_invalid":
      return t("sync.problems.clientCertInvalid");
    case "not_termix":
      return t("sync.problems.notTermix");
    case "sync_off":
      return t("sync.problems.syncOff");
    case "version_mismatch":
      return t("sync.problems.versionMismatch");
    case "different_account":
      return t("sync.problems.differentAccount");
    default:
      return message
        ? t("sync.problems.unreachableWithReason", { reason: message })
        : t("sync.problems.unreachable");
  }
}

export function LinkServerDialog({
  open,
  onOpenChange,
  onLinked,
  relogin,
  standalone,
}: LinkServerDialogProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>(relogin ? "signin" : "server");
  const [savedUrls, setSavedUrls] = useState<string[]>(getSavedServerUrls);
  const [target, setTargetState] = useState<ServerTarget>(
    () =>
      (!relogin && getLastLinkTarget()) || {
        serverUrl: relogin?.serverUrl ?? "",
        customHeaders: [],
        basicAuth: null,
        clientCert: null,
        allowInvalidCertificate: false,
      },
  );
  const setTarget: typeof setTargetState = (next) =>
    setTargetState((current) => {
      const value = typeof next === "function" ? next(current) : next;
      if (!relogin) setLastLinkTarget(value);
      return value;
    });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [problemKind, setProblemKind] = useState<ProbeProblem | null>(null);
  const [serverName, setServerName] = useState<string | undefined>();
  const [token, setToken] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [finishError, setFinishError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(relogin ? "signin" : "server");
    setProblem(null);
    setProblemKind(null);
    setToken(null);
    setFinishError(null);
    setMode("merge");
    if (relogin) {
      setTarget((current) => ({ ...current, serverUrl: relogin.serverUrl }));
      return;
    }
    // An older version of the app may have saved a server address.
    desktopBridge()
      ?.invoke?.("get-previous-server-url")
      .then((result) => {
        const url = result?.serverUrl;
        if (url) {
          setTarget((current) =>
            current.serverUrl ? current : { ...current, serverUrl: url },
          );
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setTarget is a wrapper that changes every render
  }, [open, relogin]);

  const handleCheck = async (override?: ServerTarget) => {
    const current = override ?? target;
    setChecking(true);
    setProblem(null);
    setProblemKind(null);
    try {
      const result = await probeServer(current);
      if (!result.ok) {
        setProblemKind(result.problem ?? null);
        setProblem(problemText(t, result.problem, result.message));
        if (
          result.problem === "basic_auth_required" ||
          result.problem === "proxy_login" ||
          result.problem === "client_cert_invalid"
        ) {
          setShowAdvanced(true);
        }
        if (result.problem === "basic_auth_required" && !current.basicAuth) {
          setTarget((current) => ({
            ...current,
            basicAuth: { username: "", password: "" },
          }));
        }
        return;
      }
      setTarget((current) => ({
        ...current,
        serverUrl: result.serverUrl ?? current.serverUrl,
      }));
      setServerName(result.name);
      setStep("signin");
    } catch {
      setProblem(problemText(t, "unreachable", undefined));
    } finally {
      setChecking(false);
    }
  };

  const finish = async (sessionToken: string, chosen: "merge" | "replace") => {
    setStep("finishing");
    setFinishError(null);
    try {
      const status = await completeLink({
        ...target,
        token: sessionToken,
        mode: chosen,
        serverName,
      });
      rememberServerUrl(target.serverUrl);
      toast.success(t("sync.wizard.linked"));
      onLinked(status);
      onOpenChange(false);
    } catch (error) {
      const data = (
        error as {
          response?: { data?: { problem?: ProbeProblem; message?: string } };
        }
      )?.response?.data;
      setFinishError(problemText(t, data?.problem, data?.message));
      setStep("choose");
    }
  };

  const handleSignedIn = async (sessionToken: string | null) => {
    if (!sessionToken) return;
    if (relogin) {
      try {
        const status = await reloginLink(sessionToken);
        toast.success(t("sync.wizard.signedInAgain"));
        onLinked(status);
        onOpenChange(false);
      } catch (error) {
        const data = (
          error as {
            response?: {
              data?: {
                error?: string;
                problem?: ProbeProblem;
                message?: string;
              };
            };
          }
        )?.response?.data;
        throw new Error(
          data?.error === "different_account"
            ? t("sync.problems.differentAccount")
            : problemText(t, data?.problem, data?.message),
        );
      }
      return;
    }
    setToken(sessionToken);
    const preview = await getLinkPreview().catch(() => ({}));
    setCounts(preview);
    const total = Object.values(preview).reduce((sum, count) => sum + count, 0);
    if (total === 0) {
      await finish(sessionToken, "merge");
      return;
    }
    setStep("choose");
  };

  const localTotal = Object.values(counts).reduce(
    (sum, count) => sum + count,
    0,
  );
  const wide = step === "signin";

  const title = relogin
    ? t("sync.wizard.reloginTitle")
    : t("sync.wizard.title");
  const description =
    step === "server"
      ? t("sync.wizard.serverDescription")
      : step === "signin"
        ? t("sync.wizard.signinDescription", { url: target.serverUrl })
        : step === "choose"
          ? t("sync.wizard.chooseDescription")
          : t("sync.wizard.finishingDescription");
  const content = (
    <>
      {step === "server" && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleCheck();
          }}
        >
          <div className="flex flex-col gap-1">
            <label className="text-normal text-fg" htmlFor="sync-server-url">
              {t("sync.wizard.serverUrl")}
            </label>
            <Input
              id="sync-server-url"
              autoFocus
              placeholder="https://termix.example.com"
              value={target.serverUrl}
              onChange={(event) =>
                setTarget({ ...target, serverUrl: event.target.value })
              }
            />
            <p className="text-small text-fg-dim">
              {t("sync.wizard.serverUrlHint")}
            </p>
            {!relogin && savedUrls.length > 0 && (
              <div className="flex flex-col gap-1 pt-1">
                <span className="text-small text-fg-dim">
                  {t("sync.wizard.savedServers")}
                </span>
                <div role="group" aria-label={t("sync.wizard.savedServers")}>
                  {savedUrls.map((url) => (
                    <ListRow
                      key={url}
                      title={<span className="font-mono">{url}</span>}
                      selected={target.serverUrl === url}
                      onSelect={() => setTarget({ ...target, serverUrl: url })}
                      menu={[
                        {
                          id: "forget",
                          label: t("sync.wizard.removeServer"),
                          icon: <XIcon />,
                          onSelect: () => setSavedUrls(forgetServerUrl(url)),
                        },
                      ]}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {problem && <ErrorLine>{problem}</ErrorLine>}

          {(problemKind === "tls_untrusted" ||
            target.allowInvalidCertificate) && (
            <div className="flex items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-normal text-fg">
                  {t("sync.proxy.allowInvalidCertificate")}
                </span>
                <span className="text-small text-fg-dim">
                  {t("sync.proxy.allowInvalidCertificateHint")}
                </span>
              </div>
              <Switch
                aria-label={t("sync.proxy.allowInvalidCertificate")}
                checked={!!target.allowInvalidCertificate}
                onCheckedChange={(checked) =>
                  setTarget({ ...target, allowInvalidCertificate: checked })
                }
              />
            </div>
          )}

          <Button
            type="button"
            variant="ghost"
            className="self-start"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((value) => !value)}
          >
            {showAdvanced ? <ChevronDownIcon /> : <ChevronRightIcon />}
            {showAdvanced
              ? t("sync.wizard.hideProxySettings")
              : t("sync.wizard.showProxySettings")}
          </Button>
          {showAdvanced && (
            <ProxySettingsFields
              customHeaders={target.customHeaders ?? []}
              basicAuth={target.basicAuth ?? null}
              clientCert={target.clientCert ?? null}
              onChange={(next) => setTarget({ ...target, ...next })}
              serverUrl={target.serverUrl}
              onProxySignedIn={(customHeaders) =>
                void handleCheck({ ...target, customHeaders })
              }
            />
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={checking || !target.serverUrl.trim()}
            >
              {checking && <Spinner decorative />}
              {t("sync.wizard.continue")}
            </Button>
          </div>
        </form>
      )}

      {step === "signin" && (
        <div className="flex-1 min-h-0">
          <ElectronLoginForm
            serverUrl={target.serverUrl}
            targetPurpose="link"
            onAuthSuccess={handleSignedIn}
            onChangeServer={() =>
              relogin ? onOpenChange(false) : setStep("server")
            }
          />
        </div>
      )}

      {step === "choose" && (
        <div className="flex flex-col gap-3">
          {finishError && <ErrorLine>{finishError}</ErrorLine>}
          <FormRow
            label={t("sync.wizard.modeLabel")}
            hint={
              mode === "merge"
                ? t("sync.wizard.mergeBody", { count: localTotal })
                : t("sync.wizard.replaceBody", { count: localTotal })
            }
          >
            <ToolbarSelect<"merge" | "replace">
              label={t("sync.wizard.modeLabel")}
              value={mode}
              onChange={setMode}
              options={[
                { value: "merge", label: t("sync.wizard.mergeTitle") },
                { value: "replace", label: t("sync.wizard.replaceTitle") },
              ]}
              className="self-start"
            />
          </FormRow>
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!token}
              onClick={() => token && void finish(token, mode)}
            >
              {t("sync.wizard.link")}
            </Button>
          </div>
        </div>
      )}

      {step === "finishing" && (
        <LoadingState compact label={t("sync.wizard.linking")} />
      )}
    </>
  );

  const text = (
    <p className="text-small text-fg-dim">
      {description}{" "}
      {step === "server" && <DocsLink core="desktopSync" variant="text" />}
    </p>
  );

  if (standalone) {
    if (!open) return null;
    return (
      <Pane className="absolute inset-0 flex flex-col">
        {wide ? (
          content
        ) : (
          <ShortFormLayout
            header={
              <header className="flex flex-col gap-1">
                <h1 className="text-title font-strong">{title}</h1>
                {text}
              </header>
            }
          >
            {content}
          </ShortFormLayout>
        )}
      </Pane>
    );
  }

  // The wizard takes over the panel or tab it opens from.
  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      scroll={!wide}
    >
      {!wide && text}
      {content}
    </InlineView>
  );
}
