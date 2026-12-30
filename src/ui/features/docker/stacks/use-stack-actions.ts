import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import { useSaveCheck } from "@/components/editor-lint/use-save-check";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import type { StackAction } from "../types";
import type { Stack } from "./use-stack";

/** What stops or replaces containers. The removing ones always ask. */
const ASKED = new Set<StackAction>(["stop", "restart", "deploy", "redeploy"]);

/** Termix refuses to redeploy its own stack, so only these need a warning. */
const SELF_ASKED = new Set<StackAction>(["stop", "restart", "pause"]);

interface Options {
  sessionId: string;
  name: string;
  stack: Stack;
  busy: string | null;
  setBusy: (busy: string | null) => void;
  onBack: () => void;
  onChanged: () => void;
}

/** Running compose actions on an open stack. */
function useStackRun({
  sessionId,
  name,
  stack,
  setBusy,
  onBack,
  onChanged,
}: Options) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { confirm, askFirst } = useCarefulConfirm();
  const { load } = stack;
  const { addEvent } = stack.log;

  const run = async (
    action: StackAction,
    service?: string,
    extra: { removeVolumes?: boolean; removeFiles?: boolean } = {},
  ) => {
    setBusy(service ? `${action}:${service}` : action);
    const what = t(`docker.stacks.event.${action}`, {
      name,
      service: service ?? name,
    });
    try {
      const result = await docker.stackAction(sessionId, name, {
        action,
        service,
        ...extra,
      });
      addEvent("success", what, result.output);
      toast.success(t(`docker.stacks.done.${action}`, { name }));
      if (action === "destroy" && extra.removeFiles) {
        onChanged();
        onBack();
        return;
      }
      await load(false);
      onChanged();
    } catch (error) {
      addEvent(
        "error",
        t("docker.stacks.eventFailed", { action: what }),
        getErrorMessage(error, t("docker.stacks.actionFailed")),
      );
      toast.error(t("docker.stacks.actionFailed"));
    } finally {
      setBusy(null);
    }
  };

  /**
   * Runs what stops or replaces containers, after asking on a marked host and
   * always on the stack Termix runs in.
   */
  const runAsked = async (action: StackAction, service?: string) => {
    if (stack.data?.self && SELF_ASKED.has(action)) {
      const ok = await confirm({
        title: t("docker.self.title", { name }),
        description: t("docker.self.stack"),
        confirmLabel: t(`docker.${action}`),
        cancelLabel: t("common.cancel"),
      });
      if (ok) await run(action, service);
      return;
    }
    if (!ASKED.has(action)) return run(action, service);
    const label = t(`careful.${action}`);
    const title = t(`careful.${action}Title`, { name: service ?? name });
    if (await askFirst({ title, confirmLabel: label }))
      await run(action, service);
  };

  const ask = async (action: "down" | "destroy") => {
    const ok = await confirm({
      title: t(`docker.stacks.confirm.${action}`, { name }),
      confirmLabel: t(`docker.stacks.${action}`),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    if (action === "down") return run("down");
    const removeFiles = await confirm({
      title: t("docker.stacks.confirm.deleteFiles", { name }),
      confirmLabel: t("docker.stacks.deleteFiles"),
      cancelLabel: t("docker.stacks.keepFiles"),
    });
    await run("destroy", undefined, { removeVolumes: true, removeFiles });
  };

  /** Asks whether files that just changed should be deployed. */
  const offerDeploy = async () => {
    const deploy = await confirm({
      title: t("docker.stacks.history.deployNow", { name }),
      confirmLabel: t("docker.stacks.deploy"),
      cancelLabel: t("docker.stacks.history.later"),
    });
    if (deploy) await run("deploy");
  };

  return { run, runAsked, ask, offerDeploy };
}

/** Everything the buttons of an open stack do. */
export function useStackActions(options: Options) {
  const { sessionId, name, stack, setBusy, onChanged } = options;
  const { t } = useTranslation();
  const docker = useDockerApi();
  const saveCheck = useSaveCheck();
  const { data, setData, load, drafts } = stack;
  const { run, runAsked, ask, offerDeploy } = useStackRun(options);
  const [validation, setValidation] = React.useState<{
    valid: boolean;
    output: string;
  } | null>(null);

  const save = async (deployAfter: boolean) => {
    const { compose, env, savedCompose, savedEnv } = drafts;
    if (
      compose !== savedCompose &&
      !(await saveCheck.ask(data?.composeFile || "compose.yaml", compose))
    )
      return;
    setBusy("save");
    try {
      if (compose !== savedCompose) {
        await docker.saveStackFile(sessionId, name, "compose", compose);
        drafts.setSavedCompose(compose);
      }
      if (env !== savedEnv) {
        await docker.saveStackFile(sessionId, name, "env", env);
        drafts.setSavedEnv(env);
      }
      toast.success(t("docker.stacks.saved"));
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.saveFailed")));
      setBusy(null);
      return;
    }
    setBusy(null);
    if (deployAfter) await runAsked("deploy");
    else await load(false);
  };

  /** Shows the file that was put back, then offers to deploy it. */
  const restored = async (kind: "compose" | "env") => {
    try {
      const next = await docker.getStack(sessionId, name);
      setData(next);
      if (kind === "compose") {
        drafts.takeCompose(next.compose ?? "");
        setValidation(null);
      } else {
        drafts.takeEnv(next.env ?? "");
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.loadFailed")));
      return;
    }
    await offerDeploy();
  };

  /** New files arrived: show them, then offer to deploy. */
  const pulled = async () => {
    await load(true);
    onChanged();
    await offerDeploy();
  };

  const validate = async () => {
    setBusy("validate");
    try {
      setValidation(
        await docker.validateStack(sessionId, drafts.compose, name),
      );
    } catch (error) {
      toast.error(getErrorMessage(error, t("docker.stacks.validateFailed")));
    } finally {
      setBusy(null);
    }
  };

  const editCompose = (next: string) => {
    drafts.setCompose(next);
    setValidation(null);
  };

  return {
    run,
    runAsked,
    ask,
    save,
    restored,
    pulled,
    validate,
    validation,
    editCompose,
  };
}

export type StackActions = ReturnType<typeof useStackActions>;
