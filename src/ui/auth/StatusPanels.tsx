import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { CheckCircleIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { Pane } from "@/components/pane";
import {
  canOpenLogFolder,
  canRestartApp,
  openLogFolder,
  restartApp,
  type EmbeddedServerFailure,
} from "@/lib/embedded-server-status";
import { LoginFrame } from "./LoginFrame";

/** A blank page with a late spinner while the page finds its footing. */
export function LoginChecking() {
  return (
    <Pane className="fixed inset-0 flex">
      <LoadingState className="flex-1" />
    </Pane>
  );
}

const DOWN_TEXT = {
  starting: ["auth.server.starting", "auth.server.startingText"],
  unreachable: ["errors.databaseConnection", "auth.server.unreachableText"],
  refused: ["auth.server.refused", "auth.server.refusedText"],
} as const;

/** The server is starting, not reachable, or refuses this address. */
export function ServerDownPanel({ state }: { state: keyof typeof DOWN_TEXT }) {
  const { t } = useTranslation();
  const starting = state === "starting";
  const [title, description] = DOWN_TEXT[state];
  return (
    <LoginFrame title={t(title)} description={t(description)}>
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        {starting && <LoadingState compact className="px-0" />}
        {!starting && (
          <Button className="w-full" onClick={() => window.location.reload()}>
            {t("common.reload")}
          </Button>
        )}
      </div>
    </LoginFrame>
  );
}

/** The open page is older than what the server now serves. */
export function UpdatedPanel() {
  const { t } = useTranslation();
  return (
    <LoginFrame
      title={t("auth.updated.title")}
      description={t("auth.updated.text")}
    >
      <Button
        variant="primary"
        className="w-full"
        onClick={() => window.location.reload()}
      >
        {t("common.reload")}
      </Button>
    </LoginFrame>
  );
}

/** The mobile or desktop app took over after the login. */
export function HandedOffPanel() {
  const { t } = useTranslation();
  return (
    <Pane
      as="main"
      className="fixed inset-0 flex items-center justify-center gap-2 text-normal text-fg-dim"
    >
      <CheckCircleIcon className="size-icon text-ok" />
      <p role="status">{t("auth.redirectingToApp")}</p>
    </Pane>
  );
}

function failureText(
  failure: EmbeddedServerFailure,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (failure.reason === "port-in-use") {
    return failure.port !== null
      ? t("messages.embeddedServerPortInUse", { port: failure.port })
      : t("messages.embeddedServerPortInUseUnknownPort");
  }
  if (failure.reason === "old-database")
    return t("messages.embeddedServerOldDatabase");
  if (failure.reason === "native-module")
    return t("messages.embeddedServerNativeModule");
  if (failure.reason === "data-folder")
    return t("messages.embeddedServerDataFolder");
  return t("messages.embeddedServerCrashed");
}

/** The desktop app's own server stopped and will not come back. */
export function ServerFailurePanel({
  failure,
}: {
  failure: EmbeddedServerFailure;
}) {
  const { t } = useTranslation();
  return (
    <LoginFrame
      title={t("errors.embeddedServerFailed")}
      description={failureText(failure, t)}
    >
      {failure.lines.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-small text-fg-dim">
            {t("messages.embeddedServerLastLines")}
          </p>
          <Pane edge="top" className="max-h-dialog overflow-auto py-2">
            <pre
              translate="no"
              className="select-text whitespace-pre-wrap break-all font-mono text-small"
            >
              {failure.lines.join("\n")}
            </pre>
          </Pane>
        </div>
      )}
      {canRestartApp() && (
        <Button
          variant="primary"
          className="w-full"
          onClick={() => void restartApp()}
        >
          {t("messages.embeddedServerRestart")}
        </Button>
      )}
      {canOpenLogFolder() && (
        <Button className="w-full" onClick={() => void openLogFolder()}>
          {t("messages.embeddedServerOpenLogFolder")}
        </Button>
      )}
    </LoginFrame>
  );
}

/**
 * The desktop app signs in to its own server by itself. This shows only
 * after a sign out on purpose, or when the local server said no.
 */
export function LocalDesktopPanel({
  signedOut,
  onContinue,
}: {
  signedOut: boolean;
  onContinue: () => void;
}) {
  const { t } = useTranslation();
  return (
    <LoginFrame
      title={t(
        signedOut
          ? "auth.localDesktopSignedOut"
          : "auth.localDesktopUnavailable",
      )}
      description={t(
        signedOut
          ? "auth.localDesktopSignedOutDesc"
          : "auth.localDesktopUnavailableDesc",
      )}
    >
      <Button variant="primary" className="w-full" onClick={onContinue}>
        {t(signedOut ? "auth.continueLocalDesktop" : "auth.retryLocalDesktop")}
      </Button>
    </LoginFrame>
  );
}
