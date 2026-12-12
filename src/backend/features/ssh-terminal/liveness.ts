import type { Client } from "ssh2";

export interface LivenessTiming {
  /** How long the host may stay quiet after the user typed. */
  quietMs: number;
  /** How long to wait for the host to answer the check. */
  replyMs: number;
  /** How long to wait after an answer before checking again. */
  restMs: number;
}

const TIMING: LivenessTiming = {
  quietMs: 4_000,
  replyMs: 10_000,
  restMs: 30_000,
};

export interface LivenessCheck {
  input(): void;
  output(): void;
  stop(): void;
}

/** Asks the host for any answer. A refusal is an answer too. */
export function probeHost(client: Client, answered: () => void): void {
  try {
    client.exec("true", (error, stream) => {
      answered();
      if (error || !stream) return;
      stream.on("error", () => {});
      stream.close();
    });
  } catch {
    // A closed client fires its own close.
  }
}

/**
 * A link can drop without a word, like a host behind Tailscale going down for
 * a reboot: no close comes and keepalive takes minutes. When the user types and
 * the host stays quiet, ask it for an answer, and call the link lost when none
 * comes.
 */
export function createLivenessCheck(
  probe: (answered: () => void) => void,
  onLost: () => void,
  timing: LivenessTiming = TIMING,
  now: () => number = Date.now,
): LivenessCheck {
  let quiet: ReturnType<typeof setTimeout> | null = null;
  let reply: ReturnType<typeof setTimeout> | null = null;
  let restUntil = 0;
  let stopped = false;

  const alive = () => {
    if (reply) clearTimeout(reply);
    reply = null;
    restUntil = now() + timing.restMs;
  };

  return {
    input() {
      if (stopped || quiet || reply || now() < restUntil) return;
      quiet = setTimeout(() => {
        quiet = null;
        if (stopped) return;
        reply = setTimeout(() => {
          reply = null;
          if (stopped) return;
          stopped = true;
          onLost();
        }, timing.replyMs);
        probe(() => {
          if (reply) alive();
        });
      }, timing.quietMs);
    },
    output() {
      if (quiet) clearTimeout(quiet);
      quiet = null;
      if (reply) alive();
    },
    stop() {
      stopped = true;
      if (quiet) clearTimeout(quiet);
      if (reply) clearTimeout(reply);
      quiet = reply = null;
    },
  };
}
