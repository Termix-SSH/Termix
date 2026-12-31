import React from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { ArrowDownIcon, ArrowUpIcon } from "@/components/icons";
import { List } from "@/components/list";

export function DockerPhoneList<T>({
  label,
  rows,
  name,
  state,
  empty,
  children,
}: {
  label: string;
  rows: T[];
  name: (row: T) => string;
  state: (row: T) => string;
  empty: React.ReactNode;
  children: (row: T) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const [sort, setSort] = React.useState<{
    key: "name" | "state";
    descending: boolean;
  } | null>(null);
  const read = sort?.key === "state" ? state : name;
  const ordered = sort
    ? [...rows].sort(
        (a, b) =>
          read(a).localeCompare(read(b), undefined, {
            numeric: true,
            sensitivity: "base",
          }) * (sort.descending ? -1 : 1),
      )
    : rows;
  return (
    <>
      <div className="flex items-center gap-2 px-2 py-1">
        {(["name", "state"] as const).map((key) => (
          <Button
            key={key}
            variant="ghost"
            aria-pressed={sort?.key === key}
            onClick={() =>
              setSort({
                key,
                descending: sort?.key === key && !sort.descending,
              })
            }
          >
            {t(key === "name" ? "docker.name" : "docker.state")}
            {sort?.key === key &&
              (sort.descending ? <ArrowDownIcon /> : <ArrowUpIcon />)}
          </Button>
        ))}
      </div>
      <List fill label={label} empty={empty}>
        {ordered.map(children)}
      </List>
    </>
  );
}
