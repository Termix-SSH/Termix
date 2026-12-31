/** Hands a request to the running server through DATA_DIR/.recovery. */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface ServerAnswer {
  ok: boolean;
  message: string;
  admins?: string[];
}

const LOOK_EVERY_MS = 250;

/** "gone" when no server looks into the folder. */
export async function askServer(
  request: { command: string; username?: string; all?: boolean },
  dataDir: string,
  waitMs: number,
): Promise<ServerAnswer | "gone"> {
  const dir = path.join(dataDir, ".recovery");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const id = crypto.randomBytes(16).toString("hex");
  const requestFile = path.join(dir, `${id}.request.json`);
  const resultFile = path.join(dir, `${id}.result.json`);
  const temp = `${requestFile}.tmp`;
  fs.writeFileSync(
    temp,
    JSON.stringify({ id, ...request, createdAt: new Date().toISOString() }),
    { mode: 0o600 },
  );
  // Written whole first, so the server never reads half a request.
  fs.renameSync(temp, requestFile);

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(resultFile)) {
      const result = JSON.parse(
        fs.readFileSync(resultFile, "utf8"),
      ) as ServerAnswer;
      fs.rmSync(resultFile, { force: true });
      return result;
    }
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
  }
  fs.rmSync(requestFile, { force: true });
  return "gone";
}
