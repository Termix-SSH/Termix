import { takeQuestion } from "../../../features/ssh-terminal/connection-state.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  PluginKeyboardInteractiveDecision,
  PluginKeyboardInteractivePrompt,
  PluginSshHost,
} from "../../../plugins/sdk/backend.js";
import {
  KeyboardPrompts,
  type KeyboardPromptDeps,
} from "../../../features/ssh-terminal/keyboard-prompt.js";

/**
 * Stands in for core's classifier (ctx.ssh.classifyKeyboardInteractive),
 * which core's own tests cover. These tests are about what the terminal does
 * with each decision: the socket messages, the answers and the timeouts.
 */
const PASSWORD = /password/i;
const FORTI = /type\s+['"]?push['"]?/i;
const PUSH_MENU = /choose.*push.*totp/i;
const PUSH =
  /press enter.*(push|send)|push notification|authentication by phone/i;
const TOTP =
  /verification code|verification_code|token|otp|2fa|authenticator|google.*auth/i;

function classify(
  round: {
    name: string;
    instructions: string;
    prompts: PluginKeyboardInteractivePrompt[];
  },
  host: PluginSshHost,
): PluginKeyboardInteractiveDecision {
  // Stands in for a plugin's keyboard-interactive handler.
  if (/gateway sign-in/i.test(round.name)) {
    return {
      kind: "browser",
      id: "gateway",
      label: "Gateway",
      url: round.instructions.match(/https?:\/\/\S+/)?.[0] ?? null,
      code: round.instructions.match(/Security key: (\S+)/)?.[1] ?? "",
      instructions: round.instructions,
    };
  }
  const texts = round.prompts.map((p) => p.prompt);
  const isPushFlow =
    !texts.some((t) => FORTI.test(t)) &&
    texts.some((t) => PUSH_MENU.test(t) || PUSH.test(t));
  if (!isPushFlow) {
    const totp = round.prompts.findIndex((p) => TOTP.test(p.prompt));
    if (totp !== -1) return { kind: "totp", promptIndex: totp };
  }
  const stored = !!host.password && host.authType !== "none";
  const first = round.prompts.findIndex(
    (p) => !(PASSWORD.test(p.prompt) && stored),
  );
  if (first === -1) {
    return {
      kind: "auto",
      responses: round.prompts.map((p) =>
        PASSWORD.test(p.prompt) ? String(host.password) : "",
      ),
    };
  }
  return { kind: "input", promptIndex: first, isPush: PUSH.test(texts[first]) };
}

const log = { info: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn() };

/** A round is answered once the classifier's Promise settles. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function createPrompts() {
  const sent: Record<string, unknown>[] = [];
  const ws = {
    send: (data: string) => sent.push(JSON.parse(data)),
  } as never;
  const asked: KeyboardPromptDeps["asked"] = { question: null };
  const giveUp = vi.fn();
  const deps: KeyboardPromptDeps = {
    ssh: { classifyKeyboardInteractive: async (...args) => classify(...args) },
    log,
    userId: "user-1",
    ws,
    hostId: 1,
    asked,
    isCurrent: () => true,
    giveUp,
  };
  const prompts = new KeyboardPrompts(deps);
  /** Answers the open question, like the client does. */
  const answer = (text: string) => takeQuestion(asked)?.answer(text);
  return { prompts, sent, asked, giveUp, deps, answer };
}

