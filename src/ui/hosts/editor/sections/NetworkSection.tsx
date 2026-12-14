import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { FormRow } from "@/components/form-row";
import { DocsLink } from "@/components/docs-link";
import { DefaultsOnly, HostOnly } from "@/lib/host-defaults-context";
import { isElectron } from "@/lib/electron";
import { useHostProtocols } from "@/sidebar/host-protocols";
import type { ProxyNode } from "@/types";
import type { Host } from "@/types/ui-types";
import { connectionOriginAppliesTo } from "../host-form-data";
import type { HostFormState } from "../use-host-form";
import {
  Choice,
  DefaultLabel,
  Field,
  NumberInput,
  RowList,
  SwitchField,
} from "../fields";

const IP_FAMILIES = ["", "prefer-ipv6", "ipv4", "ipv6"] as const;
const IP_FAMILY_KEYS: Record<string, string> = {
  "": "manage.ipFamilyPreferIpv4",
  "prefer-ipv6": "manage.ipFamilyPreferIpv6",
  ipv4: "manage.ipFamilyIpv4",
  ipv6: "manage.ipFamilyIpv6",
};

/** The way from Termix to the host: jumps, proxies, knocks, keepalive. */
export function NetworkSection({
  state,
  hosts,
  host,
}: {
  state: HostFormState;
  hosts: Host[];
  host: Host | null;
}) {
  const { t } = useTranslation();
  const { form, setField, protocols } = state;
  const ids = useId();
  const pluginProtocols = useHostProtocols();
  const otherHosts = hosts.filter((item) => !host || item.id !== host.id);
  const path =
    form.useSocks5 &&
    ((form.socks5ProxyMode === "single" && form.socks5Host) ||
      (form.socks5ProxyMode === "chain" && form.socks5ProxyChain.length > 0))
      ? [
          t("hosts.you"),
          ...(form.socks5ProxyMode === "single"
            ? [`${form.socks5Host}:${form.socks5Port}`]
            : form.socks5ProxyChain
                .filter((node) => node.host)
                .map((node) => `${node.host}:${node.port}`)),
          ...form.jumpHosts
            .map((jump) => hosts.find((item) => item.id === jump.hostId))
            .filter((item): item is Host => !!item)
            .map((item) => item.name || item.ip),
          `${form.ip || t("manage.proxyPathTarget")}:${form.sshPort}`,
        ].join(" > ")
      : null;

  return (
    <>
      <DefaultsOnly settingKey="core.jumpHosts">
        <FormRow
          label={
            <DefaultLabel
              label={t("hosts.jumpHostChainLabel")}
              settingKey="core.jumpHosts"
            />
          }
        >
          <RowList
            items={form.jumpHosts}
            onChange={(items) => setField("jumpHosts", items)}
            make={() => ({ hostId: "" })}
            addLabel={t("hosts.addJumpBtn")}
            empty={t("hosts.noJumpHosts")}
          >
            {(jump, update, index) => (
              <div className="min-w-0 flex-1">
                <Choice
                  label={t("hostEditor.jumpNumber", { number: index + 1 })}
                  value={String(jump.hostId ?? "")}
                  onChange={(hostId) => update({ hostId })}
                  placeholder={t("hosts.selectAServer")}
                  options={[
                    { value: "", label: t("hosts.selectAServer") },
                    ...otherHosts.map((item) => ({
                      value: String(item.id),
                      label: item.name || item.ip,
                    })),
                  ]}
                />
              </div>
            )}
          </RowList>
        </FormRow>
      </DefaultsOnly>

      <SwitchField
        label={t("hosts.useSocks5Proxy")}
        hint={t("hosts.useSocks5ProxyDesc")}
        settingKey="core.socks5"
        checked={form.useSocks5}
        onChange={(on) => setField("useSocks5", on)}
      />
      {form.useSocks5 && (
        <>
          <FormRow label={t("hostEditor.proxyKind")}>
            <Choice
              label={t("hostEditor.proxyKind")}
              value={form.socks5ProxyMode}
              onChange={(mode) =>
                setField("socks5ProxyMode", mode as "single" | "chain")
              }
              options={[
                { value: "single", label: t("hosts.proxySingleMode") },
                { value: "chain", label: t("hosts.proxyChainMode") },
              ]}
            />
          </FormRow>
          {form.socks5ProxyMode === "single" ? (
            <>
              <FormRow label={t("hosts.proxyHost")} htmlFor={`${ids}-ph`}>
                <Input
                  id={`${ids}-ph`}
                  placeholder="proxy.example.com"
                  value={form.socks5Host}
                  onChange={(event) =>
                    setField("socks5Host", event.target.value)
                  }
                />
              </FormRow>
              <FormRow label={t("hosts.proxyPort")} htmlFor={`${ids}-pp`}>
                <NumberInput
                  id={`${ids}-pp`}
                  placeholder="1080"
                  value={form.socks5Port}
                  onChange={(value) => setField("socks5Port", value)}
                />
              </FormRow>
              <FormRow label={t("hosts.proxyUsername")} htmlFor={`${ids}-pu`}>
                <Input
                  id={`${ids}-pu`}
                  placeholder={t("hosts.optional")}
                  value={form.socks5Username}
                  onChange={(event) =>
                    setField("socks5Username", event.target.value)
                  }
                />
              </FormRow>
              <HostOnly>
                <FormRow label={t("hosts.proxyPassword")} htmlFor={`${ids}-pw`}>
                  <PasswordInput
                    id={`${ids}-pw`}
                    placeholder={t("hosts.optional")}
                    value={form.socks5Password}
                    onChange={(event) =>
                      setField("socks5Password", event.target.value)
                    }
                  />
                </FormRow>
              </HostOnly>
            </>
          ) : (
            <FormRow label={t("hostEditor.proxyNodes")}>
              <RowList<ProxyNode>
                items={form.socks5ProxyChain}
                onChange={(items) => setField("socks5ProxyChain", items)}
                make={() => ({
                  host: "",
                  port: 1080,
                  type: "socks5",
                  username: "",
                  password: "",
                })}
                addLabel={t("hosts.addProxyNode")}
              >
                {(node, update, index) => (
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <span className="text-small text-fg-dim">
                      {t("hosts.proxyNode")} {index + 1}
                    </span>
                    <Input
                      aria-label={t("hosts.proxyHost")}
                      placeholder="proxy.example.com"
                      value={node.host}
                      onChange={(event) => update({ host: event.target.value })}
                    />
                    <div className="flex gap-2">
                      <NumberInput
                        aria-label={t("hosts.proxyPort")}
                        placeholder="1080"
                        value={node.port}
                        onChange={(port) => update({ port })}
                      />
                      <Choice
                        label={t("hosts.proxyType")}
                        value={
                          node.type === 5
                            ? "socks5"
                            : node.type === 4
                              ? "socks4"
                              : node.type
                        }
                        onChange={(type) =>
                          update({ type: type as ProxyNode["type"] })
                        }
                        options={[
                          { value: "socks5", label: "SOCKS5" },
                          { value: "socks4", label: "SOCKS4" },
                          { value: "http", label: "HTTP" },
                        ]}
                      />
                    </div>
                    <Input
                      aria-label={t("hosts.proxyUsername")}
                      placeholder={`${t("hosts.proxyUsername")} (${t("hosts.optional")})`}
                      value={node.username ?? ""}
                      onChange={(event) =>
                        update({ username: event.target.value })
                      }
                    />
                    <HostOnly>
                      <PasswordInput
                        aria-label={t("hosts.proxyPassword")}
                        placeholder={`${t("hosts.proxyPassword")} (${t("hosts.optional")})`}
                        value={node.password ?? ""}
                        onChange={(event) =>
                          update({ password: event.target.value })
                        }
                      />
                    </HostOnly>
                  </div>
                )}
              </RowList>
            </FormRow>
          )}
          {path && (
            <FormRow label={t("hostEditor.path")}>
              <span className="min-h-control break-all font-mono text-small text-fg-dim">
                {path}
              </span>
            </FormRow>
          )}
        </>
      )}

      <DefaultsOnly settingKey="core.portKnockSequence">
        <FormRow
          label={
            <DefaultLabel
              label={t("hosts.portKnockingSequence")}
              settingKey="core.portKnockSequence"
            />
          }
          hint={<DocsLink core="portKnocking">{t("hosts.docsLink")}</DocsLink>}
        >
          <RowList
            items={form.portKnockSequence}
            onChange={(items) => setField("portKnockSequence", items)}
            make={() => ({ port: 0, protocol: "tcp" as const, delay: 0 })}
            addLabel={t("hosts.addKnockBtn")}
            empty={t("hosts.noPortKnocking")}
          >
            {(knock, update) => (
              <>
                <div className="w-form-label min-w-0">
                  <NumberInput
                    aria-label={t("hosts.knockPort")}
                    placeholder="8080"
                    value={knock.port}
                    onChange={(port) => update({ port })}
                  />
                </div>
                <div className="w-form-label min-w-0">
                  <Choice
                    label={t("hosts.protocol")}
                    value={knock.protocol}
                    onChange={(protocol) =>
                      update({ protocol: protocol as "tcp" | "udp" })
                    }
                    options={[
                      { value: "tcp", label: "TCP" },
                      { value: "udp", label: "UDP" },
                    ]}
                  />
                </div>
                <div className="w-form-label min-w-0">
                  <NumberInput
                    aria-label={t("hosts.delayAfterMs")}
                    placeholder="100"
                    value={knock.delay}
                    onChange={(delay) => update({ delay })}
                  />
                </div>
              </>
            )}
          </RowList>
        </FormRow>
      </DefaultsOnly>

      {(protocols.enableSsh || state.defaultsMode) && (
        <>
          <Field
            label={t("hosts.keepaliveIntervalLabel")}
            settingKey="core.keepaliveInterval"
            htmlFor={`${ids}-ka`}
          >
            <NumberInput
              id={`${ids}-ka`}
              value={form.keepaliveInterval}
              onChange={(value) => setField("keepaliveInterval", value)}
            />
          </Field>
          <Field
            label={t("hosts.maxKeepaliveMisses")}
            settingKey="core.keepaliveCountMax"
            htmlFor={`${ids}-km`}
          >
            <NumberInput
              id={`${ids}-km`}
              value={form.keepaliveCountMax}
              onChange={(value) => setField("keepaliveCountMax", value)}
            />
          </Field>
          <FormRow
            label={t("manage.ipFamilyLabel")}
            hint={t("manage.ipFamilyDesc")}
          >
            <Choice
              label={t("manage.ipFamilyLabel")}
              value={form.ipFamily}
              onChange={(value) =>
                setField("ipFamily", value as typeof form.ipFamily)
              }
              options={IP_FAMILIES.map((value) => ({
                value,
                label: t(IP_FAMILY_KEYS[value]),
              }))}
            />
          </FormRow>
          <SwitchField
            label={t("hosts.allowLegacyAlgorithmsLabel")}
            hint={t("hosts.allowLegacyAlgorithmsDesc")}
            settingKey="core.allowLegacyAlgorithms"
            warning={
              form.allowLegacyAlgorithms ? t("hosts.insecure") : undefined
            }
            checked={form.allowLegacyAlgorithms}
            onChange={(on) => setField("allowLegacyAlgorithms", on)}
          />
        </>
      )}

      {isElectron() && connectionOriginAppliesTo(protocols) && (
        <HostOnly>
          <FormRow
            label={t("hostTools.connectFromDesktop")}
            hint={[
              t("hosts.connectionOriginDesc"),
              ...new Set(
                pluginProtocols
                  .filter(
                    (protocol) =>
                      protocols[protocol.settingKey] &&
                      protocol.connectionOriginNoteKey,
                  )
                  .map((protocol) => t(protocol.connectionOriginNoteKey!)),
              ),
            ].join(" ")}
          >
            <Choice
              label={t("hostTools.connectFromDesktop")}
              value={form.connectionOrigin ?? ""}
              onChange={(value) =>
                setField(
                  "connectionOrigin",
                  (value || null) as "local" | "remote" | null,
                )
              }
              options={[
                { value: "", label: t("hosts.connectionOriginDefault") },
                { value: "local", label: t("hosts.connectionOriginLocal") },
                { value: "remote", label: t("hosts.connectionOriginRemote") },
              ]}
            />
          </FormRow>
        </HostOnly>
      )}
    </>
  );
}

