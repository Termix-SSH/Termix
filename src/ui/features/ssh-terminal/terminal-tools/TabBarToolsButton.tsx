import { useRef, useSyncExternalStore } from "react";
import { BellIcon, SearchIcon, SyncIcon, ToolsIcon } from "@/components/icons";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/app-api";
import {
  getSessionHandle,
  sessionsSnapshot,
  subscribeSessions,
} from "../session-registry";
import { useBroadcast } from "./broadcast/broadcast-store";
import { sessionLabel } from "./broadcast/session-label";
import { SessionTools } from "./ToolsMenu";
import { useWatchCount } from "./watch/watch-store";

import { kit } from "@/components/kit-looks";

/**
 * The terminal tools, in the tab bar beside split view. They act on the
 * terminal the user worked in last, named at the top of the menu.
 */
export function TabBarToolsButton({
  targetTab,
  className,
}: {
  targetTab?: { id: string };
  className?: string;
}) {
  const { t } = useTranslation();
  const sessions = useSyncExternalStore(subscribeSessions, sessionsSnapshot);
  const broadcast = useBroadcast();
  const session = sessions.find((item) => item.id === targetTab?.id);
  const watchCount = useWatchCount(session?.id);
  const broadcasting = broadcast.members.length > 0;
  const label = t("terminalToolbar.tools");
  // A pick runs once the menu is gone, or closing takes the focus from it.
  const picked = useRef<(() => void) | null>(null);
  const pick = (run: () => void) => {
    picked.current = run;
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          disabled={!session}
          title={session ? label : t("terminalTools.openTerminalFirst")}
          aria-label={label}
          className={cn(
            "relative text-fg-dim hover:text-fg data-[broadcasting]:text-warn",
            className,
          )}
          data-broadcasting={broadcasting || undefined}
        >
          <ToolsIcon />
          {watchCount > 0 && (
            <span
              aria-hidden="true"
              className={`absolute inset-e-0 top-0 rounded-pill px-1 text-small text-accent-fg ${kit.accentFill}`}
            >
              {watchCount}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      {session && (
        <DropdownMenuContent
          align="end"
          className="min-w-menu"
          onCloseAutoFocus={(event) => {
            const run = picked.current;
            picked.current = null;
            run?.();
            if (document.activeElement !== document.body)
              event.preventDefault();
          }}
        >
          <DropdownMenuLabel className="truncate text-small text-fg-dim">
            {sessionLabel(session)}
          </DropdownMenuLabel>
          <DropdownMenuItem
            onSelect={() =>
              pick(() => getSessionHandle(session.id)?.openTool("find"))
            }
          >
            <SearchIcon className="size-icon" />
            {t("terminal.find")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => getSessionHandle(session.id)?.reconnect()}
          >
            <SyncIcon className="size-icon" />
            {t("terminal.reconnect")}
          </DropdownMenuItem>
          {watchCount > 0 && (
            <DropdownMenuItem
              onSelect={() =>
                pick(() => getSessionHandle(session.id)?.openTool("watch"))
              }
            >
              <BellIcon className="size-icon" />
              {t("terminalTools.watch.active", { count: watchCount })}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <SessionTools
            sessionId={session.id}
            hostName={session.hostName || session.ip || ""}
            handle={() => getSessionHandle(session.id)}
            onPick={pick}
          />
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}
