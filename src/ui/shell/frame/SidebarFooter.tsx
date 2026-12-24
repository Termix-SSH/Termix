import { useTranslation } from "@/app-api";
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { useTheme } from "@/components/theme-provider";
import { BrandLogo } from "@/components/brand-logo";
import { lockApp, useAppLock } from "@/lib/app-lock";
import { APP_VERSION } from "@/lib/app-version";
import { useChooseTheme } from "@/look/use-look-theme";
import { useThemeOptions } from "@/settings/appearance/appearance-controls";
import { useRailItems } from "@/sidebar/rail-items";
import { ComponentSlot } from "../ActionSlot";
import { useShellController } from "../controller/ShellControllerProvider";
import { useLayout } from "../layout/use-layout";
import { BellButton } from "./BellButton";
import { JobsIndicator } from "@/jobs/JobsButton";
import { PageMenu } from "./PageMenu";

/** Picks a theme without opening Settings. Hidden with only one theme. */
export function ThemeChoice() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const chooseTheme = useChooseTheme();
  const options = useThemeOptions();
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
            {options.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}

/** Account, alerts, settings and hide sidebar, at the sidebar foot. */
const RELEASES = "https://github.com/Termix-SSH/Termix/releases";

/** The release notes of this build, or every release in a dev build. */
export function whatsNewUrl(version = APP_VERSION): string {
  return version ? `${RELEASES}/tag/v${version}` : RELEASES;
}

export function Footer({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const {
    tabs,
    callbacks,
    username,
    logout,
    isMobile,
    isElectron,
    regions: { left },
  } = useShellController();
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
              className={`min-w-0 flex-1 justify-start ${kit.openHover}`}
            >
              <PersonIcon />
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
              <PersonIcon />
            </IconButton>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {/* A phone has no Settings button beside this menu. */}
          {isMobile && (
            <DropdownMenuItem onSelect={() => tabs.openSingleton("settings")}>
              <GearIcon />
              {t("nav.settings")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() =>
              tabs.openSingleton("settings", undefined, undefined, {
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
            onClick={() => tabs.openSingleton("settings")}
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

/** The custom logo, else the Termix mark in the picked accent. */
export function Logo() {
  return <BrandLogo />;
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
  const { palette } = useShellController();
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
      <div className="flex-1" />
      {/* The host list has its own search box. */}
      {!tree && (
        <IconButton label={t("frame.findAnything")} onClick={palette.open}>
          <SearchIcon />
        </IconButton>
      )}
      <Footer />
    </Pane>
  );
}