/** SSH session extras that belong with the terminal. */
export function SshSessionFields({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const { form, setField } = state;
  return (
    <>
      <SwitchField
        label={t("hosts.sshAgentForwardingLabel")}
        hint={t("hosts.sshAgentForwardingShortDesc")}
        settingKey="core.agentForwarding"
        checked={form.agentForwarding}
        onChange={(on) => setField("agentForwarding", on)}
      />
      <DefaultsOnly settingKey="core.environmentVariables">
        <FormRow
          label={
            <DefaultLabel
              label={t("hosts.environmentVariablesLabel")}
              settingKey="core.environmentVariables"
            />
          }
        >
          <RowList
            items={form.environmentVariables}
            onChange={(items) => setField("environmentVariables", items)}
            make={() => ({ key: "", value: "" })}
            addLabel={t("hosts.addVariableBtn")}
            empty={t("hosts.noEnvVars")}
          >
            {(variable, update) => (
              <>
                <div className="min-w-0 flex-1">
                  <Input
                    aria-label={t("hostEditor.variableName")}
                    placeholder="KEY"
                    className="font-mono"
                    value={variable.key}
                    onChange={(event) => update({ key: event.target.value })}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <Input
                    aria-label={t("hostEditor.variableValue")}
                    placeholder="VALUE"
                    className="font-mono"
                    value={variable.value}
                    onChange={(event) => update({ value: event.target.value })}
                  />
                </div>
              </>
            )}
          </RowList>
        </FormRow>
      </DefaultsOnly>
    </>
  );
}

/** Whether and how often Termix checks that the host is up. */
export function StatusCheckFields({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const { form, setField } = state;
  return (
    <>
      <SwitchField
        label={t("hosts.enableStatusChecks")}
        hint={t("hosts.enableStatusChecksDesc")}
        settingKey="core.statusCheckEnabled"
        checked={form.statusCheckEnabled}
        onChange={(on) => setField("statusCheckEnabled", on)}
      />
      {form.statusCheckEnabled && (
        <SwitchField
          label={t("hosts.useGlobalInterval")}
          hint={t("hosts.useGlobalIntervalDesc")}
          settingKey="core.statusCheckInterval"
          checked={form.statusCheckInterval === null}
          onChange={(global) =>
            setField("statusCheckInterval", global ? null : 60)
          }
        />
      )}
      {form.statusCheckEnabled && form.statusCheckInterval !== null && (
        <FormRow
          label={t("hosts.checkIntervalS")}
          hint={t("hosts.checkIntervalDesc")}
        >
          <NumberInput
            aria-label={t("hosts.checkIntervalS")}
            min={5}
            max={86400}
            value={form.statusCheckInterval}
            onChange={(value) => setField("statusCheckInterval", value)}
          />
        </FormRow>
      )}
    </>
  );
}
