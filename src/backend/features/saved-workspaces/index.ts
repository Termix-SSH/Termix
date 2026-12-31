import type { FeatureContext } from "../types.js";
import {
  parseWorkspacePayload,
  readWorkspaceName,
} from "../../../types/saved-workspaces/payload.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { copyOldWorkspaces } from "./adopt.js";
import { createWorkspaceRepository, type WorkspaceRow } from "./repository.js";
import { registerRoutes } from "./routes.js";
import { workspaces } from "./tables.js";

export async function start(ctx: FeatureContext): Promise<void> {
  const table = ctx.db.define<WorkspaceRow>(workspaces);
  const repo = createWorkspaceRepository(ctx.db, table);

  await copyOldWorkspaces(ctx, table).catch((error: unknown) =>
    ctx.log.warn(
      `Could not copy the old plugin's workspaces: ${getErrorMessage(error)}`,
    ),
  );

  registerRoutes(ctx.http.router(), ctx, repo);

  ctx.sync.registerEntity(
    {
      type: "savedWorkspaces",
      table,
      order: 70,
      permissions: { create: "use", update: "use", delete: "use" },
      // The other side's row goes through the same reader as a request.
      deserialize: async (row) => {
        const name = readWorkspaceName(row.name);
        const payload = parseWorkspacePayload(row.payload);
        if (!name || !payload) throw new Error("Not a saved workspace");
        return { ...row, name, payload: JSON.stringify(payload) };
      },
    },
    { matchUnsynced: ["name"] },
  );

  // The account stays after a password reset wiped its data.
  ctx.events.on("user.data_wiped", async (event) => {
    const userId = (event as { userId?: string } | null)?.userId;
    if (userId) await repo.removeAll(userId);
  });
}
