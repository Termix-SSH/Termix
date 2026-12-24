import { mirrored } from "@/i18n/direction";
import { Suspense, lazy } from "react";
import { useTranslation } from "@/app-api";
import { Button, ButtonGroup, IconButton } from "@/components/button";
import { HostPickerView } from "@/components/host-picker";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  DeviceDesktopIcon,
  ArrowSwitchIcon,
} from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { ActionRow, Pane } from "@/components/pane";
import { Select, type SelectOption } from "@/components/select";
import { cn } from "@/lib/utils";
import { StatusTabContext } from "@/shell/frame/tool-status-outlet.ts";
import type { FilesPaneLink } from "./file-manager-types";
import type { SSHHost } from "./host-types";
import {
  parseSourceValue,
  sourceValue,
  type SideId,
  type SideSource,
} from "./lib/pane-transfer";

const FileManager = lazy(() =>
  import("./FilesScreen.tsx").then((m) => ({ default: m.FileManager })),
);
const LocalFilePane = lazy(() =>
  import("./LocalFilePane.tsx").then((m) => ({ default: m.LocalFilePane })),
);

interface TransferSideProps {
  side: SideId;
  hosts: SSHHost[];
  source: SideSource | null;
  onSource: (source: SideSource) => void;
  /** This computer can be picked here (desktop app, other side not local). */
  localChoice: boolean;
  localAvailable: boolean;
  /** Name of the other side, for button hints. */
  peerName: string;
  /** How many items are picked here and can go across now. */
  sendCount: number;
  canMove: boolean;
  onSend: (move: boolean) => void;
  /** Opens folder sync with the other side. */
  onSync?: () => void;
  link: FilesPaneLink;
  /** For this computer's pane. */
  local: {
    refreshToken: number;
    onPath: (path: string) => void;
    onSelection: (paths: string[]) => void;
    onRemoteDrop: (remotePaths: string[], localDir: string) => void;
    onUpload?: (localPaths: string[]) => void;
  };
  hidden?: boolean;
  edge: "start" | "top" | "none";
}

function hostLabel(host: SSHHost): string {
  return host.name || host.ip;
}

/** One side of the SFTP page: a source picker, then that source's files. */
export function TransferSide(props: TransferSideProps) {
  const { t } = useTranslation();
  const { side, hosts, source, onSource, sendCount } = props;
  const host =
    source?.kind === "host"
      ? hosts.find((item) => Number(item.id) === source.hostId)
      : undefined;
  const options: SelectOption[] = [
    ...(props.localAvailable
      ? [
          {
            value: "local",
            label: t("sftpTransfer.thisComputer"),
            icon: <DeviceDesktopIcon />,
            disabled: !props.localChoice,
          },
        ]
      : []),
    ...hosts.map((item) => ({
      value: `host:${item.id}`,
      label: hostLabel(item),
      group: item.folder || undefined,
    })),
  ];
  const Arrow = side === "left" ? ArrowRightIcon : ArrowLeftIcon;
  const hint = (move: boolean) =>
    t(move ? "sftpTransfer.moveHint" : "sftpTransfer.copyHint", {
      count: sendCount,
      name: props.peerName,
    });
  const send = (
    <ButtonGroup label={t("sftpTransfer.sendLabel", { name: props.peerName })}>
      {[false, true].map((move) => (
        <Button
          key={String(move)}
          title={hint(move)}
          aria-label={hint(move)}
          disabled={sendCount === 0 || (move && !props.canMove)}
          onClick={() => props.onSend(move)}
        >
          {side === "right" && <Arrow />}
          <span>{t(move ? "sftpTransfer.move" : "sftpTransfer.copy")}</span>
          {side === "left" && <Arrow />}
        </Button>
      ))}
    </ButtonGroup>
  );
  const picker = (
    <Select
      aria-label={t("sftpTransfer.source")}
      className="min-w-0 flex-1"
      value={sourceValue(source)}
      placeholder={t("sftpTransfer.chooseSource")}
      options={options}
      searchable="auto"
      onValueChange={(value) => {
        const next = parseSourceValue(value);
        if (next) onSource(next);
      }}
    />
  );

  return (
    <Pane
      as="section"
      edge={props.edge}
      aria-label={t(`sftpTransfer.side.${mirrored(side)}`)}
      data-side={side}
      className={cn("flex-1 flex-col", props.hidden ? "hidden" : "flex")}
    >
      <ActionRow>
        {side === "right" && send}
        {picker}
        {props.onSync && (
          <IconButton
            label={t("sftpTransfer.sync.open")}
            onClick={props.onSync}
          >
            <ArrowSwitchIcon />
          </IconButton>
        )}
        {side === "left" && send}
      </ActionRow>
      <Pane edge="top" className="relative flex min-h-0 flex-1 flex-col">
        <Suspense fallback={null}>
          {source?.kind === "local" ? (
            <LocalFilePane
              refreshToken={props.local.refreshToken}
              onPathChange={props.local.onPath}
              onSelectionChange={props.local.onSelection}
              onRemoteItemsDropped={props.local.onRemoteDrop}
              onUploadToRemote={props.local.onUpload}
            />
          ) : host ? (
            // Each side shows its own counts under its list.
            <StatusTabContext.Provider value={undefined}>
              <FileManager
                key={host.id}
                initialHost={host}
                compact
                link={props.link}
              />
            </StatusTabContext.Provider>
          ) : (
            <SourceChooser
              hosts={hosts}
              local={props.localAvailable && props.localChoice}
              onSource={onSource}
            />
          )}
        </Suspense>
      </Pane>
    </Pane>
  );
}

function SourceChooser({
  hosts,
  local,
  onSource,
}: {
  hosts: SSHHost[];
  local: boolean;
  onSource: (source: SideSource) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-0 flex-1 justify-center overflow-y-auto p-4">
      <div className="flex w-full max-w-form-width flex-col gap-3">
        <p className="text-small text-fg-dim">
          {t("sftpTransfer.chooseSourceHint")}
        </p>
        {local && (
          <List label={t("sftpTransfer.thisComputer")}>
            <ListRow
              icon={<DeviceDesktopIcon />}
              title={t("sftpTransfer.thisComputer")}
              onSelect={() => onSource({ kind: "local" })}
            />
          </List>
        )}
        <HostPickerView
          single
          label={t("sftpTransfer.hosts")}
          value={[]}
          hosts={hosts.map((host) => ({
            id: String(host.id),
            name: host.name,
            ip: host.ip,
            folder: host.folder,
          }))}
          onChange={(ids) => {
            if (ids[0]) onSource({ kind: "host", hostId: ids[0] });
          }}
        />
      </div>
    </div>
  );
}
