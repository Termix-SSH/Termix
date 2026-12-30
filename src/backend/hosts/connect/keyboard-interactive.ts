/**
 * One classifier for keyboard-interactive rounds, shared by every transport.
 *
 * It only decides what a round is. Answering is up to the transport: the
 * terminal asks over its socket, the file manager parks the connection, and
 * background work fills in the stored password and nothing else.
 */

import { listKeyboardInteractiveInterceptors } from "./auth-provider-registry.js";
import type {
  KeyboardInteractiveDecision,
  KeyboardInteractiveInterceptor,
  KeyboardInteractivePrompt,
  SshConnectHost,
  SshPromptChannel,
} from "./types.js";

const PASSWORD_PATTERN = /password/i;

// An expired password: the server asks for the next one, and says so in the
// same login. The saved password is no answer to that.
const NEXT_PASSWORD_PATTERN =
  /\bnew\s+(\w+\s+)?password|\bre-?(type|enter)\b|\bagain\b/i;

// FortiToken asks for a code OR the word "push", so it needs a text field and
// must not be treated as a confirm-only push. Checked before the push pattern
// because its text also says "push notification".
const FORTI_TOKEN_PATTERN = /type\s+['"]?push['"]?/i;

// JumpCloud Protect / DUO: a menu choice answered with a number, then an
// empty-answerable confirm. Checked before TOTP because "...or [2] TOTP:"
// would match that pattern. The menu needs a text field, so it is not a push.
const PUSH_MENU_PATTERN = /choose.*push.*totp/i;

const PUSH_PROMPT_PATTERN =
  /press enter.*(push|send)|push notification|authentication by phone/i;

const TOTP_PATTERN =
  /verification code|verification_code|token|otp|2fa|authenticator|google.*auth/i;

/** The start of a prompt. The server picks its length, the patterns don't. */
function promptText(prompt: KeyboardInteractivePrompt): string {
  return prompt.prompt.slice(0, 500);
}

/** Whether the saved password answers this prompt. */
function takesSavedPassword(prompt: KeyboardInteractivePrompt): boolean {
  const text = promptText(prompt);
  return PASSWORD_PATTERN.test(text) && !NEXT_PASSWORD_PATTERN.test(text);
}

interface KeyboardInteractiveRound {
  name: string;
  instructions: string;
  prompts: KeyboardInteractivePrompt[];
}

/** Stored password for every prompt it answers, empty for the rest. */
function autoResponses(
  prompts: KeyboardInteractivePrompt[],
  password: string | null | undefined,
): string[] {
  return prompts.map((p) =>
    password && takesSavedPassword(p) ? password : "",
  );
}

/**
 * The questions of a round a person has to answer, in the server's order: the
 * one the round was recognized by, and all no saved password fits.
 */
export function questionsToAsk(
  prompts: KeyboardInteractivePrompt[],
  recognized: number,
  password: string | null | undefined,
): number[] {
  return [...prompts.keys()].filter(
    (index) =>
      index === recognized || !(password && takesSavedPassword(prompts[index])),
  );
}

/** The person's answers by question, the saved password for the rest. */
export function responsesWithAnswers(
  prompts: KeyboardInteractivePrompt[],
  answers: ReadonlyMap<number, string>,
  password: string | null | undefined,
): string[] {
  const saved = autoResponses(prompts, password);
  return prompts.map((_, index) => answers.get(index) ?? saved[index]);
}

type MaybePromise<T> = T | Promise<T>;

/** A handler in a plugin process gets this long to answer, then counts as no. */
const REMOTE_ANSWER_MS = 5000;

function isPromise<T>(value: MaybePromise<T>): value is Promise<T> {
  return !!value && typeof (value as Promise<T>).then === "function";
}

function bounded<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), REMOTE_ANSWER_MS);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

function shouldAutoAnswerPasswords(
  host: SshConnectHost,
  syncOnly: boolean,
): MaybePromise<boolean> {
  const pending: Promise<boolean>[] = [];
  for (const interceptor of listKeyboardInteractiveInterceptors()) {
    if (!interceptor.autoAnswerPasswords) continue;
    if (syncOnly && interceptor.remote) continue;
    const answer = interceptor.autoAnswerPasswords(host);
    if (isPromise(answer)) pending.push(bounded(answer, false));
    else if (answer === true) return true;
  }
  if (pending.length === 0) return false;
  return Promise.all(pending).then((answers) => answers.includes(true));
}

function builtinDecision(
  round: KeyboardInteractiveRound,
  host: SshConnectHost,
  syncOnly: boolean,
): MaybePromise<KeyboardInteractiveDecision> {
  const { prompts } = round;
  const texts = prompts.map(promptText);
  const isFortiToken = texts.some((p) => FORTI_TOKEN_PATTERN.test(p));
  const isPushFlow =
    !isFortiToken &&
    texts.some((p) => PUSH_MENU_PATTERN.test(p) || PUSH_PROMPT_PATTERN.test(p));

  if (!isPushFlow) {
    const totpIndex = prompts.findIndex((p) =>
      TOTP_PATTERN.test(promptText(p)),
    );
    if (totpIndex !== -1) return { kind: "totp", promptIndex: totpIndex };
  }

  const auto = shouldAutoAnswerPasswords(host, syncOnly);
  return isPromise(auto)
    ? auto.then((yes) => passwordDecision(prompts, host, yes))
    : passwordDecision(prompts, host, auto);
}

