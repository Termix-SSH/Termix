import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Input } from "@/components/input";
import {
  getNotificationPrivateEndpoints,
  setNotificationPrivateEndpoints,
} from "@/api/private-endpoints-api";
import { PlaceFields } from "../PlaceFields";
import { Advanced, Block, PlaceBody, SettingRow } from "../parts";

function splitHosts(text: string): string[] {
  return text
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function PrivateHosts() {
  const { t } = useTranslation();
  const [hosts, setHosts] = React.useState<string[] | null>(null);
  React.useEffect(() => {
    getNotificationPrivateEndpoints()
      .then(setHosts)
      .catch(() => setHosts([]));
  }, []);
  if (!hosts) return null;
  const save = async (text: string) => {
    const next = splitHosts(text);
    if (next.join(",") === hosts.join(",")) return;
    const before = hosts;
    setHosts(next);
    try {
      setHosts(await setNotificationPrivateEndpoints(next));
    } catch {
      setHosts(before);
      toast.error(t("admin.updateNotificationEndpointsFailed"));
    }
  };
  return (
    <SettingRow
      id="email.privateHosts"
      label={t("admin.notificationPrivateEndpoints")}
      hint={t("admin.notificationPrivateEndpointsDesc")}
      wide
    >
      <Input
        key={hosts.join(",")}
        defaultValue={hosts.join(", ")}
        placeholder="ntfy.internal, 192.168.1.20"
        aria-label={t("admin.notificationPrivateEndpoints")}
        onBlur={(event) => void save(event.target.value)}
      />
    </SettingRow>
  );
}

/** Settings > Alerts and email: how the server sends alerts. */
export default function EmailPlace() {
  const { t } = useTranslation();
  return (
    <PlaceBody>
      <PlaceFields place="email" />
      <Block title={t("settings.email.delivery")}>
        <Advanced>
          <PrivateHosts />
        </Advanced>
      </Block>
    </PlaceBody>
  );
}
