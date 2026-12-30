import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { BrowserSignInDialog } from "@/ssh/dialogs/BrowserSignInDialog";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { SSHAuthDialog } from "@/ssh/dialogs/SSHAuthDialog";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";
import type { DockerHost, DockerValidation } from "./types";
import type { DockerConnection } from "./use-docker-connection";

const hostTarget = (host: DockerHost) =>
  `${host.username ? `${host.username}@` : ""}${host.ip}:${host.port}`;

const UNAVAILABLE: Record<string, string> = {
  NOT_INSTALLED: "notInstalled",
  PERMISSION_DENIED: "noRights",
  SUDO_FAILED: "sudoFailed",
  DAEMON_NOT_RUNNING: "notRunning",
  DOCKER_DISABLED: "disabled",
};

/** Says why Docker can't be used and offers the way forward. */
function unavailableText(
  validation: DockerValidation,
  t: (key: string) => string,
) {
  const key = UNAVAILABLE[validation.code ?? ""];
  if (!key) {
    return {
      title: t("docker.unavailable.title"),
      hint: validation.error || t("docker.error"),
    };
  }
  return {
    title: t(`docker.unavailable.${key}.title`),
    hint: t(`docker.unavailable.${key}.hint`),
  };
}

export function DockerPrompts({
  connection,
  host,
}: {
  connection: DockerConnection;
  host: DockerHost;
}) {
  const hostInfo = {
    ip: host.ip,
    port: host.port,
    username: host.username ?? "",
    name: host.name,
  };
  const { prompt } = connection;
  return (
    <>
      <TOTPDialog
        isOpen={prompt?.kind === "totp"}
        prompt={prompt?.prompt ?? ""}
        mode={prompt?.isPassword ? "password" : "totp"}
        onSubmit={(code) => void connection.submitTotp(code)}
        onCancel={connection.cancel}
      />
      <BrowserSignInDialog
        isOpen={prompt?.kind === "browser"}
        label={prompt?.label ?? ""}
        url={prompt?.url ?? ""}
        code={prompt?.code ?? ""}
        onContinue={() => void connection.continueBrowser()}
        onCancel={connection.cancel}
        onOpenUrl={connection.openBrowserUrl}
      />
      <PassphraseDialog
        isOpen={connection.askPassphrase}
        onSubmit={(passphrase) => void connection.submitPassphrase(passphrase)}
        onCancel={connection.cancel}
        hostInfo={hostInfo}
      />
      {connection.askFactor && (
        <ConnectVerifyPrompt
          onVerified={connection.factorVerified}
          onCancel={connection.cancel}
        />
      )}
      <SSHAuthDialog
        isOpen={connection.auth !== null}
        reason={connection.auth ?? "no_keyboard"}
        onSubmit={(credentials) => void connection.submitAuth(credentials)}
        onCancel={connection.cancel}
        hostInfo={hostInfo}
      />
    </>
  );
}

/** Docker can't be used on this host, and why. */
export function DockerUnavailable({
  host,
  validation,
  onCheckAgain,
  onSettings,
}: {
  host: DockerHost;
  validation: DockerValidation;
  onCheckAgain: () => void;
  /** Missing where the host can't be edited from here. */
  onSettings?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ConnectionScreen
      status="error"
      message={hostTarget(host)}
      unavailable={{
        ...unavailableText(validation, t),
        action: (
          <>
            <Button variant="primary" onClick={onCheckAgain}>
              {t("docker.unavailable.checkAgain")}
            </Button>
            {onSettings && (
              <Button onClick={onSettings}>
                {t("docker.unavailable.settings")}
              </Button>
            )}
          </>
        ),
      }}
    />
  );
}

export function DockerConnecting({
  host,
  connection,
  onEditHost,
  onOpenTerminal,
  onClose,
}: {
  host: DockerHost;
  connection: DockerConnection;
  onEditHost?: () => void;
  onOpenTerminal?: () => void;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const { retry } = connection;
  return (
    <ConnectionScreen
      status={connection.busy ? "connecting" : retry.status}
      message={
        connection.validating ? t("docker.validating") : t("docker.connecting")
      }
      host={host.name || host.ip}
      detail={hostTarget(host)}
      attempt={retry.attempt}
      maxAttempts={retry.maxAttempts}
      nextRetryInMs={retry.nextRetryInMs}
      onManualRetry={retry.retryNow}
      onEditHost={onEditHost}
      onOpenTerminal={onOpenTerminal}
      noAnswerAction={<WakeButton hostId={host.id} />}
      checkAction={<CheckButton hostId={host.id} />}
      onClose={onClose}
    />
  );
}
