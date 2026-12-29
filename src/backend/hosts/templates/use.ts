import {
  CORE_NAMESPACE,
  CORE_HOST_DEFAULTS,
  parseDefaultOverrides,
} from "../../../types/host-defaults.js";
import type { HostTemplate } from "../../../types/host-templates.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentHostTemplateRepository,
} from "../../database/repositories/factory.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { createResolvers } from "../../sync/store.js";
import { isRecord } from "../../utils/values.js";
import { loadPlacement } from "../defaults/materialize.js";
import { leftOutOfBody } from "../defaults/write-rules.js";
import { impliedSshAuthType } from "../host-normalizers.js";
import { writeHostPluginSettings } from "../host-plugin-settings.js";
import { hostSettingsPlugins } from "../host-settings-plugins.js";
import { findUsableCredentials } from "../usable-credential.js";
import {
  decodeSetup,
  dropMissingLinks,
  mapSetupLinks,
  type TemplateSetup,
} from "./setup.js";

type Body = Record<string, unknown>;

type Stored = Awaited<
  ReturnType<
    ReturnType<typeof createCurrentHostTemplateRepository>["listByUserId"]
  >
>[number];

/**
 * Templates as their owner may use them right now: a credential, jump host or
 * parent host that is gone or no longer shared is left out and named.
 */
export async function readTemplates(
  userId: string,
  rows: Stored[],
): Promise<HostTemplate[]> {
  if (rows.length === 0) return [];
  const resolvers = createResolvers(userId);
  // A link that came by sync before its target did is still a sync id.
  const local = await Promise.all(
    rows.map((row) =>
      mapSetupLinks(decodeSetup(row.setup), async (target, link) =>
        typeof link === "string" ? resolvers.resolveId(target, link) : link,
      ),
    ),
  );

  const credentialIds = new Set<number>();
  const hostIds = new Set<number>();
  for (const setup of local) {
    await mapSetupLinks(setup, async (target, link) => {
      if (typeof link !== "number") return null;
      (target === "hosts" ? hostIds : credentialIds).add(link);
      return link;
    });
  }
  const credentials =
    credentialIds.size > 0
      ? await findUsableCredentials([...credentialIds], userId)
      : new Map<number, unknown>();
  const own =
    hostIds.size > 0
      ? await loadPlacement([userId])
      : new Map<number, unknown>();
  const shared = new Set<number>();
  const repository = createCurrentHostResolutionRepository();
  for (const id of hostIds) {
    // An admin may see any host, so ask whether it is still there first.
    if (own.has(id) || !(await repository.findHostOwnerId(id))) continue;
    const access = await PermissionManager.getInstance().canAccessHost(
      userId,
      id,
      "view",
    );
    if (access.hasAccess) shared.add(id);
  }

  return Promise.all(
    rows.map(async (row, index) => {
      const usable = await mapSetupLinks(local[index], async (target, link) => {
        if (typeof link !== "number") return null;
        if (target === "sshCredentials") {
          return credentials.has(link) ? link : null;
        }
        return own.has(link) || shared.has(link) ? link : null;
      });
      // Only a host of one's own can be a parent.
      if (
        typeof usable.parentHostId === "number" &&
        !own.has(usable.parentHostId)
      ) {
        usable.parentHostId = null;
      }
      const { setup, missing } = dropMissingLinks(usable);
      return {
        id: row.id,
        syncId: row.syncId ?? "",
        name: row.name,
        setup,
        missing,
      };
    }),
  );
}

/** One of the user's own templates, null when they have none with that id. */
export async function findTemplate(
  userId: string,
  id: unknown,
): Promise<HostTemplate | null> {
  if (!Number.isInteger(id)) return null;
  const row = await createCurrentHostTemplateRepository().findForUser(
    userId,
    id as number,
  );
  return row ? (await readTemplates(userId, [row]))[0] : null;
}

const given = (body: Body, key: string) =>
  body[key] !== undefined && body[key] !== null;

/** The login of the template gives way as a whole to one the request sends. */
function mergeLogin(merged: Body, body: Body): void {
  const authType = body.authType ?? body.authMethod ?? impliedSshAuthType(body);
  if (!authType) return;
  merged.authType = authType;
  if (!given(body, "credentialId") && authType !== "credential") {
    delete merged.credentialId;
  }
}

function mergePorts(merged: Body, body: Body): void {
  const isSsh = (merged.connectionType ?? "ssh") === "ssh";
  if (isSsh && given(body, "sshPort") && !given(body, "port")) {
    merged.port = body.sshPort;
  }
  if (isSsh && given(body, "port")) merged.sshPort = body.port;
  // The setup leaves out a port that follows a default, which fills it in.
  merged.port ??= merged.sshPort ?? 22;
}

/**
 * A create request laid over a template: what the request names wins, and the
 * rest is the template's. Fields neither names follow the defaults.
 */
export function applyTemplateToBody(setup: TemplateSetup, body: Body): Body {
  const sent = Object.fromEntries(
    Object.entries(body).filter(([, value]) => value !== undefined),
  );
  const { pluginSettings: _settings, ...base } = setup;
  if (given(body, "folder") || given(body, "parentHostId")) {
    delete base.folder;
    delete base.parentHostId;
  }
  const merged: Body = { ...base, ...sent };
  delete merged.templateId;
  for (const key of ["sshOptions", "protocolAuth"]) {
    const [own, over] = [base[key], sent[key]];
    if (isRecord(own) && isRecord(over)) merged[key] = { ...own, ...over };
  }
  mergeLogin(merged, body);
  mergePorts(merged, body);

  if (!parseDefaultOverrides(body.defaultOverrides)) {
    const overrides = parseDefaultOverrides(setup.defaultOverrides) ?? {};
    const named = CORE_HOST_DEFAULTS.map((entry) => entry.key).filter(
      (key) => !leftOutOfBody(body, key),
    );
    merged.defaultOverrides = {
      ...overrides,
      [CORE_NAMESPACE]: [
        ...new Set([...(overrides[CORE_NAMESPACE] ?? []), ...named]),
      ],
    };
  }
  return merged;
}

/** Gives a new host the template's feature settings, the ones the user may set. */
export async function writeTemplatePluginSettings(
  userId: string,
  hostId: number,
  setup: TemplateSetup,
): Promise<void> {
  if (!isRecord(setup.pluginSettings)) return;
  for (const manifest of hostSettingsPlugins()) {
    const values = setup.pluginSettings[manifest.id];
    if (!isRecord(values)) continue;
    await writeHostPluginSettings(manifest, hostId, values, userId);
  }
}
