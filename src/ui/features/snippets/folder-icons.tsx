import type { CSSProperties } from "react";
import {
  CloudIcon,
  CopyIcon,
  CpuIcon,
  DatabaseIcon,
  FileDirectoryIcon,
  GearIcon,
  GlobeIcon,
  LinkIcon,
  PackageIcon,
  ServerIcon,
  type Icon,
} from "@/components/icons";
import type { FolderIconId } from "./types";

const ICONS: Record<FolderIconId, Icon> = {
  folder: FileDirectoryIcon,
  server: ServerIcon,
  cloud: CloudIcon,
  database: DatabaseIcon,
  box: PackageIcon,
  network: LinkIcon,
  copy: CopyIcon,
  settings: GearIcon,
  cpu: CpuIcon,
  globe: GlobeIcon,
};

export function FolderIcon({
  icon,
  className,
  style,
}: {
  icon: string | null | undefined;
  className?: string;
  style?: CSSProperties;
}) {
  const Glyph = ICONS[(icon ?? "folder") as FolderIconId] ?? FileDirectoryIcon;
  return (
    <span className="inline-flex" style={style}>
      <Glyph className={className} />
    </span>
  );
}
