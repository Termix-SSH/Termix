import { authApi } from "@/api/client";

/** Thrown when the key is set through the environment, not kept by Termix. */
export class ExternalKeyError extends Error {}

async function rotate<T>(path: string): Promise<T> {
  try {
    return (await authApi.post(path)).data;
  } catch (error) {
    const code = (error as { response?: { data?: { code?: string } } }).response
      ?.data?.code;
    if (code === "EXTERNAL_SECRET") throw new ExternalKeyError(path);
    throw error;
  }
}

/** A new sign-in secret. Every session ends, this one too. */
export const rotateSignInKey = () =>
  rotate<{ sessionsEnded: number }>("/encryption/regenerate-jwt");

/** A new encryption key. Everything saved moves to it, nobody signs out. */
export const rotateEncryptionKey = () =>
  rotate<{ resealedValues: number; failedValues: number }>(
    "/encryption/rotate-key",
  );
