import { TOPICS, pluginEvents } from "../../plugins/events.js";
import { onSettingsValidate } from "../../plugins/settings.js";
import type { FeatureContext } from "../types.js";
import { createAccessLog } from "./access.js";
import { forgetSavedSwitches } from "./policy.js";
import { createRecorder, setRunningRecorder } from "./recorder.js";
import { createRepository } from "./repository.js";
import { registerRoutes } from "./routes.js";
import { checkFolder, type FolderProblem } from "./storage.js";
import { createUploads } from "./upload.js";

const FOLDER_ERRORS: Record<FolderProblem, string> = {
  notAbsolute: "Enter the full path of a folder",
  notAllowed: "Recordings can't be kept in this folder",
  notAFolder: "This is not a folder",
  notWritable: "Termix can't write to this folder",
};

export async function start(ctx: FeatureContext): Promise<void> {
  if (await ctx.pluginWasOff.get()) {
    await forgetSavedSwitches();
    await ctx.pluginWasOff.clear();
  }

  const repository = createRepository(ctx);
  const recorder = createRecorder({ log: ctx.log, repository });

  // After a crash these still say that they are being made.
  await recorder
    .recover()
    .catch((error) =>
      ctx.log.error("Could not close the unfinished recordings", error),
    );
  setRunningRecorder(recorder);
  ctx.disposables.add(async () => {
    setRunningRecorder(null);
    await recorder.stopAll();
  }, "session recordings");

  ctx.disposables.add(
    onSettingsValidate(ctx.id, "admin", async (values) => {
      const errors: Record<string, string> = {};
      const folder = String(values.folder ?? "").trim();
      const problem = folder ? await checkFolder(folder) : null;
      if (problem) errors.folder = FOLDER_ERRORS[problem];
      return errors;
    }),
    "settings check",
  );
  for (const key of ["retentionDays", "maxTotalSizeMb"]) {
    ctx.settings.onChange(key, () => void recorder.sweep());
  }
  ctx.disposables.add(
    pluginEvents.on(TOPICS.userDeleted, async (payload) => {
      const userId = (payload as { userId?: unknown } | null)?.userId;
      if (typeof userId === "string") await repository.forgetUser(userId);
    }),
    "deleted accounts",
  );

  const uploads = createUploads();
  ctx.ws.route("/upload", uploads.handleConnection);
  ctx.disposables.add(uploads.closeAll, "recording uploads");

  registerRoutes(ctx.http.router(), ctx, {
    repository,
    recorder,
    access: createAccessLog(ctx, repository),
  });

  void recorder.sweep();
  ctx.disposables.add(recorder.startSweeping(), "recording limits");
}
