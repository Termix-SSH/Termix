import { useTranslation } from "@/app-api";
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import {
  CursorIcon,
  KebabHorizontalIcon,
  KeyIcon,
  LinkIcon,
  PulseIcon,
} from "@/components/icons";
import { openConnectionCheck } from "@/hosts/check/check-request";
import {
  authOverrideProtocols,
  authProtocolLabel,
  canOverrideHostAuth,
} from "@/hosts/editor/host-permissions";
import {
  hostMenuItemsFor,
  useHostContextMenuItems,
  type HostActionDef,
} from "@/registry/host-contributions";
import type { TabShellCallbacks } from "@/registry/tab-registry";
import { pluginIcon } from "@/shell/plugin-icon-component";
import type { AuthOverrideProtocol } from "@/types/auth-protocols";
import type { Host } from "@/types/ui-types";
import { canChangeHostRows, changeHostRow } from "../host-bar-actions";
import { copyHostPassword, copyRowText } from "./host-row-copy";
import {
  canCopyHostPassword,
  canCopyHostSudoPassword,
} from "./host-row-format";
import type { RowClick } from "./host-row-model";

function CopyLinkMenu({
  host,
  actions,
}: {
  host: Host;
  actions: HostActionDef[];
}) {
  const { t } = useTranslation();
  if (actions.length === 0) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <LinkIcon className="size-icon me-2" />
        {t("hosts.copyLink")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {actions.map((action) => {
          const Icon = pluginIcon(action.icon);
          return (
            <DropdownMenuItem
              key={action.id}
              onClick={(e) => {
                e.stopPropagation();
                copyRowText(
                  `${window.location.origin}?view=${encodeURIComponent(action.copyUrlView!)}&hostId=${host.id}`,
                  t,
                );
              }}
            >
              <Icon className="size-icon me-2" />
              {t("hosts.copyViewUrlAction", { name: t(action.titleKey) })}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** Picks what a click on this host's row runs. */
function ClickOpensMenu({ host, click }: { host: Host; click: RowClick }) {
  const { t } = useTranslation();
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <CursorIcon className="size-icon me-2" />
        {t("hostTools.clickOpens")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuRadioGroup
          value={click.picked}
          onValueChange={(value) =>
            changeHostRow(String(host.id), { click: value || undefined })
          }
        >
          <DropdownMenuRadioItem value="" onClick={(e) => e.stopPropagation()}>
            {t("hostTools.useDefaultNamed", { name: click.defaultLabel })}
          </DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {click.clickable.map((entry) => {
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
  );
}

function PasswordItems({ host }: { host: Host }) {
  const { t } = useTranslation();
  // A shared host's secrets stay with the owner.
  if (host.isShared) return null;
  return (
    <>
      {canCopyHostPassword(host) && (
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation();
            void copyHostPassword(host, "password", t);
          }}
        >
          <KeyIcon className="size-icon me-2" />
          {t("nav.copyPassword")}
        </DropdownMenuItem>
      )}
      {canCopyHostSudoPassword(host) && (
        <DropdownMenuItem
          onClick={(e) => {
            e.stopPropagation();
            void copyHostPassword(host, "sudoPassword", t);
          }}
        >
          <KeyIcon className="size-icon me-2" />
          {t("nav.copySudoPassword")}
        </DropdownMenuItem>
      )}
    </>
  );
}

/** The less used host actions. */
export function HostMoreMenu({
  host,
  actions,
  click,
  pageOnly,
  rowShell,
  onOverride,
}: {
  host: Host;
  actions: HostActionDef[];
  click: RowClick;
  pageOnly: boolean;
  rowShell: TabShellCallbacks;
  onOverride: (protocol: AuthOverrideProtocol) => void;
}) {
  const { t } = useTranslation();
  const pluginItems = hostMenuItemsFor(useHostContextMenuItems(), host);
  const overrides = authOverrideProtocols().filter((protocol) =>
    canOverrideHostAuth(host, protocol),
  );
  return (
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
        {pluginItems.map((item) => {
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
        {overrides.map((protocol) => (
          <DropdownMenuItem
            key={protocol}
            onClick={(e) => {
              e.stopPropagation();
              onOverride(protocol);
            }}
          >
            <KeyIcon className="size-icon me-2" />
            {t("hosts.sharing.authOverrideActionProtocol", {
              protocol: authProtocolLabel(protocol, t),
            })}
          </DropdownMenuItem>
        ))}
        <PasswordItems host={host} />
        <CopyLinkMenu
          host={host}
          actions={actions.filter((action) => action.copyUrlView)}
        />
        {(pluginItems.length > 0 || overrides.length > 0) && (
          <DropdownMenuSeparator />
        )}
        {!pageOnly && canChangeHostRows() && click.clickable.length > 1 && (
          <ClickOpensMenu host={host} click={click} />
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
