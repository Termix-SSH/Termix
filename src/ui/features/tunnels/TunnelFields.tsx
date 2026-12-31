import { useTranslation, type PluginHostRecord } from "@/app-api";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { ToolbarSelect } from "@/components/panel-layout";
import { Switch } from "@/components/switch";
import {
  listenWarning,
  socketEnds,
  LOCAL_SOCKET_FOLDER,
  type TunnelDraft,
} from "./tunnel-draft";

export type SetDraft = <K extends keyof TunnelDraft>(
  key: K,
  value: TunnelDraft[K],
) => void;

type EndName = "listen" | "send";

interface EndProps {
  draft: TunnelDraft;
  set: SetDraft;
  hosts: PluginHostRecord[];
}

/** Start at boot and how often to try again. */
export function RetrySection({
  draft,
  set,
}: {
  draft: TunnelDraft;
  set: SetDraft;
}) {
  const { t } = useTranslation();
  const clientRemote = draft.place === "client" && draft.mode === "remote";
  return (
    <SectionCard title={t("screen.sectionRetry")}>
      <FormRow
        label={t("screen.fieldBoot")}
        hint={t(
          draft.place === "server" ? "screen.bootServer" : "screen.bootClient",
        )}
      >
        <Switch
          aria-label={t("screen.fieldBoot")}
          checked={draft.autoStart}
          onCheckedChange={(value) => set("autoStart", value)}
        />
      </FormRow>
      <FormRow label={t("screen.fieldRetries")} htmlFor="tunnel-retries">
        <Input
          id="tunnel-retries"
          className="w-1/3"
          inputMode="numeric"
          value={draft.maxRetries}
          onChange={(e) => set("maxRetries", e.target.value)}
        />
      </FormRow>
      <FormRow
        label={t("screen.fieldRetryInterval")}
        htmlFor="tunnel-retry-interval"
      >
        <Input
          id="tunnel-retry-interval"
          className="w-1/3"
          inputMode="numeric"
          value={draft.retryInterval}
          onChange={(e) => set("retryInterval", e.target.value)}
        />
      </FormRow>
      <p className="text-small text-fg-dim">
        {clientRemote
          ? t("tunnels.clientRemoteServerNote")
          : t("hosts.tunnelRequirementsText")}
      </p>
    </SectionCard>
  );
}

/** The port or socket choice of one end, with its box. */
function EndInput({ field, draft, set, hosts }: EndProps & { field: EndName }) {
  const { t } = useTranslation();
  const listen = field === "listen";
  const dynamic = draft.mode === "dynamic";
  const socketKey = listen ? "listenSocket" : "sendSocket";
  const portKey = listen ? "listenPort" : "sendPort";
  const socket = dynamic ? null : draft[socketKey];
  const sockets = socketEnds(draft, draft.hostId, hosts);
  const allowed = !dynamic && (sockets[field] || socket !== null);
  // The desktop makes the socket it listens on in its own folder.
  const ownFolder =
    draft.place === "client" && draft.mode !== "remote" && listen;
  return (
    <>
      {allowed && (
        <ToolbarSelect<"port" | "socket">
          label={t(listen ? "screen.listenOnKind" : "screen.sendToKind")}
          value={socket === null ? "port" : "socket"}
          onChange={(kind) => set(socketKey, kind === "socket" ? "" : null)}
          options={[
            { value: "port", label: t("screen.endPort") },
            { value: "socket", label: t("screen.endSocket") },
          ]}
        />
      )}
      {socket === null ? (
        <Input
          id={`tunnel-${field}-port`}
          aria-label={t(listen ? "screen.listenPort" : "screen.sendPort")}
          className="w-1/3 shrink-0"
          inputMode="numeric"
          value={draft[portKey]}
          onChange={(e) => set(portKey, e.target.value)}
        />
      ) : (
        <Input
          id={`tunnel-${field}-socket`}
          aria-label={t(listen ? "screen.listenSocket" : "screen.sendSocket")}
          className="font-mono"
          value={socket}
          placeholder={ownFolder ? "docker.sock" : "/var/run/docker.sock"}
          onChange={(e) => set(socketKey, e.target.value)}
        />
      )}
    </>
  );
}

