/* eslint-disable react-refresh/only-export-components */
import "@/i18n/parts/host-sources";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/checkbox";
import { DeviceDesktopIcon, ServerIcon } from "@/components/icons";
import { List, ListRow } from "@/components/list";
import { SearchBox } from "@/components/search-box";
import { Pane } from "@/components/pane";
import type { SourceMachineInfo } from "@/types/host-sources";

/** From here on a search is worth its row. */
const SEARCH_FROM = 12;

export const newMachines = (machines: SourceMachineInfo[]) =>
  machines.filter((machine) => machine.status === "new" && !machine.optional);

/** Machines that are not a host yet, or were left out before. */
const pickable = (machine: SourceMachineInfo) =>
  machine.status === "new" || machine.status === "skipped";

/** What a source found, with a box for each machine that can be imported. */
export function MachineList({
  machines,
  picked,
  onChange,
}: {
  machines: SourceMachineInfo[];
  picked: ReadonlySet<string>;
  onChange: (picked: ReadonlySet<string>) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return machines;
    return machines.filter((machine) =>
      [machine.name, machine.address, machine.parent, machine.id].some(
        (value) => value?.toLowerCase().includes(term),
      ),
    );
  }, [machines, query]);
  const open = shown.filter(pickable);
  const count = open.filter((machine) => picked.has(machine.id)).length;

  const set = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange(next);
  };

  const note = (machine: SourceMachineInfo) => {
    if (machine.status === "elsewhere") return t("hostSources.inOther");
    // One the user made: it is linked, not added again.
    if (machine.hostName)
      return t(
        machine.status === "linked"
          ? "hostSources.linkedTo"
          : "hostSources.willLink",
        { name: machine.hostName },
      );
    return machine.status === "skipped" ? t("hostSources.leftOut") : null;
  };

  return (
    <>
      {machines.length >= SEARCH_FROM && (
        <div className="flex px-3 py-2">
          <SearchBox value={query} onChange={setQuery} />
        </div>
      )}
      <Pane edge={machines.length >= SEARCH_FROM ? "top" : "none"}>
        <List
          empty={
            <p className="px-3 py-2 text-normal text-fg-dim">
              {t(query ? "hostSources.noMatch" : "hostSources.noMachines")}
            </p>
          }
        >
          {open.length > 1 && (
            <ListRow
              icon={
                <Checkbox
                  checked={
                    count === 0
                      ? false
                      : count === open.length
                        ? true
                        : "indeterminate"
                  }
                  tabIndex={-1}
                  aria-hidden
                />
              }
              title={t("hostSources.pickAll")}
              detail={t("hostSources.pickedCount", {
                count,
                total: open.length,
              })}
              onSelect={() =>
                set(
                  open.map((machine) => machine.id),
                  count < open.length,
                )
              }
            />
          )}
          {shown.map((machine) => {
            const can = pickable(machine);
            const checked = picked.has(machine.id);
            const Icon =
              machine.system === "windows" ? DeviceDesktopIcon : ServerIcon;
            return (
              <ListRow
                key={machine.id}
                dimmed={!can}
                leading={
                  <Checkbox
                    checked={can ? checked : machine.status === "linked"}
                    disabled={!can}
                    tabIndex={-1}
                    aria-hidden
                  />
                }
                icon={<Icon className="size-icon" />}
                title={machine.name}
                detail={[machine.address, machine.parent, machine.state]
                  .filter(Boolean)
                  .join(" | ")}
                end={
                  <span className="text-small text-fg-dim">
                    {note(machine)}
                  </span>
                }
                role={can ? "button" : undefined}
                aria-pressed={can ? checked : undefined}
                onSelect={can ? () => set([machine.id], !checked) : undefined}
              />
            );
          })}
        </List>
      </Pane>
    </>
  );
}
