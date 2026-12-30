import type { PluginApiClient } from "@/app-api";
import { withStepUp } from "@/auth/with-step-up";
import { keyErrorText, keyProblem, keyProblemText } from "@/auth/key-problems";
import { serverMessage } from "@/lib/error-message";
import { createListeners } from "@/lib/listeners";

export type WebAuthnUserVerification = "discouraged" | "preferred" | "required";

export type WebAuthnCredentialSummary = {
  id: string;
  name: string;
  deviceType?: string | null;
  backedUp: boolean;
  transports: string[];
  userVerification: WebAuthnUserVerification;
  createdAt: string;
  lastUsedAt?: string | null;
};

/** app.auth: the shell runs the browser prompt. */
export interface KeySteps {
  webauthn: (
    ceremonyId: string,
    extra?: Record<string, string | number | boolean>,
  ) => Promise<Record<string, unknown>>;
}

let steps: KeySteps | null = null;

export function setKeySteps(next: KeySteps | null): void {
  steps = next;
}

/** Both screens show the same keys, so each hears what the other changed. */
const keyChanges = createListeners();
export const onKeysChanged = keyChanges.subscribe;

/** The person closed the browser prompt, or no key they have fits. */
class PromptClosed extends Error {
  override readonly name = "AbortError";
}

/** The server's reason a step did not count. */
class KeyStepRefused extends Error {}

/** What to tell the person, or null when they closed the prompt themselves. */
export function keyStepErrorText(
  error: unknown,
  t: (key: string) => string,
  fallback: string,
): string | null {
  const reason = serverMessage(error);
  if (reason) return reason;
  const problem = keyProblem();
  if (problem) return keyProblemText(problem, t);
  if (error instanceof PromptClosed) {
    return error.message ? t(error.message) : null;
  }
  if (error instanceof KeyStepRefused) return error.message;
  return keyErrorText(error, t) ?? fallback;
}

async function runStep(
  ceremonyId: string,
  extra: Record<string, string | number | boolean> = {},
  /** Said when no key answered; left out where closing says enough. */
  noAnswer = "auth.keyProblem.noAnswer",
): Promise<void> {
  if (!steps) throw new Error("This Termix version can't run key steps");
  const result = await steps.webauthn(ceremonyId, extra);
  if (result.closed === true) throw new PromptClosed(noAnswer);
  if (result.ok !== true) {
    throw new KeyStepRefused(
      typeof result.error === "string" ? result.error : "The key step failed",
    );
  }
}

export function createWebAuthnApi(api: PluginApiClient) {
  return {
    async list(): Promise<WebAuthnCredentialSummary[]> {
      const { data } = await api.get<{
        credentials?: WebAuthnCredentialSummary[];
      }>("credentials");
      return data.credentials ?? [];
    },

    async register(
      name: string,
      userVerification: WebAuthnUserVerification,
      /** Also turn on the step after the password. */
      askAfterPassword = false,
    ): Promise<void> {
      // While the step is on, another key needs a tap of one that is there.
      if ((await this.factorStatus()).enabled) await runStep("another-key");
      await withStepUp(() =>
        runStep(
          "register",
          {
            name,
            userVerification,
            ...(askAfterPassword ? { askAfterPassword } : {}),
          },
          "",
        ),
      );
      keyChanges.emit();
    },

    async remove(id: string): Promise<void> {
      // While the security key step is on, removing a key needs a tap.
      if ((await this.factorStatus()).enabled) {
        await runStep("remove-key", { credentialId: id });
      } else {
        await api.delete(`credentials/${encodeURIComponent(id)}`);
      }
      keyChanges.emit();
    },

    async factorStatus(): Promise<{ enabled: boolean; keys: number }> {
      const { data } = await api.get<{ enabled: boolean; keys: number }>(
        "second-factor",
      );
      return data;
    },

    setFactor(enabled: boolean): Promise<void> {
      return runStep(enabled ? "enable-factor" : "disable-factor");
    },
  };
}
