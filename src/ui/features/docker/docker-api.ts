import { useMemo } from "react";
import { usePluginApi, type PluginApiClient } from "@/app-api";
import { asksForFactor } from "@/auth/StepUpPrompt";
import { type ConnectionStage } from "@/types/connection-log";
import type {
  DockerContainer,
  DockerImage,
  DockerLogOptions,
  DockerNetwork,
  DockerVolume,
  ResourceAction,
  ResourceKind,
  DockerStats,
  DockerValidation,
  ImageUpdate,
  StackAction,
  StackDetailData,
  StackSummary,
} from "./types";

export interface ApiConnectionLog {
  type: "info" | "success" | "warning" | "error";
  stage: ConnectionStage;
  message: string;
  details?: string;
}

/** One step of a connect: connected, a prompt to answer, or auth needed. */
export interface ConnectResult {
  success?: boolean;
  status?: string;
  reason?: string;
  message?: string;
  requires_totp?: boolean;
  prompt?: string;
  isPassword?: boolean;
  retry?: boolean;
  requires_browser_sign_in?: boolean;
  url?: string | null;
  code?: string;
  label?: string;
  connectionLogs?: ApiConnectionLog[];
}

/** An API failure carrying the server's message and connection logs. */
export class DockerApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly connectionLogs?: ApiConnectionLog[],
  ) {
    super(message);
    this.name = "DockerApiError";
  }
}

function apiError(error: unknown, action: string): DockerApiError {
  const response = (
    error as {
      response?: {
        status?: number;
        data?: {
          error?: string;
          message?: string;
          connectionLogs?: ApiConnectionLog[];
        };
      };
    }
  )?.response;
  const data = response?.data;
  const message =
    data?.error ||
    data?.message ||
    (error instanceof Error ? error.message : `Failed to ${action}`);
  return new DockerApiError(message, response?.status, data?.connectionLogs);
}

async function call<T>(
  action: string,
  request: () => Promise<{ data: T }>,
): Promise<T> {
  try {
    return (await request()).data;
  } catch (error) {
    throw apiError(error, action);
  }
}

type ContainerAction = "start" | "stop" | "restart" | "pause" | "unpause";

