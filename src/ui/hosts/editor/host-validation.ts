import { hasPageErrors } from "@/features/web-endpoint/pages";
import type { HostEditorForm, HostProtocols } from "./host-form-data";

/** Field keys mapped to an i18n key saying what is wrong. */
export type HostFormErrors = Partial<
  Record<"ip" | "sshPort" | "webPages", string>
>;

function validPort(port: unknown): boolean {
  const n = Number(port);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

/** What has to be fixed before a host can be saved. */
export function validateHostForm(
  form: Pick<HostEditorForm, "ip" | "sshPort"> &
    Partial<Pick<HostEditorForm, "pluginSettings">>,
  protocols: Pick<HostProtocols, "enableSsh">,
): HostFormErrors {
  const errors: HostFormErrors = {};
  if (!form.ip.trim()) errors.ip = "manage.errorAddressRequired";
  if (protocols.enableSsh && !validPort(form.sshPort))
    errors.sshPort = "manage.errorPortRange";
  // Each page shows its own error in the Web pages section.
  if (hasPageErrors(form.pluginSettings?.["web-endpoint"]))
    errors.webPages = "features.web-endpoint.form.hasErrors";
  return errors;
}
