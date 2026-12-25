import type { PluginApiClient } from "@/app-api";
import type {
  ScheduleInput,
  SnippetSchedule,
  SnippetVersion,
} from "../../../types/snippets/schedules.js";
import type { Snippet, SnippetAccessEntry, SnippetFolder } from "./types";

interface NewSnippetInput {
  name: string;
  content: string;
  description?: string | null;
  folder?: string | null;
  order?: number | null;
  hostFilter?: unknown;
  isNote?: boolean;
}

interface SnippetUpdateInput {
  name?: string;
  content?: string;
  description?: string | null;
  folder?: string | null;
  order?: number;
  hostFilter?: unknown;
  isNote?: boolean;
  editVersion?: unknown;
}

interface SnippetReorderUpdate {
  id: number;
  order: number;
  folder?: string;
}

interface SnippetExecutionResult {
  success: boolean;
  exitCode?: number | null;
  output: string;
  error?: string;
}

export type HostRunState = "waiting" | "running" | "ok" | "failed" | "skipped";

export interface HostRun {
  hostId: number;
  hostName: string;
  state: HostRunState;
  exitCode: number | null;
  output: string;
  error: string | null;
  durationMs: number | null;
}

/** A snippet run on many hosts, kept by the server for a while. */
export interface SnippetRun {
  id: string;
  jobId: string;
  snippetId: number;
  snippetName: string;
  startedAt: string;
  endedAt: string | null;
  state: "running" | "done" | "stopped";
  hosts: HostRun[];
  /** Set on a run a schedule started. */
  scheduleId?: number;
  /** Why a scheduled run could not start. */
  error?: string;
}

export interface SnippetSecret {
  id: number;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShareableUser {
  id: string;
  username: string;
}

export interface ShareableRole {
  id: number;
  name: string;
  displayName: string | null;
}

export interface SnippetShareInput {
  targetType: "user" | "role";
  targetUserId?: string;
  targetRoleId?: number;
  expiresAt?: string | null;
}

/**
 * The snippets routes, through the plugin's own client. Paths are relative
 * to /plugin-api/snippets/, which the client already points at.
 */
export function createSnippetsApi(api: PluginApiClient) {
  const data = async <T>(request: Promise<{ data: T }>) => (await request).data;

  return {
    list: () => data(api.get<Snippet[]>("/")),
    get: (id: number) => data(api.get<Snippet>(`/${id}`)),
    create: (body: NewSnippetInput) => data(api.post<Snippet>("/", body)),
    update: (id: number, body: SnippetUpdateInput) =>
      data(api.put<Snippet>(`/${id}`, body)),
    remove: (id: number) => data(api.delete<{ success: boolean }>(`/${id}`)),
    execute: (
      snippetId: number,
      hostId: number,
      inputValues?: Record<string, string>,
    ) =>
      data(
        api.post<SnippetExecutionResult>("/execute", {
          snippetId,
          hostId,
          inputValues,
        }),
      ),
    startRun: (
      snippetId: number,
      hostIds: number[],
      inputValues?: Record<string, string>,
    ) =>
      data(
        api.post<{ runId: string; jobId: string }>("/runs", {
          snippetId,
          hostIds,
          inputValues,
        }),
      ),
    listRuns: () => data(api.get<{ runs: SnippetRun[] }>("/runs")),
    getRun: (id: string) =>
      data(api.get<SnippetRun>(`/runs/${encodeURIComponent(id)}`)),
    reorder: (updates: SnippetReorderUpdate[]) =>
      data(api.put<{ success: boolean }>("/reorder", { snippets: updates })),
    export: () =>
      data(api.get<{ snippets: unknown[]; folders: unknown[] }>("/export")),
    bulkImport: (body: {
      snippets?: unknown[];
      folders?: unknown[];
      overwrite?: boolean;
    }) => data(api.post<{ success: boolean }>("/bulk-import", body)),

    listFolders: () => data(api.get<SnippetFolder[]>("/folders")),
    createFolder: (body: {
      name: string;
      color?: string | null;
      icon?: string | null;
    }) => data(api.post<SnippetFolder>("/folders", body)),
    updateFolderMetadata: (
      name: string,
      body: { color?: string | null; icon?: string | null },
    ) =>
      data(
        api.put<SnippetFolder>(
          `/folders/${encodeURIComponent(name)}/metadata`,
          body,
        ),
      ),
    renameFolder: (oldName: string, newName: string) =>
      data(
        api.put<{ success: boolean }>("/folders/rename", { oldName, newName }),
      ),
    deleteFolder: (name: string) =>
      data(
        api.delete<{ success: boolean }>(
          `/folders/${encodeURIComponent(name)}`,
        ),
      ),

    share: (snippetId: number, body: SnippetShareInput) =>
      data(api.post<{ success: boolean }>(`/${snippetId}/share`, body)),
    shareFolder: (folder: string, body: SnippetShareInput) =>
      data(
        api.put<{ success: boolean; snippetsShared: number }>("/folder/share", {
          folder,
          ...body,
        }),
      ),
    getAccess: (snippetId: number) =>
      data(api.get<SnippetAccessEntry[]>(`/${snippetId}/access`)),
    revokeAccess: (snippetId: number, accessId: number) =>
      data(
        api.delete<{ success: boolean }>(`/${snippetId}/access/${accessId}`),
      ),
    shareTargetUsers: () =>
      data(api.get<{ users: ShareableUser[] }>("/share-targets/users")),
    shareTargetRoles: () =>
      data(api.get<{ roles: ShareableRole[] }>("/share-targets/roles")),
    listShared: () => data(api.get<{ sharedSnippets: Snippet[] }>("/shared")),

    listVersions: (id: number) =>
      data(api.get<{ versions: SnippetVersion[] }>(`/${id}/versions`)),
    restoreVersion: (id: number, versionId: number, editVersion: unknown) =>
      data(
        api.post<Snippet>(`/${id}/versions/${versionId}/restore`, {
          editVersion,
        }),
      ),

    listSchedules: (snippetId: number) =>
      data(
        api.get<{ schedules: SnippetSchedule[] }>(
          `/schedules?snippetId=${snippetId}`,
        ),
      ),
    createSchedule: (body: ScheduleInput) =>
      data(api.post<SnippetSchedule>("/schedules", body)),
    updateSchedule: (id: number, body: ScheduleInput) =>
      data(api.put<SnippetSchedule>(`/schedules/${id}`, body)),
    useLatestSchedule: (id: number) =>
      data(api.post<SnippetSchedule>(`/schedules/${id}/use-latest`)),
    deleteSchedule: (id: number) =>
      data(api.delete<{ success: boolean }>(`/schedules/${id}`)),

    listSecrets: () => data(api.get<SnippetSecret[]>("/secrets")),
    createSecret: (body: {
      name: string;
      value: string;
      description?: string | null;
    }) => data(api.post<SnippetSecret>("/secrets", body)),
    updateSecret: (
      id: number,
      body: { name?: string; value?: string; description?: string | null },
    ) => data(api.put<SnippetSecret>(`/secrets/${id}`, body)),
    deleteSecret: (id: number) =>
      data(api.delete<{ success: boolean }>(`/secrets/${id}`)),
    resolveSecrets: (names: string[], snippetId?: number) =>
      data(
        api.post<{ values: Record<string, string> }>("/secrets/resolve", {
          names,
          snippetId,
        }),
      ),
  };
}

export type SnippetsApi = ReturnType<typeof createSnippetsApi>;