function createDockerApi(api: PluginApiClient) {
  return {
    connect: (
      sessionId: string,
      hostId: number,
      credentials?: {
        userProvidedPassword?: string;
        userProvidedSshKey?: string;
        userProvidedKeyPassword?: string;
      },
    ) =>
      call<ConnectResult>("connect to Docker", async () => {
        try {
          return await api.post("/ssh/connect", {
            sessionId,
            hostId,
            ...credentials,
          });
        } catch (error) {
          const refusal = (error as { response?: { data?: object } })?.response
            ?.data;
          if (!asksForFactor(refusal ?? {})) throw error;
          return { data: { status: "verify_required" } };
        }
      }),

    answerTotp: (sessionId: string, totpCode: string) =>
      call<ConnectResult>("verify the code", () =>
        api.post("/ssh/connect-totp", { sessionId, totpCode }),
      ),

    continueBrowserSignIn: (sessionId: string) =>
      call<ConnectResult>("continue after a browser sign-in", () =>
        api.post("/ssh/connect-browser-sign-in", { sessionId }),
      ),

    disconnect: (sessionId: string) =>
      call("disconnect from Docker", () =>
        api.post("/ssh/disconnect", { sessionId }),
      ),

    keepalive: (sessionId: string) =>
      call("keep the Docker session alive", () =>
        api.post("/ssh/keepalive", { sessionId }),
      ),

    validate: (sessionId: string) =>
      call<DockerValidation>("validate Docker", () =>
        api.get(`/validate/${sessionId}`),
      ),

    listContainers: (sessionId: string, all = true) =>
      call<DockerContainer[]>("list containers", () =>
        api.get(`/containers/${sessionId}`, { params: { all } }),
      ),

    containerAction: (
      sessionId: string,
      containerId: string,
      action: ContainerAction,
    ) =>
      call<{ success: boolean; message: string }>(
        `${action} the container`,
        () => api.post(`/containers/${sessionId}/${containerId}/${action}`),
      ),

    removeContainer: (sessionId: string, containerId: string, force = false) =>
      call<{ success: boolean; message: string }>("remove the container", () =>
        api.delete(`/containers/${sessionId}/${containerId}/remove`, {
          params: { force },
        }),
      ),

    logs: (
      sessionId: string,
      containerId: string,
      options?: DockerLogOptions,
    ) =>
      call<{ logs: string }>("load container logs", () =>
        api.get(`/containers/${sessionId}/${containerId}/logs`, {
          params: options,
        }),
      ),

    stats: (sessionId: string, containerId: string) =>
      call<DockerStats>("load container stats", () =>
        api.get(`/containers/${sessionId}/${containerId}/stats`),
      ),

    allStats: (sessionId: string) =>
      call<Array<DockerStats & { id: string }>>("load container stats", () =>
        api.get(`/stats/${sessionId}`),
      ),

    checkUpdates: (sessionId: string, refresh = false) =>
      call<{ checkedAt: number; images: Record<string, ImageUpdate> }>(
        "check for updates",
        () => api.get(`/updates/${sessionId}`, { params: { refresh } }),
      ),

    updateContainer: (sessionId: string, containerId: string) =>
      call<{ success: boolean; recreated: boolean; output: string }>(
        "update the container",
        () => api.post(`/updates/${sessionId}/${containerId}`),
      ),

    listImages: (sessionId: string) =>
      call<DockerImage[]>("list images", () => api.get(`/images/${sessionId}`)),

    listVolumes: (sessionId: string) =>
      call<DockerVolume[]>("list volumes", () =>
        api.get(`/volumes/${sessionId}`),
      ),

    listNetworks: (sessionId: string) =>
      call<DockerNetwork[]>("list networks", () =>
        api.get(`/networks/${sessionId}`),
      ),

    inspectResource: (sessionId: string, kind: ResourceKind, name: string) =>
      call<unknown>(`inspect the ${kind}`, () =>
        api.get(`/inspect/${sessionId}/${kind}`, { params: { name } }),
      ),

    resourceAction: (
      sessionId: string,
      action: ResourceAction,
      body: {
        image?: string;
        name?: string;
        driver?: string;
        subnet?: string;
        force?: boolean;
        all?: boolean;
      } = {},
    ) =>
      call<{ success: boolean; message: string }>("run the action", () =>
        api.post(`/resources/${sessionId}/${action}`, body),
      ),

    stacksStatus: () =>
      call<{ enabled: boolean }>("load stack status", () =>
        api.get("/stacks-status"),
      ),

    listStacks: (sessionId: string) =>
      call<{ root: string; stacks: StackSummary[] }>("list stacks", () =>
        api.get(`/stacks/${sessionId}`),
      ),

    createStack: (
      sessionId: string,
      stack: { name: string; compose: string; env?: string },
    ) =>
      call<{ success: boolean; name: string }>("create the stack", () =>
        api.post(`/stacks/${sessionId}`, stack),
      ),

    getStack: (sessionId: string, name: string) =>
      call<StackDetailData>("load the stack", () =>
        api.get(`/stacks/${sessionId}/${name}`),
      ),

    saveStackFile: (
      sessionId: string,
      name: string,
      kind: "compose" | "env",
      content: string,
    ) =>
      call<{ success: boolean }>("save the file", () =>
        api.put(`/stacks/${sessionId}/${name}/${kind}`, { content }),
      ),

    validateStack: (sessionId: string, compose: string, name?: string) =>
      call<{ valid: boolean; output: string }>("check the file", () =>
        api.post(`/stacks/${sessionId}/validate`, { compose, name }),
      ),

    stackAction: (
      sessionId: string,
      name: string,
      body: {
        action: StackAction;
        service?: string;
        removeVolumes?: boolean;
        removeFiles?: boolean;
      },
    ) =>
      call<{ success: boolean; output: string }>("run the action", () =>
        api.post(`/stacks/${sessionId}/${name}/action`, body),
      ),

    stackLogs: (
      sessionId: string,
      name: string,
      options?: { service?: string; tail?: number },
    ) =>
      call<{ logs: string }>("load stack logs", () =>
        api.get(`/stacks/${sessionId}/${name}/logs`, { params: options }),
      ),
  };
}

type DockerApi = ReturnType<typeof createDockerApi>;

/** The Docker API on this plugin's own client. */
export function useDockerApi(): DockerApi {
  const api = usePluginApi();
  return useMemo(() => createDockerApi(api), [api]);
}
