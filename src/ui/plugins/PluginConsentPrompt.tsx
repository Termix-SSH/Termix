import { useTranslation } from "react-i18next";
import { AlertIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Facts } from "@/components/panel-layout";
import { PanePrompt } from "@/components/surface/surface-scope";
import { PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { CapabilityRow } from "./plugin-bits";
import { capabilityRisk, orderByRisk, type PluginEntry } from "./plugin-model";

import { kit } from "@/components/kit-looks";
export interface ConsentRequest {
  plugin: PluginEntry;
  mode: "install" | "update" | "upload" | "enable" | "switch";
  version: string;
  /** What the prompt lists: all of them to install, only the new ones to update. */
  capabilities: string[];
  /** Set for a file uploaded in developer mode. */
  uploadToken?: string;
  /** Switch only: where it moves to. */
  switchTo?: SwitchTarget;
}

interface SwitchTarget {
  registryId: string;
  developer: string;
  repository: string;
  /** Going back to the official copy. */
  back: boolean;
  /** The community registry is off and gets turned on. */
  turnsOnCommunity: boolean;
}

/**
 * Install and update consent. Capabilities read as consequences, worst first;
 * the low risk ones fold into one line so the list stays short enough to read.
 */
export function PluginConsentPrompt({
  request,
  busy,
  onCancel,
  onConfirm,
}: {
  request: ConsentRequest | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  if (!request) return null;
  const { plugin, mode, version, switchTo } = request;
  const switching = mode === "switch" && switchTo;
  const title = switching
    ? switchTo.back
      ? t("plugins.manager.consent.switchBackTitle", { name: plugin.name })
      : t("plugins.manager.consent.switchTitle", {
          name: plugin.name,
          developer: switchTo.developer,
        })
    : mode === "enable"
      ? t("plugins.manager.consent.enableTitle", { name: plugin.name })
      : mode === "update"
        ? t("plugins.manager.consent.updateTitle", { name: plugin.name })
        : mode === "upload"
          ? t("plugins.manager.consent.uploadTitle", { name: plugin.name })
          : t("plugins.manager.consent.installTitle", { name: plugin.name });
  const ordered = orderByRisk(request.capabilities);
  const notable = ordered.filter((c) => capabilityRisk(c) !== "low");
  const minor = ordered.filter((c) => capabilityRisk(c) === "low");

  return (
    <PanePrompt
      open
      className="max-w-dialog"
      onCancel={busy ? undefined : onCancel}
      icon={<PluginIcon name={plugin.icon} />}
      title={title}
      description={
        <Facts>
          {switching ? (
            <a
              href={switchTo.repository}
              target="_blank"
              rel="noreferrer"
              className="truncate underline-offset-2 hover:underline"
            >
              {switchTo.back ? plugin.author : switchTo.developer}
            </a>
          ) : (
            plugin.author && <span className="truncate">{plugin.author}</span>
          )}
          <span className="shrink-0">
            {(mode === "update" || mode === "upload" || switching) &&
            plugin.version &&
            version
              ? t("plugins.manager.versionChange", {
                  from: plugin.version,
                  to: version,
                })
              : version}
          </span>
        </Facts>
      }
      actions={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="outline"
            onClick={onConfirm}
            disabled={busy}
            className={`text-link hover:text-link dark:bg-transparent ${kit.pickedColor} ${kit.hoverSelected}`}
          >
            {switching
              ? t("plugins.manager.consent.agreeSwitch")
              : mode === "enable"
                ? t("plugins.manager.enable")
                : mode === "update"
                  ? t("plugins.manager.consent.agreeUpdate")
                  : t("plugins.manager.install")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {mode === "upload" && (
          <div className={`flex items-start gap-2 px-3 py-2 ${kit.lineBox}`}>
            <AlertIcon className="mt-0 size-icon shrink-0 text-warn" />
            <span className="text-small text-fg">
              {t("plugins.manager.consent.uploadWarning")}
            </span>
          </div>
        )}
        {mode === "update" && (
          <p className="text-small text-fg">
            {t("plugins.manager.consent.updateExplain")}
          </p>
        )}
        {switching && (
          <p className="text-small text-fg">
            {switchTo.back
              ? t("plugins.manager.consent.switchBackExplain")
              : t("plugins.manager.consent.switchExplain", {
                  developer: switchTo.developer,
                })}
          </p>
        )}
        {switching && !switchTo.back && (
          <p className="break-all text-small text-fg-dim">
            {switchTo.repository}
          </p>
        )}
        {switching && switchTo.turnsOnCommunity && (
          <p className="text-small text-fg-dim">
            {t("plugins.manager.consent.switchCommunity")}
          </p>
        )}
        {mode === "install" && !plugin.maintained && (
          <p className="text-small text-fg-dim">
            {t("plugins.manager.consent.unmaintained")}
          </p>
        )}
        <div className="flex flex-col">
          <span className="pb-2 text-small font-strong text-fg-dim">
            {mode === "update" || (switching && plugin.installed)
              ? t("plugins.manager.consent.newInVersion")
              : t("plugins.manager.whatItCanDo")}
          </span>
          <div
            className={`${kit.lineTop} ${kit.lineBottom} ${kit.linesBetween}`}
          >
            {notable.map((capability) => (
              <CapabilityRow
                key={capability}
                capability={capability}
                className="py-2"
              />
            ))}
            {minor.length > 0 && (
              <div className="py-2 text-small text-fg-dim">
                {t("plugins.manager.consent.minor")}
              </div>
            )}
            {ordered.length === 0 && (
              <div className="py-2 text-small text-fg-dim">
                {t("plugins.manager.consent.none")}
              </div>
            )}
          </div>
        </div>
      </div>
    </PanePrompt>
  );
}
