import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { useTranslation } from "react-i18next";
import type { StandaloneViewProps, TabProps } from "@/app-api";
import { Button } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { FormRow } from "@/components/form-row";
import { EyeIcon } from "@/components/icons";
import { Pane } from "@/components/pane";
import { PasswordInput } from "@/components/password-input";
import { PanePrompt } from "@/components/surface/surface-scope";
import { RecordingMark } from "@/features/session-recording/RecordingMark";
import { PluginComponent } from "@/plugin-host/component-registry";
import { SessionMark } from "@/shell/frame/SessionMark";
import type { SessionRecording } from "@/types/session-recording/live";
import type { SharedViewerProps } from "@/types/session-sharing/viewer";
import {
  openShare,
  sharingOrigin,
  type Opened,
  type ShareSource,
} from "./sharing-api";

/** A session that drops sooner than this is not opened again on its own. */
const SETTLED_MS = 5000;

const Viewer = PluginComponent as unknown as ComponentType<
  SharedViewerProps & { id: string; protocol: string }
>;

/** Someone else's live session, from a link or shared with this account. */
export function SharedSession({
  source,
  tabId,
  isVisible = true,
}: {
  source: ShareSource;
  tabId?: string;
  isVisible?: boolean;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`features.session-sharing.${key}`);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [live, setLive] = useState(false);
  const [lost, setLost] = useState<{ reason?: string } | null>(null);
  const [recording, setRecording] = useState<SessionRecording | null>(null);
  const password = useRef<string | undefined>(undefined);
  const started = useRef(0);
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const open = useCallback(async () => {
    setLost(null);
    setLive(false);
    setRecording(null);
    setOpened(null);
    const next = await openShare(sourceRef.current, password.current);
    started.current = Date.now();
    setOpened(next);
  }, []);
  useEffect(() => void open(), [open]);

  // The server says if it ended or only dropped.
  const closed = async (reason?: string) => {
    const settled = Date.now() - started.current > SETTLED_MS;
    setLive(false);
    if (settled) return open();
    setLost({ reason });
    const next = await openShare(sourceRef.current, password.current);
    if (next.kind === "gone") setOpened(next);
  };

  const share = opened?.kind === "ready" ? opened.share : null;
  const stopped =
    opened?.kind === "gone"
      ? {
          title: tr("guest.gone"),
          hint: tr("link" in source ? "guest.goneHint" : "guest.endedHint"),
        }
      : opened?.kind === "busy"
        ? { title: tr("guest.busy") }
        : null;
  const failed = !!lost || opened?.kind === "failed";

  return (
    <Pane className="relative h-full w-full overflow-hidden">
      {share && !lost && (
        <Viewer
          key={share.token}
          id={
            share.protocol === "ssh"
              ? "ssh-terminal.shared"
              : "remote-desktop.shared"
          }
          protocol={share.protocol}
          token={share.token}
          control={share.permissionLevel === "read-write"}
          origin={sharingOrigin()}
          isVisible={isVisible}
          onReady={() => setLive(true)}
          onClosed={(reason) => void closed(reason)}
          onRecording={setRecording}
        />
      )}
      {live && share && (
        <>
          {share.permissionLevel === "read-only" && (
            <SessionMark
              tabId={tabId}
              below={!!recording}
              mark={<EyeIcon />}
              text={tr("level.read-only")}
            />
          )}
          <RecordingMark recording={recording} tabId={tabId} />
        </>
      )}
      {opened?.kind === "password" ? (
        <PasswordPrompt
          wrong={opened.wrong}
          onSubmit={(value) => {
            password.current = value;
            void open();
          }}
        />
      ) : (
        !live && (
          <ConnectionScreen
            status={failed ? (lost ? "disconnected" : "error") : "connecting"}
            message={tr("guest.title")}
            errorDetail={lost?.reason}
            disconnectedMessage={tr("guest.lost")}
            unavailable={stopped}
            onManualRetry={
              opened?.kind === "gone" ? undefined : () => void open()
            }
            onClose={tabId ? undefined : false}
          />
        )
      )}
    </Pane>
  );
}

function PasswordPrompt({
  wrong,
  onSubmit,
}: {
  wrong: boolean;
  onSubmit: (password: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [value, setValue] = useState("");
  return (
    <PanePrompt
      open
      layer="connection"
      title={t("features.session-sharing.guest.title")}
      description={t("features.session-sharing.guest.passwordHint")}
      onCancel={() => {}}
      actions={
        <Button type="submit" form={id} variant="primary" disabled={!value}>
          {t("features.session-sharing.guest.join")}
        </Button>
      }
    >
      <form
        id={id}
        onSubmit={(event) => {
          event.preventDefault();
          if (value) onSubmit(value);
        }}
      >
        <FormRow
          label={t("features.session-sharing.dialog.password")}
          error={
            wrong
              ? t("features.session-sharing.guest.passwordWrong")
              : undefined
          }
        >
          <PasswordInput
            autoFocus
            autoComplete="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </FormRow>
      </form>
    </PanePrompt>
  );
}

/** `?view=shared&token=...`, for anyone with the link. */
export function SharedPage({ params }: StandaloneViewProps) {
  return (
    <div className="h-dvh w-full">
      <SharedSession source={{ link: params.get("token") ?? "" }} />
    </div>
  );
}

/** A session shared with this account, opened from the Hosts page. */
export function SharedTab({ tab, isVisible }: TabProps) {
  return (
    <SharedSession
      source={{ shareId: String(tab.data?.shareId ?? "") }}
      tabId={tab.id}
      isVisible={isVisible}
    />
  );
}
