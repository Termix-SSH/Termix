import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { ZapIcon } from "@/components/icons";
import { useShellHosts } from "@/plugin-host/shell-bridge";
import { canWake, wakeHost } from "./wake";

/** Wake, on the view of a host that is off. Nothing without a MAC address. */
export function WakeButton({ hostId }: { hostId: string | number }) {
  const { t } = useTranslation();
  // The tool it sits in only sees its own settings of the host.
  const host = useShellHosts().hosts.find((item) => item.id === String(hostId));
  const [busy, setBusy] = useState(false);
  if (!host || !canWake(host)) return null;
  return (
    <Button
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void wakeHost(host).finally(() => setBusy(false));
      }}
    >
      <ZapIcon />
      {t("features.wake-on-lan.wake")}
    </Button>
  );
}
