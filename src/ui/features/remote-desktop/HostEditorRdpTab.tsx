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

export function HostEditorRdpTab({
  advanced = true,
  basic = true,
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
  form: HostEditorForm;
  setField: HostEditorSetField;
  setGuacField: GuacFieldSetter;
  host?: { macAddress?: string | null } | null;
  hostId?: string;
  credentials?: { id: string; name: string; username: string }[];
}) {
  const { t } = useTranslation();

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
              <FormRow label={t("hosts.guac.rdpPort")}>
                <Input
                  type="number"
                  placeholder="3389"
                  value={form.rdpPort}
                  onChange={(e) => setField("rdpPort", Number(e.target.value))}
                />
              </FormRow>
              <SettingRow
                label={t("settings.host.rdpAutoReconnect.label")}
                description={t("settings.host.rdpAutoReconnect.description")}
              >
                <FakeSwitch
                  checked={form.rdpAutoReconnect}
                  onChange={(value) => setField("rdpAutoReconnect", value)}
                />
              </SettingRow>
            </div>
          </SectionCard>
          <GuacdProxyCard hostId={hostId} setGuacField={setGuacField} />

          <SectionCard title={t("hosts.guac.authentication")} icon={null}>
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.authMethod")}>
                <ButtonGroup>
                  {(
                    [
                      "direct",
                      ...(credentials && credentials.length > 0
                        ? (["credential"] as const)
                        : []),
                      "none",
                    ] as const
                  ).map((m) => (
                    <Button
                      key={m}
                      type="button"
                      aria-pressed={form.rdpAuthType === m}
                      onClick={() => setField("rdpAuthType", m)}
                    >
                      {t(
                        `hosts.guac.authType${m.charAt(0).toUpperCase() + m.slice(1)}`,
                      )}
                    </Button>
                  ))}
                </ButtonGroup>
              </FormRow>
              {form.rdpAuthType === "none" ? (
                <p className="text-small text-fg-dim">
                  {t("hosts.guac.authTypeNoneDesc")}
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {form.rdpAuthType === "credential" &&
                  credentials &&
                  credentials.length > 0 ? (
                    <FormRow label={t("hosts.guac.storedCredential")}>
                      <Select
                        value={form.rdpCredentialId}
                        onChange={(e) =>
                          setField("rdpCredentialId", e.target.value)
                        }
                      >
                        <option value="">
                          {t("hosts.guac.selectCredential")}
                        </option>
                        {credentials.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.username ? `${c.name} (${c.username})` : c.name}
                          </option>
                        ))}
                      </Select>
                    </FormRow>
                  ) : (
                    <>
                      <FormRow label={t("hosts.guac.username")}>
                        <Input
                          placeholder="Administrator"
                          value={form.rdpUser}
                          onChange={(e) => setField("rdpUser", e.target.value)}
                        />
                      </FormRow>
                      <FormRow label={t("hosts.guac.password")}>
                        <PasswordInput
                          placeholder={
                            form.rdpPassword === HOST_PROTOCOL_SECRET_KEPT
                              ? t("hosts.guac.passwordSaved")
                              : "••••••••"
                          }
                          value={
                            form.rdpPassword === HOST_PROTOCOL_SECRET_KEPT
                              ? ""
                              : form.rdpPassword
                          }
                          onFocus={() => {
                            if (form.rdpPassword === HOST_PROTOCOL_SECRET_KEPT)
                              setField("rdpPassword", "");
                          }}
                          onChange={(e) =>
                            setField("rdpPassword", e.target.value)
                          }
                        />
                      </FormRow>
                    </>
                  )}
                  <FormRow label={t("hosts.guac.domain")}>
                    <Input
                      placeholder="WORKGROUP"
                      value={form.domain}
                      onChange={(e) => setField("domain", e.target.value)}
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
          <SectionCard title={t("hosts.guac.connectionSettings")} icon={null}>
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.securityMode")}>
                <Select
                  value={form.security ?? "any"}
                  onChange={(e) => setField("security", e.target.value)}
                >
                  <option value="any">{t("hosts.guac.options.any")}</option>
                  <option value="nla">NLA</option>
                  <option value="nla-ext">
                    {t("hosts.guac.options.nlaExtended")}
                  </option>
                  <option value="tls">TLS</option>
                  <option value="vmconnect">VMConnect</option>
                  <option value="rdp">RDP</option>
                </Select>
              </FormRow>
              <SettingRow
                label={t("hosts.guac.ignoreCertificate")}
                description={t("hosts.guac.ignoreCertificateDesc")}
              >
                <FakeSwitch
                  checked={form.ignoreCert}
                  onChange={(v) => setField("ignoreCert", v)}
                />
              </SettingRow>
              <FormRow label={t("hosts.guac.loadBalanceInfo")}>
                <Input
                  placeholder="tsv://MS Terminal Services Plugin.1.CollectionName"
                  value={
                    (form.guacamoleConfig["load-balance-info"] as string) ?? ""
                  }
                  onChange={(e) =>
                    setGuacField("load-balance-info", e.target.value)
                  }
                />
                <p className="text-small text-fg-dim">
                  {t("hosts.guac.loadBalanceInfoDesc")}
                </p>
              </FormRow>
              <FormRow label={t("hosts.guac.kdcUrl")}>
                <Input
                  placeholder="dc1.example.com"
                  value={(form.guacamoleConfig["kdc-url"] as string) ?? ""}
                  onChange={(e) => setGuacField("kdc-url", e.target.value)}
                />
                <p className="text-small text-fg-dim">
                  {t("hosts.guac.kdcUrlDesc")}
                </p>
              </FormRow>
            </div>
          </SectionCard>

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
              <SettingRow
                label={t("settings.host.rdpAutoResize.label")}
                description={t("settings.host.rdpAutoResize.description")}
              >
                <FakeSwitch
                  checked={form.rdpAutoResize}
                  onChange={(value) => setField("rdpAutoResize", value)}
                />
              </SettingRow>
              <FormRow label={t("hosts.guac.dpi")}>
                <Input
                  type="number"
                  placeholder="96"
                  value={form.guacamoleConfig["dpi"] ?? ""}
                  onChange={(e) => setGuacField("dpi", e.target.value)}
                />
              </FormRow>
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
              <SettingRow
                label={t("hosts.guac.enableAudioInput")}
                description={t("hosts.guac.enableAudioInputDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-audio-input"]}
                  onChange={(v) => setGuacField("enable-audio-input", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>

          <SectionCard title={t("hosts.guac.rdpPerformance")} icon={null}>
            <div className="flex flex-col gap-3">
              <SettingRow
                label={t("hosts.guac.wallpaper")}
                description={t("hosts.guac.wallpaperDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-wallpaper"]}
                  onChange={(v) => setGuacField("enable-wallpaper", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.theming")}
                description={t("hosts.guac.themingDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-theming"]}
                  onChange={(v) => setGuacField("enable-theming", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.fontSmoothing")}
                description={t("hosts.guac.fontSmoothingDesc")}
              >
                <FakeSwitch
                  checked={
                    form.guacamoleConfig["enable-font-smoothing"] !== false
                  }
                  onChange={(v) => setGuacField("enable-font-smoothing", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.fullWindowDrag")}
                description={t("hosts.guac.fullWindowDragDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-full-window-drag"]}
                  onChange={(v) => setGuacField("enable-full-window-drag", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.desktopComposition")}
                description={t("hosts.guac.desktopCompositionDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-desktop-composition"]}
                  onChange={(v) =>
                    setGuacField("enable-desktop-composition", v)
                  }
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.menuAnimations")}
                description={t("hosts.guac.menuAnimationsDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-menu-animations"]}
                  onChange={(v) => setGuacField("enable-menu-animations", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.disableBitmapCaching")}
                description={t("hosts.guac.disableBitmapCachingDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["disable-bitmap-caching"]}
                  onChange={(v) => setGuacField("disable-bitmap-caching", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.disableOffscreenCaching")}
                description={t("hosts.guac.disableOffscreenCachingDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["disable-offscreen-caching"]}
                  onChange={(v) => setGuacField("disable-offscreen-caching", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.disableGlyphCaching")}
                description={t("hosts.guac.disableGlyphCachingDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["disable-glyph-caching"]}
                  onChange={(v) => setGuacField("disable-glyph-caching", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.enableGfx")}
                description={t("hosts.guac.enableGfxDesc")}
              >
                <FakeSwitch
                  checked={form.guacamoleConfig["enable-gfx"] !== false}
                  onChange={(v) => setGuacField("enable-gfx", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>

          <SectionCard title={t("hosts.guac.deviceRedirection")} icon={null}>
            <div className="flex flex-col gap-3">
              <SettingRow
                label={t("hosts.guac.enablePrinting")}
                description={t("hosts.guac.enablePrintingDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-printing"]}
                  onChange={(v) => setGuacField("enable-printing", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.enableDriveRedirection")}
                description={t("hosts.guac.enableDriveRedirectionDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-drive"]}
                  onChange={(v) => setGuacField("enable-drive", v)}
                />
              </SettingRow>
              <FormRow label={t("hosts.guac.driveName")}>
                <Input
                  placeholder={t("hosts.guac.driveNamePlaceholder")}
                  value={form.guacamoleConfig["drive-name"] ?? ""}
                  onChange={(e) => setGuacField("drive-name", e.target.value)}
                />
              </FormRow>
              <SettingRow
                label={t("hosts.guac.disableDownload")}
                description={t("hosts.guac.disableDownloadDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["disable-download"]}
                  onChange={(v) => setGuacField("disable-download", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.disableUpload")}
                description={t("hosts.guac.disableUploadDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["disable-upload"]}
                  onChange={(v) => setGuacField("disable-upload", v)}
                />
              </SettingRow>
              <SettingRow
                label={t("hosts.guac.enableTouch")}
                description={t("hosts.guac.enableTouchDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["enable-touch"]}
                  onChange={(v) => setGuacField("enable-touch", v)}
                />
              </SettingRow>
            </div>
          </SectionCard>

          <SectionCard title={t("hosts.guac.session")} icon={null}>
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.clientName")}>
                <Input
                  placeholder="Termix"
                  value={form.guacamoleConfig["client-name"] ?? ""}
                  onChange={(e) => setGuacField("client-name", e.target.value)}
                />
              </FormRow>
              <SettingRow
                label={t("hosts.guac.consoleSession")}
                description={t("hosts.guac.consoleSessionDesc")}
              >
                <FakeSwitch
                  checked={!!form.guacamoleConfig["console"]}
                  onChange={(v) => setGuacField("console", v)}
                />
              </SettingRow>
              <FormRow label={t("hosts.guac.initialProgram")}>
                <Input
                  placeholder="e.g. cmd.exe"
                  value={form.guacamoleConfig["initial-program"] ?? ""}
                  onChange={(e) =>
                    setGuacField("initial-program", e.target.value)
                  }
                />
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
              <FormRow label={t("hosts.guac.timezone")}>
                <Input
                  placeholder="e.g. America/New_York"
                  value={form.guacamoleConfig["timezone"] ?? ""}
                  onChange={(e) => setGuacField("timezone", e.target.value)}
                />
              </FormRow>
            </div>
          </SectionCard>

          <SectionCard title={t("hosts.guac.gateway")} icon={null}>
            <div className="flex flex-col gap-3">
              <p className="text-small text-fg-dim">
                {t("hosts.guac.gatewayNote")}
              </p>
              <div className="flex flex-col gap-3">
                <FormRow label={t("hosts.guac.gatewayHostname")}>
                  <Input
                    placeholder="gateway.example.com"
                    value={form.guacamoleConfig["gateway-hostname"] ?? ""}
                    onChange={(e) =>
                      setGuacField("gateway-hostname", e.target.value)
                    }
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.gatewayPort")}>
                  <Input
                    type="number"
                    placeholder="443"
                    value={form.guacamoleConfig["gateway-port"] ?? ""}
                    onChange={(e) =>
                      setGuacField("gateway-port", e.target.value)
                    }
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.gatewayUsername")}>
                  <Input
                    placeholder="user"
                    value={form.guacamoleConfig["gateway-username"] ?? ""}
                    onChange={(e) =>
                      setGuacField("gateway-username", e.target.value)
                    }
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.gatewayPassword")}>
                  <PasswordInput
                    placeholder="••••••••"
                    value={form.guacamoleConfig["gateway-password"] ?? ""}
                    onChange={(e) =>
                      setGuacField("gateway-password", e.target.value)
                    }
                  />
                </FormRow>
                <FormRow label={t("hosts.guac.gatewayDomain")}>
                  <Input
                    placeholder="DOMAIN"
                    value={form.guacamoleConfig["gateway-domain"] ?? ""}
                    onChange={(e) =>
                      setGuacField("gateway-domain", e.target.value)
                    }
                  />
                </FormRow>
              </div>
            </div>
          </SectionCard>

          <SectionCard title={t("hosts.guac.remoteApp")} icon={null}>
            <div className="flex flex-col gap-3">
              <FormRow label={t("hosts.guac.remoteAppProgram")}>
                <Input
                  placeholder="||MyApp"
                  value={form.guacamoleConfig["remote-app"] ?? ""}
                  onChange={(e) => setGuacField("remote-app", e.target.value)}
                />
              </FormRow>
              <FormRow label={t("hosts.guac.workingDirectory")}>
                <Input
                  placeholder="C:\Apps\MyApp"
                  value={form.guacamoleConfig["remote-app-dir"] ?? ""}
                  onChange={(e) =>
                    setGuacField("remote-app-dir", e.target.value)
                  }
                />
              </FormRow>
              <FormRow label={t("hosts.guac.arguments")}>
                <Input
                  placeholder="--flag value"
                  value={form.guacamoleConfig["remote-app-args"] ?? ""}
                  onChange={(e) =>
                    setGuacField("remote-app-args", e.target.value)
                  }
                />
              </FormRow>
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
