import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  installPlugin,
  setRegistryEnabled,
  switchPluginRegistry,
  type RegistryListingSource,
} from "@/api/plugins-api";
import { useConfirm } from "@/components/surface/surface-hooks";
import type { PluginEntry } from "./plugin-model";
import type { ConsentRequest } from "./PluginConsentPrompt";

interface ApiError {
  message: string;
  code?: string;
  data: Record<string, unknown>;
}

/**
 * Switch and Switch back for an old official plugin a community developer
 * took over. Both go through the consent prompt; nothing switches by itself.
 */
export function usePluginSwitch({
  registries,
  run,
  setConsent,
  readError,
}: {
  registries: RegistryListingSource[];
  run: (id: string, action: () => Promise<void>) => Promise<void>;
  setConsent: (request: ConsentRequest | null) => void;
  readError: (error: unknown, fallback: string) => ApiError;
}) {
  const { t } = useTranslation();
  const communityOn = registries.some((entry) => entry.id === "community");

  const requestSwitch = useCallback(
    (plugin: PluginEntry) => {
      const adoption = plugin.adoption;
      if (!adoption) return;
      const back = adoption.active;
      const have = new Set(plugin.installed ? plugin.capabilities : []);
      setConsent({
        plugin,
        mode: "switch",
        version: back ? "" : (adoption.version ?? ""),
        // Going back, the server says what is new once it has the file.
        capabilities: back
          ? []
          : adoption.capabilities.filter((c) => !have.has(c)),
        switchTo: {
          registryId: back ? "official" : adoption.registryId,
          developer: adoption.developer,
          repository: adoption.repository,
          back,
          turnsOnCommunity: !back && !communityOn,
        },
      });
    },
    [communityOn, setConsent],
  );

  const doSwitch = useCallback(
    (request: ConsentRequest) =>
      run(request.plugin.id, async () => {
        const { plugin, switchTo } = request;
        if (!switchTo) return;
        try {
          if (switchTo.turnsOnCommunity) {
            await setRegistryEnabled(switchTo.registryId, true);
          }
          if (plugin.installed) {
            await switchPluginRegistry(plugin.id, {
              registryId: switchTo.registryId,
              acceptCapabilities: request.capabilities.length > 0,
              capabilities:
                request.capabilities.length > 0
                  ? request.capabilities
                  : undefined,
            });
          } else {
            await installPlugin(plugin.id, {
              registryId: switchTo.registryId,
              capabilities: request.capabilities,
            });
          }
          toast.success(
            t("plugins.manager.toast.switched", { name: plugin.name }),
          );
        } catch (error) {
          const info = readError(error, "");
          if (
            info.code === "CAPABILITIES_ADDED" ||
            info.code === "CONSENT_MISMATCH"
          ) {
            if (info.code === "CONSENT_MISMATCH") {
              toast.error(t("plugins.manager.errors.consentChanged"));
            }
            setConsent({
              ...request,
              capabilities: (info.data.capabilities as string[]) ?? [],
              switchTo: { ...switchTo, turnsOnCommunity: false },
            });
            return;
          }
          toast.error(
            info.code === "NEWER_DATA"
              ? t("plugins.manager.errors.newerData", {
                  name: plugin.name,
                  list: ((info.data.migrations as string[]) ?? []).join(", "),
                })
              : info.code === "NOT_ADOPTED"
                ? t("plugins.manager.errors.notAdopted", { name: plugin.name })
                : t("plugins.manager.errors.switch", {
                    name: plugin.name,
                    error: info.message,
                  }),
          );
        }
      }),
    [run, setConsent, readError, t],
  );

  return { requestSwitch, doSwitch };
}

/** The same question everywhere community plugins get turned on. */
export function useCommunityConsent(): () => Promise<boolean> {
  const { t } = useTranslation();
  const confirm = useConfirm();
  return () =>
    confirm({
      title: t("plugins.manager.registries.communityConfirmTitle"),
      description: t("plugins.manager.registries.communityConfirmBody"),
      confirmLabel: t("plugins.manager.registries.communityConfirm"),
      cancelLabel: t("plugins.manager.registries.keepOff"),
      destructive: false,
    });
}
