import { useState } from "react";
import { useTranslation } from "react-i18next";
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
  SearchIcon,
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
const FOLDER_ICON_MAP: Record<string, Icon> = {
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
  memory: CpuIcon,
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

export function HexColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) {
  const safe = isValidHex(value) ? value : DEFAULT_FOLDER_COLOR;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={safe}
          onChange={(e) => onChange(e.target.value)}
          className="h-control w-action-row shrink-0 cursor-pointer rounded-none border border-line bg-transparent p-0"
        />
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={DEFAULT_FOLDER_COLOR}
          className="font-mono"
          maxLength={7}
        />
      </div>
      <div className="flex flex-wrap gap-1">
        {SUGGESTED_FOLDER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange(c)}
            className={`size-6 rounded-none border ${
              value.toLowerCase() === c.toLowerCase()
                ? "ring-2 ring-offset-1 ring-offset-background ring-focus"
                : "opacity-80 hover:opacity-100"
            }`}
            style={{ backgroundColor: c }}
          />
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
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const filtered = query.trim()
    ? FOLDER_ICON_IDS.filter((id) =>
        id.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : FOLDER_ICON_IDS;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 px-2 h-control bg-content border border-line rounded-none">
        <SearchIcon className="size-3 text-fg-dim shrink-0" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("hosts.iconSearchPlaceholder")}
          className="flex-1 text-small bg-transparent outline-none placeholder:text-fg-dim text-fg min-w-0"
        />
      </div>
      <div className="grid grid-cols-8 gap-1 max-h-form-label overflow-y-auto pr-1">
        {filtered.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            title={id}
            className={`flex items-center justify-center h-control border ${
              value === id
                ? "border-accent bg-selected"
                : "border-line text-fg-dim hover:text-fg hover:border-line"
            }`}
          >
            <FolderIconEl
              icon={id}
              className="size-4"
              style={value === id ? { color } : undefined}
            />
          </button>
        ))}
      </div>
    </div>
  );
}
