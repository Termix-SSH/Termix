import { useTranslation } from "react-i18next";
import { EditConflictView } from "@/edit-conflict/EditConflictView";
import type { ConflictQuestion } from "@/edit-conflict/use-conflict";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import type { Host } from "@/types/ui-types";
import type { HostEdit } from "./host-edit-shape";
import { hostPartLabel, hostPartText } from "./host-part-text";
import type { CredentialOption } from "./quick-created-credential";

/** The question when two people changed the same field of a host. */
export default function HostConflict({
  question,
  hosts,
  credentials,
}: {
  question: ConflictQuestion<HostEdit>;
  hosts: Host[];
  credentials: CredentialOption[];
}) {
  const { t } = useTranslation();
  const plugins = useInstalledPlugins();
  const { find: findMethod } = useSshAuthProviders();
  const names = { plugins, hosts, credentials, findMethod };
  return (
    <EditConflictView
      question={question}
      label={(part) => hostPartLabel(t, plugins, part)}
      text={(edit, part) => hostPartText(t, names, edit, part)}
    />
  );
}
