import { googleTokenRequest } from "../../../network/cloud-sign-in.js";
import { field } from "./fields.js";
import { cloudError, labelsToTags, paged, stateOf, type Call } from "./http.js";
import type { CloudInstance, Provider } from "./types.js";

interface GcpInstance {
  id: string;
  name: string;
  status?: string;
  zone?: string;
  labels?: Record<string, string>;
  networkInterfaces?: Array<{
    networkIP?: string;
    accessConfigs?: Array<{ natIP?: string }>;
  }>;
  disks?: Array<{ boot?: boolean; guestOsFeatures?: Array<{ type?: string }> }>;
}

interface Page {
  kind?: string;
  items?: Record<
    string,
    { instances?: GcpInstance[]; warning?: { code?: string } }
  >;
  unreachables?: string[];
  nextPageToken?: string;
}

interface ServiceAccount {
  email: string;
  key: string;
  project?: string;
}

function readAccount(json: string): ServiceAccount {
  let account: Record<string, unknown> | null;
  try {
    account = JSON.parse(json);
  } catch {
    account = null;
  }
  const text = (key: string) => {
    const value = account?.[key];
    return typeof value === "string" ? value : "";
  };
  const email = text("client_email");
  const key = text("private_key");
  if (!email || !key) throw cloudError("badServiceAccount");
  return { email, key, project: text("project_id") };
}

async function signIn(
  call: Call,
  account: ServiceAccount,
): Promise<Record<string, string>> {
  let request: ReturnType<typeof googleTokenRequest>;
  try {
    // Never the token_uri of the file, which could name any server.
    request = googleTokenRequest({
      clientEmail: account.email,
      privateKey: account.key,
      scope: "https://www.googleapis.com/auth/compute.readonly",
    });
  } catch {
    throw cloudError("badServiceAccount");
  }
  const { url, ...init } = request;
  const token = (await call(url, init)).json<{ access_token?: string }>();
  if (!token.access_token) throw cloudError("badAnswer");
  return { authorization: `Bearer ${token.access_token}` };
}

function toInstance(instance: GcpInstance): CloudInstance {
  const nic = instance.networkInterfaces?.[0];
  return {
    id: String(instance.id),
    name: instance.name,
    publicIp: nic?.accessConfigs?.find((access) => access.natIP)?.natIP ?? null,
    privateIp: nic?.networkIP ?? null,
    region: (instance.zone ?? "").split("/").pop() ?? "",
    state: stateOf(instance.status, "RUNNING", "TERMINATED", "STOPPED"),
    tags: labelsToTags(instance.labels),
    windows:
      instance.disks?.some((disk) =>
        disk.guestOsFeatures?.some((feature) => feature.type === "WINDOWS"),
      ) ?? false,
  };
}

export const gcp: Provider = {
  id: "gcp",
  defaultUser: "ubuntu",
  fields: [
    field("serviceAccount", {
      kind: "secret",
      multiline: true,
      required: true,
      hint: "gcp",
    }),
    field("projectId", { hint: "project" }),
  ],
  async list({ values, call }) {
    const account = readAccount(values.serviceAccount);
    const project = values.projectId || account.project;
    if (!project) throw cloudError("noProject");
    const headers = await signIn(call, account);
    const base = `https://compute.googleapis.com/compute/v1/projects/${encodeURIComponent(project)}/aggregated/instances?maxResults=500`;
    const found = await paged<GcpInstance>(async (token) => {
      const answer = await call(
        token ? `${base}&pageToken=${encodeURIComponent(token)}` : base,
        { headers },
      );
      const body = answer.json<Page>();
      if (!body.items && !body.kind) throw cloudError("badAnswer");
      const zones = Object.values(body.items ?? {});
      // A zone that is down is left out of an otherwise good answer.
      if (
        body.unreachables?.length ||
        zones.some((zone) => zone.warning?.code === "UNREACHABLE")
      ) {
        throw cloudError("zoneDown");
      }
      return {
        items: zones.flatMap((zone) => zone.instances ?? []),
        next: body.nextPageToken,
      };
    });
    return { instances: found.map(toInstance) };
  },
};
