import { Select } from "@/components/select";
import { useTranslation } from "@/app-api";
import type { useDeviceLogin } from "@/sidebar/use-device-login";

export function DeviceLoginField({
  id,
  login,
}: {
  id: string;
  login: ReturnType<typeof useDeviceLogin>;
}) {
  const { t } = useTranslation();
  if (!login.enabled) return null;
  return (
    <div className="flex flex-col gap-2 pt-3">
      <label htmlFor={id} className="text-small font-strong text-fg-dim">
        {t("sharing.deviceLogin.label")}
      </label>
      <Select
        id={id}
        value={login.value}
        onChange={(event) => login.setValue(event.target.value)}
        className="w-full"
      >
        <option value="">{t("sharing.deviceLogin.none")}</option>
        {login.credentials.map((credential) => (
          <option key={credential.id} value={credential.id}>
            {credential.username
              ? `${credential.name} (${credential.username})`
              : credential.name}
          </option>
        ))}
      </Select>
      <p className="text-small text-fg-dim">
        {t(
          login.credentials.length === 0
            ? "sharing.deviceLogin.noCredentials"
            : "sharing.deviceLogin.hint",
        )}
      </p>
    </div>
  );
}
