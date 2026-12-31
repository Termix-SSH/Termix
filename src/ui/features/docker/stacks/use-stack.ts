import React from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { getErrorMessage } from "@/lib/error-message";
import { useDockerApi } from "../docker-api";
import { useDockerPolling } from "../use-docker-polling";
import type { StackDetailData, StackService } from "../types";
import type { StackEvent } from "./StackEvents";

/** One line for each service that started, stopped or went away. */
function useStackEvents() {
  const { t } = useTranslation();
  const [events, setEvents] = React.useState<StackEvent[]>([]);
  const eventId = React.useRef(0);
  const states = React.useRef<Map<string, string> | null>(null);

  const addEvent = React.useCallback(
    (level: StackEvent["level"], title: string, output?: string) => {
      eventId.current += 1;
      const event = {
        id: eventId.current,
        time: Date.now(),
        level,
        title,
        output,
      };
      setEvents((current) => [event, ...current].slice(0, 200));
    },
    [],
  );

  const noteServices = React.useCallback(
    (services: StackService[]) => {
      const now = new Map(services.map((s) => [s.service, s.state]));
      const before = states.current;
      states.current = now;
      if (!before) return;
      for (const [service, state] of now) {
        const was = before.get(service);
        if (was === state) continue;
        addEvent(
          state === "running" ? "success" : "info",
          t("docker.stacks.eventState", {
            service,
            from: was ?? t("docker.stacks.notCreated"),
            to: state,
          }),
        );
      }
      for (const service of before.keys()) {
        if (!now.has(service)) {
          addEvent("info", t("docker.stacks.eventRemoved", { service }));
        }
      }
    },
    [addEvent, t],
  );

  const resetEvents = React.useCallback(() => {
    setEvents([]);
    states.current = null;
  }, []);
  const clearEvents = React.useCallback(() => setEvents([]), []);

  return { events, addEvent, noteServices, resetEvents, clearEvents };
}

/** The compose and env text being edited, and what the host has. */
function useDrafts() {
  const [compose, setCompose] = React.useState("");
  const [env, setEnv] = React.useState("");
  const [savedCompose, setSavedCompose] = React.useState("");
  const [savedEnv, setSavedEnv] = React.useState("");
  const dirtyRef = React.useRef(false);
  const dirty = compose !== savedCompose || env !== savedEnv;
  dirtyRef.current = dirty;

  const takeCompose = React.useCallback((text: string) => {
    setCompose(text);
    setSavedCompose(text);
  }, []);
  const takeEnv = React.useCallback((text: string) => {
    setEnv(text);
    setSavedEnv(text);
  }, []);

  return {
    compose,
    env,
    savedCompose,
    savedEnv,
    dirty,
    dirtyRef,
    setCompose,
    setEnv,
    setSavedCompose,
    setSavedEnv,
    takeCompose,
    takeEnv,
  };
}

/** One stack as the host has it, read again while it is open. */
export function useStack(sessionId: string, name: string, busy: boolean) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const [data, setData] = React.useState<StackDetailData | null>(null);
  const [missing, setMissing] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const signatureRef = React.useRef("");
  const drafts = useDrafts();
  const log = useStackEvents();
  const { dirtyRef, takeCompose, takeEnv } = drafts;
  const { noteServices, resetEvents } = log;

  /** Reads the stack again and answers whether its services changed. */
  const load = React.useCallback(
    async (resetDrafts: boolean, quiet = false) => {
      try {
        const next = await docker.getStack(sessionId, name);
        setData(next);
        setLoadError(null);
        noteServices(next.services);
        if (resetDrafts || !dirtyRef.current) {
          takeCompose(next.compose ?? "");
          takeEnv(next.env ?? "");
        }
        const signature = JSON.stringify(next.services);
        const changed = signature !== signatureRef.current;
        signatureRef.current = signature;
        return changed;
      } catch (error) {
        const message = getErrorMessage(error, t("docker.stacks.loadFailed"));
        if ((error as { status?: number }).status === 404) setMissing(true);
        else if (!quiet) {
          setLoadError(message);
          toast.error(message);
        }
        return false;
      }
    },
    [docker, sessionId, name, t, noteServices, takeCompose, takeEnv, dirtyRef],
  );

  React.useEffect(() => {
    setData(null);
    setMissing(false);
    setLoadError(null);
    resetEvents();
    void load(true);
  }, [load, resetEvents]);

  const checkDue = data?.git?.checkUpdates === true;
  React.useEffect(() => {
    if (!checkDue) return;
    let cancelled = false;
    docker
      .checkGitStacks(sessionId)
      .then(() => (cancelled ? undefined : load(false)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [checkDue, docker, sessionId, load]);

  useDockerPolling(
    () => load(false, true),
    { minIntervalMs: 5000, maxIntervalMs: 30000, stablePollsPerStep: 3 },
    !!data && !busy,
  );

  return { data, setData, missing, loadError, load, drafts, log };
}

export type Stack = ReturnType<typeof useStack>;
