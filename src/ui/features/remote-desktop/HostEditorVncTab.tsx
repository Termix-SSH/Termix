import { HOST_PROTOCOL_SECRET_KEPT, useTranslation } from "@/app-api";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { Input } from "@/components/input";
import { Button, ButtonGroup } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import { Select } from "@/components/select";
import { docsUrl } from "@/lib/docs";
import { GuacdProxyCard } from "./GuacdProxyCard";
import {
  DocsLinkAction,
  type HostEditorForm,
  type HostEditorSetField,
  type GuacFieldSetter,
} from "./host-editor-shared";

/**
 * VNC and Apple Remote Desktop share this tab: ARD is RFB with Apple's login,
 * so the fields are the same under their own names, and ARD asks for the
 * macOS account instead of an optional username.
 */
export function HostEditorVncTab({
  advanced = true,
  basic = true,
  variant = "vnc",
  form,
  setField,
  setGuacField,
  host,
  hostId,
  credentials,
}: {
  /** False in the simple host editor: connection and login only. */
  advanced?: boolean;
  /** False to leave out the connection and login cards shown elsewhere. */
  basic?: boolean;
  variant?: "vnc" | "ard";
  form: HostEditorForm;
  setField: HostEditorSetField;
  setGuacField: GuacFieldSetter;
  host?: { macAddress?: string | null } | null;
  hostId?: string;
  credentials?: { id: string; name: string; username: string }[];
}) {
  const { t } = useTranslation();
  const ard = variant === "ard";
  const portKey = ard ? "ardPort" : "vncPort";
  const authTypeKey = ard ? "ardAuthType" : "vncAuthType";
  const credentialKey = ard ? "ardCredentialId" : "vncCredentialId";
  const userKey = ard ? "ardUser" : "vncUser";
  const passwordKey = ard ? "ardPassword" : "vncPassword";

  return (
    <>
      {basic && (
        <>
          <SectionCard
            title={t("hosts.guac.connection")}
            icon={null}
            action={
              <DocsLinkAction
                href={docsUrl("remoteDesktop")}
                label={t("hosts.docsLink")}
              />
            }
          >
            <div className="flex flex-col gap-3">
              <FormRow
                label={t(ard ? "hosts.guac.ardPort" : "hosts.guac.vncPort")}
              >
                <Input
                  type="number"
                  placeholder="5900"
                  value={form[portKey]}
                  onChange={(e) => setField(portKey, Number(e.target.value))}
                />
              </FormRow>
            </div>
          </SectionCard>
          <GuacdProxyCard hostId={hostId} setGuacField={setGuacField} />

          <SectionCard title={t("hosts.guac.authentication")} icon={null}>
            <div className="flex flex-col gap-3">
              {credentials && credentials.length > 0 && (
                <FormRow label={t("hosts.guac.authMethod")}>
                  <ButtonGroup>
                    {(["direct", "credential"] as const).map((m) => (
                      <Button
                        key={m}
                        type="button"
                        aria-pressed={form[authTypeKey] === m}
                        onClick={() => setField(authTypeKey, m)}
                      >
                        {t(
                          `hosts.guac.authType${m.charAt(0).toUpperCase() + m.slice(1)}`,
                        )}
                      </Button>
                    ))}
                  </ButtonGroup>
                </FormRow>
              )}
              {form[authTypeKey] === "credential" &&
              credentials &&
              credentials.length > 0 ? (
                <FormRow label={t("hosts.guac.storedCredential")}>
                  <Select
                    value={form[credentialKey]}
                    onChange={(e) => setField(credentialKey, e.target.value)}
                  >
                    <option value="">{t("hosts.guac.selectCredential")}</option>
                    {credentials.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </FormRow>
              ) : (
                <div className="flex flex-col gap-3">
                  <FormRow
                    label={t(
                      ard ? "hosts.guac.ardPassword" : "hosts.guac.vncPassword",
                    )}
                  >
                    <PasswordInput
                      placeholder={
                        form[passwordKey] === HOST_PROTOCOL_SECRET_KEPT
                          ? t("hosts.guac.passwordSaved")
                          : "••••••••"
                      }
                      value={
                        form[passwordKey] === HOST_PROTOCOL_SECRET_KEPT
                          ? ""
                          : form[passwordKey]
                      }
                      onFocus={() => {
                        if (form[passwordKey] === HOST_PROTOCOL_SECRET_KEPT)
                          setField(passwordKey, "");
                      }}
                      onChange={(e) => setField(passwordKey, e.target.value)}
                    />
                  </FormRow>
                  <FormRow
                    label={t(
                      ard
                        ? "hosts.guac.ardUsername"
                        : "hosts.guac.vncUsernameOptional",
                    )}
                  >
                    <Input
                      placeholder={t(
                        ard
                          ? "hosts.guac.ardLeaveBlank"
                          : "hosts.guac.vncLeaveBlank",
                      )}
                      value={form[userKey]}
                      onChange={(e) => setField(userKey, e.target.value)}
                    />
                  </FormRow>
                </div>
              )}
            </div>
          </SectionCard>
        </>
      )}

      {advanced && (
        <>
          <SectionCard title={t("hosts.guac.displaySettings")} icon={null}>
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.colorDepth")}>
                <Select
                  value={form.guacamoleConfig["color-depth"] ?? "auto"}
                  onChange={(e) => setGuacField("color-depth", e.target.value)}
                >
                  <option value="auto">{t("hosts.guac.options.auto")}</option>
                  <option value="8">{t("hosts.guac.options.color8")}</option>
                  <option value="16">{t("hosts.guac.options.color16")}</option>
                  <option value="24">{t("hosts.guac.options.color24")}</option>
                  <option value="32">{t("hosts.guac.options.color32")}</option>
                </Select>
              </FormRow>
              <div className="flex flex-col gap-3">
                <FormRow label={t("hosts.guac.width")}>
                  <Input
                    type="number"
                    placeholder="Auto"
                    value={form.guacamoleConfig["width"] ?? ""}
                    onChange={(e) => setGuacField("width", e.target.value)}
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.height")}>
                  <Input
                    type="number"
                    placeholder="Auto"
                    value={form.guacamoleConfig["height"] ?? ""}
                    onChange={(e) => setGuacField("height", e.target.value)}
                  />
                </FormRow>
              </div>
              <FormRow label={t("hosts.guac.resizeMethod")}>
                <Select
                  value={form.guacamoleConfig["resize-method"] ?? "auto"}
                  onChange={(e) =>
                    setGuacField("resize-method", e.target.value)
                  }
                >
                  <option value="auto">{t("hosts.guac.options.auto")}</option>
                  <option value="display-update">
                    {t("hosts.guac.options.displayUpdate")}
                  </option>
                  <option value="reconnect">
                    {t("hosts.guac.options.reconnect")}
                  </option>
                </Select>
              </FormRow>
              <SettingRow
                label={t("hosts.guac.forceLossless")}
                description={t("hosts.guac.forceLosslessDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["force-lossless"]}
                  onChange={(v) => setGuacField("force-lossless", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>

          <SectionCard title={t("hosts.guac.audioSettings")} icon={null}>
            <div className="flex flex-col gap-3">
              <SettingRow
                label={t("hosts.guac.disableAudio")}
                description={t("hosts.guac.disableAudioDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["disable-audio"]}
                  onChange={(v) => setGuacField("disable-audio", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>

          <SectionCard
            title={t(ard ? "hosts.guac.ardSettings" : "hosts.guac.vncSettings")}
            icon={null}
          >
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.cursorMode")}>
                <Select
                  value={form.guacamoleConfig["cursor"] ?? "auto"}
                  onChange={(e) => setGuacField("cursor", e.target.value)}
                >
                  <option value="auto">{t("hosts.guac.options.auto")}</option>
                  <option value="local">{t("hosts.guac.options.local")}</option>
                  <option value="remote">
                    {t("hosts.guac.options.remote")}
                  </option>
                </Select>
              </FormRow>
              <FormRow label={t("hosts.guac.serverLayout")}>
                <Select
                  value={form.guacamoleConfig["server-layout"] ?? "auto"}
                  onChange={(e) =>
                    setGuacField("server-layout", e.target.value)
                  }
                >
                  <option value="auto">{t("hosts.guac.options.auto")}</option>
                  <option>en-us-qwerty</option>
                  <option>en-gb-qwerty</option>
                  <option>de-de-qwertz</option>
                  <option>de-ch-qwertz</option>
                  <option>fr-fr-azerty</option>
                  <option>fr-be-azerty</option>
                  <option>it-it-qwerty</option>
                  <option>sv-se-qwerty</option>
                  <option>ja-jp-qwerty</option>
                  <option>pt-br-qwerty</option>
                  <option>es-es-qwerty</option>
                  <option>es-latam-qwerty</option>
                  <option>pt-pt-qwerty</option>
                  <option>fr-ch-qwertz</option>
                  <option>da-dk-qwerty</option>
                  <option>no-no-qwerty</option>
                  <option>pl-pl-qwerty</option>
                  <option>hu-hu-qwertz</option>
                  <option>ro-ro-qwerty</option>
                  <option>tr-tr-qwerty</option>
                  <option value="failsafe">
                    {t("hosts.guac.options.failsafe")}
                  </option>
                </Select>
              </FormRow>
              <SettingRow
                label={t("hosts.guac.swapRedBlue")}
                description={t("hosts.guac.swapRedBlueDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["swap-red-blue"]}
                  onChange={(v) => setGuacField("swap-red-blue", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.readOnly")}
                description={t("hosts.guac.readOnlyDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["read-only"]}
                  onChange={(v) => setGuacField("read-only", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>

          <SectionCard title={t("hosts.guac.clipboard")} icon={null}>
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.normalizeLineEndings")}>
                <Select
                  value={form.guacamoleConfig["normalize-clipboard"] ?? "auto"}
                  onChange={(e) =>
                    setGuacField("normalize-clipboard", e.target.value)
                  }
                >
                  <option value="auto">{t("hosts.guac.options.auto")}</option>
                  <option value="preserve">
                    {t("hosts.guac.options.preserve")}
                  </option>
                  <option value="unix">{t("hosts.guac.options.unix")}</option>
                  <option value="windows">
                    {t("hosts.guac.options.windows")}
                  </option>
                </Select>
              </FormRow>
              <SettingRow
                label={t("hosts.guac.disableCopy")}
                description={t("hosts.guac.disableCopyDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["disable-copy"]}
                  onChange={(v) => setGuacField("disable-copy", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.disablePaste")}
                description={t("hosts.guac.disablePasteDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["disable-paste"]}
                  onChange={(v) => setGuacField("disable-paste", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>

          <SectionCard
            title={t("hosts.guac.sessionRecording")}
            icon={null}
            action={
              <DocsLinkAction
                href={docsUrl("remoteDesktopRecording")}
                label={t("hosts.docsLink")}
              />
            }
          >
            <div className="flex flex-col gap-3">
              <SettingRow
                label={t("hosts.guac.excludeOutput")}
                description={t("hosts.guac.excludeOutputDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["recording-exclude-output"]}
                  onChange={(v) => setGuacField("recording-exclude-output", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.excludeMouse")}
                description={t("hosts.guac.excludeMouseDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["recording-exclude-mouse"]}
                  onChange={(v) => setGuacField("recording-exclude-mouse", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.includeKeystrokes")}
                description={t("hosts.guac.includeKeystrokesDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["recording-include-keys"]}
                  onChange={(v) => setGuacField("recording-include-keys", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>

          <SectionCard
            title={t("hosts.guac.wakeOnLan")}
            icon={null}
            action={
              <DocsLinkAction
                href={docsUrl("remoteDesktopWakeOnLan")} // plugin-id-ok: docs page anchor
                label={t("hosts.docsLink")}
              />
            }
          >
            <div className="flex flex-col gap-3">
              <SettingRow
                label={t("hosts.guac.sendWolPacket")}
                description={t("hosts.guac.sendWolPacketDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["wol-send-packet"]}
                  onChange={(v) => setGuacField("wol-send-packet", v)}
                />
              </SettingRow>
              <div className="flex flex-col gap-3">
                <FormRow label={t("hosts.guac.macAddress")}>
                  <Input
                    placeholder="AA:BB:CC:DD:EE:FF"
                    value={
                      form.guacamoleConfig["wol-mac-addr"] ??
                      host?.macAddress ??
                      ""
                    }
                    onChange={(e) =>
                      setGuacField("wol-mac-addr", e.target.value)
                    }
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.broadcastAddress")}>
                  <Input
                    placeholder="255.255.255.255"
                    value={form.guacamoleConfig["wol-broadcast-addr"] ?? ""}
                    onChange={(e) =>
                      setGuacField("wol-broadcast-addr", e.target.value)
                    }
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.udpPort")}>
                  <Input
                    type="number"
                    placeholder="9"
                    value={form.guacamoleConfig["wol-udp-port"] ?? ""}
                    onChange={(e) =>
                      setGuacField("wol-udp-port", e.target.value)
                    }
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.waitTimeS")}>
                  <Input
                    type="number"
                    placeholder="0"
                    value={form.guacamoleConfig["wol-wait-time"] ?? ""}
                    onChange={(e) =>
                      setGuacField("wol-wait-time", e.target.value)
                    }
                  />
                </FormRow>
              </div>
            </div>
          </SectionCard>
        </>
      )}
    </>
  );
}
