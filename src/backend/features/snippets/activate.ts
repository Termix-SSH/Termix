import type { FeatureContext } from "../types.js";
import { isLinked } from "../../sync/client/link-store.js";
import {
  snippetAccess,
  snippetFolders,
  snippetSchedules,
  snippetSecrets,
  snippets,
  snippetVersions,
} from "./tables.js";
import { createSnippetHistory, type SnippetVersionRow } from "./history.js";
import {
  createSnippetSchedules,
  type SnippetScheduleRow,
} from "./schedules.js";
import { createRunStore } from "./runs.js";
import { createSharedCopies } from "./shared-copies.js";
import {
  createSnippetRepository,
  type SnippetAccessRow,
  type SnippetFolderRecord,
  type SnippetRecord,
} from "./repository.js";
import { forgetWhoItWas } from "../shared/forget-account.js";
import { registerOperations } from "./operations.js";
import { registerSnippetRoutes } from "./routes.js";
import { containsValue, setSecretGuard } from "./secret-guard.js";
import {
  createSecretStore,
  registerSecretRoutes,
  type SnippetSecretRow,
} from "./secrets.js";
import {
  extractSecretNames,
  extractSnippetInputs,
  resolveSnippetContent,
} from "../../../types/snippets/variables.js";
import {
  createHostSettingsSync,
  hostImportNormalizer,
  hostPayloadLegacy,
} from "./host-import.js";

/** What other plugins get from ctx.services.get("snippets.access", {userId}). */
interface SnippetsService {
  /** The calling user's own snippets (not shared ones), full content included. */
  list: () => Promise<
    Array<{
      id: number;
      name: string;
      content: string;
      description: string | null;
      isNote: boolean;
      folder: string | null;
    }>
  >;
  /** A snippet the calling user owns or was shared with them. */
  get: (id: number) => Promise<{
    id: number;
    name: string;
    content: string;
    isNote: boolean;
  } | null>;
  resolveCommand: (
    id: number,
    vars: { ip?: string; username?: string; port?: number; name?: string },
    inputValues?: Record<string, string>,
  ) => Promise<string | null>;
  /** Creates a snippet owned by the calling user. */
  create: (input: {
    name: string;
    content: string;
    description?: string | null;
    folder?: string | null;
  }) => Promise<{ id: number; name: string }>;
  /** Updates a snippet the calling user owns. Throws if not found. */
  update: (
    id: number,
    changes: {
      name?: string;
      content?: string;
      description?: string | null;
      folder?: string | null;
    },
  ) => Promise<void>;
  /** Deletes a snippet the calling user owns. Returns whether one was deleted. */
  remove: (id: number) => Promise<boolean>;
}

