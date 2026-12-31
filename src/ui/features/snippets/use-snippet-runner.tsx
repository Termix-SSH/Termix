import { useCallback, useMemo, useState } from "react";
import { useConfirm } from "@/components/surface/surface-hooks.js";
import { askCareful } from "@/components/surface/careful-confirm";
import { carefulNames, type HostId } from "@/lib/careful-hosts";
import {
  invokeAction,
  usePluginApi,
  useTranslation,
  type PluginHostRecord,
} from "@/app-api";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { toast } from "sonner";
import {
  hasSnippetInputs,
  resolveSnippetContent,
  type SnippetHostContext,
} from "../../../types/snippets/variables.js";
import { SnippetVariablesDialog } from "./SnippetVariablesDialog";
import { createSnippetsApi } from "./snippets-api";
import { MissingSecretsError, secretValuesFor } from "./secret-values";
import { parseHostFilter, type Snippet } from "./types";
import { apiErrorMessage } from "@/lib/error-message";

export interface TargetHost {
  id: number;
  name?: string;
  ip?: string;
  username?: string;
  port?: number;
  customFields?: { name: string; value: string }[];
}

/** The saved target hosts of a snippet that it can still run on. */
export function targetHostsOf(
  snippet: Snippet,
  hosts: PluginHostRecord[],
): TargetHost[] {
  if (snippet.isNote) return [];
  return parseHostFilter(snippet.hostFilter).flatMap((id) => {
    const host = hosts.find((entry) => Number(entry.id) === id);
    return host && shareAllows(host, "edit")
      ? [
          {
            id,
            name: host.name,
            ip: host.ip,
            username: host.username,
            port: host.port,
            customFields: host.customFields,
          },
        ]
      : [];
  });
}

export interface RunTarget {
  sessionId: string;
  host: SnippetHostContext | null;
}

/**
 * Shared "run this snippet against these terminal sessions" flow: resolves
 * $HOST-style vars per target, prompts once for $INPUT_n placeholders when
 * present, and gates on the confirm-before-running setting. Sends through
 * the ssh-terminal plugin's terminal.sendToActive/sendToSession actions
 * rather than touching a terminal ref directly, since core's tab state is
 * not part of the plugin surface. runOnHosts instead starts a server job
 * that runs the command over SSH on each host.
 */
