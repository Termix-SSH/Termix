import { useTranslation } from "react-i18next";
import { LockIcon, PeopleIcon } from "@/components/icons";
import { useHostPolicy } from "@/hosts/use-host-policy";
import type { Host } from "@/types/ui-types";
import type { HostFormState } from "./use-host-form";

/** Lines above the form: who owns the host and what is locked. */
export function EditorNotices({
  host,
  state,
}: {
  host: Host | null;
  state: HostFormState;
}) {
  const { t } = useTranslation();
  const policy = useHostPolicy();
  const owner = host?.ownerUsername || "?";
  const lines: { icon: React.ReactNode; text: string }[] = [];
  if (policy.credentialStorage === false)
    lines.push({ icon: <LockIcon />, text: t("admin.credentialStorageOff") });
  if (state.lock) {
    lines.push({
      icon: <LockIcon />,
      text: t("hosts.managedBanner", { plugin: state.lock.pluginName }),
    });
    if (state.lock.note) lines.push({ icon: null, text: state.lock.note });
  } else if (state.isShared) {
    lines.push({
      icon: <PeopleIcon />,
      text: state.sharedCopy
        ? t("hosts.sharing.sharedCopyBanner", { owner })
        : state.readOnly
          ? t("hosts.sharing.viewOnlyBanner", { owner })
          : t("hosts.sharing.sharedEditBanner", { owner }),
    });
  }
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {lines.map((line, index) => (
        <p
          key={index}
          className="flex items-start gap-2 text-normal text-fg-dim [&_svg]:size-icon [&_svg]:shrink-0"
        >
          {line.icon}
          <span className="min-w-0">{line.text}</span>
        </p>
      ))}
    </div>
  );
}
