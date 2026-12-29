import type { Ref } from "react";
import { useTranslation } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { DeviceCameraVideoIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { Pane } from "@/components/pane";
import type { PlayerProblem } from "./use-playback";

/** Where the recording is drawn, or why it isn't. */
export function RecordingScreen({
  roomRef,
  background,
  loading,
  seeking,
  problem,
}: {
  roomRef: Ref<HTMLDivElement>;
  /** A terminal has its theme's color behind it. */
  background: string | undefined;
  loading: boolean;
  seeking: boolean;
  problem: PlayerProblem | null;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="relative flex min-h-0 flex-1 items-center justify-center overflow-clip"
      style={background ? { background } : undefined}
      data-slot="recording-screen"
      data-check-bg="skip"
      data-seeking={seeking || undefined}
    >
      <div ref={roomRef} dir="ltr" className={problem ? "hidden" : undefined} />
      {loading && !problem && (
        <div className="absolute inset-0 flex">
          <LoadingState />
        </div>
      )}
      {problem && (
        <Pane className="absolute inset-0 flex">
          <EmptyState
            icon={DeviceCameraVideoIcon}
            title={t(
              problem === "unsupported"
                ? "player.unsupported"
                : "player.failed",
            )}
          />
        </Pane>
      )}
    </div>
  );
}
