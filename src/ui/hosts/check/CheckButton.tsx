import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { PulseIcon } from "@/components/icons";
import { useShellHosts } from "@/registry/shell-bridge";
import { openConnectionCheck } from "./check-request";

/** Check connection, on the screen of a failed connection to a saved host. */
export function CheckButton({
  hostId,
  host,
  hidden = false,
}: {
  hostId?: string | number | null;
  /** The host itself, where it may not be there yet. */
  host?: { id?: string | number } | null;
  hidden?: boolean;
}) {
  const { t } = useTranslation();
  const { hosts } = useShellHosts();
  const id = hostId ?? host?.id;
  const saved = hosts.some((entry) => entry.id === String(id));
  if (hidden || !saved) return null;
  return (
    <Button onClick={() => openConnectionCheck(id!)}>
      <PulseIcon />
      {t("connectionCheck.action")}
    </Button>
  );
}
