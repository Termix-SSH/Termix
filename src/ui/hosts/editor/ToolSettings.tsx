import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { SectionHeading } from "@/components/form-row";
import {
  ArrowSwitchIcon,
  ContainerIcon,
  DeviceDesktopIcon,
  FileDirectoryIcon,
  GearIcon,
  GlobeIcon,
  KeyIcon,
  PeopleIcon,
  PulseIcon,
  SlidersIcon,
  TerminalIcon,
} from "@/components/icons";
import { CardIconContext } from "@/components/card-icon-context";
import { SectionCard } from "@/components/section-card";
import { TabStrip } from "@/components/tab-strip";
import type { EditorGroup } from "./section-groups";

/** The header icon of a group's cards when a card names none. */
const GROUP_ICONS: Record<string, React.ComponentType> = {
  general: GearIcon,
  login: KeyIcon,
  terminal: TerminalIcon,
  files: FileDirectoryIcon,
  remote: DeviceDesktopIcon,
  docker: ContainerIcon,
  stats: PulseIcon,
  tunnels: ArrowSwitchIcon,
  network: GlobeIcon,
  sharing: PeopleIcon,
};

/**
 * More settings: one button per tool. A button opens that tool's cards in
 * place under the buttons; pressing it again closes them.
 */
export function ToolSettings({
  groups,
  open,
  onOpen,
  initialGroup,
  disabled,
  render,
}: {
  groups: EditorGroup[];
  /** The open group, or "" for none. */
  open: string;
  onOpen: (id: string) => void;
  /** Scrolled into view when the caller opened the editor on it. */
  initialGroup?: string;
  /** View only: the buttons still open, the fields inside can't change. */
  disabled: boolean;
  render: (group: EditorGroup) => React.ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const picked = useRef(false);
  useEffect(() => {
    if (open && open === initialGroup) ref.current?.scrollIntoView();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the group the caller opened scrolls into view
  }, []);
  // The fields open under the buttons, which are often at the bottom edge.
  useEffect(() => {
    if (open && picked.current) ref.current?.scrollIntoView?.();
    picked.current = false;
  }, [open]);
  const shown = groups.filter((group) => render(group) !== null);
  if (shown.length === 0) return null;
  const current = shown.find((group) => group.id === open);
  return (
    <div ref={ref} className="flex flex-col gap-3">
      <SectionHeading title={t("hostEditor.moreSettings")} />
      <TabStrip
        tabs={shown.map((group) => ({
          id: group.id,
          label: t(group.labelKey, { defaultValue: group.label ?? group.id }),
        }))}
        activeTab={current?.id ?? ""}
        onTabChange={(id) => {
          picked.current = id !== open;
          onOpen(id === open ? "" : id);
        }}
      />
      {current && (
        <fieldset
          disabled={disabled}
          className="flex min-w-0 flex-col gap-3"
          data-host-editor-group={current.id}
        >
          {render(current)}
        </fieldset>
      )}
    </div>
  );
}

/** A group's cards: the core rows, then each registered section. */
export function GroupCards({
  group,
  core,
  sections,
}: {
  group: EditorGroup;
  core: React.ReactNode;
  sections: React.ReactNode;
}) {
  const { t } = useTranslation();
  const GroupIcon = GROUP_ICONS[group.id] ?? SlidersIcon;
  return (
    <CardIconContext.Provider value={<GroupIcon />}>
      {core && (
        <SectionCard
          title={t(group.labelKey, {
            defaultValue: group.label ?? group.id,
          })}
        >
          {core}
        </SectionCard>
      )}
      {sections}
    </CardIconContext.Provider>
  );
}
