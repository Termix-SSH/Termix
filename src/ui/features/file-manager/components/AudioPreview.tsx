import React from "react";
import AudioPlayer from "react-h5-audio-player";
import "react-h5-audio-player/lib/styles.css";
import { UnmuteIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/app-api";
import { formatPreviewSize } from "../file-manager-utils";

import { kit } from "@/components/kit-looks";
interface FileItem {
  name: string;
  size?: number;
}

interface AudioPreviewProps {
  file: FileItem;
  content: string;
  color: string;
  onMediaDimensionsChange?: (dimensions: {
    width: number;
    height: number;
  }) => void;
}

function getAudioMimeType(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() || "";

  switch (ext) {
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    case "flac":
      return "audio/flac";
    case "ogg":
      return "audio/ogg";
    case "aac":
      return "audio/aac";
    case "m4a":
      return "audio/mp4";
    default:
      return "audio/mpeg";
  }
}

export function AudioPreview({
  file,
  content,
  color,
  onMediaDimensionsChange,
}: AudioPreviewProps) {
  const { t } = useTranslation();
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const audioUrl = `data:${getAudioMimeType(file.name)};base64,${content}`;

  return (
    <div className="p-6 flex items-center justify-center h-full">
      <div className="w-full max-w-dialog">
        <div className="space-y-4">
          <div className="flex justify-center">
            <div
              className={cn(
                `w-form-label h-form-label flex items-center justify-center ${kit.hoverFill}`,
                color,
              )}
            >
              <UnmuteIcon className="size-preview-icon text-fg-dim" />
            </div>
          </div>

          <div className="text-center">
            <h3 className="font-strong text-fg text-large mb-1">
              {file.name.replace(/\.[^/.]+$/, "")}
            </h3>
            <p className="flex justify-center gap-3 text-normal text-fg-dim">
              <span>{ext.toUpperCase()}</span>
              <span>{formatPreviewSize(file.size, t)}</span>
            </p>
          </div>

          <div className="overflow-hidden">
            <AudioPlayer
              src={audioUrl}
              onLoadedMetaData={() => {
                onMediaDimensionsChange?.({
                  width: 600,
                  height: 400,
                });
              }}
              showJumpControls={false}
              showSkipControls={false}
              showDownloadProgress={true}
              customAdditionalControls={[]}
              customVolumeControls={[]}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
