import { useHosts, useTranslation, type PanelProps } from "@/app-api";
import { toast } from "sonner";
import { toRunTargets, useOpenTerminals } from "./open-terminals.js";
import type { Overlay } from "./screen-overlay";
import type { Snippet } from "./types";
import { targetHostsOf, useSnippetRunner } from "./use-snippet-runner";

/** Running a snippet from the Snippets page. */
export function useScreenRun({
  targetTab,
  confirmExecution,
  onOverlay,
  onRunStarted,
}: {
  targetTab: PanelProps["targetTab"];
  confirmExecution: boolean;
  onOverlay: (overlay: Overlay | null) => void;
  /** A run on hosts was started and has an id. */
  onRunStarted: (runId: string) => void;
}) {
  const { t } = useTranslation();
  const runner = useSnippetRunner(confirmExecution);
  const terminals = useOpenTerminals();
  const { hosts } = useHosts();

  /** In the picked terminals, else the one in front. */
  function runInTerminal(snippet: Snippet, picked: Set<string>) {
    const targets = toRunTargets(terminals, picked, hosts);
    if (targets.length > 0) {
      runner.runSnippet(snippet, targets);
      return;
    }
    if (!targetTab && terminals.length === 0) {
      // Said now, not after the person filled in the snippet's inputs.
      if (targetHostsOf(snippet, hosts).length) {
        onOverlay({ kind: "hosts", snippet });
      } else toast.error(t("noTerminalTabsOpen"));
      return;
    }
    const host = targetTab?.host;
    runner.runOnActive(
      snippet,
      host
        ? {
            id: host.id,
            name: host.name,
            ip: host.ip,
            username: host.username,
            port: host.port,
            customFields: host.customFields,
          }
        : null,
      targetTab?.id,
    );
  }

  function runInAll(snippet: Snippet) {
    const all = new Set(terminals.map((terminal) => terminal.id));
    runner.runSnippet(snippet, toRunTargets(terminals, all, hosts));
  }

  function startOnHosts(snippet: Snippet, hostIds: number[]) {
    const chosen = hostIds.map((id) => {
      const host = hosts.find((entry) => Number(entry.id) === id);
      return {
        id,
        name: host?.name,
        ip: host?.ip,
        username: host?.username,
        port: host?.port,
        customFields: host?.customFields,
      };
    });
    onOverlay(null);
    runner.runOnHosts(snippet, chosen, onRunStarted);
  }

  return {
    terminals,
    hosts,
    dialog: runner.dialog,
    runInTerminal,
    runInAll,
    startOnHosts,
  };
}
