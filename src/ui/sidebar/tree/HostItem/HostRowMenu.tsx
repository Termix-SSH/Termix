import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { type Host, type TabType } from "@/types/ui-types";
import { type AuthOverrideProtocol } from "@/types/auth-protocols";
import { type TabShellCallbacks } from "@/registry/tab-registry";
import {
  openInSplit,
  type SplitOpenTarget,
  type useSplitTargets,
} from "@/shell/split/split-targets";
import { MAX_PANES } from "@/shell/split/split-tree";
import { PluginComponent } from "@/plugin-host/component-registry";
import { useTranslation } from "@/app-api";
import {
  type HostActionDef,
  type useHostContextMenuItems,
} from "@/registry/host-contributions";
import { authProtocolLabel } from "@/hosts/editor/host-permissions";
import { pluginIcon } from "@/shell/plugin-icon-component";
import { HostColorMenu } from "@/shell/frame/HostColorMenu";
import {
  CopyIcon,
  BookmarkIcon,
  CursorIcon,
  DeviceMobileIcon,
  DuplicateIcon,
  KebabHorizontalIcon,
  KeyIcon,
  LinkIcon,
  PencilIcon,
  PlusCircleIcon,
  PulseIcon,
  ShareAndroidIcon,
  SplitViewIcon,
  TerminalIcon,
  TrashIcon,
} from "@/components/icons";
import { createPortal } from "react-dom";
import { type MouseEvent } from "react";
import { canChangeHostRows, changeHostRow } from "../host-bar-actions";
import { formatHostAddress } from "./host-row-format";
import { openConnectionCheck } from "@/hosts/check/check-request";
import { type HostRowEntry } from "./host-row-entry";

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

