import { hasPageErrors } from "@/features/web-endpoint/pages";
import { isIpv4, normalizeMac } from "../../../types/wake-on-lan/host-settings";
import { checkCustomFields } from "../../../types/custom-fields";
import {
  filledCustomFields,
  type HostEditorForm,
  type HostProtocols,
} from "./host-form-data";

/** Field keys mapped to an i18n key saying what is wrong. */
export type HostFormErrors = Partial<
  Record<"ip" | "sshPort" | "webPages" | "wake" | "customFields", string>
>;

function validPort(port: unknown): boolean {
  const n = Number(port);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

/** What is wrong with the Wake-on-LAN fields, as i18n keys. */
export function wakeErrors(values: unknown): {
  macAddress?: string;
  broadcastAddress?: string;
} {
  const saved = (values ?? {}) as Record<string, unknown>;
  const text = (key: string) => String(saved[key] ?? "").trim();
  const mac = text("macAddress");
  const broadcast = text("broadcastAddress");
  const errors: ReturnType<typeof wakeErrors> = {};
  if (!mac) return errors;
  if (!normalizeMac(mac))
    errors.macAddress = "features.wake-on-lan.form.badMac";
  if (broadcast && !isIpv4(broadcast))
    errors.broadcastAddress = "features.wake-on-lan.form.badBroadcast";
  return errors;
}

/** What has to be fixed before a host can be saved. */
export function validateHostForm(
  form: Pick<HostEditorForm, "ip" | "sshPort"> &
    Partial<Pick<HostEditorForm, "pluginSettings" | "customFields">>,
  protocols: Pick<HostProtocols, "enableSsh">,
): HostFormErrors {
  const errors: HostFormErrors = {};
  if (!form.ip.trim()) errors.ip = "manage.errorAddressRequired";
  if (protocols.enableSsh && !validPort(form.sshPort))
    errors.sshPort = "manage.errorPortRange";
  // Each page shows its own error in the Web pages section.
  if (hasPageErrors(form.pluginSettings?.["web-endpoint"]))
    errors.webPages = "features.web-endpoint.form.hasErrors";
  // The Network section shows which field it is.
  const wake = wakeErrors(form.pluginSettings?.["wake-on-lan"]);
  const wrong = wake.macAddress ?? wake.broadcastAddress;
  if (wrong) errors.wake = wrong;
  const custom = checkCustomFields(
    filledCustomFields(form.customFields ?? []),
  );
  if ("problem" in custom)
    errors.customFields = `hostEditor.customFieldsProblem.${custom.problem}`;
  return errors;
}
