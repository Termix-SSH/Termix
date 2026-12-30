import Guacamole from "guacamole-common-js";
import { rdpGraphicsPlayer, type GraphicsHealth } from "./rdp-graphics";
import {
  RUSTDESK_REFRESH_ARGUMENT,
  rustdeskVideoPlayer,
} from "./rustdesk-video";
import { sendArgument } from "./guacamole-argument.ts";

interface VideoStreamOptions {
  client: Guacamole.Client;
  isCurrent: () => boolean;
  /** Holds the player in use, so it can be closed. */
  player: { current: { close(): void } | null };
  /** A picture was drawn by the RDP graphics pipeline. */
  onFrame: () => void;
  onUnsupported: () => void;
}

/** Plays the video streams a session sends: RDP graphics or RustDesk. */
export function playVideoStreams({
  client,
  isCurrent,
  player,
  onFrame,
  onUnsupported,
}: VideoStreamOptions): void {
  const health: GraphicsHealth = { failures: [] };
  client.onvideo = (stream, layer, mimetype) => {
    if (!isCurrent()) return null;
    player.current?.close();
    const graphics = rdpGraphicsPlayer(
      stream,
      layer,
      mimetype,
      health,
      onFrame,
    );
    if (graphics) return (player.current = graphics);
    const video = rustdeskVideoPlayer(stream, layer, mimetype, {
      onUnsupported: () => {
        if (isCurrent()) onUnsupported();
      },
      onRefresh: () => {
        if (isCurrent()) sendArgument(client, RUSTDESK_REFRESH_ARGUMENT, "1");
      },
    });
    player.current = video;
    return video;
  };
}
