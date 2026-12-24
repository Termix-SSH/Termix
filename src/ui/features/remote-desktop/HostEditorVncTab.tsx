import { useTranslation } from "@/app-api";
import { SectionCard } from "@/components/section-card";
import { Input } from "@/components/input";
import { FormRow } from "@/components/form-row";
import {
  ConnectionCard,
  RemoteLoginCard,
  RemotePasswordField,
  type HostEditorTabProps,
} from "./host-editor-shared";
import { useGuacFields } from "@/features/remote-desktop/use-guac-fields";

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
  credentials,
}: HostEditorTabProps & { variant?: "vnc" | "ard" }) {
  const { t } = useTranslation();
  const guac = useGuacFields(form, setGuacField);
  const fields = { protocol: variant, form, setField };
  const ard = variant === "ard";
  const portKey = `${variant}Port` as const;
  const userKey = `${variant}User` as const;

  return (
    <>
      {basic && (
        <>
          <ConnectionCard>
            <FormRow label={t(`hosts.guac.${portKey}`)}>
              <Input
                type="number"
                placeholder="5900"
                value={form[portKey]}
                onChange={(e) => setField(portKey, Number(e.target.value))}
              />
            </FormRow>
          </ConnectionCard>
          <RemoteLoginCard credentials={credentials} {...fields}>
            <RemotePasswordField
              label={t(`hosts.guac.${variant}Password`)}
              {...fields}
            />
            <FormRow
              label={t(
                ard
                  ? "hosts.guac.ardUsername"
                  : "hosts.guac.vncUsernameOptional",
              )}
            >
              <Input
                placeholder={t(`hosts.guac.${variant}LeaveBlank`)}
                value={form[userKey]}
                onChange={(e) => setField(userKey, e.target.value)}
              />
            </FormRow>
          </RemoteLoginCard>
        </>
      )}

      {advanced && (
        <>
          <SectionCard title={t("hosts.guac.displaySettings")} icon={null}>
            {guac.colorDepth()}
            {guac.size("vncSizeDesc")}
            {guac.toggle("force-lossless", "forceLossless")}
          </SectionCard>

          <SectionCard title={t(`hosts.guac.${variant}Settings`)} icon={null}>
            {guac.select("cursor", "cursorMode", [
              { value: "local", name: "local" },
              { value: "remote", name: "remote" },
            ])}
            {guac.toggle("swap-red-blue", "swapRedBlue")}
            {guac.toggle("read-only", "readOnly")}
          </SectionCard>

          {guac.clipboardCard()}
          {guac.recordingCard()}
        </>
      )}
    </>
  );
}
