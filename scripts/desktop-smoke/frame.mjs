import { setTimeout as sleep } from "node:timers/promises";

export async function connectTarget(target, onEvent = () => {}) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(Error("CDP connection timed out"));
    }, 5000);
    socket.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(Error("CDP connection failed"));
    };
  });
  const pending = new Map();
  let sequence = 0;
  socket.onmessage = (event) => {
    const response = JSON.parse(event.data);
    if (!response.id) return onEvent(response);
    const call = pending.get(response.id);
    if (call) {
      clearTimeout(call.timer);
      pending.delete(response.id);
      if (response.error) call.reject(Error(response.error.message));
      else call.resolve(response.result);
    }
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error(method + " timed out"));
      }, 5000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return {
    close: () => socket.close(),
    send,
    async evaluate(expression) {
      const reply = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
      });
      if (reply.exceptionDetails) throw Error(reply.exceptionDetails.text);
      return reply.result.value;
    },
  };
}

// Accept a line from the shell, including output from a canvas renderer.
// The input echo contains the command itself and cannot satisfy this check.
export function hasMarker(text, marker) {
  const plain = String(text)
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  return plain.split(/[\r\n]/).some((line) => line.trim() === marker);
}

// The marker is the line the command should print.
export async function typeInTerminal(
  target,
  keyboard,
  marker,
  command = "echo " + marker,
) {
  let output = "";
  const session = await connectTarget(target, (event) => {
    if (event.method !== "Network.webSocketFrameReceived") return;
    try {
      const frame = JSON.parse(event.params.response.payloadData);
      if (frame.type === "data" && typeof frame.data === "string")
        output = (output + frame.data).slice(-16000);
    } catch {
      /* Other frame traffic. */
    }
  });
  try {
    await session.send("Network.enable");
    // The page can hold hidden terminals too, so pick the one on screen.
    const focus =
      "Array.from(document.querySelectorAll('.xterm-helper-textarea')).find(n => n.closest('.xterm')?.offsetParent)?.focus(); document.activeElement?.matches('.xterm-helper-textarea')";
    if (!(await session.evaluate(focus)))
      throw Error("Local Terminal did not expose the shell input");
    // Typing before a slow shell (PowerShell on ARM) has drawn its prompt
    // can lose the Enter, so wait for its output to settle first.
    let seen = -1;
    for (const end = Date.now() + 30000; Date.now() < end; await sleep(1500)) {
      if (output.length && output.length === seen) break;
      seen = output.length;
    }
    await keyboard.type(command);
    await keyboard.press("Enter");
    let retried = false;
    const start = Date.now();
    // PowerShell on a cold ARM runner can take most of a minute to answer.
    const end = start + 90000;
    do {
      if (hasMarker(output, marker)) return;
      if (!retried && Date.now() - start > 10000) {
        retried = true;
        await keyboard.press("Enter");
      }
      const rows = await session.evaluate(
        "Array.from(document.querySelectorAll('.xterm-rows > div,.xterm-accessibility-tree [role=listitem]'), n => n.textContent).join('\\n')",
      );
      if (hasMarker(rows, marker)) return;
      await sleep(250);
    } while (Date.now() < end);
    throw Error(
      "No output line contained the marker after pressing Enter in Local Terminal",
    );
  } finally {
    session.close();
  }
}
