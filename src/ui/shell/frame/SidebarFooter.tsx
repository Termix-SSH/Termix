import * as React from "react";
import { useTranslation } from "@/app-api";
import { UserAvatar } from "@/components/user-avatar";
import { kit } from "@/components/kit-looks";
import { Button, IconButton } from "@/components/button";
import { Pane } from "@/components/pane";
import {
  ArrowLeftIcon,
  ChevronUpIcon,
  CloudIcon,
  GearIcon,
  LockIcon,
  MegaphoneIcon,
  PaintbrushIcon,
  PersonIcon,
  SearchIcon,
  SignOutIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
} from "@/components/icons";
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
import { useTheme } from "@/look/use-theme";
import { lockApp, useAppLock } from "@/lib/app-lock";
import { useChooseTheme } from "@/look/use-look-theme";
import { useThemeGroups } from "@/settings/appearance/appearance-controls";
import { useRailItems } from "@/sidebar/rail-items";
import { ComponentSlot } from "../ActionSlot";
import { useShell } from "@/shell/controller/shell-context";
import { useLayout } from "../layout/use-layout";
import { BellButton } from "./BellButton";
import { HostName } from "./HostName";
import { JobsIndicator } from "@/shell/frame/JobsButton";
import { PageMenu } from "./PageMenu";
import { whatsNewUrl } from "@/shell/frame/whats-new-url";

/** Picks a theme without opening Settings. Hidden with only one theme. */
function ThemeChoice() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const chooseTheme = useChooseTheme();
  const groups = useThemeGroups();
  const options = groups.flatMap((group) => group.options);
  if (options.length < 2) return null;
  const current = options.find((option) => option.id === theme);
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <PaintbrushIcon />
          <span className="flex-1">{t("nav.theme")}</span>
          {current && <span className="text-fg-dim">{current.label}</span>}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuRadioGroup
            value={theme}
            onValueChange={(id) => chooseTheme(id)}
          >
            {groups.map((group) => (
              <React.Fragment key={group.label ?? ""}>
                {group.label && (
                  <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                )}
                {group.options.map((option) => (
                  <DropdownMenuRadioItem key={option.id} value={option.id}>
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </React.Fragment>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}

export function Footer({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const { openSingleton, callbacks, username, logout, isMobile, isElectron } =
    useShell((shell) => ({
      openSingleton: shell.tabs.openSingleton,
      callbacks: shell.callbacks,
      username: shell.username,
      logout: shell.logout,
      isMobile: shell.isMobile,
      isElectron: shell.isElectron,
    }));
  const left = useShell((shell) => shell.regions.left);
  const railItems = useRailItems();
  const alerts = railItems.find((item) => item.id === "alerts" && !item.hidden);
  // Desktop only, and gone when the Sync feature is off.
  const sync = railItems.find((item) => item.id === "sync" && !item.hidden);
  const lock = useAppLock();
  const layout = useLayout();
  const right = layout.sidebarSide === "right";
  // The arrow points the way the sidebar moves.
  const hideIcon = right ? <SidebarCollapseIcon /> : <SidebarExpandIcon />;
  const showIcon = right ? <SidebarExpandIcon /> : <SidebarCollapseIcon />;
  const named = !compact && !isMobile;
  return (
    <div
      className={
        compact ? "flex flex-col items-center" : "flex items-center gap-1 px-1"
      }
    >
      {/* Not modal, so the page behind stays readable while focus can reach it. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          {named ? (
            <Button
              variant="ghost"
              aria-label={t("frame.accountMenu", { name: username })}
              className={`min-w-0 flex-1 justify-start ${kit.openHover}`}
            >
              <UserAvatar />
              <span className="min-w-0 flex-1 truncate text-start">
                {username}
              </span>
              <ChevronUpIcon className="text-fg-dim" />
            </Button>
          ) : (
            <IconButton
              label={t("frame.accountMenu", { name: username })}
              className={kit.openHover}
            >
              <UserAvatar />
            </IconButton>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {/* A phone has no Settings button beside this menu. */}
          {isMobile && (
            <DropdownMenuItem onSelect={() => openSingleton("settings")}>
              <GearIcon />
              {t("nav.settings")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() =>
              openSingleton("settings", undefined, undefined, {
                section: "account",
                revealAt: Date.now(),
              })
            }
          >
            <PersonIcon />
            {t("settings.place.account")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              window.open(whatsNewUrl(), "_blank", "noopener,noreferrer")
            }
          >
            <MegaphoneIcon />
            {t("frame.whatsNew")}
          </DropdownMenuItem>
          {sync && (
            <DropdownMenuItem onSelect={() => callbacks.openRailView("sync")}>
              <CloudIcon />
              {t("frame.sync")}
            </DropdownMenuItem>
          )}
          <ComponentSlot slotId="shell.accountSwitcher" />
          {lock?.on && (
            <DropdownMenuItem onSelect={lockApp}>
              <LockIcon />
              {t("frame.lockApp")}
            </DropdownMenuItem>
          )}
          {!isElectron && (
            <DropdownMenuItem onSelect={() => logout({ manual: true })}>
              <SignOutIcon />
              {t("common.logout")}
            </DropdownMenuItem>
          )}
          <ThemeChoice />
        </DropdownMenuContent>
      </DropdownMenu>
      {!isMobile && layout.bottomBar === "off" && <JobsIndicator />}
      {alerts && <BellButton item={alerts} />}
      {!isMobile && (
        <>
          <IconButton
            label={t("nav.settings")}
            onClick={() => openSingleton("settings")}
          >
            <GearIcon />
          </IconButton>
          <IconButton
            label={t(left.open ? "frame.hideSidebar" : "frame.showSidebar")}
            onClick={() => left.setOpen(!left.open)}
          >
            {left.open ? hideIcon : showIcon}
          </IconButton>
        </>
      )}
    </div>
  );
}

export function PhoneHeader({
  tree,
  back,
  navigate,
}: {
  tree: boolean;
  back: () => void;
  navigate: () => void;
}) {
  const openPalette = useShell((shell) => shell.palette.open);
  const host = useShell(
    ({ tabs }) => tabs.list.find((tab) => tab.id === tabs.activeId)?.host,
  );
  const { t } = useTranslation();
  return (
    <Pane
      area="frame"
      as="header"
      className="flex h-touch items-center gap-1 px-2"
    >
      <PageMenu onNavigate={navigate} />
      {!tree && (
        <IconButton label={t("common.back")} onClick={back}>
          <ArrowLeftIcon />
        </IconButton>
      )}
      {/* A phone has no tab bar, so this says which host you are on. */}
      <div className="min-w-0 flex-1">
        {!tree && host && <HostName host={host} />}
      </div>
      {/* The host list has its own search box. */}
      {!tree && (
        <IconButton label={t("frame.findAnything")} onClick={openPalette}>
          <SearchIcon />
        </IconButton>
      )}
      <Footer />
    </Pane>
  );
}
