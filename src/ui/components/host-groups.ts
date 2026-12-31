export interface PickerHost {
  id: number;
  name: string;
  ip: string;
  folder: string;
}

export interface HostGroup {
  folder: string;
  hosts: PickerHost[];
}

/** Hosts grouped by folder, hosts with no folder first, both by name. */
export function groupHosts(
  hosts: Array<{ id: string; name: string; ip: string; folder?: string }>,
  query: string,
): HostGroup[] {
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, PickerHost[]>();
  for (const host of hosts) {
    const folder = (host.folder ?? "").trim();
    const shown =
      !needle ||
      host.name.toLowerCase().includes(needle) ||
      host.ip.toLowerCase().includes(needle) ||
      folder.toLowerCase().includes(needle);
    if (!shown) continue;
    const list = groups.get(folder) ?? [];
    list.push({ id: Number(host.id), name: host.name, ip: host.ip, folder });
    groups.set(folder, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map(([folder, list]) => ({
      folder,
      hosts: list.sort((a, b) =>
        (a.name || a.ip).localeCompare(b.name || b.ip),
      ),
    }));
}

/** What a set of checkboxes shows for a folder of hosts. */
export function folderState(
  ids: number[],
  picked: ReadonlySet<number>,
): boolean | "indeterminate" {
  const count = ids.filter((id) => picked.has(id)).length;
  if (count === 0) return false;
  return count === ids.length ? true : "indeterminate";
}
