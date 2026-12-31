import { t } from "i18next";
import {
  deleteCredential,
  deleteAllHostsInFolder,
} from "@/api/credentials-api";
import type { TrashArea } from "@/api/trash-api";
import { deleteSSHHost } from "@/api/ssh-host-management-api";
import type { Credential, Host } from "@/types/ui-types";
import type { Confirm } from "./delete-flow";

/** The question and the toast load with the first delete. */
const flow = () => import("./delete-flow");

const hostsFailed = (count: number) =>
  t("hosts.failedToDeleteCount", { count });

export async function deleteHosts(
  confirm: Confirm,
  hosts: Host[],
): Promise<boolean> {
  const { runDelete } = await flow();
  const name = hosts[0]?.name || hosts[0]?.ip;
  return runDelete({
    confirm,
    area: "hosts",
    title:
      hosts.length === 1
        ? t("hosts.deleteHostConfirm", { name })
        : t("trash.deleteHosts", { count: hosts.length }),
    items: hosts,
    remove: (host, options) => deleteSSHHost(Number(host.id), options),
    done: (count) =>
      hosts.length === 1
        ? t("hosts.deletedHost", { name })
        : t("hosts.deletedCount", { count }),
    failed: hostsFailed,
  });
}

export async function deleteHostFolder(
  confirm: Confirm,
  folder: { path: string; name: string; hosts: number },
): Promise<boolean> {
  const { runDelete } = await flow();
  return runDelete({
    confirm,
    area: "hosts",
    title: t("trash.deleteFolder", { name: folder.name, count: folder.hosts }),
    items: [folder.path],
    remove: (path, options) => deleteAllHostsInFolder(path, options),
    done: () => t("hosts.folderDeleted", { name: folder.name }),
    failed: () => t("hosts.failedToDeleteFolder"),
  });
}

export async function deleteCredentials(
  confirm: Confirm,
  credentials: Credential[],
): Promise<boolean> {
  const { runDelete } = await flow();
  const { name } = credentials[0];
  return runDelete({
    confirm,
    area: "credentials",
    title:
      credentials.length === 1
        ? t("credentials.deleteCredentialConfirm", { name })
        : t("credentials.deleteSelected", { count: credentials.length }),
    items: credentials,
    remove: (item, options) => deleteCredential(Number(item.id), options),
    done: (count) =>
      credentials.length === 1
        ? t("credentials.deletedCredential", { name })
        : t("trash.deletedCredentials", { count }),
    failed: () => t("credentials.failedToDeleteCredential"),
  });
}

/** For an admin on a user's page. Undo is that user's to do. */
export async function askDeleteForUser(
  confirm: Confirm,
  area: TrashArea,
  title: string,
  username: string,
): Promise<{ forGood: boolean } | null> {
  const { askDelete } = await flow();
  return askDelete(confirm, area, title, username);
}
