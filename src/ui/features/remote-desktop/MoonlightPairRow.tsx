import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ErrorLine, FormRow } from "@/components/form-row";
import {
  getMoonlightPairing,
  moonlightErrorText,
  moonlightOrigin,
  startMoonlightPairing,
} from "./moonlight-api";

const PAIR_POLL_MS = 2000;

type Pairing =
  | { status: "idle" }
  | { status: "waiting"; pin: string }
  | { status: "failed"; message: string };

const IDLE: Pairing = { status: "idle" };

/** Pairs one PC. Keyed by the PC, so picking another stops the asking. */
export function MoonlightPairRow({
  pcId,
  canSetUp,
  connectionOrigin,
  onPaired,
}: {
  pcId: number;
  canSetUp: boolean;
  connectionOrigin?: "local" | "remote" | null;
  onPaired: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [pairing, setPairing] = useState<Pairing>(IDLE);
  // Bumped by each try and on unmount, so an older one stops asking.
  const pairRun = useRef(0);
  useEffect(
    () => () => {
      pairRun.current += 1;
    },
    [],
  );

  const pair = async () => {
    const run = ++pairRun.current;
    const stale = () => run !== pairRun.current;
    setPairing(IDLE);
    try {
      const origin = await moonlightOrigin(connectionOrigin);
      const job = await startMoonlightPairing(origin, pcId);
      if (stale()) return;
      setPairing({ status: "waiting", pin: job.pin });
      let state: Awaited<ReturnType<typeof getMoonlightPairing>>;
      do {
        await new Promise((done) => setTimeout(done, PAIR_POLL_MS));
        if (stale()) return;
        state = await getMoonlightPairing(origin, job.id);
        if (stale()) return;
      } while (state === "waiting");
      if (state === "paired") {
        setPairing(IDLE);
        await onPaired();
        return;
      }
      setPairing({
        status: "failed",
        message: t(
          state === "expired"
            ? "hosts.moonlight.pairExpired"
            : "hosts.moonlight.pairFailed",
        ),
      });
    } catch (error) {
      if (stale()) return;
      setPairing({ status: "failed", message: moonlightErrorText(t, error) });
    }
  };

  const hint =
    pairing.status === "waiting"
      ? t("hosts.moonlight.pinDesc")
      : t("hosts.moonlight.pairDesc");

  return (
    <FormRow
      label={t("hosts.moonlight.pairLabel")}
      hint={canSetUp ? hint : undefined}
    >
      {!canSetUp ? (
        <p className="text-normal text-fg-dim">
          {t("hosts.moonlight.noSetUpAccess")}
        </p>
      ) : pairing.status === "waiting" ? (
        <p role="status" className="text-normal text-fg">
          {t("hosts.moonlight.pinTitle", { pin: pairing.pin })}
        </p>
      ) : (
        <div className="flex flex-col items-start gap-1">
          <Button onClick={() => void pair()}>
            {t("hosts.moonlight.pair")}
          </Button>
          {pairing.status === "failed" && (
            <ErrorLine>{pairing.message}</ErrorLine>
          )}
        </div>
      )}
    </FormRow>
  );
}
