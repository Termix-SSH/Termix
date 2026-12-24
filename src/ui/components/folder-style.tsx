import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SearchBox } from "@/components/search-box";
import {
  BeakerIcon,
  BookmarkIcon,
  BriefcaseIcon,
  BroadcastIcon,
  BugIcon,
  CloudIcon,
  CodeIcon,
  ContainerIcon,
  CpuIcon,
  DashIcon,
  DatabaseIcon,
  DeviceDesktopIcon,
  DeviceMobileIcon,
  FileDirectoryIcon,
  FileDirectoryOpenFillIcon,
  FlagIcon,
  FlameIcon,
  GearIcon,
  GitBranchIcon,
  GlobeIcon,
  HomeIcon,
  KeyIcon,
  LockIcon,
  MailIcon,
  MeterIcon,
  OrganizationIcon,
  PackageIcon,
  PeopleIcon,
  PersonIcon,
  PulseIcon,
  RocketIcon,
  ServerIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SparkleIcon,
  StackIcon,
  StarIcon,
  TagIcon,
  TerminalIcon,
  ToolsIcon,
  ZapIcon,
  type Icon,
} from "@/components/icons";
import { Input } from "@/components/input";
import {
  DEFAULT_FOLDER_COLOR,
  SUGGESTED_FOLDER_COLORS,
} from "@/theme/picker-colors";

export { DEFAULT_FOLDER_COLOR };

// Saved folders keep their icon names from older versions, so every old name
// still has an icon even where two names now share one.
export const FOLDER_ICON_MAP: Record<string, Icon> = {
  folder: FileDirectoryIcon,
  "folder-open": FileDirectoryOpenFillIcon,
  "folder-git": FileDirectoryIcon,
  server: ServerIcon,
  "server-cog": ServerIcon,
  cloud: CloudIcon,
  "cloud-cog": CloudIcon,
  database: DatabaseIcon,
  "hard-drive": DatabaseIcon,
  box: PackageIcon,
  boxes: StackIcon,
  container: ContainerIcon,
  network: GlobeIcon,
  router: BroadcastIcon,
  wifi: BroadcastIcon,
  globe: GlobeIcon,
  "globe-2": GlobeIcon,
  terminal: TerminalIcon,
  cpu: CpuIcon,
  memory: MeterIcon,
  shield: ShieldIcon,
  "shield-check": ShieldCheckIcon,
  lock: LockIcon,
  key: KeyIcon,
  rocket: RocketIcon,
  flask: BeakerIcon,
  wrench: ToolsIcon,
  hammer: ToolsIcon,
  gauge: MeterIcon,
  activity: PulseIcon,
  layers: StackIcon,
  building: OrganizationIcon,
  "building-2": OrganizationIcon,
  home: HomeIcon,
  briefcase: BriefcaseIcon,
  code: CodeIcon,
  "git-branch": GitBranchIcon,
  bug: BugIcon,
  settings: GearIcon,
  cog: GearIcon,
  star: StarIcon,
  flag: FlagIcon,
  bookmark: BookmarkIcon,
  tag: TagIcon,
  users: PeopleIcon,
  user: PersonIcon,
  zap: ZapIcon,
  flame: FlameIcon,
  leaf: SparkleIcon,
  mail: MailIcon,
  monitor: DeviceDesktopIcon,
  smartphone: DeviceMobileIcon,
};

// The picker shows each icon once, under its first name.
const FOLDER_ICON_IDS = Object.keys(FOLDER_ICON_MAP).filter(
  (id, i, ids) =>
    ids.findIndex((other) => FOLDER_ICON_MAP[other] === FOLDER_ICON_MAP[id]) ===
    i,
);

export const DEFAULT_FOLDER_ICON = "folder";
export function FolderIconEl({
  icon,
  className,
  style,
}: {
  icon?: string | null;
  className?: string;
  style?: React.CSSProperties;
}) {
  const Shape = FOLDER_ICON_MAP[icon ?? ""] ?? FileDirectoryIcon;
  return <Shape className={className} fill={style?.color ?? "currentColor"} />;
}

const HEX_RE = /^#([0-9a-fA-F]{6})$/;

function isValidHex(value: string): boolean {
  return HEX_RE.test(value.trim());
}

/** The accent color right now, for the color input when no color is set. */
function accentHex(): string {
  if (typeof document === "undefined") return DEFAULT_FOLDER_COLOR;
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue("--color-accent")
    .trim();
  return isValidHex(value) ? value : DEFAULT_FOLDER_COLOR;
}

/** An empty value means the accent color, which follows the theme. */
export function HexColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) {
  const { t } = useTranslation();
  const safe = isValidHex(value) ? value : accentHex();
  const swatch = (picked: boolean) =>
    `size-6 rounded-control border ${
      picked
        ? "ring-2 ring-offset-1 ring-offset-background ring-focus"
        : "opacity-80 hover:opacity-100"
    }`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={safe}
          aria-label={t("hosts.folderColor")}
          onChange={(e) => onChange(e.target.value)}
          className="h-control w-action-row shrink-0 cursor-pointer rounded-control border border-line bg-transparent p-0"
        />
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t("hosts.folderAccentColor")}
          aria-label={t("hosts.folderColor")}
          className="font-mono"
          maxLength={7}
        />
      </div>
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => onChange("")}
          aria-pressed={!value}
          aria-label={t("hosts.folderAccentColor")}
          title={t("hosts.folderAccentColor")}
          className={`${swatch(!value)} bg-accent`}
        />
        {SUGGESTED_FOLDER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange(c)}
            aria-label={c}
            aria-pressed={value.toLowerCase() === c.toLowerCase()}
            className={swatch(value.toLowerCase() === c.toLowerCase())}
            style={{ backgroundColor: c }}
          />
        ))}
      </div>
    </div>
  );
}

/** A search box over a grid of icons. `none` adds a first "no icon" choice. */
export function IconGridPicker({
  ids,
  value,
  onChange,
  render,
  none,
}: {
  ids: readonly string[];
  value: string;
  onChange: (icon: string) => void;
  render: (id: string, picked: boolean) => React.ReactNode;
  none?: string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? ids.filter((id) => id.toLowerCase().includes(needle))
    : ids;
  const cell = (picked: boolean) =>
    `flex items-center justify-center h-control rounded-control border ${
      picked
        ? "border-accent bg-selected"
        : "border-line text-fg-dim hover:text-fg"
    }`;

  return (
    <div className="flex flex-col gap-2">
      <SearchBox
        value={query}
        onChange={setQuery}
        placeholder={t("hosts.iconSearchPlaceholder")}
      />
      <div className="grid grid-cols-8 gap-1 max-h-form-label overflow-y-auto pe-1">
        {none && !needle && (
          <button
            type="button"
            onClick={() => onChange("")}
            title={none}
            aria-label={none}
            aria-pressed={!value}
            className={cell(!value)}
          >
            <DashIcon className="size-4" />
          </button>
        )}
        {filtered.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            title={id}
            aria-label={id}
            aria-pressed={value === id}
            className={cell(value === id)}
          >
            {render(id, value === id)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function IconPicker({
  value,
  color,
  onChange,
}: {
  value: string;
  color?: string;
  onChange: (icon: string) => void;
}) {
  return (
    <IconGridPicker
      ids={FOLDER_ICON_IDS}
      value={value}
      onChange={onChange}
      render={(id, picked) => (
        <FolderIconEl
          icon={id}
          className="size-4"
          style={picked ? { color } : undefined}
        />
      )}
    />
  );
}
