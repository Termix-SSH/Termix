import { useState } from "react";
import { readLocal, readLocalJson, saveLocal } from "@/lib/local-storage";

const listOf = (value: string | null) =>
  new Set((value ?? "").split(",").filter(Boolean));

function savedFields(): string[] {
  const saved = readLocalJson("termix.hosts.fields");
  return Array.isArray(saved) ? saved : [];
}

/** How the Hosts table is laid out, kept between visits. */
export function useViewSettings() {
  const [group, setGroup] = useState(
    () => readLocal("termix.hosts.group") === "1",
  );
  const [hidden, setHidden] = useState(() =>
    listOf(readLocal("termix.hosts.hidden")),
  );
  // Custom field columns are picked one by one and start off.
  const [fields, setFields] = useState(savedFields);
  // Off until asked for, unlike the other columns.
  const [showOnline, setShowOnline] = useState(
    () => readLocal("termix.hosts.online") === "1",
  );

  return {
    group,
    setGroup: (on: boolean) => {
      setGroup(on);
      saveLocal("termix.hosts.group", on ? "1" : "0");
    },
    hidden,
    showColumn: (id: string, on: boolean) => {
      const next = new Set(hidden);
      if (on) next.delete(id);
      else next.add(id);
      setHidden(next);
      saveLocal("termix.hosts.hidden", [...next].join(","));
    },
    fields,
    showField: (key: string, on: boolean) => {
      const next = fields.filter((item) => item !== key);
      if (on) next.push(key);
      setFields(next);
      saveLocal("termix.hosts.fields", JSON.stringify(next));
    },
    showOnline,
    setShowOnline: (on: boolean) => {
      setShowOnline(on);
      saveLocal("termix.hosts.online", on ? "1" : "0");
    },
  };
}

export type ViewSettings = ReturnType<typeof useViewSettings>;
