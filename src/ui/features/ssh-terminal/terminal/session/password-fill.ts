import type { TerminalSession } from "./terminal-session";
import type { PasswordFillResult } from "../terminal-types";
import {
  isPasswordPrompt as endsInPasswordPrompt,
  isSudoPrompt as isSudoPromptOutput,
  suTargetUser,
} from "../../../../../types/ssh-terminal/password-prompt";
import { getHostPassword } from "@/app-api";

async function resolvePasswordForPrompt(
  s: TerminalSession,
  isSudoPrompt: boolean,
): Promise<string | undefined> {
  const hc = s.props.hostConfig;
  const sudoPassword = hc.sudoPassword as string | undefined;
  let password = isSudoPrompt
    ? sudoPassword || hc.password
    : hc.password || sudoPassword;
  if (!password && hc.id) {
    // A framed view never gets saved passwords; the backend fills them.
    const id = hc.id;
    const lookup = (field: "password" | "sudoPassword") =>
      getHostPassword(id, field).catch(() => null);
    password = isSudoPrompt
      ? (await lookup("sudoPassword")) ||
        (await lookup("password")) ||
        undefined
      : (await lookup("password")) ||
        (await lookup("sudoPassword")) ||
        undefined;
  }
  return password;
}

/** Asks the backend to type the saved password at the waiting prompt. */
function requestServerFill(
  s: TerminalSession,
  isSudoPrompt: boolean,
): Promise<boolean> {
  const socket = s.ws;
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      s.fillWaiters = s.fillWaiters.filter((waiter) => waiter !== done);
      resolve(false);
    }, 5000);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    s.fillWaiters.push(done);
    socket.send(
      JSON.stringify({
        type: "fill_password",
        kind: isSudoPrompt ? "sudo" : "login",
      }),
    );
  });
}

function findSuHost(s: TerminalSession, suUser: string) {
  const ip = s.props.hostConfig.ip;
  return s.env.savedHosts.find(
    (saved) =>
      saved.ip === ip &&
      saved.username === suUser &&
      Number.isFinite(Number(saved.id)),
  );
}

/** Watches output for a password prompt and offers to fill it once. */
export function maybeOfferPasswordFill(
  s: TerminalSession,
  strippedData: string,
): void {
  const config = s.env.config;
  if (s.props.link || config.passwordPromptAutoFill === false) return;
  // A short prompt like "[sudo] password for user: " can arrive split
  // across chunks, so match against a rolling buffer.
  const buffered = (s.passwordPromptBuffer + strippedData).slice(-200);
  s.passwordPromptBuffer = buffered;
  if (!endsInPasswordPrompt(buffered)) return;

  const suUser = suTargetUser(s.lastCommand);
  if (suUser !== null) {
    offerSuPasswordFill(s, suUser);
    return;
  }
  const isSudoPrompt = isSudoPromptOutput(buffered, s.lastCommand);
  // Sudo fill is opt in per host.
  if (isSudoPrompt && !config.sudoPasswordAutoFill) return;

  const hc = s.props.hostConfig;
  const hasStoredPassword =
    hc.sudoPassword || hc.password || hc.hasSudoPassword || hc.hasPassword;
  // Cores before 26.11.1 leave the has* flags off plugin hosts, so look
  // the password up instead of assuming there is none.
  const flagsMissing =
    hc.hasPassword === undefined && hc.hasSudoPassword === undefined && !!hc.id;
  if ((!hasStoredPassword && !flagsMissing) || s.passwordPromptShown) return;

  s.passwordPromptShown = true;
  s.passwordPromptBuffer = "";
  void (async () => {
    if (
      !hasStoredPassword &&
      !(await resolvePasswordForPrompt(s, isSudoPrompt))
    ) {
      s.passwordPromptShown = false;
      return;
    }
    offerPasswordFill(s, isSudoPrompt);
  })();
}

function offerPasswordFill(s: TerminalSession, isSudoPrompt: boolean): void {
  const t = s.t;
  void s.env
    .confirm({
      title: t("terminal.passwordPromptFillTitle"),
      confirmLabel: t("common.confirm"),
      cancelLabel: t("common.cancel"),
      destructive: false,
    })
    .then((ok) => {
      if (ok)
        void (async () => {
          const password = await resolvePasswordForPrompt(s, isSudoPrompt);
          if (!password) await requestServerFill(s, isSudoPrompt);
          else s.send({ type: "input", data: password + "\n" });
          setTimeout(() => {
            s.passwordPromptShown = false;
          }, 3000);
        })();
      return ok;
    });
  setTimeout(() => {
    s.passwordPromptShown = false;
  }, 15000);
}

/**
 * A su prompt wants the target user's password, never the login one. It is
 * offered only when the host turns this on and a saved host with the same
 * address logs in as that user.
 */
function offerSuPasswordFill(s: TerminalSession, suUser: string): void {
  if (!s.env.config.suPasswordAutoFill || s.passwordPromptShown) return;
  const match = findSuHost(s, suUser);
  if (!match) return;
  s.passwordPromptShown = true;
  s.passwordPromptBuffer = "";
  const t = s.t;
  void s.env
    .confirm({
      title: t("terminal.suPasswordFillTitle", { user: suUser }),
      confirmLabel: t("common.confirm"),
      cancelLabel: t("common.cancel"),
      destructive: false,
    })
    .then((ok) => {
      if (ok)
        void (async () => {
          const password = await getHostPassword(
            Number(match.id),
            "password",
          ).catch(() => null);
          if (password) s.send({ type: "input", data: password + "\n" });
        })();
      setTimeout(() => {
        s.passwordPromptShown = false;
      }, 3000);
      return ok;
    });
}

/**
 * What the Fill password tool does. It answers only a prompt that is on
 * screen, and a su prompt only with the password of a saved host that logs
 * in as that user, never the login password.
 */
export async function fillPasswordAtPrompt(
  s: TerminalSession,
): Promise<PasswordFillResult> {
  if (!s.passwordInput) return "no-prompt";
  if (s.props.link) return "no-password";
  const suUser = suTargetUser(s.lastCommand);
  let password: string | null | undefined;
  if (suUser !== null) {
    const match = findSuHost(s, suUser);
    password = match
      ? await getHostPassword(Number(match.id), "password").catch(() => null)
      : null;
  } else {
    const isSudo = isSudoPromptOutput(s.outputTail, s.lastCommand);
    password = await resolvePasswordForPrompt(s, isSudo);
    if (!password) {
      return (await requestServerFill(s, isSudo)) ? "filled" : "no-password";
    }
  }
  if (!password) return "no-password";
  // The prompt may have gone while the password loaded.
  if (!s.passwordInput || !s.send({ type: "input", data: password + "\n" })) {
    return "no-prompt";
  }
  return "filled";
}
