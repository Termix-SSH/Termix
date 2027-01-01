import { useEffect, useState } from "react";
import { useTranslation } from "@/app-api";

import { toast } from "sonner";
import { ShortFormLayout } from "@/components/layouts/layouts";
import { Pane } from "@/components/pane";
import { DocsLink } from "@/components/docs-link";
import { InlineView } from "@/components/surface/surface-scope";
import { LoadingState } from "@/components/loading-state";
import { ElectronLoginForm } from "./ElectronLoginForm";
import {
  completeLink,
  getLinkPreview,
  reloginLink,
  type ServerTarget,
  type SyncStatus,
} from "./api";
import { answerText } from "./link-problems";
import { ChooseStep, ServerStep } from "./LinkSteps";
import { rememberServerUrl } from "./saved-servers";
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

/** A brand new app has these too, so they are no data to ask about. */
const SETTINGS = new Set([
  "hostDefaults",
  "userPreferences",
  "pluginUserSettings",
]);

export function LinkServerDialog({
  open,
  onOpenChange,
  onLinked,
  relogin,
  standalone,
}: LinkServerDialogProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>(relogin ? "signin" : "server");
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
  const [serverName, setServerName] = useState<string | undefined>();
  const [token, setToken] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [finishError, setFinishError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(relogin ? "signin" : "server");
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
      setFinishError(answerText(t, error));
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
        throw new Error(answerText(t, error));
      }
      return;
    }
    setToken(sessionToken);
    const preview = Object.fromEntries(
      Object.entries(await getLinkPreview().catch(() => ({}))).filter(
        ([type]) => !SETTINGS.has(type),
      ),
    );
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
  const description = {
    server: t("sync.wizard.serverDescription"),
    signin: t("sync.wizard.signinDescription", { url: target.serverUrl }),
    choose: t("sync.wizard.chooseDescription"),
    finishing: t("sync.wizard.finishingDescription"),
  }[step];
  const content = (
    <>
      {step === "server" && (
        <ServerStep
          target={target}
          setTarget={setTarget}
          onFound={(name) => {
            setServerName(name);
            setStep("signin");
          }}
          onCancel={() => onOpenChange(false)}
        />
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
        <ChooseStep
          count={localTotal}
          error={finishError}
          mode={mode}
          onMode={setMode}
          onLink={() => token && void finish(token, mode)}
          onCancel={() => onOpenChange(false)}
        />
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
