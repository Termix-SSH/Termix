import { IconButton } from "@/components/button";
import { BarTab, RowEndButton, ToolTab } from "@/components/frame-kit";
import {
  CodeSquareIcon,
  DashboardIcon,
  FileIcon,
  KebabHorizontalIcon,
  KeyIcon,
  PencilIcon,
  SearchIcon,
  ServerIcon,
  SyncIcon,
  TerminalIcon,
} from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { ToolRow } from "@/components/pane";
import { cn } from "@/lib/utils";

const noop = () => {};

/**
 * The window tab bar and the host tool row as the app draws them: tabs in
 * front and behind, tabs with a close button, and the row's buttons.
 */
export function WindowTabsSample() {
  return (
    <div className="line-box">
      <div
        role="tablist"
        aria-label="Window tabs"
        className={cn("flex h-touch items-stretch", kit.frame, kit.lineBottom)}
      >
        <div className="flex min-w-0 flex-1 items-stretch gap-1 overlap-b px-1">
          <BarTab icon={<DashboardIcon />} aria-label="Dashboard" />
          <BarTab
            icon={<TerminalIcon />}
            label="web-01"
            title="web-01"
            active
            tools={
              <RowEndButton always label="Refresh">
                <SyncIcon />
              </RowEndButton>
            }
            onClose={noop}
            closeLabel="Close"
          />
          <BarTab
            icon={<KeyIcon />}
            label="Credentials"
            onClose={noop}
            closeLabel="Close"
          />
          <BarTab
            icon={<ServerIcon />}
            label="A long host name that is cut off"
            labelStyle={{ maxWidth: 120 }}
            title="A long host name that is cut off"
            onClose={noop}
            closeLabel="Close"
          />
        </div>
      </div>
      <ToolRow>
        <div
          role="tablist"
          aria-label="Tools"
          className="flex shrink-0 items-center gap-1"
        >
          <ToolTab icon={<DashboardIcon />}>Overview</ToolTab>
          <ToolTab icon={<TerminalIcon />} active>
            Terminal
          </ToolTab>
          <ToolTab icon={<TerminalIcon />} onClose={noop} closeLabel="Close">
            Terminal 2
          </ToolTab>
          <ToolTab icon={<SearchIcon />}>Files</ToolTab>
          <ToolTab icon={<FileIcon />} active onClose={noop} closeLabel="Close">
            notes.txt
          </ToolTab>
        </div>
        <IconButton label="More tools">
          <KebabHorizontalIcon />
        </IconButton>
        <div className="ml-auto flex items-center gap-1 pl-2">
          <IconButton label="Snippets">
            <CodeSquareIcon />
          </IconButton>
          <IconButton label="Edit host">
            <PencilIcon />
          </IconButton>
        </div>
      </ToolRow>
    </div>
  );
}
