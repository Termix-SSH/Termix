import type Guacamole from "guacamole-common-js";
import type { SessionRecording } from "@/types/session-recording/live";
import { parseGatewayQuestion, type GatewayQuestion } from "./gateway-question";
import { SESSION_OPCODE } from "./session-clipboard.ts";
import { MICROPHONE_OPCODE } from "./session-microphone.ts";

/** Matches the engine's own switch, see VIEW_ONLY_OPCODE in session.ts. */
export const VIEW_ONLY_OPCODE = "termix-view-only";
/** Matches RECORDING_OPCODE in the engine's recording.ts. */
const RECORDING_OPCODE = "termix-recording";
/** Matches GATEWAY_QUESTION in the engine's rdp/gateway/settings.ts. */
const GATEWAY_QUESTION_OPCODE = "termix-gateway-question";

interface ServerInstructionHandlers {
  onViewOnly: (on: boolean) => void;
  onRecording: (recording: SessionRecording) => void;
  onGatewayQuestion: (question: GatewayQuestion) => void;
  onMicrophone: (args: string[]) => void;
  /** What the session can do, once it is up. */
  onSession: (text: string) => void;
  /** True when the clipboard took the instruction. */
  takenByClipboard: (opcode: string, args: string[]) => boolean;
}

/**
 * The server has instructions of its own, which the Guacamole client does not
 * know, so they are read before the client sees them.
 */
export function readServerInstructions(
  tunnel: Guacamole.WebSocketTunnel,
  handlers: ServerInstructionHandlers,
): void {
  const toClient = tunnel.oninstruction;
  tunnel.oninstruction = (opcode: string, args: string[]) => {
    switch (opcode) {
      case VIEW_ONLY_OPCODE:
        handlers.onViewOnly(args[0] === "1");
        return;
      case RECORDING_OPCODE: {
        const [active, required, cutShort] = args;
        handlers.onRecording({
          active: active === "1",
          required: required === "1",
          ...(cutShort ? { cutShort } : {}),
        });
        return;
      }
      case GATEWAY_QUESTION_OPCODE: {
        const question = parseGatewayQuestion(args[0]);
        if (question) handlers.onGatewayQuestion(question);
        return;
      }
      case MICROPHONE_OPCODE:
        handlers.onMicrophone(args);
        return;
      case SESSION_OPCODE:
        handlers.onSession(args[0]);
        return;
      default:
        if (handlers.takenByClipboard(opcode, args)) return;
        toClient?.call(tunnel, opcode, args);
    }
  };
}
