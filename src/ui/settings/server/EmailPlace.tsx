import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { getUserInfo } from "@/api/auth-api";
import { sendTestMail } from "@/api/mail-api";
import { anyErrorMessage } from "@/lib/error-message";
import {
  getNotificationPrivateEndpoints,
  setNotificationPrivateEndpoints,
} from "@/api/private-endpoints-api";
import { PlaceFields } from "../PlaceFields";
import { PlaceBody, PlaceLoading, SettingRow } from "../parts";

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
  if (!hosts) return <PlaceLoading />;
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

/** Sends a mail with what is saved, so a typo shows before it matters. */
function TestMail() {
  const { t } = useTranslation();
  const [to, setTo] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    getUserInfo()
      .then(({ email }) => setTo((typed) => typed || email || ""))
      .catch(() => {});
  }, []);
  const send = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await sendTestMail(to.trim());
      if (result.success) toast.success(t("settings.email.testSent"));
      else setError(result.error || t("settings.email.testFailed"));
    } catch (failure) {
      setError(anyErrorMessage(failure, t("settings.email.testFailed")));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingRow
      id="email.test"
      label={t("settings.email.test")}
      hint={t("settings.email.testHint")}
      error={error}
    >
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Input
          type="email"
          value={to}
          placeholder="you@example.com"
          aria-label={t("settings.email.testTo")}
          onChange={(event) => setTo(event.target.value)}
        />
        <Button type="submit" busy={busy} disabled={!to.trim()}>
          {t("settings.email.testSend")}
        </Button>
      </form>
    </SettingRow>
  );
}

/** Settings > Alerts and email: how the server sends alerts. */
export default function EmailPlace() {
  return (
    <PlaceBody>
      <PlaceFields
        place="email"
        extras={{
          "settings.place.email": {
            plain: <TestMail />,
            advanced: <PrivateHosts />,
          },
        }}
      />
    </PlaceBody>
  );
}
