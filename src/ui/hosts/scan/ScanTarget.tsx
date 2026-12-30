import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Field, TextField } from "@/components/form-fields";
import { GlobeIcon } from "@/components/icons";
import { SectionCard } from "@/components/section-card";
import { HostParentPicker } from "@/hosts/HostParentPicker";
import { desktopBridge } from "@/lib/desktop-bridge";
import { useShellController } from "@/shell/controller/shell-context";
import type { ScanInfo } from "@/types/host-scan";

function rangeHint(info: ScanInfo | null, via: string) {
  if (info?.inContainer && !via) return "networkScanForm.containerHint";
  return info?.allowPublic
    ? "networkScanForm.rangeHintPublic"
    : "networkScanForm.rangeHint";
}

/** What to scan, on which ports, and from where. */
export function ScanTarget({
  info,
  range,
  onRange,
  ports,
  onPorts,
  via,
  onVia,
}: {
  info: ScanInfo | null;
  range: string;
  onRange: (range: string) => void;
  ports: string;
  onPorts: (ports: string) => void;
  via: string;
  onVia: (hostId: string) => void;
}) {
  const { t } = useTranslation();
  const { hosts } = useShellController();
  return (
    <SectionCard title={t("networkScanForm.what")} icon={<GlobeIcon />}>
      <TextField
        label={t("networkScanForm.range")}
        hint={t(rangeHint(info, via))}
        placeholder="192.168.1.0/24"
        value={range}
        onChange={onRange}
        mono
      />
      {!via && !!info?.suggestions.length && (
        <div className="flex flex-wrap gap-2">
          {info.suggestions.map((subnet) => (
            <Button key={subnet} onClick={() => onRange(subnet)}>
              {subnet}
            </Button>
          ))}
        </div>
      )}
      <TextField
        label={t("networkScanForm.ports")}
        value={ports}
        onChange={onPorts}
        mono
      />
      <Field
        label={t("networkScanForm.from")}
        hint={via ? t("networkScanForm.viaHint") : undefined}
      >
        <HostParentPicker
          value={via}
          onChange={onVia}
          hosts={hosts.list.filter((host) => host.enableSsh)}
          emptyLabel={t(
            desktopBridge()
              ? "networkScanForm.thisComputer"
              : "networkScanForm.thisServer",
          )}
        />
      </Field>
    </SectionCard>
  );
}