function passwordDecision(
  prompts: KeyboardInteractivePrompt[],
  host: SshConnectHost,
  autoAnswer: boolean,
): KeyboardInteractiveDecision {
  if (autoAnswer) {
    return { kind: "auto", responses: autoResponses(prompts, host.password) };
  }

  const hasStoredPassword = !!host.password && host.authType !== "none";
  const passwordIndex = prompts.findIndex((p) =>
    PASSWORD_PATTERN.test(p.prompt),
  );
  // DUO/PAM challenges often don't say "password" at all.
  const firstUnanswered = prompts.findIndex(
    (p) => !(hasStoredPassword && takesSavedPassword(p)),
  );

  if (firstUnanswered === -1) {
    return { kind: "auto", responses: autoResponses(prompts, host.password) };
  }

  const promptIndex =
    passwordIndex !== -1 && !hasStoredPassword
      ? passwordIndex
      : firstUnanswered;
  return {
    kind: "input",
    promptIndex,
    isPush: PUSH_PROMPT_PATTERN.test(promptText(prompts[promptIndex])),
  };
}

function classifyFrom(
  interceptors: KeyboardInteractiveInterceptor[],
  index: number,
  round: KeyboardInteractiveRound,
  host: SshConnectHost,
  syncOnly: boolean,
): MaybePromise<KeyboardInteractiveDecision> {
  for (let i = index; i < interceptors.length; i++) {
    const interceptor = interceptors[i];
    if (syncOnly && interceptor.remote) continue;
    const decision = interceptor.detect(round, host);
    if (isPromise(decision)) {
      return bounded(decision, null).then(
        (found) =>
          found ?? classifyFrom(interceptors, i + 1, round, host, syncOnly),
      );
    }
    if (decision) return decision;
  }
  return builtinDecision(round, host, syncOnly);
}

/**
 * What a round is. A Promise when a handler in a plugin process has to be
 * asked; a plain value otherwise.
 */
export function classifyKeyboardInteractive(
  round: KeyboardInteractiveRound,
  host: SshConnectHost,
): MaybePromise<KeyboardInteractiveDecision> {
  return classifyFrom(
    listKeyboardInteractiveInterceptors(),
    0,
    round,
    host,
    false,
  );
}

/**
 * The same, answered at once by leaving out handlers in plugin processes.
 * For API 1 plugins that read the answer without awaiting it.
 */
export function classifyKeyboardInteractiveNow(
  round: KeyboardInteractiveRound,
  host: SshConnectHost,
): KeyboardInteractiveDecision {
  return classifyFrom(
    listKeyboardInteractiveInterceptors(),
    0,
    round,
    host,
    true,
  ) as KeyboardInteractiveDecision;
}

export type KeyboardInteractiveListener = (
  name: string,
  instructions: string,
  lang: string,
  prompts: KeyboardInteractivePrompt[],
  finish: (responses: string[]) => void,
) => void;

/**
 * The handler for connections with nobody to ask: the stored password goes
 * to password prompts, everything else gets an empty answer. That is what
 * every background path did before the pipeline.
 */
export function createAutoKeyboardInteractiveHandler(
  host: SshConnectHost,
): KeyboardInteractiveListener {
  return (_name, _instructions, _lang, prompts, finish) => {
    finish(autoResponses(prompts, host.password));
  };
}

/**
 * The handler for connections with a prompt channel. It asks the questions of
 * a round one after another; a second TOTP round means the last code was wrong.
 */
export function createPromptKeyboardInteractiveHandler(
  host: SshConnectHost,
  channel: SshPromptChannel,
): KeyboardInteractiveListener {
  let totpAsked = false;

  return (name, instructions, _lang, prompts, finish) => {
    const ask = async (): Promise<string[]> => {
      const decision = await classifyKeyboardInteractive(
        { name, instructions, prompts },
        host,
      );
      if (decision.kind === "auto") return decision.responses;
      if (decision.kind === "browser") {
        await channel.ask(decision);
        return prompts.map(() => "");
      }
      const answers = new Map<number, string>();
      for (const index of questionsToAsk(
        prompts,
        decision.promptIndex,
        host.password,
      )) {
        const { prompt, echo } = prompts[index];
        const recognized = index === decision.promptIndex;
        if (recognized && decision.kind === "totp") {
          const code = await channel.ask({
            kind: "totp",
            prompt,
            retry: totpAsked,
          });
          totpAsked = true;
          answers.set(index, (code ?? "").trim());
          continue;
        }
        const answer = await channel.ask({
          kind: "input",
          prompt,
          echo: echo === true,
          isPush: recognized && decision.kind === "input" && decision.isPush,
        });
        answers.set(index, answer ?? "");
      }
      return responsesWithAnswers(prompts, answers, host.password);
    };

    ask().then(finish, () => finish(prompts.map(() => "")));
  };
}