export function HostRowMenu({
  host,
  isMenuOpen,
  onMenuOpenChange,
  position,
  setContextMenuPosition,
  trayButtonClass,
  menuTopEntries,
  menuRestEntries,
  clickable,
  pickedClick,
  defaultClickLabel,
  defaultAction,
  pageOnly,
  focusExistingTab,
  splitTargets,
  rowShell,
  openDefault,
  pluginMenuItems,
  authOverrideProtocols,
  setAuthOverrideProtocol,
  copyLinkActions,
  showPasswordCopy,
  showSudoPasswordCopy,
  handleCopyPassword,
  copyText,
  allowDelete,
  onEditHost,
  onShareHost,
  onLinkHost,
  onDuplicate,
  onSaveTemplate,
  onDelete,
}: {
  host: Host;
  isMenuOpen: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  /** Where a right click or the row's menu button opened it. */
  position: { x: number; y: number } | null;
  setContextMenuPosition: (position: null) => void;
  trayButtonClass: string;
  menuTopEntries: HostRowEntry[];
  menuRestEntries: HostRowEntry[];
  clickable: HostRowEntry[];
  /** This host's own click action, or "" for the default. */
  pickedClick: string;
  defaultClickLabel: string;
  defaultAction: TabType;
  pageOnly: boolean;
  focusExistingTab: boolean;
  splitTargets: ReturnType<typeof useSplitTargets>;
  rowShell: TabShellCallbacks;
  openDefault: (options?: { forceNewTab?: boolean }) => void;
  pluginMenuItems: ReturnType<typeof useHostContextMenuItems>;
  authOverrideProtocols: AuthOverrideProtocol[];
  setAuthOverrideProtocol: (protocol: AuthOverrideProtocol) => void;
  copyLinkActions: HostActionDef[];
  showPasswordCopy: boolean;
  showSudoPasswordCopy: boolean;
  handleCopyPassword: (
    e: MouseEvent,
    field: "password" | "sudoPassword",
  ) => void;
  copyText: (value: string) => void;
  allowDelete: boolean;
  onEditHost?: () => void;
  onShareHost?: () => void;
  /** Opens the QR code and link that add this host elsewhere. */
  onLinkHost: () => void;
  onDuplicate: () => void;
  onSaveTemplate: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();

  return (
    <DropdownMenu
      modal={false}
      open={isMenuOpen}
      onOpenChange={(open) => {
        if (!open) setContextMenuPosition(null);
        onMenuOpenChange?.(open);
      }}
    >
      {position ? (
        createPortal(
          <DropdownMenuTrigger asChild>
            <button
              title={t("hosts.moreOptions")}
              onClick={(e) => {
                e.stopPropagation();
                setContextMenuPosition(null);
              }}
              className="fixed z-50 size-1 opacity-0 pointer-events-none"
              style={{
                left: position.x,
                top: position.y,
              }}
            >
              <KebabHorizontalIcon className="size-icon" />
            </button>
          </DropdownMenuTrigger>,
          document.body,
        )
      ) : (
        <DropdownMenuTrigger asChild>
          <button
            title={t("hosts.moreOptions")}
            onClick={(e) => {
              e.stopPropagation();
              setContextMenuPosition(null);
            }}
            className={trayButtonClass}
          >
            <KebabHorizontalIcon className="size-icon" />
          </button>
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align="start"
        className="text-small w-auto min-w-form-label max-w-side-list whitespace-nowrap"
      >
        {menuTopEntries.map((entry) => (
          <RowEntry key={entry.key} entry={entry} />
        ))}
        {menuRestEntries.length > 0 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <TerminalIcon className="size-icon me-2" />
              {t("hostTools.moreTools")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {menuRestEntries.map((entry) => (
                <RowEntry key={entry.key} entry={entry} />
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <PluginComponent
          id="operations.hostMenu"
          host={host}
          shell={rowShell}
        />
        {(focusExistingTab || pageOnly) && (
          <DropdownMenuItem
            onClick={(e) => {
              e.stopPropagation();
              openDefault({ forceNewTab: true });
            }}
          >
            <PlusCircleIcon className="size-icon me-2" />
            {t("hosts.openInNewTab")}
          </DropdownMenuItem>
        )}
        {defaultAction &&
          (splitTargets.canStartSplit || splitTargets.splits.length > 0) && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <SplitViewIcon className="size-icon me-2" />
                {t("splitScreen.openInSplit")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-w-side-list">
                {(() => {
                  const openAt = (target: SplitOpenTarget) =>
                    openInSplit(target, () =>
                      openDefault({ forceNewTab: true }),
                    );
                  return (
                    <>
                      {splitTargets.canStartSplit && (
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation();
                            openAt({ kind: "newSplit" });
                          }}
                        >
                          {t("splitScreen.openInNewSplit")}
                        </DropdownMenuItem>
                      )}
                      {splitTargets.splits.map((split) => (
                        <div key={split.id}>
                          <DropdownMenuSeparator />
                          <DropdownMenuLabel className="truncate text-small font-strong text-fg-dim">
                            {split.label}
                          </DropdownMenuLabel>
                          {split.panes.map((pane) => (
                            <DropdownMenuItem
                              key={pane.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                openAt({
                                  kind: "pane",
                                  splitTabId: split.id,
                                  paneId: pane.id,
                                });
                              }}
                            >
                              <span className="truncate">
                                {pane.label
                                  ? t("splitScreen.paneItem", {
                                      index: pane.index,
                                      label: pane.label,
                                    })
                                  : t("splitScreen.paneEmptyItem", {
                                      index: pane.index,
                                    })}
                              </span>
                            </DropdownMenuItem>
                          ))}
                          <DropdownMenuItem
                            disabled={split.full}
                            title={
                              split.full
                                ? t("splitScreen.maxPanes", {
                                    count: MAX_PANES,
                                  })
                                : undefined
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              openAt({
                                kind: "newPane",
                                splitTabId: split.id,
                              });
                            }}
                          >
                            {t("splitScreen.newPaneRight")}
                          </DropdownMenuItem>
                        </div>
                      ))}
                    </>
                  );
                })()}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
        <DropdownMenuSeparator />
        <HostColorMenu host={host} menu="dropdown" iconClass="size-icon me-2" />
        {onEditHost && (
          <DropdownMenuItem
            onClick={(e) => {
              e.stopPropagation();
              onEditHost();
            }}
          >
            <PencilIcon className="size-icon me-2" />
            {t("hosts.editHostAction")}
          </DropdownMenuItem>
        )}
        {onShareHost && (
          <DropdownMenuItem
            onClick={(e) => {
              e.stopPropagation();
              onShareHost();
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
              onLinkHost();
            }}
          >
            <DeviceMobileIcon className="size-icon me-2" />
            {t("hostLink.menu")}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation();
            copyText(
              formatHostAddress(host, {
                showUsername: true,
                showPort: false,
              }),
            );
          }}
        >
          <CopyIcon className="size-icon me-2" />
          {t("hosts.copyAddress")}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <KebabHorizontalIcon className="size-icon me-2" />
            {t("hostTools.more")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="text-small w-auto min-w-form-label max-w-side-list whitespace-nowrap">
            {!pageOnly && (
              <DropdownMenuItem
                onClick={(e) => {
                  e.stopPropagation();
                  openConnectionCheck(host.id);
                }}
              >
                <PulseIcon className="size-icon me-2" />
                {t("connectionCheck.action")}
              </DropdownMenuItem>
            )}
            {pluginMenuItems.map((item) => {
              const Icon = item.icon ? pluginIcon(item.icon) : undefined;
              return (
                <DropdownMenuItem
                  key={item.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    item.run(host, rowShell);
                  }}
                >
                  {Icon && <Icon className="size-icon me-2" />}
                  {t(item.titleKey)}
                </DropdownMenuItem>
              );
            })}
            {authOverrideProtocols.map((protocol) => (
              <DropdownMenuItem
                key={protocol}
                onClick={(e) => {
                  e.stopPropagation();
                  setAuthOverrideProtocol(protocol);
                }}
              >
                <KeyIcon className="size-icon me-2" />
                {t("hosts.sharing.authOverrideActionProtocol", {
                  protocol: authProtocolLabel(protocol, t),
                })}
              </DropdownMenuItem>
            ))}
            {showPasswordCopy && (
              <DropdownMenuItem
                onClick={(e) => handleCopyPassword(e, "password")}
              >
                <KeyIcon className="size-icon me-2" />
                {t("nav.copyPassword")}
              </DropdownMenuItem>
            )}
            {showSudoPasswordCopy && (
              <DropdownMenuItem
                onClick={(e) => handleCopyPassword(e, "sudoPassword")}
              >
                <KeyIcon className="size-icon me-2" />
                {t("nav.copySudoPassword")}
              </DropdownMenuItem>
            )}
            {copyLinkActions.length > 0 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <LinkIcon className="size-icon me-2" />
                  {t("hosts.copyLink")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {copyLinkActions.map((action) => {
                    const Icon = pluginIcon(action.icon);
                    return (
                      <DropdownMenuItem
                        key={action.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          copyText(
                            `${window.location.origin}?view=${encodeURIComponent(action.copyUrlView!)}&hostId=${host.id}`,
                          );
                        }}
                      >
                        <Icon className="size-icon me-2" />
                        {t("hosts.copyViewUrlAction", {
                          name: t(action.titleKey),
                        })}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {(pluginMenuItems.length > 0 ||
              authOverrideProtocols.length > 0) && <DropdownMenuSeparator />}
            {!pageOnly && canChangeHostRows() && clickable.length > 1 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <CursorIcon className="size-icon me-2" />
                  {t("hostTools.clickOpens")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup
                    value={pickedClick}
                    onValueChange={(value) =>
                      changeHostRow(String(host.id), {
                        click: value || undefined,
                      })
                    }
                  >
                    <DropdownMenuRadioItem
                      value=""
                      onClick={(e) => e.stopPropagation()}
                    >
                      {t("hostTools.useDefaultNamed", {
                        name: defaultClickLabel,
                      })}
                    </DropdownMenuRadioItem>
                    <DropdownMenuSeparator />
                    {clickable.map((entry) => {
                      const Icon = pluginIcon(entry.icon);
                      return (
                        <DropdownMenuRadioItem
                          key={entry.key}
                          value={entry.key}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Icon className="size-icon me-2" />
                          {entry.label}
                        </DropdownMenuRadioItem>
                      );
                    })}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {allowDelete && (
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
                onSaveTemplate();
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
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
