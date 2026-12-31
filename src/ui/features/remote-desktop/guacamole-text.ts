import Guacamole from "guacamole-common-js";

// Guacamole's own StringWriter and StringReader break characters like emoji.

/** Sends text as UTF-8 and ends the stream. */
export function writeText(stream: Guacamole.OutputStream, text: string): void {
  const writer = new Guacamole.ArrayBufferWriter(stream);
  writer.sendData(new TextEncoder().encode(text));
  writer.sendEnd();
}

/** Reads a whole text stream. onChunk runs after each part. */
export function readText(
  stream: Guacamole.InputStream,
  done: (text: string) => void,
  onChunk?: () => void,
): void {
  const reader = new Guacamole.ArrayBufferReader(stream);
  const decoder = new TextDecoder();
  let text = "";
  reader.ondata = (data) => {
    text += decoder.decode(data, { stream: true });
    onChunk?.();
  };
  reader.onend = () => done(text + decoder.decode());
}