describe("keyboard-interactive prompts", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("routes a TOTP verification prompt to the totp flow", async () => {
    const { prompts, sent } = createPrompts();
    const finish = vi.fn();

    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [{ prompt: "Verification code: ", echo: true }],
        finish: finish,
      },
      { username: "root", authType: "none" },
    );
    await flush();

    expect(sent).toEqual([
      {
        type: "connection_log",
        data: {
          stage: "auth",
          level: "info",
          message: "TOTP verification required",
        },
      },
      { type: "totp_required", prompt: "Verification code: " },
    ]);
    expect(finish).not.toHaveBeenCalled();
  });

  it("sends a JumpCloud-style push/TOTP menu as a text prompt, not a push confirm", async () => {
    const { prompts, sent, answer } = createPrompts();
    const finish = vi.fn();

    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [{ prompt: "Choose [1] Push, or [2] TOTP: ", echo: true }],
        finish: finish,
      },
      { username: "root", authType: "none" },
    );
    await flush();

    expect(sent).toEqual([
      {
        type: "connection_log",
        data: {
          stage: "auth",
          level: "info",
          message: "Password authentication required",
        },
      },
      {
        type: "password_required",
        prompt: "Choose [1] Push, or [2] TOTP: ",
        echo: true,
        isPush: false,
      },
    ]);

    answer("1");

    expect(finish).toHaveBeenCalledWith(["1"]);
  });

  it("asks again when a menu choice is followed by a push confirm round", async () => {
    const { prompts, sent, answer } = createPrompts();
    const menuFinish = vi.fn();
    const confirmFinish = vi.fn();
    const host = { username: "root", authType: "none" };

    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [{ prompt: "Choose [1] Push, or [2] TOTP: ", echo: true }],
        finish: menuFinish,
      },
      host,
    );
    await flush();
    answer("1");
    expect(menuFinish).toHaveBeenCalledWith(["1"]);

    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [{ prompt: "Press enter to send Push", echo: true }],
        finish: confirmFinish,
      },
      host,
    );
    await flush();

    expect(sent.filter((m) => m.type === "password_required")).toEqual([
      {
        type: "password_required",
        prompt: "Choose [1] Push, or [2] TOTP: ",
        echo: true,
        isPush: false,
      },
      {
        type: "password_required",
        prompt: "Press enter to send Push",
        echo: true,
        isPush: true,
      },
    ]);

    answer("");
    expect(confirmFinish).toHaveBeenCalledWith([""]);
  });

  it("silently auto-answers a plain password prompt when a stored password exists", async () => {
    const { prompts, sent } = createPrompts();
    const finish = vi.fn();

    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [{ prompt: "Password: ", echo: false }],
        finish: finish,
      },
      { username: "root", password: "hunter2", authType: "password" },
    );
    await flush();

    expect(finish).toHaveBeenCalledWith(["hunter2"]);
    expect(sent).toEqual([]);
  });

  it("prompts the user for a push-confirm prompt and accepts an empty response", async () => {
    const { prompts, sent, answer } = createPrompts();
    const finish = vi.fn();

    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [{ prompt: "Press enter to send Push request: ", echo: true }],
        finish: finish,
      },
      { username: "root", authType: "none" },
    );
    await flush();

    expect(sent).toEqual([
      {
        type: "connection_log",
        data: {
          stage: "auth",
          level: "info",
          message: "Password authentication required",
        },
      },
      {
        type: "password_required",
        prompt: "Press enter to send Push request: ",
        echo: true,
        isPush: true,
      },
    ]);

    answer("");

    expect(finish).toHaveBeenCalledWith([""]);
  });

  it("uses a longer timeout for push-style prompts than generic prompts", async () => {
    vi.useFakeTimers();
    try {
      const { prompts, giveUp } = createPrompts();
      const finish = vi.fn();

      void prompts.handle(
        {
          name: "",
          instructions: "",
          prompts: [
            { prompt: "Press enter to send Push request: ", echo: true },
          ],
          finish: finish,
        },
        { username: "root", authType: "none" },
      );
      await flush();

      vi.advanceTimersByTime(180001);
      expect(giveUp).not.toHaveBeenCalled();

      vi.advanceTimersByTime(120000);
      expect(giveUp).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("routes a FortiToken prompt to the totp flow instead of the push-confirm flow", async () => {
    const { prompts, sent, answer } = createPrompts();
    const finish = vi.fn();

    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [
          {
            prompt:
              "Enter your Token or type 'push' to receive a push notification: ",
            echo: true,
          },
        ],
        finish: finish,
      },
      { username: "root", authType: "none" },
    );
    await flush();

    expect(sent).toEqual([
      {
        type: "connection_log",
        data: {
          stage: "auth",
          level: "info",
          message: "TOTP verification required",
        },
      },
      {
        type: "totp_required",
        prompt:
          "Enter your Token or type 'push' to receive a push notification: ",
      },
    ]);

    answer("push");

    expect(finish).toHaveBeenCalledWith(["push"]);
  });

  it("sends a claimed browser round under its handler's name", async () => {
    const { prompts, sent, asked } = createPrompts();
    const finish = vi.fn();

    void prompts.handle(
      {
        name: "Gateway sign-in",
        instructions:
          "Visit https://gateway.example.com/auth to continue. Security key: AB12",
        prompts: [{ prompt: "Press enter once done: ", echo: true }],
        finish: finish,
      },
      { username: "root", authType: "none" },
    );
    await flush();

    expect(sent).toEqual([
      {
        type: "connection_log",
        data: {
          stage: "auth",
          level: "info",
          message: "Gateway sign-in required",
        },
      },
      {
        type: "gateway_auth_required",
        kind: "browser",
        label: "Gateway",
        url: "https://gateway.example.com/auth",
        securityKey: "AB12",
        instructions:
          "Visit https://gateway.example.com/auth to continue. Security key: AB12",
      },
    ]);
    expect(asked.question?.signInId).toBe("gateway");
  });

  it("waits for a classifier in a plugin process", async () => {
    const { prompts, sent, deps } = createPrompts();
    deps.ssh = {
      classifyKeyboardInteractive: ((
        round: Parameters<typeof classify>[0],
        host: PluginSshHost,
      ) => Promise.resolve(classify(round, host))) as never,
    };
    const finish = vi.fn();

    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [{ prompt: "Password: ", echo: false }],
        finish: finish,
      },
      { username: "root", password: "secret", authType: "password" },
    );
    expect(finish).not.toHaveBeenCalled();
    await flush();

    expect(finish).toHaveBeenCalledWith(["secret"]);
    expect(sent).toEqual([]);
  });

  it("asks every question of a round and sends the answers in order", async () => {
    const { prompts, sent, answer } = createPrompts();
    const finish = vi.fn();
    void prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [
          { prompt: "Employee number: ", echo: true },
          { prompt: "Password: ", echo: false },
          { prompt: "Office: ", echo: true },
        ],
        finish,
      },
      { username: "root", password: "saved", authType: "password" },
    );
    await flush();
    answer("  42 ");
    expect(finish).not.toHaveBeenCalled();
    answer("Berlin");

    expect(
      sent.filter((m) => m.type === "password_required").map((m) => m.prompt),
    ).toEqual(["Employee number: ", "Office: "]);
    // What was typed goes out as it is, spaces and all.
    expect(finish).toHaveBeenCalledWith(["  42 ", "saved", "Berlin"]);
  });

  it("gives a second code round its own time to be answered", async () => {
    vi.useFakeTimers();
    try {
      const { prompts, sent, answer, asked, giveUp } = createPrompts();
      const round = () =>
        prompts.handle(
          {
            name: "",
            instructions: "",
            prompts: [{ prompt: "Verification code: ", echo: true }],
            finish: vi.fn(),
          },
          { username: "root", authType: "none" },
        );
      await round();
      answer("111111");
      await round();
      expect(sent.at(-1)).toEqual({
        type: "totp_retry",
        prompt: "Verification code: ",
      });

      vi.advanceTimersByTime(180_001);
      expect(giveUp).toHaveBeenCalledOnce();
      expect(asked.question).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks nothing once nobody waits for the login", async () => {
    const { prompts, sent, deps } = createPrompts();
    deps.isCurrent = () => false;
    const finish = vi.fn();
    await prompts.handle(
      {
        name: "",
        instructions: "",
        prompts: [{ prompt: "Office: ", echo: true }],
        finish,
      },
      { username: "root", authType: "none" },
    );
    expect(sent).toEqual([]);
    expect(finish).not.toHaveBeenCalled();
  });
});