export async function activate(ctx: FeatureContext) {
  const snippetsTable = ctx.db.define<SnippetRecord>(snippets);
  const foldersTable = ctx.db.define<SnippetFolderRecord>(snippetFolders);
  const accessTable = ctx.db.define<SnippetAccessRow>(snippetAccess);
  const secretsTable = ctx.db.define<SnippetSecretRow>(snippetSecrets);
  const secretStore = createSecretStore(ctx, secretsTable);
  setSecretGuard(async (userId, text) =>
    containsValue(text, await secretStore.values(userId)),
  );
  ctx.disposables.add(() => setSecretGuard(null), "secret guard");

  const history = createSnippetHistory(
    ctx,
    ctx.db.define<SnippetVersionRow>(snippetVersions),
  );

  forgetWhoItWas(ctx, [
    { table: "p_snippets_versions", column: "changed_by", nobody: "" },
  ]);

  const repo = createSnippetRepository(
    ctx.db,
    snippetsTable,
    foldersTable,
    accessTable,
    history.record,
    async (snippet) => {
      await history.removeFor(snippet.id);
      // Other people's schedules stay until their next run tells them.
      for (const row of await schedules.rows(snippet.userId, snippet.id)) {
        await schedules.remove(row.id);
      }
    },
  );
  const runs = createRunStore();
  const schedules = createSnippetSchedules({
    ctx,
    table: ctx.db.define<SnippetScheduleRow>(snippetSchedules),
    repo,
    secrets: secretStore,
    runs,
  });

  const router = ctx.http.router();
  registerSecretRoutes(router, secretStore, ctx);
  registerSnippetRoutes(router, repo, ctx, secretStore, {
    runs,
    history,
    schedules,
  });
  await schedules.restore();

  ctx.sync.registerEntity(
    {
      type: "snippetFolders",
      table: foldersTable,
      order: 40,
      // Two devices can make the same folder before they hear of each other.
      afterWrite: async ({ id, userId }) => {
        if (id === null || (await isLinked(userId))) return;
        await repo.dropNamesakes(userId, id);
      },
    },
    { matchUnsynced: ["name"] },
  );
  ctx.sync.registerEntity(
    {
      type: "snippets",
      table: snippetsTable,
      order: 60,
      readOnlyFields: ["sharedSource"],
      shouldSync: (row) => !row.sharedSource,
    },
    {
      // A change another device made is kept in the history too.
      onReplace: (current, next) => {
        void history.record(current, next, String(current.userId));
        return {};
      },
      matchUnsynced: ["name", "content"],
      // A keybinding may run a snippet somebody shares with the user.
      canReference: async (userId, _ownerId, id) =>
        !!(await findAccessible(userId, id)),
    },
  );

  ctx.sync.registerEntity({
    type: "sharedSnippets",
    table: null,
    order: 61,
    readOnly: true,
    ...createSharedCopies(ctx.db, snippetsTable, repo),
  });

  // Host settings that name a snippet by its local id, and the 2.8 host
  // fields they came from. Keybindings name one through the runSnippet
  // declaration in the manifest, which core translates over sync.
  ctx.registry.provide("snippets.hostImportNormalizer", hostImportNormalizer);
  ctx.registry.provide("snippets.hostPayloadLegacy", hostPayloadLegacy);
  ctx.registry.provide(
    "snippets.hostSettingsSync",
    createHostSettingsSync(repo),
  );

  // $HOST and $INPUT_n handling for commands other plugins run (fleets). A
  // pure function, so it goes through the registry rather than a service
  // gated on snippets.view.
  ctx.registry.provide("snippets.variables", {
    resolve: resolveSnippetContent,
    extractInputs: extractSnippetInputs,
    extractSecrets: extractSecretNames,
    // The user's own {{NAME}} values. Throws when one is missing.
    resolveSecrets: (userId: string, names: string[]) =>
      secretStore.resolve(userId, names),
  });

  // The user row survives a password-reset data wipe, so it never triggers
  // our refUser() cascade; this topic is core's way of telling us to drop
  // our copy of that user's data too.
  ctx.events.on("user.data_wiped", (payload) => {
    const userId = (payload as { userId?: string } | null)?.userId;
    if (userId) {
      void repo.deleteByUserId(userId);
      void secretStore.removeAll(userId);
      void history.removeAll(userId);
      void schedules.removeAll(userId);
    }
  });

  async function findAccessible(userId: string, id: number) {
    const owned = await repo.findOwnedById(userId, id);
    if (owned) return owned;
    const roleIds = await repo.listUserRoleIds(userId);
    return repo.findAccessibleSharedSnippet(id, userId, roleIds);
  }

  // The service is gated on snippets.view; a write also needs the same
  // permission its route requires, so a caller cannot write through here
  // what the user could not write in the panel.
  async function requirePermission(permission: string): Promise<void> {
    if (!(await ctx.rbac.has(permission))) {
      throw new Error(`Missing permission snippets.${permission}`);
    }
  }

  const service: SnippetsService = {
    list: async () => {
      const userId = ctx.currentActor();
      if (!userId) return [];
      const owned = await repo.listOwnedSnippets(userId);
      return owned.map((s) => ({
        id: s.id,
        name: s.name,
        content: s.content,
        description: s.description,
        isNote: s.isNote,
        folder: s.folder,
      }));
    },
    get: async (id) => {
      const userId = ctx.currentActor();
      if (!userId) return null;
      const snippet = await findAccessible(userId, id);
      if (!snippet) return null;
      return {
        id: snippet.id,
        name: snippet.name,
        content: snippet.content,
        isNote: snippet.isNote,
      };
    },
    resolveCommand: async (id, vars, inputValues = {}) => {
      const userId = ctx.currentActor();
      if (!userId) return null;
      const snippet = await findAccessible(userId, id);
      if (!snippet) return null;
      const secrets = await secretStore.resolve(
        userId,
        extractSecretNames(snippet.content),
      );
      return resolveSnippetContent(snippet.content, vars, inputValues, secrets);
    },
    create: async (input) => {
      const userId = ctx.currentActor();
      if (!userId) throw new Error("snippets.access.create needs an actor");
      await requirePermission("create");
      const created = await repo.createSnippet(userId, input);
      return { id: created.id, name: created.name };
    },
    update: async (id, changes) => {
      const userId = ctx.currentActor();
      if (!userId) throw new Error("snippets.access.update needs an actor");
      await requirePermission("edit");
      const result = await repo.updateSnippet(userId, id, changes);
      if (!result) throw new Error("Snippet not found");
    },
    remove: async (id) => {
      const userId = ctx.currentActor();
      if (!userId) throw new Error("snippets.access.remove needs an actor");
      await requirePermission("delete");
      const existing = await repo.deleteSnippet(userId, id);
      return !!existing;
    },
  };
  ctx.services.provide("snippets.access", service);
  registerOperations(ctx, {
    findAccessible,
    listOwned: (userId) => repo.listOwnedSnippets(userId),
    resolveSecrets: (userId, names) => secretStore.resolve(userId, names),
  });

  ctx.log.info("Snippets routes mounted at /plugin-api/snippets");
}
