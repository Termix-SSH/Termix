import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { Pane } from "@/components/pane";
import {
  ArrowLeftIcon,
  BellIcon,
  GearIcon,
  PersonIcon,
  SearchIcon,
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
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { useTheme } from "@/components/theme-provider";
import { useBranding } from "@/contexts/BrandingContext";
import { RailBadge } from "@/features/classic-layout/sidebar/RailBadge";
import { APP_VERSION } from "@/lib/app-version";
import { getBasePath } from "@/lib/base-path";
import { useChooseTheme } from "@/look/use-look-theme";
import { useThemeOptions } from "@/settings/appearance/appearance-controls";
import { useRailItems } from "@/sidebar/rail-items";
import { ComponentSlot } from "../ActionSlot";
import { useShellController } from "../controller/ShellControllerProvider";
import { PageList } from "./PageList";

/** Picks a theme without opening Settings. Hidden with only one theme. */
export function ThemeChoice() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const chooseTheme = useChooseTheme();
  const options = useThemeOptions();
  if (options.length < 2) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t("nav.theme")}</DropdownMenuLabel>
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
  const alerts = useRailItems().find(
    (item) => item.id === "alerts" && !item.hidden,
  );
  return (
    <div
      className={
        compact ? "flex flex-col items-center" : "flex items-center gap-1 px-1"
      }
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="flex h-touch min-w-0 flex-1 items-center gap-2 px-2"
            aria-label={username}
          >
            <PersonIcon />
            {!compact && !isMobile && (
              <span className="truncate">{username}</span>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem
            onSelect={() =>
              tabs.openSingleton("settings", undefined, undefined, {
                section: "account",
                revealAt: Date.now(),
              })
            }
          >
            {t("settings.account")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              window.open(whatsNewUrl(), "_blank", "noopener,noreferrer")
            }
          >
            {t("frame.whatsNew")}
          </DropdownMenuItem>
          <ComponentSlot slotId="shell.accountSwitcher" />
          {!isElectron && (
            <DropdownMenuItem onSelect={() => logout({ manual: true })}>
              {t("common.logout")}
            </DropdownMenuItem>
          )}
          <ThemeChoice />
        </DropdownMenuContent>
      </DropdownMenu>
      {alerts && (
        <span className="relative">
          <IconButton
            label={t("features.alerts.nav.alerts")}
            onClick={() => callbacks.openRailView("alerts")}
          >
            <BellIcon />
          </IconButton>
          {alerts.useBadge && (
            <RailBadge useBadge={alerts.useBadge} className="top-0 right-0" />
          )}
        </span>
      )}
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
            {left.open ? <SidebarCollapseIcon /> : <SidebarExpandIcon />}
          </IconButton>
        </>
      )}
    </div>
  );
}

export function Logo() {
  const { appName, logo } = useBranding();
  return (
    <img
      alt={appName}
      src={logo || getBasePath() + "/icon.svg"}
      className="size-control"
    />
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
  const { palette } = useShellController();
  const { t } = useTranslation();
  return (
    <Pane
      area="frame"
      as="header"
      className="flex h-touch items-center gap-1 px-2"
    >
      <PageList
        onlyMenu
        onNavigate={navigate}
        logo={
          <button aria-label={t("frame.morePages")}>
            <Logo />
          </button>
        }
      />
      {!tree && (
        <IconButton label={t("common.back")} onClick={back}>
          <ArrowLeftIcon />
        </IconButton>
      )}
      <div className="flex-1" />
      <IconButton label={t("frame.findAnything")} onClick={palette.open}>
        <SearchIcon />
      </IconButton>
      <Footer />
    </Pane>
  );
}
