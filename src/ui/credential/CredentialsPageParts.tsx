import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { AddButton, Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import {
  FileDirectoryIcon,
  KeyIcon,
  PencilIcon,
  ServerIcon,
  TrashIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { ListRow } from "@/components/list";
import { KNOWN_HOSTS_PAGE } from "@/hosts/known-hosts/page-id";
import type { useActionSlot } from "@/hooks/use-action-slot";
import type { Credential } from "@/types/ui-types";

export const TRASH_PAGE = "trash";

export function FolderList({
  list,
  folders,
  folder,
  onFolder,
  onRename,
}: {
  list: Credential[];
  folders: string[];
  folder: string | null;
  onFolder: (folder: string | null) => void;
  onRename: (folder: string) => void;
}) {
  const { t } = useTranslation();
  const counts = useMemo(() => {
    const found = new Map<string, number>();
    for (const { folder: name } of list) {
      if (name) found.set(name, (found.get(name) ?? 0) + 1);
    }
    return found;
  }, [list]);
  return (
    <div role="group" aria-label={t("hostsPage.folder")}>
      <ListRow
        title={t("credentials.allCredentials")}
        selected={folder === null}
        onSelect={() => onFolder(null)}
      />
      {folders.map((name) => (
        <ListRow
          key={name}
          icon={<FileDirectoryIcon className="size-icon" />}
          title={name}
          end={counts.get(name)}
          selected={folder === name}
          onSelect={() => onFolder(name)}
          menu={[
            {
              id: "rename",
              label: t("credentials.renameFolder"),
              icon: <PencilIcon />,
              onSelect: () => onRename(name),
            },
          ]}
        />
      ))}
    </div>
  );
}

/** The pages beside the list: known hosts, the features' own, the trash. */
export function MoreMenu({
  pages,
  onOpen,
}: {
  pages: ReturnType<typeof useActionSlot>;
  onOpen: (pageId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>{t("credentials.more")}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => onOpen(KNOWN_HOSTS_PAGE)}>
          <ServerIcon />
          {t("credentials.knownHosts")}
        </DropdownMenuItem>
        {pages.map((page) => {
          const Icon = page.icon ?? KeyIcon;
          return (
            <DropdownMenuItem
              key={page.actionId}
              onSelect={() => onOpen(page.actionId)}
            >
              <Icon />
              {t(page.titleKey)}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onOpen(TRASH_PAGE)}>
          <TrashIcon />
          {t("hostsPage.trash")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What can be done with the picked rows. */
export function SelectedMenu({
  count,
  onMove,
  onDelete,
}: {
  count: number;
  onMove: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>{t("hostsPage.selected", { count: count })}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={onMove}>
          <FileDirectoryIcon />
          {t("hostsPage.move")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <TrashIcon />
          {t("common.delete")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ViewMenu({
  group,
  onGroup,
}: {
  group: boolean;
  onGroup: (group: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>{t("hostsPage.view")}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuCheckboxItem
          checked={group}
          onCheckedChange={(value) => {
            onGroup(value);
            localStorage.setItem("termix.credentials.group", value ? "1" : "0");
          }}
        >
          {t("hostsPage.group")}
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What the table says without rows. */
export function NoRows({
  loading,
  failed,
  onlyAttention,
  query,
  onAdd,
  onRetry,
}: {
  loading: boolean;
  failed: boolean;
  onlyAttention: boolean;
  query: string;
  onAdd: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (loading) return <LoadingState />;
  if (failed) {
    return (
      <EmptyState
        icon={KeyIcon}
        title={t("credentials.loadFailed")}
        action={<Button onClick={onRetry}>{t("common.refresh")}</Button>}
      />
    );
  }
  if (onlyAttention) {
    return (
      <EmptyState
        icon={KeyIcon}
        title={t("credentialChecks.noneNeedAttention")}
      />
    );
  }
  if (query) {
    return <EmptyState icon={KeyIcon} title={t("credentials.noMatch")} />;
  }
  return (
    <EmptyState
      icon={KeyIcon}
      title={t("credentials.noCredentialsFound")}
      hint={t("credentials.emptyHint")}
      action={
        <AddButton label={t("credentials.addCredential")} onClick={onAdd} />
      }
    />
  );
}
