import { ZapIcon } from "@/components/icons";
import { refusedText } from "@/features/session-recording/live";
import type { TerminalLink } from "@/types/ssh-terminal/terminal-link";
import { describeLine, type SerialLineSettings } from "@/types/serial/settings";
import type { SerialConnection, SerialDevice, SerialFailure } from "./device";
import type { LineEnding, TypingSettings } from "./settings";

const ENDINGS: Record<LineEnding, string> = {
  cr: "\r",
  lf: "\n",
  crlf: "\r\n",
};

/** Typed text as the device should get it. */
export function withLineEnding(text: string, ending: LineEnding): string {
  return text.replace(/\r\n?/g, ENDINGS[ending]);
}

/** What typed text looks like on screen. Arrows and other keys draw nothing. */
export function echoOf(text: string): string {
  if (text.startsWith("\x1b")) return "";
  return (
    text
      .replace(/\r\n?|\n/g, "\r\n")
      // Backspace takes the last character off the screen.
      .replace(/[\x7f\b]/g, "\b \b")
      .replace(/[\x00-\x07\x0b\x0c\x0e-\x1f]/g, "")
  );
}

export interface SerialLinkOptions {
  device: SerialDevice;
  line: SerialLineSettings;
  /** Read for every key, so a change counts right away. */
  typing: () => TypingSettings;
  t: (key: string) => string;
  onWarning: (message: string) => void;
}

/** The serial port as a line the built-in terminal can run over. */
export function createSerialLink({
  device,
  line,
  typing,
  t,
  onWarning,
}: SerialLinkOptions): TerminalLink & { sendBreak: () => void } {
  let connection: SerialConnection | null = null;
  const reason = (code: SerialFailure) =>
    code === "recordingRequired" ? refusedText() : t(`errors.${code}`);
  const sendBreak = () => connection?.sendBreak();
  return {
    detail: [device.name, describeLine(line)].filter(Boolean).join(" | "),
    sendBreak,
    tools: () => [
      {
        key: "sendBreak",
        label: t("sendBreak"),
        icon: ZapIcon,
        run: sendBreak,
      },
    ],
    open(events, size) {
      // One decoder per session, so a character split over two reads survives.
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      const opened = device.open(
        line,
        {
          onOpen: events.onOpen,
          onData: (bytes) => {
            const text = decoder.decode(bytes, { stream: true });
            if (text) events.onData(text);
          },
          onClose: (code) => {
            if (connection === opened) connection = null;
            events.onClose(reason(code));
          },
          onRecording: events.onRecording,
          onWarning: (code) => onWarning(reason(code)),
        },
        size,
      );
      connection = opened;
      return {
        write(text) {
          const { lineEnding, localEcho } = typing();
          opened.write(encoder.encode(withLineEnding(text, lineEnding)));
          const echo = localEcho ? echoOf(text) : "";
          if (echo) events.onData(echo);
        },
        resize: opened.resize,
        setRecording: opened.setRecording,
        close: opened.close,
      };
    },
  };
}
