import { requestStepUp } from "./step-up";

/** Sends, and asks for the second factor once when the server wants it. */
export async function withStepUp<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (codeOf(error) !== "STEP_UP_REQUIRED" || !(await requestStepUp())) {
      throw error;
    }
    return send();
  }
}

function codeOf(error: unknown): unknown {
  const fault = error as
    { code?: unknown; response?: { data?: { code?: unknown } } } | undefined;
  return fault?.response?.data?.code ?? fault?.code;
}
