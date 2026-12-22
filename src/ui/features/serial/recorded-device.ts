import {
  recordFromPage,
  type PageRecorder,
} from "@/features/session-recording/page-recorder";
import { describeLine } from "@/types/serial/settings";
import type { SerialConnection, SerialDevice } from "./device";

/**
 * A port of this browser with its session recorded when it has to be. The
 * port stays closed until that is known.
 */
export function recordedDevice(device: SerialDevice): SerialDevice {
  return {
    name: device.name,
    open(line, events, size) {
      let recorder: PageRecorder | null = null;
      let port: SerialConnection | null = null;
      let closed = false;
      const shown = new TextDecoder();
      const typed = new TextDecoder();

      const end = (reason: Parameters<typeof events.onClose>[0]) => {
        if (closed) return;
        closed = true;
        recorder?.end();
        events.onClose(reason);
      };

      void recordFromPage(
        { target: describeLine(line), ...size },
        {
          onRecording: (recording) => {
            if (!closed) events.onRecording(recording);
          },
          onRefused: () => {
            port?.close();
            end("recordingRequired");
          },
        },
      ).then((answer) => {
        if (typeof answer === "string") return end(answer);
        if (closed) return answer.end();
        recorder = answer;
        recorder.resize(size.cols, size.rows);
        port = device.open(
          line,
          {
            ...events,
            onData(bytes) {
              const text = shown.decode(bytes, { stream: true });
              if (text) recorder?.output(text);
              events.onData(bytes);
            },
            onClose: end,
          },
          size,
        );
      });

      return {
        write(bytes) {
          recorder?.input(typed.decode(bytes, { stream: true }));
          port?.write(bytes);
        },
        sendBreak: () => port?.sendBreak(),
        resize(cols, rows) {
          size = { cols, rows };
          recorder?.resize(cols, rows);
        },
        setRecording: (on) => recorder?.setOn(on),
        close() {
          if (closed) return;
          closed = true;
          recorder?.end();
          port?.close();
        },
      };
    },
  };
}
