import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { AlertIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { Facts } from "@/components/panel-layout";
import { PanePrompt } from "@/components/surface/surface-scope";
import { PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { CapabilityRow } from "./plugin-bits";
import {
  capabilityRisk,
  orderByRisk,
  safeExternalUrl,
  type PluginEntry,
} from "./plugin-model";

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

const TITLES = {
  install: "plugins.manager.consent.installTitle",
  update: "plugins.manager.consent.updateTitle",
  upload: "plugins.manager.consent.uploadTitle",
  enable: "plugins.manager.consent.enableTitle",
  switch: "plugins.manager.consent.switchTitle",
};

const AGREE = {
  install: "plugins.manager.install",
  update: "plugins.manager.consent.agreeUpdate",
  upload: "plugins.manager.install",
  enable: "plugins.manager.enable",
  switch: "plugins.manager.consent.agreeSwitch",
};

function consentTitle(
  { plugin, mode, switchTo }: ConsentRequest,
  t: TFunction,
) {
  const { name } = plugin;
  if (switchTo?.back) {
    return t("plugins.manager.consent.switchBackTitle", { name });
  }
  return t(TITLES[mode], { name, developer: switchTo?.developer });
}

/** "1.0.0 to 1.1.0" when it replaces a copy, else the one version. */
function versionText({ plugin, mode, version }: ConsentRequest, t: TFunction) {
  const replaces = mode !== "install" && mode !== "enable";
  return replaces && plugin.version && version
    ? t("plugins.manager.versionChange", { from: plugin.version, to: version })
    : version;
}

function ConsentAuthor({
  plugin,
  switchTo,
}: {
  plugin: PluginEntry;
  switchTo?: SwitchTarget;
}) {
  const name = switchTo && !switchTo.back ? switchTo.developer : plugin.author;
  const href = safeExternalUrl(switchTo?.repository);
  if (!name) return null;
  if (!href) return <span className="truncate">{name}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="truncate underline-offset-2 hover:underline"
    >
      {name}
    </a>
  );
}

function SwitchExplained({ switchTo }: { switchTo: SwitchTarget }) {
  const { t } = useTranslation();
  const { back, developer, repository, turnsOnCommunity } = switchTo;
  return (
    <>
      <p className="text-small text-fg">
        {back
          ? t("plugins.manager.consent.switchBackExplain")
          : t("plugins.manager.consent.switchExplain", { developer })}
      </p>
      {!back && (
        <p className="break-all text-small text-fg-dim">{repository}</p>
      )}
      {turnsOnCommunity && (
        <p className="text-small text-fg-dim">
          {t("plugins.manager.consent.switchCommunity")}
        </p>
      )}
    </>
  );
}

function CapabilityList({ capabilities }: { capabilities: string[] }) {
  const { t } = useTranslation();
  const ordered = orderByRisk(capabilities);
  const notable = ordered.filter((c) => capabilityRisk(c) !== "low");
  return (
    <div className={`${kit.lineTop} ${kit.lineBottom} ${kit.linesBetween}`}>
      {notable.map((capability) => (
        <CapabilityRow
          key={capability}
          capability={capability}
          className="py-2"
        />
      ))}
      {ordered.length > notable.length && (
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
  );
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
  const { plugin, mode, switchTo } = request;
  const switching = mode === "switch" ? switchTo : undefined;
  return (
    <PanePrompt
      open
      className="max-w-dialog"
      onCancel={busy ? undefined : onCancel}
      icon={<PluginIcon name={plugin.icon} />}
      title={consentTitle(request, t)}
      description={
        <Facts>
          <ConsentAuthor plugin={plugin} switchTo={switching} />
          <span className="shrink-0">{versionText(request, t)}</span>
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
            {t(AGREE[mode])}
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
        {switching && <SwitchExplained switchTo={switching} />}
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
          <CapabilityList capabilities={request.capabilities} />
        </div>
      </div>
    </PanePrompt>
  );
}
