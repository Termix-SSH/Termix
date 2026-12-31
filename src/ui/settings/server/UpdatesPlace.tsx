import { formatDate } from "@/lib/format";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button, IconButton } from "@/components/button";
import { CopyIcon, LinkIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { Switch } from "@/components/switch";
import { APP_VERSION } from "@/lib/app-version";
import {
  getChannelReleases,
  getUpdateChannel,
  setUpdateChannel,
  type ReleaseInfo,
  type UpdateChannelState,
} from "@/api/system-status-api";
import {
  getPlugins,
  setAllPluginChannels,
  setPluginOptions,
  type PluginSummary,
} from "@/api/plugins-api";
import { reportBetaFeedbackUrl } from "@/lib/issue-url";
import { isElectron } from "@/lib/electron";
import { isPrerelease } from "@/lib/prerelease";
import { OPEN_PLUGINS_EVENT } from "@/plugins/open-plugins";
import { docsUrl } from "@/lib/docs";
import { pluginName } from "@/lib/plugin-i18n";
import { copyToClipboard } from "@/lib/clipboard";
import { Block, Muted, PlaceBody, SettingRow } from "../parts";

const DOCKER_BETA_IMAGE = "ghcr.io/termix-ssh/termix:beta";

function onBeta(plugin: PluginSummary): boolean {
  return plugin.channel === "beta" || isPrerelease(plugin.version);
}

function External({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-link hover:underline"
    >
      {children}
    </a>
  );
}

function Release({
  label,
  release,
  empty,
}: {
  label: string;
  release: ReleaseInfo | null | undefined;
  /** Shown without a release. */
  empty: string | undefined;
}) {
  return (
    <SettingRow
      id="updates.releases"
      label={label}
      hint={release ? formatDate(release.publishedAt) : empty}
    >
      {release && (
        <External href={release.url}>
          v{release.version}
          <LinkIcon />
        </External>
      )}
    </SettingRow>
  );
}

/** Settings > Updates: betas for the server and its plugins, and releases. */
export default function UpdatesPlace() {
  const { t } = useTranslation();
  const [channel, setChannel] = React.useState<UpdateChannelState | null>(null);
  const [releases, setReleases] = React.useState<{
    stable: ReleaseInfo | null;
    beta: ReleaseInfo | null;
    checked?: boolean;
  } | null>(null);
  const [plugins, setPlugins] = React.useState<PluginSummary[]>([]);
  const [busy, setBusy] = React.useState(false);

  const loadPlugins = React.useCallback(async () => {
    try {
      setPlugins(await getPlugins());
    } catch {
      setPlugins([]);
    }
  }, []);
  React.useEffect(() => {
    getUpdateChannel()
      .then(setChannel)
      .catch(() => setChannel(null));
    getChannelReleases()
      .then(setReleases)
      .catch(() => setReleases({ stable: null, beta: null, checked: false }));
    void loadPlugins();
  }, [loadPlugins]);

  const betaPlugins = plugins.filter(onBeta);
  const joined = channel?.channel === "beta";
  const noRelease =
    releases &&
    (releases.checked === false
      ? t("settings.updates.couldNotCheck")
      : t("settings.updates.noRelease"));

  const changeChannel = async (next: boolean) => {
    setBusy(true);
    try {
      setChannel(await setUpdateChannel(next ? "beta" : "stable"));
    } catch {
      toast.error(t("settings.updates.saveFailed"));
    } finally {
      setBusy(false);
    }
  };
  const changePlugins = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } catch {
      toast.error(t("settings.updates.saveFailed"));
    } finally {
      await loadPlugins();
      setBusy(false);
    }
  };
  const copyImage = async () => {
    if (await copyToClipboard(DOCKER_BETA_IMAGE))
      toast.success(t("settings.updates.copied"));
    else toast.error(t("settings.updates.copyFailed"));
  };

  return (
    <PlaceBody>
      <Block
        title={t("settings.updates.betaProgram")}
        description={t("settings.updates.betaIntro")}
      >
        <SettingRow
          id="updates.betas"
          label={t("settings.updates.termixBetas")}
          hint={
            channel?.runningBeta
              ? t("settings.updates.runningBetaBuild")
              : t("settings.updates.termixBetasHint")
          }
        >
          <Switch
            checked={joined}
            disabled={busy || !channel || channel.runningBeta}
            onCheckedChange={(next) => void changeChannel(next)}
          />
        </SettingRow>
        {joined && !channel?.runningBeta && (
          <div className="flex flex-col gap-2 text-normal">
            <span className="font-strong">
              {t("settings.updates.howToInstall")}
            </span>
            {isElectron() ? (
              <Muted>
                {t("settings.updates.desktopInstall")}{" "}
                {releases?.beta && (
                  <External href={releases.beta.url}>
                    {t("settings.updates.downloadBeta", {
                      version: releases.beta.version,
                    })}
                  </External>
                )}
              </Muted>
            ) : (
              <>
                <Muted>{t("settings.updates.dockerInstall")}</Muted>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={DOCKER_BETA_IMAGE}
                    aria-label={t("settings.updates.dockerInstall")}
                    className="font-mono"
                  />
                  <IconButton
                    label={t("settings.updates.copy")}
                    onClick={() => void copyImage()}
                  >
                    <CopyIcon />
                  </IconButton>
                </div>
              </>
            )}
            <External href={docsUrl("betas")}>
              {t("settings.updates.learnMore")}
            </External>
          </div>
        )}
        <SettingRow
          id="updates.feedback"
          label={t("settings.updates.feedback")}
          hint={t("settings.updates.feedbackHint")}
        >
          <Button asChild>
            <a
              href={reportBetaFeedbackUrl(APP_VERSION)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("settings.updates.sendFeedback")}
            </a>
          </Button>
        </SettingRow>
      </Block>
      <Block title={t("settings.updates.releases")}>
        <SettingRow
          id="updates.releases"
          label={t("settings.updates.thisVersion")}
        >
          <span className="text-normal">
            {APP_VERSION ? `v${APP_VERSION}` : "-"}
          </span>
        </SettingRow>
        <Release
          label={t("settings.updates.newestStable")}
          release={releases?.stable}
          empty={noRelease ?? undefined}
        />
        <Release
          label={t("settings.updates.newestBeta")}
          release={releases?.beta}
          empty={noRelease ?? undefined}
        />
      </Block>
      {plugins.length > 0 && (
        <Block
          title={t("settings.updates.pluginBetas")}
          description={
            <>
              {t("settings.updates.pluginBetasIntro")}{" "}
              <Button
                variant="link"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent(OPEN_PLUGINS_EVENT))
                }
              >
                {t("settings.updates.openPlugins")}
              </Button>
            </>
          }
        >
          {betaPlugins.map((plugin) => (
            <SettingRow
              key={plugin.id}
              id="updates.pluginBetas"
              label={pluginName(t, plugin)}
              hint={
                plugin.channel === "beta"
                  ? `v${plugin.version}`
                  : t("settings.updates.waitingForStable", {
                      version: plugin.version,
                    })
              }
            >
              {plugin.channel === "beta" && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void changePlugins(() =>
                      setPluginOptions(plugin.id, { channel: "stable" }),
                    )
                  }
                >
                  {t("settings.updates.backToStable")}
                </Button>
              )}
            </SettingRow>
          ))}
          <SettingRow
            id="updates.pluginBetas"
            label={t("settings.updates.allPlugins")}
          >
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                onClick={() =>
                  void changePlugins(() => setAllPluginChannels("beta"))
                }
              >
                {t("settings.updates.allPluginsBeta")}
              </Button>
              <Button
                disabled={busy || betaPlugins.length === 0}
                onClick={() =>
                  void changePlugins(() => setAllPluginChannels("stable"))
                }
              >
                {t("settings.updates.allPluginsStable")}
              </Button>
            </div>
          </SettingRow>
        </Block>
      )}
    </PlaceBody>
  );
}
