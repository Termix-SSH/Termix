import { useEffect, useEffectEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getRegistries, setRegistryEnabled } from "@/api/plugins-api";
import { anyErrorMessage } from "@/lib/error-message";
import { useCommunityConsent } from "./use-plugin-switch";

/** Asks an admin once whether to turn on the community registry. */
export function useCommunityWelcome(
  enabled: boolean,
  refresh: () => Promise<void>,
) {
  const ask = useCommunityConsent();
  const { t } = useTranslation();
  const mounted = useRef(true);
  const asked = useRef(false);
  const choose = useEffectEvent(async () => {
    const answer = await ask();
    // Closing the page answers no; that is not the admin's answer.
    if (!mounted.current) return;
    try {
      await setRegistryEnabled("community", answer);
      if (answer) await refresh();
    } catch (error) {
      toast.error(
        t("plugins.manager.registries.changeFailed", {
          error: anyErrorMessage(error),
        }),
      );
    }
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!enabled || asked.current) return;
    let active = true;
    void getRegistries()
      .then((state) => {
        if (
          active &&
          !asked.current &&
          !state.managedByServer &&
          !state.community.enabled &&
          !state.community.answered
        ) {
          asked.current = true;
          void choose();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [enabled]);
}