/** Only the far end of a server tunnel names a machine beside its socket. */
function takesAddress(draft: TunnelDraft, field: EndName): boolean {
  const onSocket =
    draft.mode !== "dynamic" &&
    draft[field === "listen" ? "listenSocket" : "sendSocket"] !== null;
  const far =
    draft.place === "server" &&
    (field === "listen") === (draft.mode === "remote");
  return !onSocket || far;
}

function ListenRow({
  draft,
  set,
  hosts,
  error,
}: EndProps & { error?: string }) {
  const { t } = useTranslation();
  // A server's remote tunnel listens on a host, so it offers their names.
  const hostNames = draft.place === "server" && draft.mode === "remote";
  const warning = listenWarning(draft);
  return (
    <>
      <FormRow
        label={t("screen.fieldListen")}
        hint={hostNames ? t("screen.remoteListenHint") : undefined}
        error={error}
      >
        <div className="flex gap-2">
          {takesAddress(draft, "listen") && (
            <Input
              id="tunnel-listen-address"
              aria-label={t("screen.listenAddress")}
              value={draft.listenAddress}
              placeholder={hostNames ? "localhost" : "127.0.0.1"}
              list={hostNames ? "tunnel-host-names" : undefined}
              onChange={(e) => set("listenAddress", e.target.value)}
            />
          )}
          <EndInput field="listen" draft={draft} set={set} hosts={hosts} />
        </div>
      </FormRow>
      {warning && (
        <p className="text-small text-warn" data-testid="listen-warning">
          {t(warning)}
        </p>
      )}
    </>
  );
}

function SendRow({ draft, set, hosts, error }: EndProps & { error?: string }) {
  const { t } = useTranslation();
  const hostNames = draft.place === "server" && draft.mode !== "remote";
  return (
    <FormRow
      label={t("screen.fieldSendTo")}
      hint={hostNames ? t("screen.sendHostHint") : undefined}
      error={error}
    >
      <div className="flex gap-2">
        {takesAddress(draft, "send") && (
          <Input
            id="tunnel-send-host"
            aria-label={t("screen.sendHost")}
            value={draft.sendHost}
            placeholder="127.0.0.1"
            list={hostNames ? "tunnel-host-names" : undefined}
            onChange={(e) => set("sendHost", e.target.value)}
          />
        )}
        <EndInput field="send" draft={draft} set={set} hosts={hosts} />
      </div>
    </FormRow>
  );
}

function SocketHint({ draft }: { draft: TunnelDraft }) {
  const { t } = useTranslation();
  if (draft.mode === "dynamic") return null;
  if (draft.listenSocket === null && draft.sendSocket === null) return null;
  const local =
    draft.listenSocket !== null &&
    draft.place === "client" &&
    draft.mode !== "remote";
  return (
    <p className="text-small text-fg-dim" data-testid="socket-hint">
      {local
        ? `${t("screen.localSocketHint", { folder: LOCAL_SOCKET_FOLDER })} `
        : null}
      {t("screen.dockerSocketHint")}
    </p>
  );
}

/** Where the tunnel listens and where it sends to. */
export function TunnelEndFields({
  draft,
  set,
  hosts,
  error,
}: EndProps & { error: (field: EndName) => string | undefined }) {
  return (
    <>
      <ListenRow
        draft={draft}
        set={set}
        hosts={hosts}
        error={error("listen")}
      />
      {draft.mode !== "dynamic" && (
        <SendRow draft={draft} set={set} hosts={hosts} error={error("send")} />
      )}
      <SocketHint draft={draft} />
    </>
  );
}
