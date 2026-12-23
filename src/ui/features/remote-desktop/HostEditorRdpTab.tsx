import { useTranslation } from "@/app-api";
import { FakeSwitch, SectionCard, SettingRow } from "@/components/section-card";
import { Input } from "@/components/input";
import { FormRow } from "@/components/form-row";
import { PasswordInput } from "@/components/password-input";
import { Select } from "@/components/select";
import { GuacdProxyCard } from "./GuacdProxyCard";
import {
  ConnectionCard,
  RemoteLoginCard,
  RemotePasswordField,
  useGuacFields,
  type HostEditorTabProps,
} from "./host-editor-shared";

export function HostEditorRdpTab({
  advanced = true,
  basic = true,
  form,
  setField,
  setGuacField,
  hostId,
  credentials,
}: HostEditorTabProps) {
  const { t } = useTranslation();
  const guac = useGuacFields(form, setGuacField);
  const fields = { form, setField };

  return (
    <>
      {basic && (
        <>
          <ConnectionCard>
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
          </ConnectionCard>
          <GuacdProxyCard hostId={hostId} setGuacField={setGuacField} />
          <RemoteLoginCard
            protocol="rdp"
            allowNone
            credentials={credentials}
            {...fields}
            after={
              <FormRow label={t("hosts.guac.domain")}>
                <Input
                  placeholder="WORKGROUP"
                  value={form.domain}
                  onChange={(e) => setField("domain", e.target.value)}
                />
              </FormRow>
            }
          >
            <FormRow label={t("hosts.guac.username")}>
              <Input
                placeholder="Administrator"
                value={form.rdpUser}
                onChange={(e) => setField("rdpUser", e.target.value)}
              />
            </FormRow>
            <RemotePasswordField
              protocol="rdp"
              label={t("hosts.guac.password")}
              {...fields}
            />
          </RemoteLoginCard>
        </>
      )}

      {advanced && (
        <>
          <SectionCard title={t("hosts.guac.connectionSettings")} icon={null}>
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
            {guac.text("load-balance-info", "loadBalanceInfo", {
              placeholder: "tsv://MS Terminal Services Plugin.1.CollectionName",
              hint: "loadBalanceInfoDesc",
            })}
            {guac.text("kdc-url", "kdcUrl", {
              placeholder: "dc1.example.com",
              hint: "kdcUrlDesc",
            })}
          </SectionCard>

          <SectionCard title={t("hosts.guac.displaySettings")} icon={null}>
            {guac.colorDepth()}
            {guac.size()}
            <SettingRow
              label={t("settings.host.rdpAutoResize.label")}
              description={t("settings.host.rdpAutoResize.description")}
            >
              <FakeSwitch
                checked={form.rdpAutoResize}
                onChange={(value) => setField("rdpAutoResize", value)}
              />
            </SettingRow>
            {guac.text("dpi", "dpi", { type: "number", placeholder: "96" })}
            {guac.resizeMethod()}
            {guac.toggle("force-lossless", "forceLossless")}
          </SectionCard>

          <SectionCard title={t("hosts.guac.audioSettings")} icon={null}>
            {guac.toggle("disable-audio", "disableAudio")}
            {guac.toggle("enable-audio-input", "enableAudioInput")}
          </SectionCard>

          <SectionCard title={t("hosts.guac.rdpPerformance")} icon={null}>
            {guac.toggle("enable-wallpaper", "wallpaper")}
            {guac.toggle("enable-theming", "theming")}
            {guac.toggle("enable-font-smoothing", "fontSmoothing", true)}
            {guac.toggle("enable-full-window-drag", "fullWindowDrag")}
            {guac.toggle("enable-desktop-composition", "desktopComposition")}
            {guac.toggle("enable-menu-animations", "menuAnimations")}
            {guac.toggle("disable-bitmap-caching", "disableBitmapCaching")}
            {guac.toggle(
              "disable-offscreen-caching",
              "disableOffscreenCaching",
            )}
            {guac.toggle("disable-glyph-caching", "disableGlyphCaching")}
            {guac.toggle("enable-gfx", "enableGfx", true)}
          </SectionCard>

          <SectionCard title={t("hosts.guac.deviceRedirection")} icon={null}>
            {guac.toggle("enable-printing", "enablePrinting")}
            {guac.toggle("enable-drive", "enableDriveRedirection")}
            {guac.text("drive-name", "driveName", {
              placeholder: t("hosts.guac.driveNamePlaceholder"),
            })}
            {guac.toggle("disable-download", "disableDownload")}
            {guac.toggle("disable-upload", "disableUpload")}
            {guac.toggle("enable-touch", "enableTouch")}
          </SectionCard>

          <SectionCard title={t("hosts.guac.session")} icon={null}>
            {guac.text("client-name", "clientName", { placeholder: "Termix" })}
            {guac.toggle("console", "consoleSession")}
            {guac.text("initial-program", "initialProgram", {
              placeholder: "e.g. cmd.exe",
            })}
            {guac.serverLayout()}
            {guac.text("timezone", "timezone", {
              placeholder: "e.g. America/New_York",
            })}
          </SectionCard>

          <SectionCard title={t("hosts.guac.gateway")} icon={null}>
            <p className="text-small text-fg-dim">
              {t("hosts.guac.gatewayNote")}
            </p>
            {guac.text("gateway-hostname", "gatewayHostname", {
              placeholder: "gateway.example.com",
            })}
            {guac.text("gateway-port", "gatewayPort", {
              type: "number",
              placeholder: "443",
            })}
            {guac.text("gateway-username", "gatewayUsername", {
              placeholder: "user",
            })}
            <FormRow label={t("hosts.guac.gatewayPassword")}>
              <PasswordInput
                placeholder="••••••••"
                value={form.guacamoleConfig["gateway-password"] ?? ""}
                onChange={(e) =>
                  setGuacField("gateway-password", e.target.value)
                }
              />
            </FormRow>
            {guac.text("gateway-domain", "gatewayDomain", {
              placeholder: "DOMAIN",
            })}
          </SectionCard>

          <SectionCard title={t("hosts.guac.remoteApp")} icon={null}>
            {guac.text("remote-app", "remoteAppProgram", {
              placeholder: "||MyApp",
            })}
            {guac.text("remote-app-dir", "workingDirectory", {
              placeholder: "C:\\Apps\\MyApp",
            })}
            {guac.text("remote-app-args", "arguments", {
              placeholder: "--flag value",
            })}
          </SectionCard>

          {guac.clipboardCard()}
          {guac.recordingCard()}
        </>
      )}
    </>
  );
}
