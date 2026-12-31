import { Client } from "ssh2";
import { target } from "./env.ts";

/** Runs a command on the test host, past Termix, to check what Termix did. */
export function onHost(command: string): Promise<string> {
  return new Promise((done, fail) => {
    const client = new Client();
    let out = "";
    client
      .on("ready", () =>
        client.exec(command, (error, stream) => {
          if (error) return fail(error);
          stream
            .on("data", (part: Buffer) => (out += part.toString()))
            .on("close", () => {
              client.end();
              done(out.trim());
            });
          stream.stderr.resume();
        }),
      )
      .on("error", fail)
      .connect({
        host: target.host,
        port: target.port,
        username: target.user,
        password: target.password,
        readyTimeout: 20_000,
      });
  });
}

/** What the suite makes on the test host. All of it goes at the end. */
export const REMOTE = {
  folder: "termix-e2e",
  container: "termix-e2e-web",
  image: "nginx:alpine",
};

export async function cleanHost() {
  await onHost(
    `rm -rf ~/${REMOTE.folder}; docker rm -f ${REMOTE.container} >/dev/null 2>&1; true`,
  );
}
