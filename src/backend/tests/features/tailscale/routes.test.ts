import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/repositories/factory.js", () => ({}));
vi.mock("../../../hosts/sources/run.js", () => ({
  sourceConfig: (source: { config: string }) => JSON.parse(source.config),
  usableType: vi.fn(),
}));

import { registerDeviceRoutes } from "../../../features/tailscale/routes.js";
import { SourceError } from "../../../hosts/sources/types.js";
import type { FeatureContext } from "../../../features/types.js";
import { fakeFetch, json, status } from "../cloud-providers/fake-cloud.js";

let server: Server;
afterEach(() => new Promise((done) => server.close(done)));

const source = (id: number, type: string, config: object = {}) => ({
  id,
  type,
  userId: "u1",
  config: JSON.stringify(config),
});

async function devices(
  sources: object[],
  answer: (url: URL) => Response,
  usable = vi.fn(async () => {}),
) {
  const store = {
    listByUser: vi.fn(async () => sources),
    openSecrets: () => ({ apiKey: "hidden" }),
  };
  const ctx = {
    currentActor: () => "u1",
    fetch: fakeFetch(answer),
    rbac: { hasFor: async () => true },
    settings: { get: async () => "" },
    log: { warn: vi.fn() },
  } as unknown as FeatureContext;
  const router = express.Router();
  registerDeviceRoutes(router, ctx, { store: () => store as never, usable });
  server = express().use(router).listen(0);
  await new Promise((done) => server.once("listening", done));
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/devices`);
  expect(store.listByUser).toHaveBeenCalledWith("u1");
  return { status: response.status, body: await response.json() };
}

const tailnet = () =>
  json({
    devices: [
      {
        nodeId: "n1",
        name: "web.tail1.ts.net",
        addresses: ["100.64.0.1"],
        os: "linux",
      },
    ],
  });

describe("the device list the phone app reads", () => {
  it("lists the devices of the caller's tailnet sources", async () => {
    const answer = await devices(
      [source(3, "tailscale"), source(4, "proxmox")],
      tailnet,
    );
    expect(answer).toEqual({
      status: 200,
      body: {
        hasApiKey: true,
        devices: [
          {
            id: "3:n1",
            name: "web",
            hostname: "web",
            addresses: ["100.64.0.1"],
            os: "linux",
          },
        ],
      },
    });
  });

  it("says there is no key without a tailnet source", async () => {
    const answer = await devices([source(4, "proxmox")], tailnet);
    expect(answer.body).toEqual({ devices: [], hasApiKey: false });
  });

  it("keeps the devices of the sources that still answer", async () => {
    const answer = await devices(
      [
        source(3, "tailscale"),
        source(5, "headscale", { url: "https://hs.example.com" }),
      ],
      (url) => (url.host === "hs.example.com" ? status(500) : tailnet()),
    );
    expect(answer.status).toBe(200);
    expect(answer.body.devices).toHaveLength(1);
  });

  it("answers in the same shape when the tailnet can't be read", async () => {
    const answer = await devices([source(3, "tailscale")], () => status(401));
    expect(answer).toEqual({
      status: 502,
      body: {
        devices: [],
        hasApiKey: true,
        error: "Could not read the tailnet",
      },
    });
  });

  it("refuses someone who may not add hosts", async () => {
    const usable = vi.fn(async () => {
      throw new SourceError("hostSources.error.notAllowed");
    });
    const answer = await devices([source(3, "tailscale")], tailnet, usable);
    expect(answer.status).toBe(403);
    expect(answer.body.devices).toEqual([]);
  });
});
