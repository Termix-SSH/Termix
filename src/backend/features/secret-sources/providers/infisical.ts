import {
  credentialFields,
  matchesSearch,
  pickItem,
  PickPathError,
  referenceParts,
  requestJson,
  trimBase,
  type PickItem,
  type ProviderSource,
  type SecretProvider,
} from "./types.js";

import type { PluginFetch } from "../../../plugins/sdk/backend.js";

/**
 * Infisical, cloud or self-hosted, with a machine identity's Universal Auth
 * client id and secret.
 * infisical://<project id>/<environment>/<optional/folder/path>/<SECRET_NAME>
 */
export interface InfisicalReference {
  projectId: string;
  environment: string;
  path: string;
  name: string;
}

export function parseInfisicalReference(
  raw: string,
): InfisicalReference | null {
  const parts = referenceParts(raw, "infisical");
  if (!parts || parts.length < 3) return null;
  const [projectId, environment, ...rest] = parts;
  const name = rest.pop()!;
  return { projectId, environment, path: `/${rest.join("/")}`, name };
}

async function login(
  fetch: PluginFetch,
  source: ProviderSource,
): Promise<string> {
  const { clientId, clientSecret } = credentialFields(source.credential);
  if (!clientId || !clientSecret) {
    throw new Error("Infisical needs a client id and client secret");
  }
  const result = await requestJson<{ accessToken?: string }>(
    fetch,
    source,
    `${trimBase(source.baseUrl)}/api/v1/auth/universal-auth/login`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, clientSecret }),
      label: "Infisical login",
    },
  );
  if (!result.accessToken) throw new Error("Infisical login gave no token");
  return result.accessToken;
}

type Get = <T>(url: string, label: string) => Promise<T>;

interface Project {
  id: string;
  name: string;
  environments?: Array<{ name: string; slug: string }>;
}

/** The projects, or one project's environments. */
async function listProjects(
  get: Get,
  projectId: string | undefined,
): Promise<PickItem[]> {
  let projects: Project[];
  try {
    projects =
      (
        await get<{ projects?: Project[] }>(
          "/api/v1/projects",
          "Infisical projects",
        )
      ).projects ?? [];
  } catch (error) {
    if (!(error instanceof Error) || !error.message.endsWith("HTTP 404")) {
      throw error;
    }
    // Servers from before the rename.
    projects =
      (
        await get<{ workspaces?: Project[] }>(
          "/api/v1/workspace",
          "Infisical projects",
        )
      ).workspaces ?? [];
  }
  if (!projectId) {
    return projects.map(({ id, name }) =>
      pickItem({ id, name, type: "folder", path: encodeURIComponent(id) }),
    );
  }
  const project = projects.find((entry) => entry.id === projectId);
  if (!project) throw new PickPathError();
  return (project.environments ?? []).map(({ name, slug }) =>
    pickItem({
      id: slug,
      name,
      type: "folder",
      path: `${encodeURIComponent(projectId)}/${encodeURIComponent(slug)}`,
    }),
  );
}

async function listFolder(
  get: Get,
  path: string,
  [workspaceId, environment, ...folders]: string[],
): Promise<PickItem[]> {
  const folderPath = `/${folders.join("/")}`;
  const [inside, found] = await Promise.all([
    get<{ folders?: Array<{ id: string; name: string }> }>(
      `/api/v1/folders?${new URLSearchParams({ workspaceId, environment, path: folderPath })}`,
      "Infisical folders",
    ),
    get<{ secrets?: Array<{ id?: string; secretKey: string }> }>(
      `/api/v3/secrets/raw?${new URLSearchParams({
        workspaceId,
        environment,
        secretPath: folderPath,
        viewSecretValue: "false",
      })}`,
      "Infisical secrets",
    ),
  ]);
  return [
    ...(inside.folders ?? []).map(({ id, name }) =>
      pickItem({
        id,
        name,
        type: "folder",
        path: `${path}/${encodeURIComponent(name)}`,
      }),
    ),
    ...(found.secrets ?? []).map(({ id, secretKey }) => {
      const at = `${path}/${encodeURIComponent(secretKey)}`;
      return pickItem({
        id: id ?? secretKey,
        name: secretKey,
        type: "item",
        path: at,
        reference: `infisical://${at}`,
      });
    }),
  ];
}

export const infisicalProvider: SecretProvider<InfisicalReference> = {
  kind: "infisical",
  scheme: "infisical",
  needsCredential: true,
  parseReference: parseInfisicalReference,
  async resolve(fetch, source, ref) {
    const token = await login(fetch, source);
    const query = new URLSearchParams({
      workspaceId: ref.projectId,
      environment: ref.environment,
      secretPath: ref.path,
    });
    const result = await requestJson<{
      secret?: { secretValue?: string };
    }>(
      fetch,
      source,
      `${trimBase(source.baseUrl)}/api/v3/secrets/raw/${encodeURIComponent(ref.name)}?${query}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        label: `Infisical secret "${ref.name}"`,
      },
    );
    const value = result.secret?.secretValue;
    if (value === undefined) {
      throw new Error(`Infisical secret "${ref.name}" not found`);
    }
    return value;
  },
  async listItems(fetch, source, { path, search }) {
    const token = await login(fetch, source);
    const get = <T>(url: string, label: string) =>
      requestJson<T>(fetch, source, `${trimBase(source.baseUrl)}${url}`, {
        headers: { Authorization: `Bearer ${token}` },
        label,
      });
    const parts = path
      ? referenceParts(`infisical://${path}`, "infisical")
      : [];
    if (!parts) throw new PickPathError();
    const items =
      parts.length < 2
        ? await listProjects(get, parts[0])
        : await listFolder(get, path, parts);
    return items.filter((item) => matchesSearch(item.name, search));
  },
  async test(fetch, source) {
    await login(fetch, source);
    return "Signed in";
  },
};
