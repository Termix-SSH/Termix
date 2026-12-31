import { useTranslation } from "@/app-api";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import {
  BookmarkIcon,
  CopyIcon,
  DeviceMobileIcon,
  DuplicateIcon,
  PencilIcon,
  PlusCircleIcon,
  ShareAndroidIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import {
  canDeleteHost,
  canOpenHostEditor,
  canShareHost,
} from "@/hosts/editor/host-permissions";
import { PluginComponent } from "@/plugin-host/component-registry";
import { HostColorMenu } from "@/shell/frame/HostColorMenu";
import { pluginIcon } from "@/shell/plugin-icon-component";
import type { Host } from "@/types/ui-types";
import { copyRowText } from "./host-row-copy";
import type { HostRowEntry } from "./host-row-entry";
import { formatHostAddress } from "./host-row-format";
import { menuSections } from "./host-row-model";
import { HostMoreMenu } from "./HostMoreMenu";
import { HostSplitMenu } from "./HostSplitMenu";
import type { HostDialog } from "./HostDialogView";
import { RowEntryItems } from "./RowEntryItems";
import type { HostRowActions } from "./use-host-row-actions";

function RowEntry({ entry }: { entry: HostRowEntry }) {
  const Icon = pluginIcon(entry.icon);
  return entry.items ? (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Icon className="size-icon me-2" />
        {entry.label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <RowEntryItems icon={entry.icon} items={entry.items} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  ) : (
    <DropdownMenuItem
      onClick={(e) => {
        e.stopPropagation();
        entry.run();
      }}
    >
      <Icon className="size-icon me-2" />
      {entry.label}
    </DropdownMenuItem>
  );
}

export interface HostMenuCallbacks {
  onEditHost?: () => void;
  onShareHost?: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export type ItemsProps = HostMenuCallbacks & {
  host: Host;
  row: HostRowActions;
  onDialog: (dialog: HostDialog) => void;
};

function ToolItems({ row }: { row: HostRowActions }) {
  const { t } = useTranslation();
  const { top, rest } = menuSections(row.entries, row.pageOnly);
  return (
    <>
      {top.map((entry) => (
        <RowEntry key={entry.key} entry={entry} />
      ))}
      {rest.length > 0 && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <TerminalIcon className="size-icon me-2" />
            {t("hostTools.moreTools")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {rest.map((entry) => (
              <RowEntry key={entry.key} entry={entry} />
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
    </>
  );
}

/** Color, edit, share and the link that adds the host elsewhere. */
function ManageItems({ host, onEditHost, onShareHost, onDialog }: ItemsProps) {
  const { t } = useTranslation();
  const edit = canOpenHostEditor(host) ? onEditHost : undefined;
  const share = canShareHost(host) ? onShareHost : undefined;
  return (
    <>
      <HostColorMenu host={host} menu="dropdown" iconClass="size-icon me-2" />
      {edit && (
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation();
            edit();
          }}
        >
          <PencilIcon className="size-icon me-2" />
          {t("hosts.editHostAction")}
        </DropdownMenuItem>
      )}
      {share && (
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation();
            share();
          }}
        >
          <ShareAndroidIcon className="size-icon me-2" />
          {t("hosts.shareHost")}
        </DropdownMenuItem>
      )}
      {host.ip && (
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation();
            onDialog({ kind: "link" });
          }}
        >
          <DeviceMobileIcon className="size-icon me-2" />
          {t("hostLink.menu")}
        </DropdownMenuItem>
      )}
    </>
  );
}

/** Clone, save as template and delete: only for your own hosts. */
function OwnerItems({ host, onDuplicate, onDelete, onDialog }: ItemsProps) {
  const { t } = useTranslation();
  if (!canDeleteHost(host)) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onClick={(e) => {
          e.stopPropagation();
          onDuplicate();
        }}
      >
        <DuplicateIcon className="size-icon me-2" />
        {t("hosts.cloneHostAction")}
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={(e) => {
          e.stopPropagation();
          onDialog({ kind: "template" });
        }}
      >
        <BookmarkIcon className="size-icon me-2" />
        {t("hostTemplates.save")}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        className="text-error focus:text-error"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
      >
        <TrashIcon className="size-icon me-2" />
        {t("common.delete")}
      </DropdownMenuItem>
    </>
  );
}

export function HostRowMenuItems(props: ItemsProps) {
  const { host, row, onDialog } = props;
  const { t } = useTranslation();
  return (
    <>
      <ToolItems row={row} />
      <PluginComponent
        id="operations.hostMenu"
        host={host}
        shell={row.rowShell}
      />
      {(row.focusExistingTab || row.pageOnly) && (
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation();
            row.openDefault({ forceNewTab: true });
          }}
        >
          <PlusCircleIcon className="size-icon me-2" />
          {t("hosts.openInNewTab")}
        </DropdownMenuItem>
      )}
      {row.click.action && (
        <HostSplitMenu open={() => row.openDefault({ forceNewTab: true })} />
      )}
      <DropdownMenuSeparator />
      <ManageItems {...props} />
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onClick={(e) => {
          e.stopPropagation();
          copyRowText(
            formatHostAddress(host, { showUsername: true, showPort: false }),
            t,
          );
        }}
      >
        <CopyIcon className="size-icon me-2" />
        {t("hosts.copyAddress")}
      </DropdownMenuItem>
      <HostMoreMenu
        host={host}
        actions={row.actions}
        click={row.click}
        pageOnly={row.pageOnly}
        rowShell={row.rowShell}
        onOverride={(protocol) => onDialog({ kind: "override", protocol })}
      />
      <OwnerItems {...props} />
    </>
  );
}
