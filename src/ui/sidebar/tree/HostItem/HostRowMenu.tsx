import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/app-api";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  BookmarkIcon,
  CopyIcon,
  DeviceMobileIcon,
  DuplicateIcon,
  KebabHorizontalIcon,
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
import type { HostRowActions } from "./use-host-row-actions";

type EntryItems = NonNullable<HostRowEntry["items"]>;

/** The choices of one host tool, in the row's menu and in its tray button. */
export function RowEntryItems({
  icon,
  items,
}: {
  icon: HostRowEntry["icon"];
  items: EntryItems;
}) {
  const Icon = pluginIcon(icon);
  return items.map((item) => (
    <DropdownMenuItem
      key={item.id}
      onClick={(e) => {
        e.stopPropagation();
        item.run();
      }}
    >
      <Icon className="size-icon me-2" />
      {item.label}
    </DropdownMenuItem>
  ));
}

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

type ItemsProps = HostMenuCallbacks & {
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

function MenuItems(props: ItemsProps) {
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

/**
 * The trigger moves while the menu is open, so Radix cannot give focus back.
 * This sends it to whatever had it before.
 */
function useFocusReturn(open: boolean) {
  const openedFrom = useRef<Element | null>(null);
  // Runs before the menu takes focus.
  useLayoutEffect(() => {
    if (open) openedFrom.current = document.activeElement;
  }, [open]);
  return (event: Event) => {
    const back = openedFrom.current;
    // A dialog or a tab the menu opened keeps the focus it took.
    if (document.activeElement !== document.body) return;
    if (!(back instanceof HTMLElement) || !back.isConnected) return;
    if (back === document.body) return;
    event.preventDefault();
    back.focus();
  };
}

/**
 * A host's menu, from the row's menu button, a right click or the Hosts page.
 */
export function HostRowMenu({
  open,
  onOpenChange,
  position,
  onClearPosition,
  triggerClass,
  ...items
}: ItemsProps & {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where a right click or the row's menu button opened it. */
  position: { x: number; y: number } | null;
  onClearPosition: () => void;
  triggerClass: string;
}) {
  const { t } = useTranslation();
  const returnFocus = useFocusReturn(open);
  const trigger = (
    <button
      title={t("hosts.moreOptions")}
      onClick={(e) => {
        e.stopPropagation();
        onClearPosition();
      }}
      className={
        position
          ? "fixed z-50 size-1 opacity-0 pointer-events-none"
          : triggerClass
      }
      style={position ? { left: position.x, top: position.y } : undefined}
    >
      <KebabHorizontalIcon className="size-icon" />
    </button>
  );

  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(next) => {
        if (!next) onClearPosition();
        onOpenChange?.(next);
      }}
    >
      {position ? (
        createPortal(
          <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>,
          document.body,
        )
      ) : (
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align="start"
        className="text-small w-auto min-w-form-label max-w-side-list whitespace-nowrap"
        onCloseAutoFocus={returnFocus}
      >
        <MenuItems {...items} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
