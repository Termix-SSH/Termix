import { useEffect, useState } from "react";
import { useTranslation } from "@/app-api";

import { toast } from "sonner";
import { AlertCircle, Loader2, X } from "lucide-react";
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

type Step = "server" | "signin" | "choose" | "finishing";

interface LinkServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLinked: (status: SyncStatus) => void;
  /** Sign back in to the server this desktop is already linked to. */
  relogin?: { serverUrl: string };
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

// What was last typed for a server, kept in memory for this run of the app,
// so trying again (or the dialog opening anew) still sends the proxy headers
// a login proxy needs. Never written to disk.
let lastTarget: ServerTarget | null = null;

/** Test seam. */
export function forgetLastLinkTarget(): void {
  lastTarget = null;
}

export function LinkServerDialog({
  open,
  onOpenChange,
  onLinked,
  relogin,
}: LinkServerDialogProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>(relogin ? "signin" : "server");
  const [savedUrls, setSavedUrls] = useState<string[]>(getSavedServerUrls);
  const [target, setTargetState] = useState<ServerTarget>(() =>
    !relogin && lastTarget
      ? lastTarget
      : {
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
      if (!relogin) lastTarget = value;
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
    window.electronAPI
      ?.invoke?.("get-previous-server-url")
      .then((result) => {
        const url = (result as { serverUrl?: string | null } | null)?.serverUrl;
        if (url) {
          setTarget((current) =>
            current.serverUrl ? current : { ...current, serverUrl: url },
          );
        }
      })
      .catch(() => {});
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
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold" htmlFor="sync-server-url">
              {t("sync.wizard.serverUrl")}
            </label>
            <Input
              id="sync-server-url"
              autoFocus
              className="rounded-none"
              placeholder="https://termix.example.com"
              value={target.serverUrl}
              onChange={(event) =>
                setTarget({ ...target, serverUrl: event.target.value })
              }
            />
            <p className="text-[10px] text-muted-foreground">
              {t("sync.wizard.serverUrlHint")}
            </p>
            {!relogin && savedUrls.length > 0 && (
              <div className="flex flex-col gap-1 pt-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {t("sync.wizard.savedServers")}
                </span>
                {savedUrls.map((url) => (
                  <div
                    key={url}
                    className="flex items-center border border-border hover:bg-muted"
                  >
                    <button
                      type="button"
                      className="flex-1 min-w-0 truncate px-2 py-1.5 text-left font-mono text-xs"
                      onClick={() => setTarget({ ...target, serverUrl: url })}
                    >
                      {url}
                    </button>
                    <button
                      type="button"
                      title={t("sync.wizard.removeServer")}
                      className="px-2 py-1.5 text-muted-foreground hover:text-destructive"
                      onClick={() => setSavedUrls(forgetServerUrl(url))}
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {problem && (
            <div className="flex gap-2 border border-destructive/40 bg-destructive/10 p-2.5 text-xs">
              <AlertCircle className="size-4 shrink-0 text-destructive" />
              <span>{problem}</span>
            </div>
          )}

          {(problemKind === "tls_untrusted" ||
            target.allowInvalidCertificate) && (
            <div className="flex items-center justify-between gap-3 border border-border p-2.5">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-medium">
                  {t("sync.proxy.allowInvalidCertificate")}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {t("sync.proxy.allowInvalidCertificateHint")}
                </span>
              </div>
              <Switch
                checked={!!target.allowInvalidCertificate}
                onCheckedChange={(checked) =>
                  setTarget({ ...target, allowInvalidCertificate: checked })
                }
              />
            </div>
          )}

          <button
            type="button"
            className="self-start text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground"
            onClick={() => setShowAdvanced((value) => !value)}
          >
            {showAdvanced
              ? t("sync.wizard.hideProxySettings")
              : t("sync.wizard.showProxySettings")}
          </button>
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
            <Button
              type="button"
              variant="outline"
              className="rounded-none"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="outline"
              type="submit"
              className="rounded-none border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand dark:border-accent-brand/40 dark:bg-transparent dark:hover:bg-accent-brand/10"
              disabled={checking || !target.serverUrl.trim()}
            >
              {checking && <Loader2 className="size-4 animate-spin" />}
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
          {finishError && (
            <div className="flex gap-2 border border-destructive/40 bg-destructive/10 p-2.5 text-xs">
              <AlertCircle className="size-4 shrink-0 text-destructive" />
              <span>{finishError}</span>
            </div>
          )}
          {(
            [
              {
                value: "merge",
                title: t("sync.wizard.mergeTitle"),
                body: t("sync.wizard.mergeBody", { count: localTotal }),
              },
              {
                value: "replace",
                title: t("sync.wizard.replaceTitle"),
                body: t("sync.wizard.replaceBody", { count: localTotal }),
              },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setMode(option.value)}
              className={`text-left border p-3 flex flex-col gap-1 transition-colors ${
                mode === option.value
                  ? "border-accent-brand bg-accent-brand/10"
                  : "border-border hover:bg-muted/40"
              }`}
            >
              <span className="text-sm font-semibold">{option.title}</span>
              <span className="text-xs text-muted-foreground">
                {option.body}
              </span>
            </button>
          ))}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className="rounded-none"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="outline"
              type="button"
              className="rounded-none border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand dark:border-accent-brand/40 dark:bg-transparent dark:hover:bg-accent-brand/10"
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

  // The wizard takes over the panel, tab or onboarding step it opens from.
  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      width="wide"
      scroll={!wide}
    >
      {!wide && (
        <p className="text-xs text-muted-foreground">
          {description} {step === "server" && <DocsLink core="desktopSync" />}
        </p>
      )}
      {content}
    </InlineView>
  );
}
