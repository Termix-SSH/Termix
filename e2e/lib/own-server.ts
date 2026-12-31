import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Starts an empty Termix from this checkout next to the suite. */
export async function ownServer(port?: number) {
  const child = fork(
    fileURLToPath(new URL("./server.mjs", import.meta.url)),
    port ? [String(port)] : [],
    { execArgv: [] },
  );
  const gone = new Promise<void>((done) => child.once("exit", () => done()));
  const url = await new Promise<string>((done, fail) => {
    child.once("message", (message) => done((message as { url: string }).url));
    child.once("exit", () => fail(new Error("The server did not start")));
  });
  const stop = async () => {
    if (child.connected) child.disconnect();
    await gone;
  };
  return { url, stop };
}
