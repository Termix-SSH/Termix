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

/** Opens a shared session, and again when it only dropped. */
function useSharedSession(source: ShareSource) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [live, setLive] = useState(false);
  const [lost, setLost] = useState<{ reason?: string } | null>(null);
  const [recording, setRecording] = useState<SessionRecording | null>(null);
  const password = useRef<string | undefined>(undefined);
  const started = useRef(0);
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const open = useCallback(async (typed?: string) => {
    if (typed !== undefined) password.current = typed;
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

  return {
    opened,
    live,
    lost,
    recording,
    open,
    closed,
    ready: () => setLive(true),
    setRecording,
  };
}

/** Someone else's live session, from a link or shared with this account. */
function SharedSession({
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
  const session = useSharedSession(source);
  const { opened, live, lost, recording, open } = session;

  const share = opened?.kind === "ready" ? opened.share : null;
  const readOnly = share?.permissionLevel === "read-only";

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
          control={!readOnly}
          origin={sharingOrigin()}
          isVisible={isVisible}
          onReady={session.ready}
          onClosed={(reason) => void session.closed(reason)}
          onRecording={session.setRecording}
        />
      )}
      {live && share && (
        <>
          {readOnly && (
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
          onSubmit={(value) => void open(value)}
        />
      ) : (
        !live && (
          <NotWatching
            opened={opened}
            lost={lost}
            byLink={"link" in source}
            inTab={!!tabId}
            onRetry={() => void open()}
          />
        )
      )}
    </Pane>
  );
}

/** On its way in, or why it is not. */
function NotWatching({
  opened,
  lost,
  byLink,
  inTab,
  onRetry,
}: {
  opened: Opened | null;
  lost: { reason?: string } | null;
  byLink: boolean;
  inTab: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`features.session-sharing.${key}`);
  const gone = opened?.kind === "gone";
  let status: "connecting" | "error" | "disconnected" = "connecting";
  if (lost) status = "disconnected";
  else if (opened?.kind === "failed") status = "error";
  let stopped: { title: string; hint?: string } | null = null;
  if (gone) {
    stopped = {
      title: tr("guest.gone"),
      hint: tr(byLink ? "guest.goneHint" : "guest.endedHint"),
    };
  } else if (opened?.kind === "busy") stopped = { title: tr("guest.busy") };

  return (
    <ConnectionScreen
      status={status}
      message={tr("guest.title")}
      errorDetail={lost?.reason}
      disconnectedMessage={tr("guest.lost")}
      unavailable={stopped}
      onManualRetry={gone ? undefined : onRetry}
      onClose={inTab ? undefined : false}
    />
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
