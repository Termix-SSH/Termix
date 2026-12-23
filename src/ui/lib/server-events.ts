export interface ServerSentEvent {
  event: string;
  data: string;
}

/** Splits a text/event-stream body into events. Returns what is left over. */
export function parseServerSentEvents(
  buffer: string,
  onEvent: (event: ServerSentEvent) => void,
): string {
  const blocks = buffer.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (data.length > 0) onEvent({ event, data: data.join("\n") });
  }
  return rest;
}

/** Reads an event stream until it ends. Throws when it never opened. */
export async function readServerEvents(
  response: Response,
  signal: AbortSignal,
  onEvent: (event: ServerSentEvent) => void,
  onOpen?: () => void,
): Promise<void> {
  if (!response.ok || !response.body) throw new Error("stream failed");
  onOpen?.();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (!signal.aborted) {
    const { value, done } = await reader.read();
    if (done || signal.aborted) return;
    buffer = parseServerSentEvents(
      buffer + decoder.decode(value, { stream: true }),
      onEvent,
    );
  }
}
