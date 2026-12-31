/**
 * apiFor("remote") in a frame: an axios client whose requests the shell sends
 * to this plugin's routes on the server the desktop is linked to.
 */

import axios, {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosInstance,
  type AxiosResponse,
} from "axios";
import { isElectron } from "@/lib/electron";

interface RemoteResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  data: string | ArrayBuffer;
}

type PortCall = (method: string, args: unknown[]) => Promise<unknown>;

/** A request body the shell can take across the frame boundary. */
function wireBody(data: unknown): unknown {
  if (typeof FormData !== "undefined" && data instanceof FormData) {
    const form: unknown[] = [];
    data.forEach((value, name) => {
      form.push(
        typeof value === "string"
          ? [name, value]
          : [name, value, (value as File).name],
      );
    });
    return { form };
  }
  if (data instanceof URLSearchParams) return data.toString();
  return data;
}

function wireParams(params: unknown): Record<string, unknown> | undefined {
  if (!params) return undefined;
  if (params instanceof URLSearchParams) {
    return Object.fromEntries(params.entries());
  }
  return typeof params === "object"
    ? (params as Record<string, unknown>)
    : undefined;
}

/**
 * The client for a resolved connection origin in a frame, for app.apiFor and
 * usePluginApiFor alike: "remote" reaches the linked server in the desktop
 * app, and anything else, or the web, is the plugin's own client.
 */
export function frameApiFor<T>(
  origin: unknown,
  api: T,
  remoteApi: T | undefined,
): T {
  return origin === "remote" && remoteApi && isElectron() ? remoteApi : api;
}

export function createFrameRemoteApi(call: PortCall): AxiosInstance {
  const adapter: AxiosAdapter = async (config) => {
    const bytes =
      config.responseType === "arraybuffer" || config.responseType === "blob";
    const answer = (await call("api.remote", [
      {
        method: config.method ?? "get",
        url: config.url ?? "/",
        params: wireParams(config.params),
        headers: AxiosHeaders.from(config.headers).toJSON(true),
        data: wireBody(config.data),
        responseType: bytes ? "arraybuffer" : "text",
        timeout: config.timeout,
      },
    ])) as RemoteResponse;
    const data =
      config.responseType === "blob"
        ? new Blob([answer.data as ArrayBuffer], {
            type: answer.headers["content-type"] ?? "",
          })
        : answer.data;
    const response: AxiosResponse = {
      data,
      status: answer.status,
      statusText: answer.statusText,
      headers: new AxiosHeaders(answer.headers),
      config,
      request: null,
    };
    const validate = config.validateStatus;
    if (!validate || validate(answer.status)) return response;
    throw new AxiosError(
      `Request failed with status code ${answer.status}`,
      answer.status >= 500
        ? AxiosError.ERR_BAD_RESPONSE
        : AxiosError.ERR_BAD_REQUEST,
      config,
      null,
      response,
    );
  };
  return axios.create({
    adapter,
    headers: { "Content-Type": "application/json" },
  });
}
