import { OpenSessions } from "./OpenSessions";
import { useOpenSessions } from "./use-open-sessions";

/** OpenSessions with its own list, so only it redraws on a tab switch. */
export function SidebarSessions({
  enabled,
  compact,
  onNavigate,
}: {
  enabled: boolean;
  compact?: boolean;
  onNavigate?: () => void;
}) {
  const sessions = useOpenSessions(enabled);
  return (
    <OpenSessions
      sessions={sessions}
      compact={compact}
      onNavigate={onNavigate}
    />
  );
}
