import { useState } from "react";
import { ApiError } from "@/api/client";
import type { Proof } from "@/api/login-change-api";
import { requestStepUp } from "@/auth/StepUpPrompt";

const codeOf = (error: unknown) =>
  error instanceof ApiError ? error.code : undefined;

/**
 * Sends something the server only does after a fresh check. The password
 * field shows once it asks, and the second factor is asked for by itself.
 */
export function useFreshCheck() {
  const [password, setPassword] = useState("");
  const [asked, setAsked] = useState<string | null>(null);

  /** Null when it waits for the password. Other faults are thrown. */
  async function send<T>(work: (proof: Proof) => Promise<T>) {
    const proof: Proof = password ? { currentPassword: password } : {};
    const attempt = async () => {
      try {
        const result = await work(proof);
        setPassword("");
        setAsked(null);
        return result;
      } catch (error) {
        const code = codeOf(error);
        if (code !== "PASSWORD_REQUIRED" && code !== "WRONG_PASSWORD") {
          throw error;
        }
        setAsked(code);
        return null;
      }
    };
    try {
      return await attempt();
    } catch (error) {
      if (codeOf(error) !== "STEP_UP_REQUIRED" || !(await requestStepUp())) {
        throw error;
      }
      return attempt();
    }
  }

  return { password, setPassword, asked, send };
}
