import {
  CodeSquareIcon,
  DeviceCameraVideoIcon,
  FileIcon,
  NoteIcon,
  PackageIcon,
  PlayIcon,
} from "@/components/icons";
import { resolveFilePreviewKind } from "../file-preview-preload";

export function getFileType(filename: string) {
  const type = resolveFilePreviewKind(filename);
  const icons = {
    code: CodeSquareIcon,
    video: DeviceCameraVideoIcon,
    audio: PlayIcon,
    archive: PackageIcon,
    markdown: NoteIcon,
    pdf: FileIcon,
    image: FileIcon,
    text: NoteIcon,
    unknown: FileIcon,
  };
  const Icon = icons[type];
  return { type, icon: <Icon className="size-icon" />, color: "text-fg-dim" };
}
