import Guacamole from "guacamole-common-js";

/**
 * Plays a sound stream. What arrives while the browser holds sound back is
 * dropped: the library would keep it and play it all at once on the first click.
 */
export function playAudio(stream: Guacamole.InputStream, mimetype: string) {
  const player = Guacamole.AudioPlayer.getInstance(stream, mimetype);
  const feed = stream.onblob;
  if (player && feed) {
    stream.onblob = (data) => {
      const context = Guacamole.AudioContextFactory.getAudioContext();
      if (context?.state === "running") feed(data);
    };
  }
  return player;
}

/** Resume Guacamole's shared audio context within a browser user gesture. */
export function bindAudioUnlock(
  element: HTMLElement,
  getContext: () => AudioContext | null,
): () => void {
  const unlock = () => {
    const context = getContext();
    // Safari also has "interrupted", after a call for example.
    if (context && context.state !== "running" && context.state !== "closed") {
      // A denied attempt must not interfere with remote keyboard/pointer input.
      void context.resume().catch(() => {});
    }
  };
  element.addEventListener("pointerup", unlock, true);
  element.addEventListener("keydown", unlock, true);
  return () => {
    element.removeEventListener("pointerup", unlock, true);
    element.removeEventListener("keydown", unlock, true);
  };
}
