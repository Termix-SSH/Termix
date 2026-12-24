import { formatDate } from "@/lib/format";
import { PanePrompt } from "@/components/surface/surface-scope";
import {
  DeviceDesktopIcon as Monitor,
  PeopleIcon as Users,
  ClockIcon as Clock,
} from "@/components/icons";
import { Button } from "@/components/button";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
interface TmuxSessionInfo {
  name: string;
  created: number;
  lastActivity: number;
  windows: number;
  attachedClients: number;
}

interface TmuxSessionPickerProps {
  isOpen: boolean;
  sessions: TmuxSessionInfo[];
  onSelect: (sessionName: string) => void;
  onCreateNew: () => void;
  onCancel: () => void;
  backgroundColor?: string;
}

function formatTimestamp(
  unix: number,
  t: (key: string, opts?: Record<string, unknown>) => string,
): string {
  if (!unix) return "---";
  const date = new Date(unix * 1000);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHr = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHr / 24);

  if (diffMin < 1) return t("terminal.tmuxTimeJustNow");
  if (diffMin < 60) return t("terminal.tmuxTimeMinutes", { count: diffMin });
  if (diffHr < 24) return t("terminal.tmuxTimeHours", { count: diffHr });
  if (diffDays < 7) return t("terminal.tmuxTimeDays", { count: diffDays });
  return formatDate(date);
}

/**
 * The session with the latest activity comes first. tmux lists sessions by
 * name, and sessions with the same time keep that order. A session without a
 * time goes last.
 */
function mostRecentFirst(sessions: TmuxSessionInfo[]): TmuxSessionInfo[] {
  return [...sessions].sort(
    (a, b) => (b.lastActivity || 0) - (a.lastActivity || 0),
  );
}

export function TmuxSessionPicker({
  isOpen,
  sessions,
  onSelect,
  onCreateNew,
  onCancel,
  backgroundColor,
}: TmuxSessionPickerProps) {
  const { t } = useTranslation();

  if (!isOpen) return null;

  return (
    <PanePrompt
      open={isOpen}
      layer="connection"
      onCancel={onCancel}
      backgroundColor={backgroundColor}
      title={t("terminal.tmuxSessionPickerTitle")}
      description={t("terminal.tmuxSessionPickerDesc")}
      actions={
        <>
          <Button onClick={onCancel} variant="ghost">
            {t("common.cancel")}
          </Button>
          <Button onClick={onCreateNew}>{t("terminal.tmuxCreateNew")}</Button>
        </>
      }
    >
      <div className="flex max-h-list flex-col overflow-y-auto">
        {mostRecentFirst(sessions).map((session) => (
          <button
            key={session.name}
            onClick={() => onSelect(session.name)}
            className={`w-full text-start px-3 py-2 ${kit.hover}`}
          >
            <div className="font-mono text-small font-strong">
              {session.name}
            </div>
            <div className="flex gap-3 mt-1 text-small text-fg-dim">
              <span
                className="flex items-center gap-1"
                title={t("terminal.tmuxWindows")}
              >
                <Monitor className="size-3" />
                {t("terminal.tmuxWindowCount", { count: session.windows })}
              </span>
              {session.attachedClients > 0 && (
                <span
                  className="flex items-center gap-1"
                  title={t("terminal.tmuxAttached")}
                >
                  <Users className="size-3" />
                  {t("terminal.tmuxAttachedCount", {
                    count: session.attachedClients,
                  })}
                </span>
              )}
              <span
                className="flex items-center gap-1"
                title={t("terminal.tmuxLastActivity")}
              >
                <Clock className="size-3" />
                {formatTimestamp(session.lastActivity, t)}
              </span>
            </div>
          </button>
        ))}
      </div>
    </PanePrompt>
  );
}
