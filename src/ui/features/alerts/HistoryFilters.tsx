import { useTranslation } from "@/app-api";
import { ToolbarSelect } from "@/components/panel-layout";
import { SearchBox } from "@/components/search-box";
import { useIsMobile } from "@/hooks/use-mobile";
import { SEVERITIES, type Severity } from "../../../types/alerts/types.js";
import { useSourceLabel } from "./format";

const ALL = "all";

/** Search and filters above the alert history. A phone keeps the first two. */
export function HistoryFilters({
  query,
  onQuery,
  unreadOnly,
  onUnreadOnly,
  severity,
  onSeverity,
  source,
  onSource,
  sources,
}: {
  query: string;
  onQuery: (query: string) => void;
  unreadOnly: boolean;
  onUnreadOnly: (unreadOnly: boolean) => void;
  severity: Severity | "";
  onSeverity: (severity: Severity | "") => void;
  source: string;
  onSource: (source: string) => void;
  sources: string[];
}) {
  const { t } = useTranslation();
  const sourceLabel = useSourceLabel();
  const isMobile = useIsMobile();
  return (
    <>
      <SearchBox
        value={query}
        onChange={onQuery}
        placeholder={t("inbox.search")}
      />
      <ToolbarSelect
        label={t("inbox.filterUnread")}
        value={unreadOnly ? "unread" : ALL}
        onChange={(value) => onUnreadOnly(value === "unread")}
        options={[
          { value: ALL, label: t("inbox.filterAll") },
          { value: "unread", label: t("inbox.filterUnread") },
        ]}
      />
      {!isMobile && (
        <>
          <ToolbarSelect
            label={t("inbox.anySeverity")}
            value={severity || ALL}
            onChange={(value) =>
              onSeverity(value === ALL ? "" : (value as Severity))
            }
            options={[
              { value: ALL, label: t("inbox.anySeverity") },
              ...SEVERITIES.map((value) => ({
                value,
                label: t(`severity.${value}`),
              })),
            ]}
          />
          <ToolbarSelect
            label={t("inbox.anySource")}
            value={source || ALL}
            onChange={(value) => onSource(value === ALL ? "" : value)}
            options={[
              { value: ALL, label: t("inbox.anySource") },
              ...sources.map((value) => ({
                value,
                label: sourceLabel(value),
              })),
            ]}
          />
        </>
      )}
    </>
  );
}
