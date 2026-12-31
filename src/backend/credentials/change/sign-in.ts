/**
 * Signs in with exactly one login and nothing else to fall back on, so the
 * answer says whether that login works and not whether some login does.
 */
import { randomBytes } from "node:crypto";
import { Client } from "ssh2";
import {
  connectHost,
  SshConnectError,
} from "../../hosts/connect/connect-host.js";
import { runExec, type ExecClient } from "../../hosts/connect/run-exec.js";
import {
  classifyTestError,
  type TestFailure,
} from "../../hosts/connect/test-connection.js";
import type {
  MutableConnectConfig,
  SshConnectHost,
} from "../../hosts/connect/types.js";
import type { Login } from "./types.js";

/**
 * - refused: the server said no to this login.
 * - second-step: it was right, but the server wants more, like a code.
 * - must-change: it was right, but a new password has to be set first.
 * - open: the server lets anyone in, so no login can be tested.
 * - no-shell: signed in, but no command ran.
 * The rest means the host was not reached and says nothing about the login.
 */
export type SignInFailure =
  | "refused"
  | "second-step"
  | "must-change"
  | "open"
  | "no-shell"
  | Exclude<TestFailure, "auth" | "refused">;

export type SignIn =
  | { ok: true; client: Client; close: () => void }
  | { ok: false; reason: SignInFailure };

const SIGN_IN_TIMEOUT_MS = 25_000;
/** Windows makes the profile at an account's first login, which is slow. */
const FIRST_COMMAND_TIMEOUT_MS = 60_000;
const PASSWORD_PROMPT = /password/i;
const NEW_PASSWORD_PROMPT = /new|current|again|retype|chang|expired/i;

/** The server answered and does not take the login. */
export function saysNo(reason: SignInFailure): boolean {
  return (
    reason === "refused" ||
    reason === "second-step" ||
    reason === "must-change" ||
    reason === "no-shell"
  );
}

export async function signIn(
  host: SshConnectHost,
  login: Login,
  userId: string,
): Promise<SignIn> {
  const seen = { secondStep: false, mustChange: false, open: false };
  const client = new Client();
  const usesKey = login.kind === "key";
  // Some servers want a key and then the password. Only then is it sent.
  const password = login.password ?? undefined;
  const prompts = !!host.forceKeyboardInteractive;

  let step = 0;
  const authHandler = (
    left: string[] | null,
    partial: boolean | null,
  ): string | false => {
    step += 1;
    // Asking with no login first tells what the server takes, and shows a
    // server that lets everyone in. It does not count as a wrong login.
    if (step === 1) return "none";
    const has = (method: string) => !left || left.includes(method);
    const passwordStep = () =>
      has("password") && !prompts
        ? "password"
        : has("keyboard-interactive")
          ? "keyboard-interactive"
          : false;
    if (step === 2) return usesKey ? "publickey" : passwordStep();
    if (!partial) return false;
    if (step === 3 && usesKey && password) {
      const next = passwordStep();
      if (next) return next;
    }
    seen.secondStep = true;
    return false;
  };

  client.on("change password", () => {
    seen.mustChange = true;
    client.end();
  });

  const target: SshConnectHost = {
    ...host,
    authType: usesKey ? "key" : "password",
    credentialId: null,
    certPublicKey: null,
    key: usesKey ? login.key : null,
    keyPassword: usesKey ? login.keyPassword : null,
    password: usesKey ? null : login.password,
  };
  let answered = false;
  try {
    const connection = await connectHost(target, {
      userId,
      purpose: "change-login",
      profile: "background",
      timeoutMs: SIGN_IN_TIMEOUT_MS,
      client,
      overrides: {
        authHandler,
        ...(password && !prompts ? { password } : {}),
      } as Partial<MutableConnectConfig>,
      keyboardInteractive: (_name, _text, _lang, asked, finish) => {
        if (asked.length === 0) return finish([]);
        const prompt = asked[0].prompt;
        if (NEW_PASSWORD_PROMPT.test(prompt)) {
          seen.mustChange = true;
        } else if (
          asked.length === 1 &&
          !answered &&
          password &&
          PASSWORD_PROMPT.test(prompt)
        ) {
          answered = true;
          return finish([password]);
        } else if (!PASSWORD_PROMPT.test(prompt)) {
          seen.secondStep = true;
        }
        finish(asked.map(() => ""));
        // A second question after the right password must not go on for long.
        client.end();
      },
    });
    // The first request was "none", so nobody checked the login.
    if (step === 1) {
      connection.dispose();
      return { ok: false, reason: "open" };
    }
    const shell = await runsCommands(client);
    if (shell !== "yes") {
      connection.dispose();
      return { ok: false, reason: shell };
    }
    return { ok: true, client, close: connection.dispose };
  } catch (error) {
    client.destroy();
    if (seen.mustChange) return { ok: false, reason: "must-change" };
    if (seen.secondStep) return { ok: false, reason: "second-step" };
    // Termix itself refused, like a policy that needs a check first.
    if (error instanceof SshConnectError && error.code !== "failed") {
      return { ok: false, reason: "other" };
    }
    const reason = classifyTestError(error);
    if (reason === "auth") return { ok: false, reason: "refused" };
    // Here "refused" is a port nobody listens on, which says nothing.
    return { ok: false, reason: reason === "refused" ? "unreachable" : reason };
  }
}

/** A login with an expired password signs in and then runs nothing. */
async function runsCommands(
  client: Client,
): Promise<"yes" | "must-change" | "no-shell"> {
  const mark = `termix-${randomBytes(8).toString("hex")}`;
  try {
    const { stdout, stderr } = await runExec(
      client as unknown as ExecClient,
      `echo ${mark}`,
      { timeoutMs: FIRST_COMMAND_TIMEOUT_MS },
    );
    if (stdout.includes(mark)) return "yes";
    return /password.*(change|expired)|change your password/i.test(
      `${stdout}\n${stderr}`,
    )
      ? "must-change"
      : "no-shell";
  } catch {
    return "no-shell";
  }
}
