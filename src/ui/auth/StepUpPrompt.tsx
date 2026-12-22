/* eslint-disable react-refresh/only-export-components */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ShieldCheckIcon } from "@/components/icons";
import {
  challengeStepUp,
  listStepUpFactors,
  verifyStepUp,
  type SecondFactorRef,
} from "@/api/auth-methods-api";
import { pluginKey } from "@/lib/plugin-i18n";
import { getConnectedRemoteApi } from "@/lib/remote-server-api";
import {
  canDrawSecondFactor,
  PluginSecondFactorView,
} from "./PluginLoginParts";
import { useSecondFactors } from "@/plugin-host/auth-registry";
import { PanePrompt } from "@/components/surface/surface-scope";
import { PROMPT_BUTTON } from "@/components/surface/prompt-styles";
import { Segmented } from "@/components/panel-layout";
import { LoadingState } from "@/components/loading-state";

/**
 * The shell asks for a second factor itself, so a plugin (framed or not)
 * only learns whether the person proved it. Each factor is drawn from the
 * prompt its plugin's backend describes (or a screen of a plugin in the
 * page).
 */

type Pending = { resolve: (ok: boolean) => void };

let pending: Pending | null = null;
let promise: Promise<boolean> | null = null;
let mounted = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** True once the person proved a factor, false when they gave up. */
export function requestStepUp(): Promise<boolean> {
  if (mounted === 0) return Promise.resolve(false);
  // One prompt at a time; a second ask waits on the same answer.
  if (promise) return promise;
  promise = new Promise<boolean>((resolve) => {
    pending = { resolve };
    emit();
  });
  return promise;
}

function settle(ok: boolean) {
  const current = pending;
  pending = null;
  promise = null;
  emit();
  current?.resolve(ok);
}

function usePending(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending !== null,
    () => false,
  );
}

function errorText(error: unknown, fallback: string): string {
  const message = (error as { message?: unknown })?.message;
  return typeof message === "string" && message ? message : fallback;
}

/** Open connect checks, which one proven factor answers all at once. */
const connectChecks = new Set<() => void>();

/**
 * The factor prompt itself, over the surface it is drawn in. Hears true once
 * the person proved a factor, false when they gave up.
 */
function StepUpPane({
  description,
  onDone,
  linked = false,
  layer,
  backgroundColor,
}: {
  description: string;
  onDone: (ok: boolean) => void;
  /** Prove it to the server this desktop is linked to, when it is. */
  linked?: boolean;
  layer?: "pane" | "connection";
  backgroundColor?: string;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const uis = useSecondFactors();
  const [listed, setListed] = useState<SecondFactorRef[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const server = useRef<Parameters<typeof listStepUpFactors>>([]);

  useEffect(() => {
    void (async () => {
      const remote = linked ? await getConnectedRemoteApi() : null;
      server.current = remote ? [remote] : [];
      setListed(await listStepUpFactors(...server.current));
    })().catch(() => setListed([]));
  }, [linked]);

  const factors = useMemo(
    () =>
      (listed ?? []).flatMap((factor) => {
        const ui = uis.find((entry) => entry.id === factor.id);
        if (ui?.component) {
          return [{ ...factor, ui, label: t(ui.titleKey) }];
        }
        if (!canDrawSecondFactor(factor)) return [];
        return [
          {
            ...factor,
            ui: undefined,
            label: t(pluginKey(factor.pluginId, factor.labelKey), {
              defaultValue: factor.id,
            }),
          },
        ];
      }),
    [uis, listed, t],
  );
  const factor = factors.find((ui) => ui.id === picked) ?? factors[0];

  async function verify(body: Record<string, unknown>) {
    if (!factor) return;
    setBusy(true);
    try {
      await verifyStepUp(factor.id, body, ...server.current);
      onDone(true);
    } catch (error) {
      toast.error(errorText(error, t("auth.stepUp.failed")));
    } finally {
      setBusy(false);
    }
  }

  let body;
  if (listed === null) {
    body = <LoadingState />;
  } else if (!factor) {
    body = (
      <p className="text-small text-fg-dim">{t("auth.stepUp.noFactor")}</p>
    );
  } else {
    const Challenge = factor.ui?.component;
    body = (
      <div className="flex flex-col gap-3">
        {factors.length > 1 && (
          <Segmented
            value={factor.id}
            onChange={setPicked}
            options={factors.map((entry) => ({
              value: entry.id,
              label: entry.label,
            }))}
          />
        )}
        {Challenge ? (
          <Challenge
            key={factor.id}
            factorId={factor.id}
            rememberMe={false}
            disabled={busy}
            verify={verify}
            challenge={() => challengeStepUp(factor.id, ...server.current)}
            cancel={() => onDone(false)}
          />
        ) : (
          <PluginSecondFactorView
            key={factor.id}
            factor={factor}
            disabled={busy}
            verify={verify}
            challenge={() => challengeStepUp(factor.id, ...server.current)}
            onError={(error) =>
              toast.error(errorText(error, t("auth.stepUp.failed")))
            }
          />
        )}
      </div>
    );
  }

  return (
    <PanePrompt
      open
      title={t("auth.stepUp.title")}
      titleId={titleId}
      description={description}
      icon={<ShieldCheckIcon className="size-4" />}
      layer={layer}
      backgroundColor={backgroundColor}
      onCancel={() => onDone(false)}
      actions={
        <button
          type="button"
          onClick={() => onDone(false)}
          className={PROMPT_BUTTON}
        >
          {t("common.cancel")}
        </button>
      }
    >
      {body}
    </PanePrompt>
  );
}

function StepUpCard() {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      settle(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <div className="fixed inset-0 z-500">
      <StepUpPane description={t("auth.stepUp.description")} onDone={settle} />
    </div>
  );
}

/** Whether a refused connect only waits for the person's second factor. */
export function asksForFactor(refusal: {
  requestTab?: unknown;
  requestKind?: unknown;
}): boolean {
  return (
    refusal.requestTab === "connect-verify" && refusal.requestKind === "verify"
  );
}

/**
 * Asks for the second factor inside the session that wants to connect. The
 * answer counts for every host, so other sessions waiting on it go on too.
 */
export function ConnectVerifyPrompt({
  onVerified,
  onCancel,
  backgroundColor,
}: {
  onVerified: () => void;
  onCancel: () => void;
  backgroundColor?: string;
}) {
  const { t } = useTranslation();
  const verified = useRef(onVerified);
  verified.current = onVerified;
  useEffect(() => {
    const go = () => verified.current();
    connectChecks.add(go);
    return () => {
      connectChecks.delete(go);
    };
  }, []);
  return (
    <StepUpPane
      linked
      layer="connection"
      backgroundColor={backgroundColor}
      description={t("auth.stepUp.connect")}
      onDone={(ok) => {
        if (!ok) return onCancel();
        for (const go of [...connectChecks]) go();
      }}
    />
  );
}

/** Mounted once by the shell; asks nothing until someone calls requestStepUp. */
export function StepUpPromptHost() {
  const open = usePending();
  useEffect(() => {
    mounted++;
    return () => {
      mounted--;
      if (mounted === 0) settle(false);
    };
  }, []);
  return open ? <StepUpCard /> : null;
}
