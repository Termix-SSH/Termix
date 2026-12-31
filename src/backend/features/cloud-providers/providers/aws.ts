import { signV4 } from "../../../network/cloud-sign-in.js";
import { field } from "./fields.js";
import {
  checkRegion,
  cloudError,
  labelsToTags,
  listOf,
  paged,
  regionList,
  stateOf,
} from "./http.js";
import type {
  CloudInstance,
  CloudListing,
  Provider,
  ProviderInput,
} from "./types.js";
import { child, childText, items, parseXml, type XmlNode } from "./xml.js";

const EC2_VERSION = "2016-11-15";
const LIGHTSAIL_REGIONS = [
  "us-east-1",
  "us-east-2",
  "us-west-2",
  "eu-west-1",
  "eu-west-2",
  "eu-west-3",
  "eu-central-1",
  "eu-north-1",
  "ca-central-1",
  "ap-south-1",
  "ap-southeast-1",
  "ap-southeast-2",
  "ap-northeast-1",
  "ap-northeast-2",
];

function post(
  { values, call }: ProviderInput,
  region: string,
  service: "ec2" | "lightsail",
  headers: Record<string, string>,
  body: string,
) {
  const url = `https://${service}.${region}.amazonaws.com/`;
  return call(url, {
    method: "POST",
    headers: signV4({
      method: "POST",
      url,
      region,
      service,
      headers,
      body,
      accessKeyId: values.accessKeyId,
      secretAccessKey: values.secretAccessKey,
      sessionToken: values.sessionToken || undefined,
    }),
    body,
  });
}

async function ec2(
  input: ProviderInput,
  region: string,
  action: string,
  params: Record<string, string> = {},
): Promise<XmlNode> {
  const answer = await post(
    input,
    region,
    "ec2",
    { "content-type": "application/x-www-form-urlencoded" },
    new URLSearchParams({
      ...params,
      Action: action,
      Version: EC2_VERSION,
    }).toString(),
  );
  return parseXml(answer.text);
}

/** The list the answer must have, empty or not. */
function set(root: XmlNode, name: string): XmlNode[] {
  if (!child(root, name)) throw cloudError("badAnswer");
  return items(root, name);
}

async function ec2Regions(input: ProviderInput): Promise<string[]> {
  const root = await ec2(input, "us-east-1", "DescribeRegions");
  const names = set(root, "regionInfo").map((region) =>
    checkRegion(childText(region, "regionName") ?? ""),
  );
  if (names.length === 0) throw cloudError("badAnswer");
  return names;
}

function ec2Instance(node: XmlNode, region: string): CloudInstance | null {
  const id = childText(node, "instanceId");
  const state = childText(child(node, "instanceState"), "name");
  if (!id) throw cloudError("badAnswer");
  if (state === "terminated" || state === "shutting-down") return null;
  const tags = items(node, "tagSet").map((tag) => ({
    key: childText(tag, "key") ?? "",
    value: childText(tag, "value") ?? "",
  }));
  return {
    id: `${region}/${id}`,
    name: tags.find((tag) => tag.key === "Name")?.value || id,
    publicIp: childText(node, "ipAddress") ?? null,
    privateIp: childText(node, "privateIpAddress") ?? null,
    region,
    state: stateOf(state, "running", "stopped"),
    tags: tags
      .filter((tag) => tag.key !== "Name" && !tag.key.startsWith("aws:"))
      .map((tag) => (tag.value ? `${tag.key}:${tag.value}` : tag.key)),
    windows: childText(node, "platform")?.toLowerCase() === "windows",
  };
}

async function listEc2(
  input: ProviderInput,
  region: string,
): Promise<CloudListing> {
  let account: string | null = null;
  const instances = await paged(async (token) => {
    const root = await ec2(input, region, "DescribeInstances", {
      MaxResults: "500",
      ...(token ? { NextToken: token } : {}),
    });
    const found = set(root, "reservationSet").flatMap((reservation) => {
      account ??= childText(reservation, "ownerId") ?? null;
      return set(reservation, "instancesSet").flatMap(
        (node) => ec2Instance(node, region) ?? [],
      );
    });
    return { items: found, next: childText(root, "nextToken") };
  });
  return { instances, account };
}

interface LightsailInstance {
  name: string;
  arn?: string;
  blueprintId?: string;
  username?: string;
  publicIpAddress?: string;
  privateIpAddress?: string;
  state?: { name?: string };
  tags?: Array<{ key: string; value?: string }>;
}

async function listLightsail(
  input: ProviderInput,
  region: string,
): Promise<CloudListing> {
  const found = await paged<LightsailInstance>(async (pageToken) => {
    const answer = await post(
      input,
      region,
      "lightsail",
      {
        "content-type": "application/x-amz-json-1.1",
        "x-amz-target": "Lightsail_20161128.GetInstances",
      },
      JSON.stringify(pageToken ? { pageToken } : {}),
    );
    const body = answer.json<{
      instances?: LightsailInstance[];
      nextPageToken?: string;
    }>();
    return { items: listOf(body.instances), next: body.nextPageToken };
  });
  return {
    account: found[0]?.arn?.split(":")[4] || null,
    instances: found.map((instance) => ({
      id: `lightsail/${region}/${instance.name}`,
      name: instance.name,
      publicIp: instance.publicIpAddress ?? null,
      privateIp: instance.privateIpAddress ?? null,
      region,
      state: stateOf(instance.state?.name, "running", "stopped"),
      tags: labelsToTags(
        Object.fromEntries(
          (instance.tags ?? []).map((tag) => [tag.key, tag.value ?? ""]),
        ),
      ),
      user: instance.username,
      windows: instance.blueprintId?.startsWith("windows") ?? false,
    })),
  };
}

export const aws: Provider = {
  id: "aws",
  defaultUser: "ec2-user",
  fields: [
    field("accessKeyId", { required: true, hint: "aws" }),
    field("secretAccessKey", { kind: "secret", required: true }),
    field("service", {
      kind: "select",
      default: "ec2",
      options: ["ec2", "lightsail", "both"].map((value) => ({
        value,
        labelKey: `features.cloud-providers.services.${value}`,
      })),
    }),
    field("regions", { placeholder: "us-east-1, eu-west-1", hint: "regions" }),
    field("sessionToken", {
      kind: "secret",
      advanced: true,
      hint: "sessionToken",
    }),
  ],
  async list(input) {
    const service = input.values.service || "ec2";
    // "all" is what the plugin took for every region.
    const chosen = /\ball\b/i.test(input.values.regions ?? "")
      ? []
      : regionList(input.values.regions);
    const parts: CloudListing[] = [];
    if (service !== "lightsail") {
      const regions = chosen.length > 0 ? chosen : await ec2Regions(input);
      for (const region of regions) parts.push(await listEc2(input, region));
    }
    if (service !== "ec2") {
      const regions = chosen.length > 0 ? chosen : LIGHTSAIL_REGIONS;
      for (const region of regions) {
        parts.push(await listLightsail(input, region));
      }
    }
    return {
      instances: parts.flatMap((part) => part.instances),
      account: parts.find((part) => part.account)?.account ?? null,
    };
  },
};