export function useSnippetRunner(confirmExecution = false) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const api = usePluginApi();
  const client = useMemo(() => createSnippetsApi(api), [api]);
  const [runningSnippet, setRunningSnippet] = useState<{
    snippet: Snippet;
    host: SnippetHostContext | null;
    onConfirm: (
      resolvedContent: string,
      inputValues: Record<string, string>,
    ) => void;
  } | null>(null);

  const handleConfirmRun = useCallback(
    (snippet: Snippet, execute: () => void, hostIds: HostId[] = []) => {
      if (!confirmExecution && carefulNames(hostIds).length === 0) {
        execute();
        return;
      }
      void askCareful(
        confirm,
        hostIds,
        {
          title: t("confirmRunMessage", { name: snippet.name }),
          confirmLabel: t("confirmRunButton"),
          destructive: false,
        },
        true,
      ).then((ok) => {
        if (ok) execute();
      });
    },
    [confirmExecution, confirm, t],
  );

  // The snippet's {{NAME}} values, or null after a toast saying why not.
  const loadSecrets = useCallback(
    async (snippet: Snippet): Promise<Record<string, string> | null> => {
      try {
        return await secretValuesFor(api, snippet.content, snippet.id);
      } catch (err) {
        toast.error(
          err instanceof MissingSecretsError
            ? t("secrets.missing", { names: err.message })
            : t("secrets.loadFailed"),
        );
        return null;
      }
    },
    [api, t],
  );

  async function sendResolvedToTarget(
    target: RunTarget,
    snippet: Snippet,
    inputValues: Record<string, string>,
    secrets: Record<string, string>,
    reveal: boolean,
  ) {
    const content = resolveSnippetContent(
      snippet.content,
      target.host,
      inputValues,
      secrets,
    );
    const run = !snippet.isNote;
    return (
      (await invokeAction("terminal.sendToSession", target.sessionId, content, {
        run,
        reveal,
      })) === true
    );
  }

  const runSnippet = useCallback(
    (snippet: Snippet, targets: RunTarget[]) => {
      const runWithInputs = (inputValues: Record<string, string>) => {
        const doSend = async () => {
          const secrets = await loadSecrets(snippet);
          if (!secrets) return;
          Promise.all(
            targets.map((target) =>
              sendResolvedToTarget(
                target,
                snippet,
                inputValues,
                secrets,
                targets.length === 1,
              ),
            ),
          )
            .then((results) => {
              const sent = results.filter(Boolean).length;
              if (sent === 0) {
                toast.error(t("noTerminalTabsOpen"));
                return;
              }
              toast.success(
                t(snippet.isNote ? "pasteSuccess" : "runSuccess", {
                  name: snippet.name,
                  count: sent,
                }),
              );
            })
            .catch(() => toast.error(t("noTerminalTabsOpen")));
        };
        if (snippet.isNote) void doSend();
        else
          handleConfirmRun(
            snippet,
            () => void doSend(),
            targets.map((target) => target.host?.id),
          );
      };

      if (hasSnippetInputs(snippet.content)) {
        setRunningSnippet({
          snippet,
          host: targets[0]?.host ?? null,
          onConfirm: (_resolvedContent, inputValues) => {
            setRunningSnippet(null);
            runWithInputs(inputValues);
          },
        });
      } else {
        runWithInputs({});
      }
    },
    [handleConfirmRun, loadSecrets, t],
  );

  // An explicit target must never fall back to another terminal.
  const runOnActive = useCallback(
    (snippet: Snippet, host: SnippetHostContext | null, sessionId?: string) => {
      const runWithInputs = (inputValues: Record<string, string>) => {
        const doSend = async () => {
          const secrets = await loadSecrets(snippet);
          if (!secrets) return;
          const content = resolveSnippetContent(
            snippet.content,
            host,
            inputValues,
            secrets,
          );
          const opts = { run: !snippet.isNote, reveal: true };
          const sendToTarget = sessionId
            ? invokeAction("terminal.sendToSession", sessionId, content, opts)
            : invokeAction("terminal.sendToActive", content, opts);
          void sendToTarget
            .catch(() => false)
            .then((sent) => {
              if (sent !== true) {
                toast.error(t("noTerminalTabsOpen"));
                return;
              }
              toast.success(
                t(snippet.isNote ? "pasteSuccess" : "runSuccess", {
                  name: snippet.name,
                  count: 1,
                }),
              );
            });
        };
        if (snippet.isNote) void doSend();
        else if (host || sessionId)
          handleConfirmRun(snippet, () => void doSend(), [host?.id]);
        else
          void invokeAction("terminal.activeHostId")
            .catch(() => null)
            .then((id) =>
              handleConfirmRun(snippet, () => void doSend(), [id as HostId]),
            );
      };

      if (hasSnippetInputs(snippet.content)) {
        setRunningSnippet({
          snippet,
          host,
          onConfirm: (_resolvedContent, inputValues) => {
            setRunningSnippet(null);
            runWithInputs(inputValues);
          },
        });
      } else {
        runWithInputs({});
      }
    },
    [handleConfirmRun, loadSecrets, t],
  );

  // Runs over SSH on each host as one job on the server. Results show on
  // the Snippets page under Runs.
  const runOnHosts = useCallback(
    (
      snippet: Snippet,
      hosts: TargetHost[],
      onStarted?: (runId: string) => void,
    ) => {
      if (hosts.length === 0) return;
      const execute = (inputValues: Record<string, string>) => {
        const inputs =
          Object.keys(inputValues).length > 0 ? inputValues : undefined;
        void client
          .startRun(
            snippet.id,
            hosts.map((host) => host.id),
            inputs,
          )
          .then((started) => onStarted?.(started.runId))
          .catch((err) =>
            toast.error(apiErrorMessage(err, t("executionFailed"))),
          );
      };

      const runWithInputs = (inputValues: Record<string, string>) =>
        handleConfirmRun(
          snippet,
          () => execute(inputValues),
          hosts.map((host) => host.id),
        );

      if (hasSnippetInputs(snippet.content)) {
        const first = hosts[0];
        setRunningSnippet({
          snippet,
          host: {
            ip: first.ip,
            username: first.username,
            port: first.port,
            name: first.name,
            customFields: first.customFields,
          },
          onConfirm: (_resolvedContent, inputValues) => {
            setRunningSnippet(null);
            runWithInputs(inputValues);
          },
        });
      } else {
        runWithInputs({});
      }
    },
    [client, handleConfirmRun, t],
  );

  const variablesDialog = runningSnippet ? (
    <SnippetVariablesDialog
      snippet={runningSnippet.snippet}
      host={runningSnippet.host}
      onCancel={() => setRunningSnippet(null)}
      onConfirm={runningSnippet.onConfirm}
    />
  ) : null;

  const dialog = variablesDialog;

  return { runSnippet, runOnActive, runOnHosts, handleConfirmRun, dialog };
}
