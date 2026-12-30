/**
 * Keyboard-interactive answering over the terminal WebSocket.
 *
 * Core's classifier (ctx.ssh.classifyKeyboardInteractive) decides what a
 * round is; this keeps the terminal's message protocol (totp_required,
 * totp_retry, password_required, "<handler>_auth_required" for a browser
 * sign-in round) and its timeouts exactly as the client expects.
 */

import type { WebSocket } from "ws";
import type {
  PluginBrowserSignInRound,
  PluginKeyboardInteractivePrompt,
} from "../../plugins/sdk/backend.js";
import type { FeatureLogger } from "../shared/logger.js";
import type { FeatureSsh } from "../ssh.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";
import {
  questionsToAsk,
  responsesWithAnswers,
} from "../../hosts/connect/keyboard-interactive.js";
import { askQuestion } from "./connection-state.js";
import type {
  KeyboardRound,
  LoginPrompts,
  TerminalConnection,
} from "./terminal-connection.js";

export interface KeyboardPromptDeps {
  ssh: Pick<FeatureSsh, "classifyKeyboardInteractive">;
  log: FeatureLogger;
  userId: string;
  ws: Pick<WebSocket, "send">;
  hostId: number;
  /** Where the open question is kept until the client answers it. */
  asked: Pick<TerminalConnection, "question">;
  /** Whether anybody still waits for this login. */
  isCurrent: () => boolean;
  /** Ends the login: nobody answered in time. */
  giveUp: (message: string) => void;
}

/** Long enough to look up a code. */
export const ANSWER_TIMEOUT_MS = 180_000;
const PUSH_TIMEOUT_MS = 300_000;
const BROWSER_SIGN_IN_TIMEOUT_MS = 300_000;

/** Asks the person what one login's keyboard-interactive rounds want. */
export class KeyboardPrompts implements LoginPrompts {
  /** The server asked a person for something. */
  asked = false;
  codeAsked = false;

  constructor(private readonly deps: KeyboardPromptDeps) {}

  async handle(round: KeyboardRound, host: SshConnectHost): Promise<void> {
    const { name, instructions, prompts, finish } = round;
    const { deps } = this;
    let decision;
    try {
      // A handler in a plugin process answers with a Promise.
      decision = await deps.ssh.classifyKeyboardInteractive(
        { name, instructions, prompts },
        { ...host, id: deps.hostId, ip: "", port: 22 },
      );
    } catch {
      finish(prompts.map(() => ""));
      return;
    }
    if (!deps.isCurrent()) return;
    if (decision.kind === "auto") {
      finish(decision.responses);
      return;
    }
    this.asked = true;
    if (decision.kind === "browser") {
      this.askInBrowser(decision, finish);
      return;
    }
    const { promptIndex } = decision;
    const isCode = decision.kind === "totp";
    const isPush = decision.kind === "input" && decision.isPush;
    const answers = new Map<number, string>();
    const open = questionsToAsk(prompts, promptIndex, host.password);
    const next = () => {
      const index = open.shift();
      if (index === undefined) {
        finish(responsesWithAnswers(prompts, answers, host.password));
        return;
      }
      const answer = (text: string) => {
        answers.set(index, text);
        next();
      };
      const recognized = index === promptIndex;
      if (recognized && isCode) {
        this.askForCode(prompts[index], (code) => answer(code.trim()));
      } else {
        this.askForText(prompts[index], recognized && isPush, answer);
      }
    };
    next();
  }

  /**
   * A round finished in a browser. The message is named after the handler
   * that claimed it (Termix-Mobile listens for these names), and the client
   * answers with "<id>_auth_continue".
   */
  private askInBrowser(
    round: PluginBrowserSignInRound,
    finish: (responses: string[]) => void,
  ): void {
    this.sendLog("info", `${round.label} sign-in required`);
    this.send({
      type: `${round.id}_auth_required`,
      kind: "browser",
      label: round.label,
      url: round.url,
      securityKey: round.code,
      instructions: round.instructions,
    });
    askQuestion(
      this.deps.asked,
      { signInId: round.id, answer: () => finish([""]) },
      BROWSER_SIGN_IN_TIMEOUT_MS,
      () =>
        this.timedOut(`${round.label} sign-in timed out. Please reconnect.`),
    );
  }

  private askForCode(
    { prompt }: PluginKeyboardInteractivePrompt,
    answer: (text: string) => void,
  ): void {
    const { log, userId, hostId } = this.deps;
    if (this.codeAsked) {
      log.warn("TOTP verification failed for SSH session", {
        operation: "terminal_totp_failed",
        userId,
        hostId,
      });
      this.sendLog("warning", "Invalid TOTP code");
      this.send({ type: "totp_retry", prompt });
    } else {
      this.codeAsked = true;
      log.info("TOTP verification prompt sent to client", {
        operation: "terminal_totp_prompt",
        userId,
        hostId,
      });
      this.sendLog("info", "TOTP verification required");
      this.send({ type: "totp_required", prompt });
    }
    askQuestion(this.deps.asked, { answer }, ANSWER_TIMEOUT_MS, () =>
      this.timedOut("TOTP verification timeout. Please reconnect."),
    );
  }

  /**
   * A server may ask more than once: a wrong password, or a menu choice
   * ("Choose [1] Push, or [2] TOTP:") followed by a press-enter confirm.
   */
  private askForText(
    { prompt, echo }: PluginKeyboardInteractivePrompt,
    isPush: boolean,
    answer: (text: string) => void,
  ): void {
    this.sendLog("info", "Password authentication required");
    this.send({ type: "password_required", prompt, echo, isPush });
    askQuestion(
      this.deps.asked,
      { answer },
      isPush ? PUSH_TIMEOUT_MS : ANSWER_TIMEOUT_MS,
      () => this.timedOut("Password verification timeout. Please reconnect."),
    );
  }

  private timedOut(message: string): void {
    this.deps.log.warn("Login question timeout", {
      operation: "login_question_timeout",
      hostId: this.deps.hostId,
    });
    this.deps.giveUp(message);
  }

  private send(message: object): void {
    this.deps.ws.send(JSON.stringify(message));
  }

  private sendLog(level: string, message: string): void {
    this.send({
      type: "connection_log",
      data: { stage: "auth", level, message },
    });
  }
}
