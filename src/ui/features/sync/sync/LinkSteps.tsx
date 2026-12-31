import { useState } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ErrorLine, FormRow } from "@/components/form-row";
import { ChevronDownIcon, ChevronRightIcon, XIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { ListRow } from "@/components/list";
import { ToolbarSelect } from "@/components/panel-layout";
import { Spinner } from "@/components/spinner";
import { Switch } from "@/components/switch";
import { probeServer, type ProbeProblem, type ServerTarget } from "./api";
import { problemText } from "./link-problems";
import { ProxySettingsFields } from "./ProxySettingsFields";
import { forgetServerUrl, getSavedServerUrls } from "./saved-servers";

/** The address of the server, and what a proxy in front of it asks for. */
export function ServerStep({
  target,
  setTarget,
  onFound,
  onCancel,
}: {
  target: ServerTarget;
  setTarget: (
    next: ServerTarget | ((current: ServerTarget) => ServerTarget),
  ) => void;
  onFound: (serverName: string | undefined) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [savedUrls, setSavedUrls] = useState<string[]>(getSavedServerUrls);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [problemKind, setProblemKind] = useState<ProbeProblem | null>(null);

  const handleCheck = async (override?: ServerTarget) => {
    const current = override ?? target;
    setChecking(true);
    setProblem(null);
    setProblemKind(null);
    try {
      const result = await probeServer(current);
      if (!result.ok) {
        setProblemKind(result.problem ?? null);
        setProblem(problemText(t, result.problem, result.message));
        if (
          result.problem === "basic_auth_required" ||
          result.problem === "proxy_login" ||
          result.problem === "client_cert_invalid"
        ) {
          setShowAdvanced(true);
        }
        if (result.problem === "basic_auth_required" && !current.basicAuth) {
          setTarget((current) => ({
            ...current,
            basicAuth: { username: "", password: "" },
          }));
        }
        return;
      }
      setTarget((current) => ({
        ...current,
        serverUrl: result.serverUrl ?? current.serverUrl,
      }));
      onFound(result.name);
    } catch {
      setProblem(problemText(t, "unreachable", undefined));
    } finally {
      setChecking(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void handleCheck();
      }}
    >
      <div className="flex flex-col gap-1">
        <label className="text-normal text-fg" htmlFor="sync-server-url">
          {t("sync.wizard.serverUrl")}
        </label>
        <Input
          id="sync-server-url"
          autoFocus
          placeholder="https://termix.example.com"
          value={target.serverUrl}
          onChange={(event) =>
            setTarget({ ...target, serverUrl: event.target.value })
          }
        />
        <p className="text-small text-fg-dim">
          {t("sync.wizard.serverUrlHint")}
        </p>
        {savedUrls.length > 0 && (
          <div className="flex flex-col gap-1 pt-1">
            <span className="text-small text-fg-dim">
              {t("sync.wizard.savedServers")}
            </span>
            <div role="group" aria-label={t("sync.wizard.savedServers")}>
              {savedUrls.map((url) => (
                <ListRow
                  key={url}
                  title={<span className="font-mono">{url}</span>}
                  selected={target.serverUrl === url}
                  onSelect={() => setTarget({ ...target, serverUrl: url })}
                  menu={[
                    {
                      id: "forget",
                      label: t("sync.wizard.removeServer"),
                      icon: <XIcon />,
                      onSelect: () => setSavedUrls(forgetServerUrl(url)),
                    },
                  ]}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {problem && <ErrorLine>{problem}</ErrorLine>}

      {(problemKind === "tls_untrusted" || target.allowInvalidCertificate) && (
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-normal text-fg">
              {t("sync.proxy.allowInvalidCertificate")}
            </span>
            <span className="text-small text-fg-dim">
              {t("sync.proxy.allowInvalidCertificateHint")}
            </span>
          </div>
          <Switch
            aria-label={t("sync.proxy.allowInvalidCertificate")}
            checked={!!target.allowInvalidCertificate}
            onCheckedChange={(checked) =>
              setTarget({ ...target, allowInvalidCertificate: checked })
            }
          />
        </div>
      )}

      <Button
        type="button"
        variant="ghost"
        className="self-start"
        aria-expanded={showAdvanced}
        onClick={() => setShowAdvanced((value) => !value)}
      >
        {showAdvanced ? <ChevronDownIcon /> : <ChevronRightIcon />}
        {showAdvanced
          ? t("sync.wizard.hideProxySettings")
          : t("sync.wizard.showProxySettings")}
      </Button>
      {showAdvanced && (
        <ProxySettingsFields
          customHeaders={target.customHeaders ?? []}
          basicAuth={target.basicAuth ?? null}
          clientCert={target.clientCert ?? null}
          onChange={(next) => setTarget({ ...target, ...next })}
          serverUrl={target.serverUrl}
          onProxySignedIn={(customHeaders) =>
            void handleCheck({ ...target, customHeaders })
          }
        />
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button
          type="submit"
          variant="primary"
          disabled={checking || !target.serverUrl.trim()}
        >
          {checking && <Spinner decorative />}
          {t("sync.wizard.continue")}
        </Button>
      </div>
    </form>
  );
}

/** What happens to the data this device already has. */
export function ChooseStep({
  count,
  mode,
  onMode,
  error,
  onLink,
  onCancel,
}: {
  count: number;
  mode: "merge" | "replace";
  onMode: (mode: "merge" | "replace") => void;
  error: string | null;
  onLink: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      {error && <ErrorLine>{error}</ErrorLine>}
      <FormRow
        label={t("sync.wizard.modeLabel")}
        hint={
          mode === "merge"
            ? t("sync.wizard.mergeBody", { count: count })
            : t("sync.wizard.replaceBody", { count: count })
        }
      >
        <ToolbarSelect<"merge" | "replace">
          label={t("sync.wizard.modeLabel")}
          value={mode}
          onChange={onMode}
          options={[
            { value: "merge", label: t("sync.wizard.mergeTitle") },
            { value: "replace", label: t("sync.wizard.replaceTitle") },
          ]}
          className="self-start"
        />
      </FormRow>
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="button" variant="primary" onClick={onLink}>
          {t("sync.wizard.link")}
        </Button>
      </div>
    </div>
  );
}
