import { useTranslation } from "react-i18next";
import type { TableColumn } from "@/components/table";
import { useSecretAge } from "@/credential/use-secret-age";
import { parseStamp } from "@/types/credential-health";
import { useIsMobile } from "@/hooks/use-mobile";
import type { Credential } from "@/types/ui-types";
import { AttentionBadges } from "./CredentialState";
import { kindOf } from "./credential-columns";
import { NameCell, type Attention } from "./NameCell";

export function useCredentialColumns(
  usedBy: Map<string, number>,
  attention: Map<string, Attention>,
): TableColumn<Credential>[] {
  const { t } = useTranslation();
  const secretAge = useSecretAge();
  const mobile = useIsMobile();
  const columns: TableColumn<Credential>[] = [
    {
      id: "name",
      header: t("credentials.columnName"),
      fill: true,
      minWidth: 142,
      sortValue: (item) => item.name.toLocaleLowerCase(),
      cell: (item) => (
        <NameCell
          item={item}
          used={usedBy.get(item.id) ?? 0}
          attention={attention.get(item.id) ?? []}
        />
      ),
    },
    {
      id: "kind",
      header: t("credentials.columnKind"),
      width: 92,
      sortValue: (item) => kindOf(item),
      cell: (item) => t(`credentials.kind.${kindOf(item)}`),
    },
    {
      id: "user",
      header: t("credentials.columnUser"),
      width: 68,
      sortValue: (item) => item.username,
      cell: (item) => item.username || "-",
      mono: true,
    },
    {
      id: "used",
      header: t("credentials.columnUsedBy"),
      width: 76,
      align: "end",
      sortValue: (item) => usedBy.get(item.id) ?? 0,
      cell: (item) =>
        t("credentials.hostCount", { count: usedBy.get(item.id) ?? 0 }),
    },
    {
      id: "attention",
      header: t("credentialChecks.attention"),
      width: 144,
      sortValue: (item) => attention.get(item.id)?.length ?? 0,
      cell: (item) => <AttentionBadges items={attention.get(item.id) ?? []} />,
    },
    {
      id: "changed",
      header: t("credentialChecks.secretChanged"),
      width: 120,
      sortValue: (item) => parseStamp(item.secretChangedAt)?.getTime() ?? 0,
      cell: (item) => secretAge(item),
    },
    {
      id: "folder",
      header: t("hostsPage.folder"),
      width: 88,
      sortValue: (item) => item.folder ?? "",
      cell: (item) => item.folder || "-",
      dim: true,
    },
  ];
  // On a phone the name cell shows the rest.
  return mobile ? columns.slice(0, 1) : columns;
}
