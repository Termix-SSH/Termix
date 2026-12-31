import { Button, IconButton } from "@/components/button";
import {
  BarMenu,
  BarMenuEntry,
  BarMenuFacts,
  BarMenuItem,
  BarMenuLabel,
  BarMenuLine,
} from "@/components/bar-menu";
import { BarButton, BarTab, ToolTab } from "@/components/frame-kit";
import {
  CopyIcon,
  DashboardIcon,
  HistoryIcon,
  KebabHorizontalIcon,
  KeyIcon,
  SearchIcon,
  StopIcon,
  SyncIcon,
  TerminalIcon,
  XIcon,
} from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { LayoutPreview, type PreviewLayout } from "@/components/layout-preview";
import { Pane, StatusBar } from "@/components/pane";
import { Popover, PopoverTrigger } from "@/components/popover";
import { cn } from "@/lib/utils";
import type { GalleryOpen } from "./component-sections";
import { Section } from "./component-sections";

const noop = () => {};

const PREVIEWS: { name: string; layout: PreviewLayout }[] = [
  {
    name: "Default",
    layout: {
      sidebarSide: "left",
      tabBar: "off",
      toolRow: "top",
      bottomBar: "always",
    },
  },
  {
    name: "Right, tabs below, tool list",
    layout: {
      sidebarSide: "right",
      tabBar: "bottom",
      toolRow: "left",
      bottomBar: "busy",
    },
  },
  {
    name: "Tabs on top, no bottom bar",
    layout: {
      sidebarSide: "left",
      tabBar: "top",
      toolRow: "top",
      bottomBar: "off",
    },
  },
];

/** The tab bar below the page: tabs hang from the line, the mark at the foot. */
function BottomTabsSample() {
  return (
    <div className="overflow-hidden rounded-card line-box">
      <div className="h-tool-row" />
      <div
        role="tablist"
        aria-label="Window tabs below"
        className={cn("flex h-touch items-stretch", kit.frame, kit.lineTop)}
      >
        <div className="flex min-w-0 flex-1 items-stretch gap-1 overlap-t px-1">
          <BarTab icon={<DashboardIcon />} aria-label="Dashboard" bottom />
          <BarTab
            icon={<TerminalIcon />}
            label="web-01"
            active
            bottom
            onClose={noop}
            closeLabel="Close"
          />
          <BarTab
            icon={<KeyIcon />}
            label="Credentials"
            bottom
            onClose={noop}
            closeLabel="Close"
          />
        </div>
      </div>
    </div>
  );
}

/** Host tools as a list beside the page. */
function StackedToolsSample() {
  return (
    <div className="flex h-list overflow-hidden rounded-card line-box">
      <Pane className="flex w-list shrink-0 flex-col gap-1 overflow-y-auto p-2">
        <div
          role="tablist"
          aria-orientation="vertical"
          aria-label="Tools"
          className="flex flex-col gap-1"
        >
          <ToolTab icon={<DashboardIcon />} stacked>
            Overview
          </ToolTab>
          <ToolTab icon={<TerminalIcon />} active stacked>
            Terminal
          </ToolTab>
          <ToolTab
            icon={<TerminalIcon />}
            stacked
            onClose={noop}
            closeLabel="Close"
          >
            Terminal 2
          </ToolTab>
          <ToolTab icon={<SearchIcon />} stacked>
            Files
          </ToolTab>
        </div>
        <Button variant="ghost" className="w-full justify-start gap-2 px-3">
          <KebabHorizontalIcon />
          More tools
        </Button>
      </Pane>
      <Pane edge="start" className="flex-1" />
    </div>
  );
}

/** The bottom bar and its menus: facts, items and longer entries. */
function BarMenusSample({ open }: { open: GalleryOpen }) {
  return (
    <div className="overflow-hidden rounded-card line-box">
      <div className="h-list" />
      <StatusBar className="gap-1">
        <Popover defaultOpen={open === "menu"}>
          <PopoverTrigger asChild>
            <BarButton>web-01 connected, 3 ms</BarButton>
          </PopoverTrigger>
          <BarMenu label="web-01">
            <BarMenuFacts
              facts={[
                { label: "Address", value: "10.0.0.11" },
                { label: "Connected since", value: "3:22 PM" },
                { label: "Delay", value: "3 ms" },
              ]}
            />
            <BarMenuLine />
            <BarMenuItem
              icon={<CopyIcon />}
              label="Copy address"
              onClick={noop}
            />
            <BarMenuItem icon={<SyncIcon />} label="Reconnect" onClick={noop} />
            <BarMenuItem
              icon={<StopIcon />}
              label="Disconnect"
              danger
              onClick={noop}
            />
          </BarMenu>
        </Popover>
        <Popover>
          <PopoverTrigger asChild>
            <BarButton>1 job</BarButton>
          </PopoverTrigger>
          <BarMenu label="Jobs" wide>
            <BarMenuLabel>Jobs</BarMenuLabel>
            <BarMenuEntry
              title="Upload backup.tar"
              detail="Running, 40 of 120 MB"
              actions={<Button variant="ghost">Stop</Button>}
            />
            <BarMenuEntry title="Update packages" detail="Done" />
          </BarMenu>
        </Popover>
        <Popover>
          <PopoverTrigger asChild>
            <BarButton className="ms-auto">2 connected hosts</BarButton>
          </PopoverTrigger>
          <BarMenu label="Connected hosts" align="end">
            <BarMenuItem
              icon={<TerminalIcon />}
              label="web-01"
              onClick={noop}
              end={
                <IconButton label="Close">
                  <XIcon />
                </IconButton>
              }
            />
            <BarMenuItem
              icon={<HistoryIcon />}
              label="db-01 (still running)"
              onClick={noop}
            />
            <BarMenuLine />
            <BarMenuItem
              icon={<StopIcon />}
              label="Disconnect all"
              onClick={noop}
            />
          </BarMenu>
        </Popover>
      </StatusBar>
    </div>
  );
}

export function BarSection({ open }: { open: GalleryOpen }) {
  return (
    <Section id="bar" title="Layout preview and bottom bar">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {PREVIEWS.map((preview) => (
          <LayoutPreview
            key={preview.name}
            label={preview.name}
            layout={preview.layout}
          />
        ))}
      </div>
      <BottomTabsSample />
      <StackedToolsSample />
      <BarMenusSample open={open} />
    </Section>
  );
}
