/**
 * Reading a fetch response with a size limit. A remote server picks how much
 * it sends, so a body read whole could fill the server's memory.
 */

export class ResponseTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Response exceeds ${maxBytes} bytes`);
  }
}

export async function readBodyLimited(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new ResponseTooLargeError(maxBytes);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ResponseTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

export async function readTextLimited(
  response: Response,
  maxBytes: number,
): Promise<string> {
  return (await readBodyLimited(response, maxBytes)).toString("utf8");
}

const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/**
 * The same response with a body that fails once it passes `maxBytes`, so
 * text() and json() on it stay bounded.
 */
export function limitResponse(response: Response, maxBytes: number): Response {
  if (
    !response.body ||
    response.body.locked ||
    NULL_BODY_STATUSES.has(response.status)
  ) {
    return response;
  }
  let total = 0;
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes)
          controller.error(new ResponseTooLargeError(maxBytes));
        else controller.enqueue(chunk);
      },
    }),
  );
  const limited = new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  Object.defineProperty(limited, "url", { value: response.url });
  return limited;
}
