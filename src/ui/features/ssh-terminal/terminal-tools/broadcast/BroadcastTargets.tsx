import { sessionLabel } from "./session-label";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { useShell, useTranslation } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-hooks";
import { askBroadcastMembers } from "./ask-broadcast";
import { useBroadcastSessions } from "./broadcast-store";

import { kit } from "@/components/kit-looks";
/** Who a broadcast reaches: quick picks and one row per open terminal. */
export function BroadcastTargets({
  tabId,
  members,
}: {
  tabId: string;
  members: readonly string[];
}) {
  const { t } = useTranslation();
  const shell = useShell();
  const confirm = useConfirm();
  const setMembers = (next: readonly string[]) =>
    void askBroadcastMembers(confirm, next);
  const sessions = useBroadcastSessions();
  const open = new Set(sessions.map((session) => session.id));

  const splitPanes =
    shell?.split.summaries
      .find((split) => split.panes.some((pane) => pane.tabId === tabId))
      ?.panes.map((pane) => pane.tabId)
      .filter((id): id is string => !!id && open.has(id)) ?? [];
  const folder = sessions.find((session) => session.id === tabId)?.folder;
  const sameFolder = folder
    ? sessions.filter((session) => session.folder === folder)
    : [];

  function toggle(id: string) {
    // This terminal stays in, Stop is how it leaves.
    if (id === tabId) return;
    setMembers(
      members.includes(id)
        ? members.filter((member) => member !== id)
        : [...members, id],
    );
  }

  return (
    <div className="flex w-sidebar flex-col gap-2">
      <div className="flex flex-wrap gap-1">
        <Button
          variant="outline"
          size="xs"
          onClick={() => setMembers(sessions.map((session) => session.id))}
        >
          {t("terminalTools.broadcast.allOpen")}
        </Button>
        {splitPanes.length > 1 && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => setMembers(splitPanes)}
          >
            {t("terminalTools.broadcast.thisSplit")}
          </Button>
        )}
        {sameFolder.length > 1 && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => setMembers(sameFolder.map((session) => session.id))}
          >
            {t("terminalTools.broadcast.sameFolder")}
          </Button>
        )}
      </div>
      <div
        className={`flex max-h-sidebar flex-col overflow-y-auto ${kit.lineBox}`}
      >
        {sessions.map((session) => (
          <label
            key={session.id}
            className={`flex cursor-pointer items-center gap-2 px-2 py-1 text-start text-small last:border-0 has-[:disabled]:cursor-default ${kit.lineBottom} ${kit.hover}`}
          >
            <Checkbox
              checked={members.includes(session.id)}
              disabled={session.id === tabId}
              onCheckedChange={() => toggle(session.id)}
            />
            <span className="min-w-0 flex-1 truncate">
              {sessionLabel(session)}
            </span>
            {session.connected === false && (
              <span className="shrink-0 text-fg-dim">
                {t("terminalTools.broadcast.offline")}
              </span>
            )}
          </label>
        ))}
      </div>
      {sessions.length < 2 && (
        <span className="text-small text-fg-dim">
          {t("terminalTools.broadcast.openMore")}
        </span>
      )}
    </div>
  );
}
