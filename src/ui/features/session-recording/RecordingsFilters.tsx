import { useTranslation } from "@/app-api";
import { ToolbarSelect } from "@/components/panel-layout";
import { SearchBox } from "@/components/search-box";
import { typeName } from "./format";

export const ANY = "any";
const TYPES = [
  "ssh",
  "local",
  "serial",
  "docker",
  "telnet",
  "rdp",
  "vnc",
  "ard",
  "rustdesk",
];
const DAYS = ["1", "7", "30"];

export interface Filters {
  text: string;
  protocol: string;
  /** How far back, in days. */
  days: string;
  mine: boolean;
}

/** The search box and what the list can be narrowed to. */
export function RecordingsFilters({
  filters,
  onChange,
  isMobile,
  mayAudit,
}: {
  filters: Filters;
  onChange: (change: Partial<Filters>) => void;
  isMobile: boolean;
  mayAudit: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <SearchBox
        value={filters.text}
        onChange={(text) => onChange({ text })}
        placeholder={t("list.search")}
      />
      {!isMobile && (
        <>
          <ToolbarSelect
            label={t("list.type")}
            value={filters.protocol}
            onChange={(protocol) => onChange({ protocol })}
            options={[
              { value: ANY, label: t("list.anyType") },
              ...TYPES.map((value) => ({ value, label: typeName(value, t) })),
            ]}
          />
          {mayAudit && (
            <ToolbarSelect
              label={t("list.person")}
              value={filters.mine ? "mine" : ANY}
              onChange={(value) => onChange({ mine: value === "mine" })}
              options={[
                { value: ANY, label: t("list.everyone") },
                { value: "mine", label: t("list.mine") },
              ]}
            />
          )}
        </>
      )}
      <ToolbarSelect
        label={t("list.started")}
        value={filters.days}
        onChange={(days) => onChange({ days })}
        options={[
          { value: ANY, label: t("list.anyTime") },
          ...DAYS.map((value) => ({
            value,
            label: t("list.lastDays", { count: Number(value) }),
          })),
        ]}
      />
    </>
  );
}
